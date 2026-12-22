import { Worker } from "node:worker_threads";

import type { Line, LineScan } from "./line.ts";
import { catalog } from "./models.ts";

type Reply = { id: number; phase?: string; line?: Line; error?: string };
type Pending = { id: number; phase: string; deadline: NodeJS.Timeout; resolve(line: Line): void; reject(error: Error): void };
const scanTimeoutMs = 15_000;

export function lineReader(file: string, create: (file: string) => Worker = (path) => new Worker(path)) {
  let worker: Worker | undefined;
  let sequence = 0;
  let stopped = false;
  let outdated = false;
  let previous: Promise<unknown> = Promise.resolve();
  let pending: Pending | undefined;

  function discard(target: Worker, error: Error) {
    if (worker !== target) return;
    worker = undefined;
    outdated = false;
    if (pending) {
      clearTimeout(pending.deadline);
      pending.reject(error);
      pending = undefined;
    }
    void target.terminate().catch(() => {});
  }

  function renewIdle() {
    if (outdated && worker && !pending) discard(worker, new Error("line worker replaced"));
  }

  function ready(): Worker {
    if (worker) return worker;
    const target = create(file);
    worker = target;
    target.on("message", (reply: Reply) => {
      if (worker !== target || !pending || pending.id !== reply.id) return;
      if (reply.phase) {
        pending.phase = reply.phase;
        return;
      }
      const request = pending;
      pending = undefined;
      clearTimeout(request.deadline);
      target.unref();
      if (reply.line) request.resolve(reply.line);
      else request.reject(new Error(reply.error ?? "line worker returned no line"));
      renewIdle();
    });
    target.on("error", (error) => discard(target, error));
    target.on("exit", (code) => discard(target, new Error(`line worker exited (${code})`)));
    target.unref();
    return target;
  }

  function send(input: LineScan): Promise<Line> {
    return new Promise((resolve, reject) => {
      const target = ready();
      const id = ++sequence;
      const deadline = setTimeout(() => {
        if (pending?.id === id) discard(target, new Error("line worker timed out"));
      }, scanTimeoutMs);
      pending = { id, phase: "worker startup", deadline, resolve, reject };
      target.ref();
      try { target.postMessage({ id, input, catalog: catalog() }); }
      catch (error) { discard(target, error instanceof Error ? error : new Error(String(error))); }
    });
  }

  return {
    phase: () => pending?.phase,
    scan(input: LineScan, signal?: AbortSignal): Promise<Line> {
      if (stopped) return Promise.reject(new Error("line reader stopped"));
      const sent = previous.then(() => {
        if (stopped) throw new Error("line reader stopped");
        if (signal?.aborted) throw new Error("line scan aborted");
        return send(input);
      });
      previous = sent.catch(() => {});
      if (!signal) return sent;
      return new Promise((resolve, reject) => {
        const abort = () => reject(new Error("line scan aborted"));
        signal.addEventListener("abort", abort, { once: true });
        sent.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
      });
    },
    renew(): void {
      outdated = worker !== undefined;
      renewIdle();
    },
    stop(): void {
      stopped = true;
      if (worker) discard(worker, new Error("line reader stopped"));
    },
  };
}
