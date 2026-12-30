import { Worker } from "node:worker_threads";

type Pending = { resolve(value: unknown): void; reject(error: Error): void };
type Generation = { worker: Worker; pending: Map<number, Pending> };

export function workerRequests<Replies, Request extends { kind: keyof Replies }>(file: string, closed: string, exited: (code: number) => string, create: (file: string) => Worker = path => new Worker(path)) {
  let current: Generation | undefined;
  const active = new Set<Generation>();
  let sequence = 0;
  let stopped = false;

  function discard(target: Generation, error: Error) {
    if (!active.delete(target)) return;
    if (current === target) current = undefined;
    for (const request of target.pending.values()) request.reject(error);
    target.pending.clear();
    void target.worker.terminate().catch(() => {});
  }

  function ready(): Generation {
    if (current) return current;
    const worker = create(file);
    const target: Generation = { worker, pending: new Map() };
    current = target;
    active.add(target);
    worker.on("message", (reply: { id: number; value?: unknown; error?: string }) => {
      const request = target.pending.get(reply.id);
      if (!request) return;
      target.pending.delete(reply.id);
      if (reply.error !== undefined) request.reject(new Error(reply.error));
      else request.resolve(reply.value);
      if (target.pending.size) return;
      if (target === current) worker.unref();
      else discard(target, new Error(closed));
    });
    worker.on("error", error => discard(target, error));
    worker.on("exit", code => discard(target, new Error(exited(code))));
    worker.unref();
    return target;
  }

  return {
    request<K extends keyof Replies>(request: Request & { kind: K }): Promise<Replies[K]> {
      if (stopped) return Promise.reject(new Error(closed));
      return new Promise((resolve, reject) => {
        const target = ready();
        const id = ++sequence;
        target.pending.set(id, { resolve: value => resolve(value as Replies[K]), reject });
        target.worker.ref();
        try { target.worker.postMessage({ id, request }); }
        catch (error) { discard(target, error instanceof Error ? error : new Error(String(error))); }
      });
    },
    renew() {
      const previous = current;
      current = undefined;
      if (previous && !previous.pending.size) discard(previous, new Error(closed));
    },
    stop() {
      stopped = true;
      for (const target of active) discard(target, new Error(closed));
    },
  };
}
