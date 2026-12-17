import { WebContentsView, ipcMain, shell, type BaseWindow, type WebContents } from "electron";
import { statSync } from "node:fs";
import { dirname, join } from "node:path";
import { openFileEditor } from "./file-editor-process.ts";
import { fileReference, resolveFiles, textFileProblem, type FileCandidate, type FileContext, type FileReference } from "./linked-files.ts";
import { dimensions } from "./terminal-shell.ts";

export type FileDocument = FileContext & { view: WebContentsView; url: string; ticket?: string };
type Host = {
  window(): BaseWindow | null;
  document(sender: WebContents): FileDocument | null;
  valid(document: FileDocument): boolean;
  layout(): void;
  restore(document: FileDocument): void;
  keys(view: WebContentsView): void;
};
type Entry = {
  document: FileDocument;
  reference: FileReference;
  candidates: FileCandidate[];
  view: WebContentsView;
  selected?: FileCandidate;
  process?: ReturnType<typeof openFileEditor>;
  size?: { cols: number; rows: number };
  starting: boolean;
  closing: boolean;
  error?: string;
};

export function fileEditor(home: string, host: Host) {
  let current: Entry | null = null;
  let resolving = false;

  function sender(contents: WebContents): Entry | null {
    return current?.view.webContents === contents ? current : null;
  }

  function send(entry: Entry) {
    if (current !== entry || entry.view.webContents.isDestroyed()) return;
    entry.view.webContents.send("file-editor:state", {
      candidates: entry.candidates, selected: entry.selected?.path,
      running: !!entry.process, error: entry.error,
    });
  }

  function finish(entry: Entry) {
    if (current !== entry) return;
    current = null;
    host.window()?.contentView.removeChildView(entry.view);
    if (!entry.view.webContents.isDestroyed()) entry.view.webContents.close();
    host.layout();
    host.restore(entry.document);
  }

  async function start(entry: Entry, index: unknown) {
    if (current !== entry || entry.starting || entry.process || !entry.size || !Number.isInteger(index)) return;
    const candidate = entry.candidates[index as number];
    if (!candidate) return;
    entry.selected = candidate;
    entry.starting = true;
    try {
      const problem = await textFileProblem(candidate.path);
      if (current !== entry) return;
      if (problem) { entry.error = problem; send(entry); return; }
      let cwd = entry.document.cwd ?? dirname(candidate.path);
      try { if (!statSync(cwd).isDirectory()) cwd = dirname(candidate.path); }
      catch { cwd = dirname(candidate.path); }
      const process = openFileEditor({ ...entry.reference, path: candidate.path }, cwd, entry.size.cols, entry.size.rows, home);
      entry.process = process;
      entry.error = undefined;
      process.terminal.onData(data => {
        if (current === entry && !entry.view.webContents.isDestroyed()) entry.view.webContents.send("file-editor:data", data);
      });
      process.terminal.onExit(({ exitCode }) => {
        if (current !== entry) return;
        entry.process = undefined;
        if (exitCode === 0) finish(entry);
        else {
          entry.error = `Neovim exited (${exitCode}). Your Relay document is unchanged. Use Back to return.`;
          send(entry);
        }
      });
      send(entry);
    } catch (error) {
      entry.error = `Could not start Neovim. Check that nvim is on the PATH of passe. ${String(error)}`;
      send(entry);
    } finally { entry.starting = false; }
  }

  async function back() {
    const entry = current;
    if (!entry || entry.closing || entry.starting) return;
    if (!entry.process) return finish(entry);
    entry.closing = true;
    try { await entry.process.requestClose(); }
    catch {
      if (current === entry && entry.process) {
        entry.error = "Could not ask Neovim to close. Use :q inside Neovim; your buffers are still open.";
        send(entry);
      }
    } finally { entry.closing = false; }
  }

  ipcMain.handle("document:open-file", async (event, value: unknown) => {
    const reference = fileReference(value);
    const document = host.document(event.sender);
    if (!reference || !document || event.senderFrame !== event.sender.mainFrame) return { ok: false, why: "No current document or valid file reference." };
    if (current || resolving) return { ok: false, why: "Return from the open file first." };
    resolving = true;
    try {
      const candidates = await resolveFiles(reference, document);
      if (!host.valid(document) || !host.window()) return { ok: false, why: "The document changed while resolving the file." };
      if (!candidates.length) return { ok: false, why: `File not found: ${reference.path}. Checked the worktree and document folder.` };
      const view = new WebContentsView({ webPreferences: {
        preload: join(home, "file-editor-preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true,
      } });
      const entry: Entry = { document, reference, candidates, view, starting: false, closing: false };
      current = entry;
      view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      view.webContents.on("will-navigate", event => event.preventDefault());
      view.webContents.on("render-process-gone", () => {
        if (current === entry) void view.webContents.loadFile(join(home, "file-editor.html"));
      });
      host.keys(view);
      host.window()!.contentView.addChildView(view);
      host.layout();
      void view.webContents.loadFile(join(home, "file-editor.html"));
      view.webContents.focus();
      return { ok: true };
    } catch (error) { return { ok: false, why: String(error) }; }
    finally { resolving = false; }
  });
  ipcMain.on("file-editor:ready", (event, size: unknown) => {
    const entry = sender(event.sender);
    const fit = dimensions(size);
    if (!entry || !fit) return;
    entry.size = fit;
    send(entry);
    if (entry.process) {
      entry.process.terminal.resize(fit.cols, Math.max(1, fit.rows - 1));
      entry.process.terminal.resize(fit.cols, fit.rows);
    } else if (entry.candidates.length === 1 && !entry.selected) void start(entry, 0);
  });
  ipcMain.on("file-editor:choose", (event, index: unknown) => {
    const entry = sender(event.sender);
    if (entry) void start(entry, index);
  });
  ipcMain.on("file-editor:input", (event, data: unknown) => {
    if (typeof data === "string" && data.length <= 1 << 20) sender(event.sender)?.process?.terminal.write(data);
  });
  ipcMain.on("file-editor:size", (event, size: unknown) => {
    const entry = sender(event.sender);
    const fit = dimensions(size);
    if (!entry || !fit) return;
    entry.size = fit;
    entry.process?.terminal.resize(fit.cols, fit.rows);
  });
  ipcMain.on("file-editor:back", event => { if (sender(event.sender)) void back(); });
  ipcMain.on("file-editor:reveal", (event, index: unknown) => {
    const entry = sender(event.sender);
    if (!entry) return;
    const candidate = Number.isInteger(index) ? entry.candidates[index as number] : entry.selected;
    if (candidate) shell.showItemInFolder(candidate.path);
  });

  return {
    active: () => resolving || current !== null,
    view: () => current?.view ?? null,
    owns: (view: WebContentsView) => current?.view === view,
    back,
    focus(): boolean {
      if (!current || !current.view.getVisible()) return false;
      current.view.webContents.focus();
      return true;
    },
    sync(bounds: { x: number; y: number; width: number; height: number }, covered: boolean) {
      if (!current) return;
      current.view.setVisible(!covered);
      current.view.setBounds(bounds);
    },
    dispose() {
      const entry = current;
      if (!entry) return;
      const terminal = entry.process?.terminal;
      if (terminal) {
        const force = setTimeout(() => { try { terminal.kill("SIGKILL"); } catch {} }, 1000);
        force.unref();
        terminal.onExit(() => clearTimeout(force));
        try { terminal.kill(); } catch { clearTimeout(force); }
      }
      finish(entry);
    },
  };
}
