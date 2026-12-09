import { describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import {
  acquireClassRoundLock,
  acquireClassRoundSharedLock,
  isClassRoundLocked,
} from './class-round-lock.js';

const pgDialect = new PgDialect();

describe('isClassRoundLocked OR truth table', () => {
  it('returns false when neither global round nor class is locked', () => {
    expect(isClassRoundLocked(false, false)).toBe(false);
  });

  it('returns true when class lock is true, even if global round is false', () => {
    expect(isClassRoundLocked(false, true)).toBe(true);
  });

  it('returns true when global round is locked, even if class lock is false', () => {
    expect(isClassRoundLocked(true, false)).toBe(true);
  });

  it('returns true when both global round and class are locked', () => {
    expect(isClassRoundLocked(true, true)).toBe(true);
  });
});

describe('class-round advisory lock helpers', () => {
  it('acquireClassRoundLock executes exclusive pg_advisory_xact_lock with roundId and classId', async () => {
    let executedQuery: SQL | undefined;
    const execute = vi.fn(async (query: SQL) => {
      executedQuery = query;
    });

    await acquireClassRoundLock({ execute }, 'round-1', 42);

    expect(execute).toHaveBeenCalledTimes(1);
    const compiled = pgDialect.sqlToQuery(executedQuery!);
    expect(compiled.sql).toBe('SELECT pg_advisory_xact_lock(hashtext($1), $2)');
    expect(compiled.params).toEqual(['round-1', 42]);
  });

  it('acquireClassRoundSharedLock executes shared pg_advisory_xact_lock_shared with roundId and classId', async () => {
    let executedQuery: SQL | undefined;
    const execute = vi.fn(async (query: SQL) => {
      executedQuery = query;
    });

    await acquireClassRoundSharedLock({ execute }, 'round-1', 42);

    expect(execute).toHaveBeenCalledTimes(1);
    const compiled = pgDialect.sqlToQuery(executedQuery!);
    expect(compiled.sql).toBe('SELECT pg_advisory_xact_lock_shared(hashtext($1), $2)');
    expect(compiled.params).toEqual(['round-1', 42]);
  });

  it('no-ops cleanly when unit-test transaction doubles omit execute', async () => {
    await expect(acquireClassRoundLock({} as never, 'round-1', 42)).resolves.toBeUndefined();
    await expect(acquireClassRoundSharedLock({} as never, 'round-1', 42)).resolves.toBeUndefined();
  });
});
