import { Worker } from "node:worker_threads";

export function workerRequests<Replies, Request extends { kind: keyof Replies }>(file: string, closed: string, exited: (code: number) => string, create: (file: string) => Worker = path => new Worker(path)) {
  let worker: Worker | undefined;
  let sequence = 0;
  let stopped = false;
  let retiring: Promise<void> | undefined;
  let retired: (() => void) | undefined;
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();

  function discard(target: Worker, error: Error) {
    if (worker !== target) return;
    worker = undefined;
    retiring = undefined;
    retired?.();
    retired = undefined;
    for (const request of pending.values()) request.reject(error);
    pending.clear();
    void target.terminate().catch(() => {});
  }

  function renewIdle() {
    if (retiring && worker && !pending.size) discard(worker, new Error(closed));
  }

  function ready(): Worker {
    if (worker) return worker;
    const target = create(file);
    worker = target;
    target.on("message", (reply: { id: number; value?: unknown; error?: string }) => {
      if (worker !== target) return;
      const request = pending.get(reply.id);
      if (!request) return;
      pending.delete(reply.id);
      if (reply.error !== undefined) request.reject(new Error(reply.error));
      else request.resolve(reply.value);
      if (!pending.size) target.unref();
      renewIdle();
    });
    target.on("error", error => discard(target, error));
    target.on("exit", code => discard(target, new Error(exited(code))));
    target.unref();
    return target;
  }

  return {
    async request<K extends keyof Replies>(request: Request & { kind: K }): Promise<Replies[K]> {
      while (retiring) await retiring;
      if (stopped) throw new Error(closed);
      return new Promise((resolve, reject) => {
        const target = ready();
        const id = ++sequence;
        pending.set(id, { resolve: value => resolve(value as Replies[K]), reject });
        target.ref();
        try { target.postMessage({ id, request }); }
        catch (error) { discard(target, error instanceof Error ? error : new Error(String(error))); }
      });
    },
    renew() {
      if (worker && !retiring) retiring = new Promise(resolve => { retired = resolve; });
      renewIdle();
    },
    stop() {
      stopped = true;
      if (worker) discard(worker, new Error(closed));
    },
  };
}
