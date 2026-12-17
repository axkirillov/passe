import { parentPort } from "node:worker_threads";

import { readRoundInventory } from "./round-inventory.ts";

parentPort!.on("message", (id: number) => {
  try { parentPort!.postMessage({ id, inventory: readRoundInventory() }); }
  catch (error) { parentPort!.postMessage({ id, error: String(error) }); }
});
