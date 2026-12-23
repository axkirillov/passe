import { BrowserWindow } from "electron";
import { join } from "node:path";
import { attachHost, hostDetail, type HostEvent } from "./session-host.ts";
import { terminalKey } from "./terminal-keys.ts";
import { dimensions } from "./terminal-shell.ts";

export function hostWindows(home: string) {
  const focusWindow = new Map<string, () => void>();
  const windows = new Map<string, BrowserWindow>();
  function open(address: string) {
    const focus = focusWindow.get(address);
    if (focus) return focus();
    const window = new BrowserWindow({ width: 900, height: 600, title: address, webPreferences: {
      preload: join(home, "terminal-preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false,
    } });
    windows.set(address, window);
    const contents = window.webContents;
    let failed = false;
    focusWindow.set(address, () => {
      if (failed) {
        failed = false;
        contents.reload();
      }
      window.show();
      window.focus();
    });
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", event => event.preventDefault());
    contents.on("before-input-event", (event, input) => {
      if (terminalKey(input, true) !== "close") return;
      event.preventDefault();
      window.close();
    });
    let viewer: ReturnType<typeof attachHost> | undefined;
    let slow: NodeJS.Timeout | undefined;
    let fit: ReturnType<typeof dimensions>;
    contents.ipc.on("terminal:ready", (_event, size) => {
      if (viewer || failed) return;
      fit = dimensions(size);
      if (!fit) return;
      let ended = false;
      function disconnected(note: string) {
        clearTimeout(slow);
        viewer = undefined;
        if (contents.isDestroyed() || ended) return;
        failed = true;
        contents.send("terminal:error", `${note} Click the session row to reconnect.`);
      }
      function update(e: HostEvent) {
        if (contents.isDestroyed()) return;
        if (e.screen) contents.send("terminal:screen", e.screen);
        if (e.state) {
          ended = e.state.phase === "ended";
          contents.send("terminal:title", `${address} · ${hostDetail(e.state)}`);
        }
        if (e.type === "snapshot") {
          clearTimeout(slow);
          if (fit) viewer?.resize(fit.cols, fit.rows);
        }
      }
      slow = setTimeout(() => {
        if (!contents.isDestroyed()) contents.send("terminal:title", "Still waiting for the session host. Detaching will leave the session running.");
      }, 5_000);
      try { viewer = attachHost(address, update, disconnected); }
      catch (error) { disconnected((error as Error).message); }
    });
    contents.ipc.on("terminal:input", (_event, data) => {
      if (typeof data === "string" && Buffer.byteLength(data) < 128 * 1024) viewer?.input(data);
    });
    contents.ipc.on("terminal:size", (_event, size) => {
      const next = dimensions(size);
      if (!next) return;
      fit = next;
      viewer?.resize(next.cols, next.rows);
    });
    contents.ipc.on("terminal:close", () => window.close());
    contents.on("render-process-gone", () => window.destroy());
    window.on("closed", () => { clearTimeout(slow); viewer?.close(); focusWindow.delete(address); windows.delete(address); });
    void window.loadFile(join(home, "host-terminal.html"));
  }
  function follow(from: string, to: string) {
    const left = windows.get(from);
    if (!left) return;
    const bounds = left.getBounds();
    open(to);
    windows.get(to)?.setBounds(bounds);
    left.close();
  }
  return Object.assign(open, { follow });
}
