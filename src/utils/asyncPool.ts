export async function runPool<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>,
) {
  if (!items.length) return;
  let nextIndex = 0;
  const poolSize = Math.max(1, Math.min(limit, items.length));

  await Promise.all(Array.from({ length: poolSize }, async () => {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex += 1;
      await worker(items[current], current);
    }
  }));
}
