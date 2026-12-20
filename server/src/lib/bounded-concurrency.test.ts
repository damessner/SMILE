import { describe, expect, it, vi } from 'vitest';
import { runWithBoundedConcurrency } from './bounded-concurrency.js';

describe('runWithBoundedConcurrency', () => {
  it('returns immediately without invoking worker for empty input', async () => {
    const worker = vi.fn(async () => {});
    await runWithBoundedConcurrency([], 5, worker);
    expect(worker).not.toHaveBeenCalled();
  });

  it('processes all items while respecting the concurrency bound', async () => {
    const items = Array.from({ length: 20 }, (_, idx) => idx + 1);
    const processed: number[] = [];
    let inFlight = 0;
    let maxInFlight = 0;

    await runWithBoundedConcurrency(items, 3, async (item) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 2));
      processed.push(item);
      inFlight -= 1;
    });

    expect(processed.sort((a, b) => a - b)).toEqual(items);
    expect(maxInFlight).toBeGreaterThan(1);
    expect(maxInFlight).toBeLessThanOrEqual(3);
  });

  it('caps worker count at items.length when concurrency exceeds item count', async () => {
    const items = ['a', 'b'];
    const processed: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;

    await runWithBoundedConcurrency(items, 10, async (item) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 2));
      processed.push(item);
      inFlight -= 1;
    });

    expect(processed.sort()).toEqual(['a', 'b']);
    expect(maxInFlight).toBeLessThanOrEqual(2);
  });

  it('clamps non-positive or non-finite concurrency bounds to 1', async () => {
    for (const invalidConcurrency of [0, -5, Number.NaN]) {
      const items = [1, 2, 3];
      const order: number[] = [];
      let inFlight = 0;
      let maxInFlight = 0;

      await runWithBoundedConcurrency(items, invalidConcurrency, async (item) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 2));
        order.push(item);
        inFlight -= 1;
      });

      expect(order).toEqual([1, 2, 3]);
      expect(maxInFlight).toBe(1);
    }
  });

  it('rejects when a worker throws an unhandled error', async () => {
    const items = [1, 2, 3, 4];
    await expect(
      runWithBoundedConcurrency(items, 2, async (item) => {
        if (item === 2) {
          throw new Error('boom');
        }
      }),
    ).rejects.toThrow('boom');
  });

  it('continues processing remaining items when the worker isolates errors internally', async () => {
    const items = [1, 2, 3, 4, 5];
    const succeeded: number[] = [];

    await runWithBoundedConcurrency(items, 2, async (item) => {
      try {
        if (item === 2) {
          throw new Error('transient');
        }
        succeeded.push(item);
      } catch {
        // Caller-controlled best-effort isolation
      }
    });

    expect(succeeded.sort((a, b) => a - b)).toEqual([1, 3, 4, 5]);
  });
});
