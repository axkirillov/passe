export function sharedRead<T>(read: () => Promise<T>): () => Promise<T> {
  let running: Promise<unknown> = Promise.resolve();
  let next: Promise<T> | undefined;
  return () => next ??= running.then(() => {
    next = undefined;
    const mine = read();
    running = mine.then(() => {}, () => {});
    return mine;
  });
}
