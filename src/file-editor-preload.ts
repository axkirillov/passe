import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("fileEditorHost", {
  ready: (cols: number, rows: number) => ipcRenderer.send("file-editor:ready", { cols, rows }),
  input: (data: string) => ipcRenderer.send("file-editor:input", data),
  resize: (cols: number, rows: number) => ipcRenderer.send("file-editor:size", { cols, rows }),
  choose: (index: number) => ipcRenderer.send("file-editor:choose", index),
  reveal: (index?: number) => ipcRenderer.send("file-editor:reveal", index),
  back: () => ipcRenderer.send("file-editor:back"),
  onData: (fn: (data: string) => void) => ipcRenderer.on("file-editor:data", (_event, data) => fn(data)),
  onState: (fn: (state: unknown) => void) => ipcRenderer.on("file-editor:state", (_event, state) => fn(state)),
});
