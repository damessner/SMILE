import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Track the ordering the helper asked for so the test can assert on the real
// SQL shape, not on the mocked return value.
const orderCalls: unknown[][] = [];
const roundMockState = vi.hoisted(() => ({
  activeRound: { id: 'round-current', isLocked: false } as { id: string; isLocked: boolean } | null,
  selectCount: 0,
  shouldThrow: false,
}));

vi.mock('drizzle-orm', () => {
  const desc = (column: unknown) => ({ __desc: true, column });
  return { desc, and: vi.fn(), eq: vi.fn() };
});

vi.mock('../db/schema.js', () => ({
  observationRounds: { createdAt: { name: 'created_at' }, id: { name: 'id' } },
}));

vi.mock('../db/index.js', () => {
  const query = {
    from: () => query,
    where: () => query,
    orderBy: (...args: unknown[]) => {
      orderCalls.push(args);
      return query;
    },
    limit: async () => {
      roundMockState.selectCount += 1;
      if (roundMockState.shouldThrow) {
        throw new Error('transient db failure');
      }
      return roundMockState.activeRound ? [roundMockState.activeRound] : [];
    },
  };
  return {
    db: { select: () => query },
    getPool: () => ({ query: vi.fn() }),
  };
});

describe('getLatestRound', () => {
  beforeEach(async () => {
    const { invalidateLatestRoundCache } = await import('./rounds.js');
    invalidateLatestRoundCache();
    orderCalls.length = 0;
    roundMockState.activeRound = { id: 'round-current', isLocked: false };
    roundMockState.selectCount = 0;
    roundMockState.shouldThrow = false;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('orders by creation date and breaks ties on id so the newest round is deterministic', async () => {
    const { getLatestRound } = await import('./rounds.js');

    const round = await getLatestRound();

    expect(round).toMatchObject({ id: 'round-current' });
    expect(orderCalls).toHaveLength(1);
    const [[createdAtArg, idArg]] = orderCalls;
    // Both sort directions are descending, and the id column must take part in
    // the ordering at all - a copy that only orders by created_at leaves the
    // result undefined for rows sharing a timestamp.
    expect(createdAtArg).toMatchObject({ __desc: true });
    expect(idArg).toMatchObject({ __desc: true });
  });

  it('caches the latest round for 15 seconds, refreshes after TTL, and clears on invalidation', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-12T08:00:00.000Z'));
    const { getLatestRound, invalidateLatestRoundCache } = await import('./rounds.js');

    const first = await getLatestRound();
    const second = await getLatestRound();
    expect(first).toMatchObject({ id: 'round-current' });
    expect(second).toEqual(first);
    expect(roundMockState.selectCount).toBe(1);

    // Change DB row; warm cache still serves old value until invalidated or expired.
    roundMockState.activeRound = { id: 'round-next', isLocked: false };
    expect(await getLatestRound()).toMatchObject({ id: 'round-current' });
    expect(roundMockState.selectCount).toBe(1);

    // Explicit invalidation clears stale entry immediately.
    invalidateLatestRoundCache();
    expect(await getLatestRound()).toMatchObject({ id: 'round-next' });
    expect(roundMockState.selectCount).toBe(2);

    // Advancing past the 15s TTL re-queries the database.
    roundMockState.activeRound = { id: 'round-third', isLocked: true };
    vi.advanceTimersByTime(15_001);
    expect(await getLatestRound()).toMatchObject({ id: 'round-third', isLocked: true });
    expect(roundMockState.selectCount).toBe(3);
  });

  it('does not cache transient database errors', async () => {
    const { getLatestRound } = await import('./rounds.js');

    roundMockState.shouldThrow = true;
    await expect(getLatestRound()).rejects.toThrow('transient db failure');
    expect(roundMockState.selectCount).toBe(1);

    roundMockState.shouldThrow = false;
    expect(await getLatestRound()).toMatchObject({ id: 'round-current' });
    expect(roundMockState.selectCount).toBe(2);
  });
});
