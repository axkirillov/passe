import { parentPort } from "node:worker_threads";
import { checkSnapshot, realCheckIo, type RecordCheck } from "./record-check.ts";

parentPort!.on("message", ({ id, request }: { id: number; request: RecordCheck }) => {
  try {
    checkSnapshot(request.snapshot, request.now, { ...realCheckIo, watchingSince: request.watchingSince });
    parentPort!.postMessage({ id, value: null });
  } catch (error) {
    parentPort!.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
});
