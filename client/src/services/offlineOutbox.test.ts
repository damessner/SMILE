import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { offlineOutbox } from './offlineOutbox';
import { SESSION_EXPIRED_EVENT } from './networkErrors';

function setNavigatorOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', {
    value,
    configurable: true,
    writable: true,
  });
}

describe('offlineOutbox', () => {
  beforeEach(() => {
    setNavigatorOnline(true);
    offlineOutbox.clear();
  });

  afterEach(() => {
    offlineOutbox.clear();
    setNavigatorOnline(true);
  });

  it('replays queued card, note, and rating mutations strictly in FIFO order', async () => {
    const order: string[] = [];

    offlineOutbox.enqueue({
      kind: 'card',
      label: 'Grüne Karte für Lukas Berger',
      classId: 3,
      path: '/cards',
      execute: async () => {
        order.push('first-card');
        return { id: 'c1' };
      },
      onSuccess: () => {
        order.push('first-card-onSuccess');
      },
    });
    offlineOutbox.enqueue({
      kind: 'note',
      label: 'Notiz für Sophie Gruber',
      classId: 3,
      path: '/cards/c1/note',
      execute: async () => {
        order.push('second-note');
      },
    });
    offlineOutbox.enqueue({
      kind: 'rating',
      label: 'Bewertung (M)',
      classId: 3,
      path: '/evaluations/batch-items',
      execute: async () => {
        order.push('third-rating');
      },
    });

    expect(offlineOutbox.getPendingCount()).toBe(3);

    const result = await offlineOutbox.flush();
    expect(result).toEqual({
      sentCount: 3,
      remainingCount: 0,
      lockedClassIds: [],
      failed: [],
    });
    expect(order).toEqual([
      'first-card',
      'first-card-onSuccess',
      'second-note',
      'third-rating',
    ]);
    expect(offlineOutbox.getPendingCount()).toBe(0);
  });

  it('clears the in-memory outbox immediately when SESSION_EXPIRED_EVENT fires', () => {
    offlineOutbox.enqueue({
      kind: 'card',
      label: 'Gelbe Karte',
      classId: 1,
      path: '/cards',
      execute: vi.fn(),
    });
    expect(offlineOutbox.getPendingCount()).toBe(1);

    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));

    expect(offlineOutbox.getPendingCount()).toBe(0);
  });

  it('refuses to queue authentication or destructive restore endpoints', () => {
    for (const path of ['/auth/login', '/auth/logout', '/auth/password', '/backup/restore']) {
      expect(() =>
        offlineOutbox.enqueue({
          kind: 'note',
          label: 'Verboten',
          path,
          execute: vi.fn(),
        }),
      ).toThrow(/nicht in die Offline-Warteschlange/);
    }
    expect(offlineOutbox.getPendingCount()).toBe(0);
  });

  it('stops replaying rating mutations for a class locked by conference and reports the classId', async () => {
    const executed: string[] = [];

    offlineOutbox.enqueue({
      kind: 'rating',
      label: 'Bewertung 1 (Klasse 10)',
      classId: 10,
      path: '/evaluations/batch-items',
      execute: async () => {
        executed.push('rating-1');
      },
    });
    offlineOutbox.enqueue({
      kind: 'rating',
      label: 'Bewertung 2 (Klasse 10)',
      classId: 10,
      path: '/evaluations/batch-items',
      execute: async () => {
        executed.push('rating-2');
      },
    });
    offlineOutbox.enqueue({
      kind: 'card',
      label: 'Grüne Karte (Klasse 10)',
      classId: 10,
      path: '/cards',
      execute: async () => {
        executed.push('card-1');
      },
    });

    const result = await offlineOutbox.flush({
      isClassLocked: (cid) => cid === 10,
    });

    expect(executed).toEqual(['card-1']);
    expect(result.sentCount).toBe(1);
    expect(result.lockedClassIds).toEqual([10]);
    expect(result.remainingCount).toBe(0);
  });

  it('drops remaining ratings for a class when the server rejects a replay with CLASS_CONFERENCE_LOCKED', async () => {
    const secondRating = vi.fn();

    offlineOutbox.enqueue({
      kind: 'rating',
      label: 'Bewertung 1',
      classId: 5,
      path: '/evaluations/batch-items',
      execute: async () => {
        throw Object.assign(new Error('Gesperrt'), {
          status: 423,
          code: 'CLASS_CONFERENCE_LOCKED',
        });
      },
    });
    offlineOutbox.enqueue({
      kind: 'rating',
      label: 'Bewertung 2',
      classId: 5,
      path: '/evaluations/batch-items',
      execute: secondRating,
    });

    const result = await offlineOutbox.flush();
    expect(secondRating).not.toHaveBeenCalled();
    expect(result.lockedClassIds).toEqual([5]);
    expect(result.remainingCount).toBe(0);
  });

  it('preserves FIFO order and keeps entries queued when a transient network error occurs mid-flush', async () => {
    const secondExecute = vi.fn();

    offlineOutbox.enqueue({
      kind: 'card',
      label: 'Karte 1',
      classId: 1,
      path: '/cards',
      execute: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    offlineOutbox.enqueue({
      kind: 'card',
      label: 'Karte 2',
      classId: 1,
      path: '/cards',
      execute: secondExecute,
    });

    const result = await offlineOutbox.flush();
    expect(secondExecute).not.toHaveBeenCalled();
    expect(result.sentCount).toBe(0);
    expect(result.remainingCount).toBe(2);
    expect(offlineOutbox.getPendingCount()).toBe(2);
  });
});
