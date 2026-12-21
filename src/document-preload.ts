import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("passeCard", {
  open: (name: unknown) => ipcRenderer.invoke("card:open", name),
});

contextBridge.exposeInMainWorld("relayBridge", {
  openFile: (reference: unknown) => ipcRenderer.invoke("document:open-file", reference),
  onTerminalOutput(fn: (text: string) => void) {
    ipcRenderer.on("document:terminal-output", (_event, text: unknown) => {
      if (typeof text === "string") fn(text);
    });
  },
});

const slowMs = 200;
const inputs = new Set(["keydown", "pointerdown", "mousedown", "click"]);

function report(list: PerformanceObserverEntryList, wanted: (name: string) => boolean): void {
  for (const entry of list.getEntries()) if (wanted(entry.name)) ipcRenderer.send("document:slow-input", entry.name, entry.duration);
}

try {
  new PerformanceObserver(list => report(list, name => inputs.has(name))).observe({ type: "event", durationThreshold: slowMs } as PerformanceObserverInit);
  new PerformanceObserver(list => report(list, () => true)).observe({ type: "longtask" });
} catch {}
