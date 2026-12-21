import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("readerHost", {
  page: () => ipcRenderer.invoke("reader:page"),
  openFile: (reference: unknown) => ipcRenderer.invoke("document:open-file", reference),
  openUrl: (url: unknown) => ipcRenderer.send("reader:open-url", url),
});
