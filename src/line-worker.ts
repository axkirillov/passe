import { parentPort } from "node:worker_threads";

import { workerLine, type LineScan } from "./line.ts";
import { configureModels, type Catalog } from "./models.ts";
import { readyWaiting } from "./waiting-load.ts";

const waitingReady = readyWaiting();

parentPort!.on("message", async ({ id, input, catalog }: { id: number; input: LineScan; catalog: Catalog | null }) => {
  let phase = "setup";
  try {
    await waitingReady;
    configureModels(catalog);
    const line = await workerLine(input, name => {
      phase = name;
      parentPort!.postMessage({ id, phase });
    });
    parentPort!.postMessage({ id, line });
  } catch (error) {
    parentPort!.postMessage({ id, error: `${phase}: ${error instanceof Error ? error.message : String(error)}` });
  }
});
