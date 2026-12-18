import { WebContentsView, ipcMain, type WebContents } from "electron";
import { homedir } from "node:os";
import { join } from "node:path";
import type { IPty } from "node-pty";

import { pageFile, pageHandlers, pageMessageOf, type PageMessage, type PluginPage, type PluginTerminal, type PluginTerminalOptions } from "./plugin-page.ts";
import { dimensions, openPty } from "./terminal-shell.ts";

type Host = {
  show(view: WebContentsView): void;
  hide(view: WebContentsView): void;
  keys(view: WebContentsView): void;
  background(): string;
};

type Surface = {
  view: WebContentsView;
  contents: WebContents;
  closed: boolean;
  answer?: ReturnType<typeof pageHandlers>["answer"];
  run?: { command: string; args: string[]; cwd: string; title: string; pty: IPty | null; exited: ((code: number) => void)[] };
  ended: () => void;
};

export function pluginSurfaces(home: string, host: Host) {
  const surfaces = new Map<WebContents, Surface>();
  function live(contents: WebContents): Surface | undefined {
    const surface = surfaces.get(contents);
    return surface && !surface.closed ? surface : undefined;
  }

  function close(surface: Surface) {
    if (surface.closed) return;
    surface.closed = true;
    surfaces.delete(surface.contents);
    const pty = surface.run?.pty;
    if (surface.run) surface.run.pty = null;
    if (pty) {
      const force = setTimeout(() => { try { pty.kill("SIGKILL"); } catch {} }, 1000);
      force.unref();
      pty.onExit(() => clearTimeout(force));
      try { pty.kill(); } catch { clearTimeout(force); }
    }
    host.hide(surface.view);
    const contents = surface.contents;
    setTimeout(() => {
      if (!contents.isDestroyed()) contents.close();
    }, 1000).unref();
    surface.ended();
  }

  function view(preload: string, ended: () => void): Surface {
    const created = new WebContentsView({
      webPreferences: { preload: join(home, preload), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    created.setBackgroundColor(host.background());
    const surface: Surface = { view: created, contents: created.webContents, closed: false, ended };
    surfaces.set(created.webContents, surface);
    created.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    created.webContents.on("will-navigate", (event) => event.preventDefault());
    created.webContents.on("render-process-gone", () => close(surface));
    created.webContents.on("did-fail-load", (_event, code, description) => {
      process.stderr.write(`passe: a plugin page would not load (${code} ${description})\n`);
      close(surface);
    });
    host.keys(created);
    return surface;
  }

  ipcMain.on("plugin-page:send", (event, value: unknown) => {
    const surface = live(event.sender);
    const message = pageMessageOf(value);
    if (surface?.answer && message) void surface.answer(message);
  });
  ipcMain.handle("plugin-page:invoke", async (event, value: unknown) => {
    const surface = live(event.sender);
    const message = pageMessageOf(value);
    if (!surface?.answer) return { ok: false, why: "This page is closed." };
    if (!message) return { ok: false, why: "A page message needs a channel of lowercase letters, digits, colons and hyphens." };
    return surface.answer(message);
  });

  ipcMain.on("terminal:ready", (event, size: unknown) => {
    const surface = live(event.sender);
    const run = surface?.run;
    const fit = dimensions(size);
    if (!surface || !run || !fit || run.pty) return;
    try {
      const pty = openPty(run.command, run.args, run.cwd, fit.cols, fit.rows, home);
      run.pty = pty;
      pty.onData((data) => {
        if (!surface.closed) surface.contents.send("terminal:data", data);
      });
      pty.onExit(({ exitCode }) => {
        run.pty = null;
        for (const exited of run.exited.splice(0)) {
          try { exited(exitCode); } catch {}
        }
        close(surface);
      });
      event.sender.send("terminal:title", run.title);
    } catch (error) {
      event.sender.send("terminal:error", String(error));
    }
  });
  ipcMain.on("terminal:input", (event, data: unknown) => {
    if (typeof data === "string" && data.length <= 1 << 20) live(event.sender)?.run?.pty?.write(data);
  });
  ipcMain.on("terminal:size", (event, size: unknown) => {
    const fit = dimensions(size);
    if (fit) live(event.sender)?.run?.pty?.resize(fit.cols, fit.rows);
  });
  ipcMain.on("terminal:close", (event) => {
    const surface = live(event.sender);
    if (surface?.run) close(surface);
  });

  return {
    page(dir: string, file: string): PluginPage {
      const full = pageFile(dir, file);
      if (!full) throw new Error(`${file} is not a file inside the plugin's folder.`);
      const handlers = pageHandlers();
      const surface = view("plugin-page-preload.cjs", () => handlers.closed());
      surface.answer = handlers.answer;
      const queued: PageMessage[] = [];
      let loaded = false;
      surface.contents.on("did-finish-load", () => {
        loaded = true;
        for (const message of queued.splice(0)) surface.contents.send("plugin-page:message", message);
      });
      void surface.contents.loadFile(full);
      host.show(surface.view);
      return {
        send(channel, data) {
          if (surface.closed) return;
          const message = pageMessageOf({ channel, data });
          if (!message) throw new Error(`${channel} is not a page channel: use lowercase letters, digits, colons and hyphens.`);
          if (loaded) surface.contents.send("plugin-page:message", message);
          else queued.push(message);
        },
        on: handlers.on,
        focus() {
          if (surface.closed) return;
          host.show(surface.view);
          surface.contents.focus();
        },
        close: () => close(surface),
        onClose: handlers.onClose,
      };
    },
    terminal(command: string, args: string[], options: PluginTerminalOptions = {}): PluginTerminal {
      if (typeof command !== "string" || !command.trim()) throw new Error("A terminal needs a command.");
      if (!Array.isArray(args) || args.some((arg) => typeof arg !== "string")) throw new Error("A terminal's arguments must be strings.");
      const surface = view("terminal-preload.cjs", () => {});
      surface.run = { command, args, cwd: options.cwd ?? homedir(), title: options.title ?? [command, ...args].join(" "), pty: null, exited: [] };
      const run = surface.run;
      void surface.contents.loadFile(join(home, "terminal.html"));
      host.show(surface.view);
      surface.contents.once("did-finish-load", () => {
        if (!surface.closed) surface.contents.focus();
      });
      return {
        onExit(handler) { run.exited.push(handler); },
        close: () => close(surface),
      };
    },
    owns(contents: WebContents): boolean {
      return !!live(contents);
    },
    dispose() {
      for (const surface of [...surfaces.values()]) close(surface);
    },
  };
}
