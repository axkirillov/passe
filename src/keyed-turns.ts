export function keyedTurns(size = 1) {
  const waiting = new Map<string, (() => void)[]>();
  const taken = new Map<string, number>();
  return async function take(key: string): Promise<() => void> {
    const busy = taken.get(key) ?? 0;
    if (busy < size) taken.set(key, busy + 1);
    else await new Promise<void>(resolve => waiting.set(key, [...waiting.get(key) ?? [], resolve]));
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const [next, ...later] = waiting.get(key) ?? [];
      if (later.length) waiting.set(key, later);
      else waiting.delete(key);
      if (next) return next();
      const left = taken.get(key)! - 1;
      if (left) taken.set(key, left);
      else taken.delete(key);
    };
  };
}
