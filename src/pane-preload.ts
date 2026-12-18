import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("passe", {
  pane: {
    show(shown: boolean) {
      ipcRenderer.send("pane:show", shown === true);
    },
  },
});
