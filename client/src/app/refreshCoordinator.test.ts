import { describe, expect, it, vi } from 'vitest';
import { createRefreshCoordinator } from './refreshCoordinator';
import type { LiveSyncEvent } from '../hooks/useLiveSync';

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('RefreshCoordinator', () => {
  it('deduplicates concurrent in-flight fetches per resource key', async () => {
    const coordinator = createRefreshCoordinator();
    const d1 = deferred();
    const d2 = deferred();
    const fetcher1 = vi.fn(() => d1.promise);
    const fetcher2 = vi.fn(() => d2.promise);

    const p1 = coordinator.run('classCards:3', fetcher1);
    const p2 = coordinator.run('classCards:3', fetcher1);
    const pOther = coordinator.run('timeouts', fetcher2);

    expect(fetcher1).toHaveBeenCalledTimes(1);
    expect(fetcher2).toHaveBeenCalledTimes(1);
    expect(p1).toBe(p2);

    d1.resolve();
    d2.resolve();
    await Promise.all([p1, p2, pOther]);

    // After completion, a new call runs normally.
    await coordinator.run('classCards:3', fetcher1);
    expect(fetcher1).toHaveBeenCalledTimes(2);
  });

  it('preserves single-trailing-rerun semantics when multiple remote events arrive mid-flight', async () => {
    const coordinator = createRefreshCoordinator();
    const wave1 = deferred();
    const wave2 = deferred();
    let calls = 0;

    const fetcher = vi.fn(() => {
      calls += 1;
      return calls === 1 ? wave1.promise : wave2.promise;
    });

    const p1 = coordinator.run('classData:3', fetcher);
    // Multiple remote broadcasts arrive while wave 1 is still in flight.
    const trailing1 = coordinator.run('classData:3', fetcher, { rerunIfInFlight: true });
    const trailing2 = coordinator.run('classData:3', fetcher, { rerunIfInFlight: true });
    const trailing3 = coordinator.run('classData:3', fetcher, { rerunIfInFlight: true });

    expect(fetcher).toHaveBeenCalledTimes(1);

    wave1.resolve();
    await p1;

    // Exactly one trailing rerun starts after wave 1 finishes.
    expect(fetcher).toHaveBeenCalledTimes(2);
    wave2.resolve();
    await Promise.all([trailing1, trailing2, trailing3]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('suppresses matching local mutation echoes without swallowing remote colleague edits', () => {
    let clock = 10_000;
    const coordinator = createRefreshCoordinator(() => clock);

    const mutation = coordinator.beginLocalMutation(['CARD_ISSUED'], {
      pupilId: 7,
      classId: 3,
      teacherId: 10,
    });

    // Remote colleague (different teacher & pupil) arrives while local mutation is active -> NOT suppressed.
    const colleagueEvent: LiveSyncEvent = {
      type: 'CARD_ISSUED',
      card: { id: 'card-remote', pupilId: 8, classId: 3, teacherId: 99 },
    };
    expect(coordinator.consumeLocalEcho(colleagueEvent)).toBe(false);

    // Local mutation completes and records the created card ID.
    mutation.recordEntityId('card-local');
    mutation.finish();

    // Matching echo arrives shortly after -> suppressed once.
    clock += 200;
    const localEcho: LiveSyncEvent = {
      type: 'CARD_ISSUED',
      card: { id: 'card-local', pupilId: 7, classId: 3, teacherId: 10 },
    };
    expect(coordinator.consumeLocalEcho(localEcho)).toBe(true);

    // A subsequent event of the same type is NOT swallowed because the expected echo was consumed.
    const nextRemote: LiveSyncEvent = {
      type: 'CARD_ISSUED',
      card: { id: 'card-next', pupilId: 7, classId: 3, teacherId: 10 },
    };
    expect(coordinator.consumeLocalEcho(nextRemote)).toBe(false);
  });

  it('deduplicates dual-room WebSocket timeout broadcasts for the same incident', () => {
    let clock = 20_000;
    const coordinator = createRefreshCoordinator(() => clock);

    const timeoutEvent: LiveSyncEvent = {
      type: 'TIMEOUT_ISSUED',
      incident: { id: 'to-1', pupilId: 7, classId: 3 },
    };

    // First room (selectedClassId) passes through; second room (999) is deduplicated.
    expect(coordinator.isDuplicateBroadcast(timeoutEvent)).toBe(false);
    clock += 15;
    expect(coordinator.isDuplicateBroadcast(timeoutEvent)).toBe(true);

    // A different event type for the same incident (e.g. resolved) is NOT deduplicated.
    const resolvedEvent: LiveSyncEvent = {
      type: 'TIMEOUT_RESOLVED',
      incident: { id: 'to-1', pupilId: 7, classId: 3 },
    };
    expect(coordinator.isDuplicateBroadcast(resolvedEvent)).toBe(false);
    expect(coordinator.isDuplicateBroadcast(resolvedEvent)).toBe(true);

    // A different incident ID of the same type is NOT deduplicated.
    const otherTimeout: LiveSyncEvent = {
      type: 'TIMEOUT_ISSUED',
      incident: { id: 'to-2', pupilId: 8, classId: 3 },
    };
    expect(coordinator.isDuplicateBroadcast(otherTimeout)).toBe(false);
  });
});
