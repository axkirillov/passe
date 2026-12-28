import { parentPort } from "node:worker_threads";

import { readyPlugins } from "./process-plugins.ts";
import { readRoundInventory } from "./round-inventory.ts";

const ready = readyPlugins();

parentPort!.on("message", async (id: number) => {
  try { await ready; parentPort!.postMessage({ id, inventory: await readRoundInventory() }); }
  catch (error) { parentPort!.postMessage({ id, error: String(error) }); }
});
