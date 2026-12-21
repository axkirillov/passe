import { ipcRenderer } from "electron";

export const errors = {
  act(reports: import("./error-report.ts").ErrorReport | import("./error-report.ts").ErrorReport[]) {
    ipcRenderer.send("errors:act", reports);
  },
  action(): Promise<import("./plugins.ts").OfferedAction | undefined> {
    return ipcRenderer.invoke("errors:action");
  },
};
