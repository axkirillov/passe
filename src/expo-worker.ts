import { parentPort } from "node:worker_threads";

import { finishExpo, type Ending } from "./expo.ts";

parentPort!.on("message", ({ id, ending }: { id: number; ending: Ending }) => {
  try {
    finishExpo(ending);
    parentPort!.postMessage({ id });
  } catch (error) {
    parentPort!.postMessage({ id, error: String(error) });
  }
});
