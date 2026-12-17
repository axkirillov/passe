import { WebContentsView, ipcMain, type BaseWindow, type WebContents } from "electron";
import { join } from "node:path";
import type { IPty } from "node-pty";
import { dimensions, openShell } from "./terminal-shell.ts";

type Entry = { cwd: string; view: WebContentsView; contents: WebContents; shell: IPty | null; closed: boolean };
type Host = {
  window(): BaseWindow | null;
  cwd(): string | null;
  document(): WebContentsView | null;
  layout(): void;
  focusDocument(): void;
  keys(view: WebContentsView): void;
};

export function terminals(home: string, host: Host) {
  const entries = new Map<string, Entry>();
  let current: Entry | null = null;
  let focused = false;

  function sender(contents: WebContents): Entry | undefined {
    return [...entries.values()].find((entry) => entry.contents === contents && !entry.closed);
  }

  function close(entry: Entry) {
    entry.closed = true;
    entries.delete(entry.cwd);
    const shell = entry.shell;
    if (shell) {
      const force = setTimeout(() => { try { shell.kill("SIGKILL"); } catch {} }, 1000);
      force.unref();
      shell.onExit(() => clearTimeout(force));
      try { shell.kill(); } catch { clearTimeout(force); }
    }
    entry.shell = null;
    host.window()?.contentView.removeChildView(entry.view);
    if (!entry.contents.isDestroyed()) entry.contents.close();
    if (current === entry) {
      current = null;
      focused = false;
      host.layout();
      host.focusDocument();
    }
  }

  ipcMain.on("terminal:ready", (event, size: unknown) => {
    const entry = sender(event.sender);
    const fit = dimensions(size);
    if (!entry || !fit || entry.shell) return;
    try {
      const shell = openShell(entry.cwd, fit.cols, fit.rows, home);
      entry.shell = shell;
      shell.onData((data) => {
        if (!entry.closed) entry.contents.send("terminal:data", data);
      });
      shell.onExit(({ exitCode }) => {
        entry.shell = null;
        if (!entry.closed) entry.contents.send("terminal:exit", exitCode);
      });
      event.sender.send("terminal:title", entry.cwd);
    } catch (error) {
      event.sender.send("terminal:error", String(error));
    }
  });
  ipcMain.on("terminal:input", (event, data: unknown) => {
    if (typeof data === "string" && data.length <= 1 << 20) sender(event.sender)?.shell?.write(data);
  });
  ipcMain.on("terminal:size", (event, size: unknown) => {
    const fit = dimensions(size);
    if (fit) sender(event.sender)?.shell?.resize(fit.cols, fit.rows);
  });
  ipcMain.on("terminal:close", (event) => {
    const entry = sender(event.sender);
    if (entry) close(entry);
  });
  ipcMain.on("terminal:take", (event, text: unknown) => {
    const entry = sender(event.sender);
    if (!entry || current !== entry || typeof text !== "string" || text.length > 1 << 20) return;
    const doc = host.document();
    if (!doc?.webContents || doc.webContents.isDestroyed()) return;
    doc.webContents.send("document:terminal-output", text);
    focused = false;
    host.focusDocument();
  });

  return {
    sync(bounds: { x: number; y: number; width: number; height: number }, covered: boolean): number {
      const next = entries.get(host.cwd() ?? "") ?? null;
      if (next !== current) focused = false;
      current = next;
      for (const entry of entries.values()) entry.view.setVisible(entry === current && !covered);
      if (!current || covered) return 0;
      const height = Math.min(360, Math.floor(bounds.height * 0.45));
      current.view.setBounds({ ...bounds, y: bounds.y + bounds.height - height, height });
      return height;
    },
    swap(from: WebContentsView) {
      const cwd = host.cwd();
      const win = host.window();
      if (!cwd || !win) return;
      let entry = entries.get(cwd);
      if (!entry) {
        const view = new WebContentsView({ webPreferences: {
          preload: join(home, "terminal-preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true,
        } });
        entry = { cwd, view, contents: view.webContents, shell: null, closed: false };
        entries.set(cwd, entry);
        const created = entry;
        view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
        view.webContents.on("will-navigate", (event) => event.preventDefault());
        view.webContents.on("focus", () => { focused = true; });
        view.webContents.on("render-process-gone", () => close(created));
        host.keys(view);
        win.contentView.addChildView(view);
        current = entry;
        host.layout();
        void view.webContents.loadFile(join(home, "terminal.html"));
      } else if (entry.view === from) {
        focused = false;
        host.focusDocument();
        return;
      }
      current = entry;
      focused = true;
      host.layout();
      entry.contents.focus();
    },
    leave() { focused = false; },
    view(): WebContentsView | null { return current?.view ?? null; },
    held(): WebContentsView | null { return focused && current?.view.getVisible() ? current.view : null; },
    owns(view: WebContentsView) { return !!view.webContents && sender(view.webContents) !== undefined; },
    close(view: WebContentsView) {
      const entry = view.webContents && sender(view.webContents);
      if (entry) close(entry);
    },
    focus(): boolean {
      if (!focused || !current || !current.view.getVisible()) return false;
      current.contents.focus();
      return true;
    },
    dispose() {
      for (const entry of [...entries.values()]) close(entry);
    },
  };
}
