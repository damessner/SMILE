/**
 * Run an async worker across `items` with at most `concurrency` workers in flight.
 *
 * Workers pull from a shared index until all items are processed. Errors thrown
 * by `worker` propagate out of `Promise.all`; callers that want best-effort
 * per-item isolation should handle errors inside their `worker` callback.
 */
export async function runWithBoundedConcurrency<T>(
  items: ReadonlyArray<T>,
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  const boundedConcurrency = Math.max(
    1,
    Number.isFinite(concurrency) ? Math.floor(concurrency) : 1,
  );
  const workerCount = Math.min(boundedConcurrency, items.length);
  let nextIndex = 0;
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const item = items[nextIndex];
        nextIndex += 1;
        if (item === undefined) continue;
        await worker(item);
      }
    }),
  );
}
