import { Worker } from "node:worker_threads";

import type { Ending } from "./expo.ts";

type Waiting = { resolve(): void; reject(error: Error): void };

export function expoEnder(file: string, create: (file: string) => Worker = (path) => new Worker(path)) {
  let worker: Worker | undefined;
  let sequence = 0;
  let outdated = false;
  const waiting = new Map<number, Waiting>();

  function lose(target: Worker, error: Error) {
    if (worker !== target) return;
    worker = undefined;
    outdated = false;
    for (const one of waiting.values()) one.reject(error);
    waiting.clear();
    void target.terminate().catch(() => {});
  }

  function renewIdle() {
    if (outdated && worker && waiting.size === 0) lose(worker, new Error("the expo worker was replaced"));
  }

  function ready(): Worker {
    if (worker) return worker;
    const target = create(file);
    worker = target;
    target.on("message", (reply: { id: number; error?: string }) => {
      if (worker !== target) return;
      const one = waiting.get(reply.id);
      if (!one) return;
      waiting.delete(reply.id);
      if (reply.error === undefined) one.resolve();
      else one.reject(new Error(reply.error));
      if (waiting.size === 0) target.unref();
      renewIdle();
    });
    target.on("error", (error) => lose(target, error));
    target.on("exit", (code) => lose(target, new Error(`the expo worker exited (${code})`)));
    target.unref();
    return target;
  }

  return {
    end(ending: Ending): Promise<void> {
      return new Promise((resolve, reject) => {
        let target: Worker;
        try { target = ready(); }
        catch (error) { reject(error instanceof Error ? error : new Error(String(error))); return; }
        const id = ++sequence;
        waiting.set(id, { resolve, reject });
        target.ref();
        try { target.postMessage({ id, ending: { cwd: ending.cwd, address: ending.address, dir: ending.dir } }); }
        catch (error) { lose(target, error instanceof Error ? error : new Error(String(error))); }
      });
    },
    renew(): void {
      outdated = worker !== undefined;
      renewIdle();
    },
    stop(): void {
      if (worker) lose(worker, new Error("the expo worker stopped"));
    },
  };
}
