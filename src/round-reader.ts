import { Worker } from "node:worker_threads";

import type { RoundInventory } from "./round-inventory.ts";

type Pending = {
  resolve(inventory: RoundInventory): void;
  reject(error: Error): void;
  detach(): void;
};

export function roundReader(file: string, create: (file: string) => Worker = (path) => new Worker(path)) {
  let worker: Worker | undefined;
  let sequence = 0;
  let stopped = false;
  let outdated = false;
  const pending = new Map<number, Pending>();

  function discard(target: Worker, error: Error) {
    if (worker !== target) return;
    worker = undefined;
    outdated = false;
    for (const request of pending.values()) {
      request.detach();
      request.reject(error);
    }
    pending.clear();
    void target.terminate().catch(() => {});
  }

  function renewIdle() {
    if (outdated && worker && pending.size === 0) discard(worker, new Error("round inventory worker replaced"));
  }

  function ready(): Worker {
    if (worker) return worker;
    const target = create(file);
    worker = target;
    target.on("message", (reply: { id: number; inventory?: RoundInventory; error?: string }) => {
      if (worker !== target) return;
      const request = pending.get(reply.id);
      if (!request) return;
      pending.delete(reply.id);
      request.detach();
      if (reply.inventory) request.resolve(reply.inventory);
      else request.reject(new Error(reply.error ?? "round inventory worker returned no result"));
      if (pending.size === 0) target.unref();
      renewIdle();
    });
    target.on("error", (error) => discard(target, error));
    target.on("exit", (code) => discard(target, new Error(`round inventory worker exited (${code})`)));
    target.unref();
    return target;
  }

  return {
    busy: () => pending.size > 0,
    read(signal?: AbortSignal): Promise<RoundInventory> {
      if (stopped) return Promise.reject(new Error("round inventory reader stopped"));
      if (signal?.aborted) return Promise.reject(new Error("round inventory read aborted"));
      return new Promise((resolve, reject) => {
        const target = ready();
        const id = ++sequence;
        const abort = () => discard(target, new Error("round inventory read aborted"));
        pending.set(id, { resolve, reject, detach: () => signal?.removeEventListener("abort", abort) });
        signal?.addEventListener("abort", abort, { once: true });
        target.ref();
        try { target.postMessage(id); }
        catch (error) { discard(target, error instanceof Error ? error : new Error(String(error))); }
      });
    },
    renew(): void {
      outdated = worker !== undefined;
      renewIdle();
    },
    stop(): void {
      stopped = true;
      if (worker) discard(worker, new Error("round inventory reader stopped"));
    },
  };
}
