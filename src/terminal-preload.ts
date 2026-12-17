import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("terminalHost", {
  onScreen: (fn: (screen: unknown) => void) => ipcRenderer.on("terminal:screen", (_event, screen) => fn(screen)),
  ready: (cols: number, rows: number) => ipcRenderer.send("terminal:ready", { cols, rows }),
  input: (data: string) => ipcRenderer.send("terminal:input", data),
  resize: (cols: number, rows: number) => ipcRenderer.send("terminal:size", { cols, rows }),
  close: () => ipcRenderer.send("terminal:close"),
  take: (text: string) => ipcRenderer.send("terminal:take", text),
  onData: (fn: (data: string) => void) => ipcRenderer.on("terminal:data", (_event, data) => fn(data)),
  onExit: (fn: (code: number) => void) => ipcRenderer.on("terminal:exit", (_event, code) => fn(code)),
  onError: (fn: (error: string) => void) => ipcRenderer.on("terminal:error", (_event, error) => fn(error)),
  onTitle: (fn: (cwd: string) => void) => ipcRenderer.on("terminal:title", (_event, cwd) => fn(cwd)),
});
