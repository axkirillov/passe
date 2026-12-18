import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("passePage", {
  send: (channel: string, data?: unknown) => ipcRenderer.send("plugin-page:send", { channel, data }),
  invoke: async (channel: string, data?: unknown) => {
    const answer = await ipcRenderer.invoke("plugin-page:invoke", { channel, data });
    if (!answer?.ok) throw new Error(answer?.why ?? "passe did not answer.");
    return answer.value;
  },
  on: (channel: string, handler: (data: unknown) => void) => {
    ipcRenderer.on("plugin-page:message", (_event, message: { channel: string; data?: unknown }) => {
      if (message?.channel === channel) handler(message.data);
    });
  },
});
