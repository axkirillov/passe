import { contextBridge, ipcRenderer } from "electron";
import type { WaitingCardApi } from "./plugin-api.ts";
import { errors } from "./errors-preload.ts";

const actions: WaitingCardApi = {
  onOpen(handler) {
    ipcRenderer.on("actions:open", (_event, card, step) => handler(card, step));
  },
  onReady(handler) {
    ipcRenderer.on("actions:ready", (_event, ready, how) => handler(ready, how));
  },
  run(sessionId, act, offer) {
    return ipcRenderer.invoke("actions:run", sessionId, act, offer);
  },
  decide(choices, until) {
    return ipcRenderer.invoke("actions:decide", choices, until);
  },
  wake(key) {
    return ipcRenderer.invoke("actions:wake", key);
  },
  snooze(key, at) {
    return ipcRenderer.invoke("actions:snooze", key, at);
  },
  park(key, agent, sessionId) {
    return ipcRenderer.invoke("scheduled:park", key, agent, sessionId);
  },
  close() {
    ipcRenderer.send("actions:close");
  },
};

contextBridge.exposeInMainWorld("passe", { actions, errors });
