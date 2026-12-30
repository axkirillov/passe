import type { PastRequest } from "./plugin-api.ts";
import { parentPort } from "node:worker_threads";
import { logList, logTexts } from "./log-browser.ts";
import { history, historySliced } from "./request-history.ts";
import { requestText, taskHistory } from "./task-history.ts";
import type { TaskRead } from "./task-reader.ts";
import { currentPrices, taskUsage } from "./task-usage.ts";
import { taskTokens, tokenCounter } from "./token-count.ts";
import { readyPlugins } from "./process-plugins.ts";

const pluginsReady = readyPlugins();

const counter = tokenCounter();

const signal = new AbortController().signal;
const pause = () => new Promise<void>(resolve => setImmediate(resolve));
let warming: Promise<void> | undefined;
let serving = 0;
let waitingForIdle: (() => void)[] = [];

async function yieldToReads(): Promise<void> {
  await pause();
  while (serving > 0) await new Promise<void>(resolve => waitingForIdle.push(resolve));
}

function servedFirst(kind: TaskRead["kind"]): boolean {
  return kind === "list" || kind === "texts";
}

function warmRequests(): void {
  warming ??= historySliced(yieldToReads).then(() => undefined, () => undefined);
}

async function rounds(): Promise<PastRequest[]> {
  await warming;
  return history(undefined, true);
}

parentPort!.on("message", async ({ id, request }: { id: number; request: TaskRead }) => {
  if (servedFirst(request.kind)) serving++;
  try {
    await pluginsReady;
    let value: unknown;
    switch (request.kind) {
      case "list": {
        const warnings: string[] = [];
        const books = await logList(request.owners, signal, request.only, warnings);
        value = { books, warnings };
        break;
      }
      case "texts": value = await logTexts(request.ids, signal); break;
      case "requests": value = await requestText(request.ids, await rounds(), pause); break;
      case "detail": {
        const history = taskHistory(request.task, request.sessions);
        history.tokens = taskTokens(history.sessions, (await currentPrices()).prices, counter);
        counter.save();
        value = history;
        break;
      }
      case "usage": value = await taskUsage(counter, yieldToReads); break;
      case "warm": value = null; break;
    }
    parentPort!.postMessage({ id, value });
    if (request.kind === "list" || request.kind === "warm") warmRequests();
  } catch (error) {
    parentPort!.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  } finally {
    if (servedFirst(request.kind) && --serving === 0) {
      const waiting = waitingForIdle;
      waitingForIdle = [];
      for (const resume of waiting) resume();
    }
  }
});
