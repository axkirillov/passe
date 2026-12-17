export function workSlice(
  pause: () => Promise<void>,
  beat?: () => void,
  budgetMs = 8,
  now = () => performance.now(),
): () => Promise<void> | undefined {
  let deadline = -Infinity;
  return () => now() < deadline ? undefined : yieldNow();

  async function yieldNow(): Promise<void> {
    beat?.();
    await pause();
    deadline = now() + budgetMs;
  }
}
