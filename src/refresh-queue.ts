export type RefreshQueue<T> = {
  read(signal: AbortSignal): Promise<T>;
  publish(reading: T, followUp: boolean): boolean;
  failed(error: unknown): void;
  timeoutMs?: number;
  timeoutDetail?(): string;
};

export function refreshQueue<T>(io: RefreshQueue<T>) {
  let revision = 0;
  let pending: Promise<boolean> | undefined;
  let controller: AbortController | undefined;
  let stopped = false;

  async function run(): Promise<boolean> {
    let publishedRevision: number | undefined;
    try {
      while (!stopped) {
        const mine = revision;
        controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        let published = false;
        try {
          const signal = controller.signal;
          const expired = new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => {
              const detail = io.timeoutDetail?.();
              controller?.abort();
              reject(new Error(detail ? `line read timed out: ${detail}` : "line read timed out"));
            }, io.timeoutMs ?? 6_500);
            timer.unref?.();
          });
          const reading = await Promise.race([io.read(signal), expired]);
          if (stopped) return false;
          if (mine !== revision) continue;
          const followUp = publishedRevision === mine;
          publishedRevision = mine;
          published = io.publish(reading, followUp) && mine === revision;
          if (published) return true;
        } catch (error) {
          if (stopped) return false;
          if (mine !== revision) continue;
          io.failed(error);
          if (mine !== revision) continue;
          return false;
        } finally {
          clearTimeout(timer);
          if (!published) controller?.abort();
          controller = undefined;
        }
      }
      return false;
    } finally {
      pending = undefined;
    }
  }

  return {
    request(changed = false): Promise<boolean> {
      if (stopped) return Promise.resolve(false);
      if (changed) revision++;
      pending ??= Promise.resolve().then(run);
      return pending;
    },
    stop(): void {
      stopped = true;
      revision++;
      controller?.abort();
    },
  };
}
