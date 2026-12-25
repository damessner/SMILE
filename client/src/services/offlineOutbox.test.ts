import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OfflineOutboxService,
  OUTBOX_REPLAYED_EVENT,
  offlineOutbox,
  type OutboxMutationKind,
  type OutboxReplayedEventDetail,
} from './offlineOutbox';
import { SESSION_EXPIRED_EVENT } from './networkErrors';

const apiJsonMock = vi.hoisted(() => vi.fn());

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api')>();
  return {
    ...actual,
    apiJson: apiJsonMock,
  };
});

function setNavigatorOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', {
    value,
    configurable: true,
    writable: true,
  });
}

describe('offlineOutbox', () => {
  beforeEach(async () => {
    setNavigatorOnline(true);
    apiJsonMock.mockReset();
    apiJsonMock.mockResolvedValue({ ok: true });
    localStorage.clear();
    offlineOutbox.clear();
    await offlineOutbox.waitForPersistence();
    await offlineOutbox.activateUser('teacher-1');
  });

  afterEach(async () => {
    offlineOutbox.clear();
    await offlineOutbox.waitForPersistence();
    localStorage.clear();
    setNavigatorOnline(true);
  });

  it('persists all six classroom actions across a simulated page reload and replays them in FIFO order with Idempotency-Key', async () => {
    setNavigatorOnline(false);

    const e1 = offlineOutbox.enqueue({
      kind: 'card',
      label: 'Grüne Karte für Lukas Berger',
      pupilName: 'Lukas Berger',
      className: '3a',
      detail: 'Hilfsbereit',
      classId: 3,
      path: '/cards',
      payload: { pupilId: 1, classId: 3, cardType: 'green', note: 'Hilfsbereit' },
    });
    const e2 = offlineOutbox.enqueue({
      kind: 'red_card',
      label: 'Rote Karte für Mia Huber',
      pupilName: 'Mia Huber',
      className: '3a',
      detail: 'Störung im Unterricht',
      classId: 3,
      path: '/cards',
      payload: { pupilId: 2, classId: 3, cardType: 'red', note: 'Störung im Unterricht' },
    });
    const e3 = offlineOutbox.enqueue({
      kind: 'timeout',
      label: 'Time-Out für Jonas Mayr',
      pupilName: 'Jonas Mayr',
      className: '3a',
      detail: 'Arbeitsblatt S. 42',
      classId: 3,
      path: '/timeouts',
      payload: { pupilId: 3, classId: 3, kind: 'timeout', taskAssignment: 'Arbeitsblatt S. 42' },
    });
    const e4 = offlineOutbox.enqueue({
      kind: 'cooldown',
      label: 'Cool-Down für Sofia Gruber',
      pupilName: 'Sofia Gruber',
      className: '3a',
      detail: 'Kurze Auszeit',
      classId: 3,
      path: '/timeouts',
      payload: { pupilId: 4, classId: 3, kind: 'cooldown', taskAssignment: 'Kurze Auszeit' },
    });
    const e5 = offlineOutbox.enqueue({
      kind: 'timeout_resolve',
      label: 'Time-Out für Jonas Mayr beenden',
      pupilName: 'Jonas Mayr',
      className: '3a',
      classId: 3,
      path: '/timeouts/to-1/resolve',
      payload: { timeoutId: 'to-1', resolutionNote: 'Erledigt' },
    });
    const e6 = offlineOutbox.enqueue({
      kind: 'card_revoke',
      label: 'Karte zurückziehen',
      className: '3a',
      classId: 3,
      path: '/cards/card-1/revoke',
      payload: { cardId: 'card-1' },
    });

    await offlineOutbox.waitForPersistence();

    // Simulate a full browser reload by creating a fresh service instance.
    const reloaded = new OfflineOutboxService();
    try {
      await reloaded.activateUser('teacher-1');
      expect(reloaded.getEntries().map((e) => e.id)).toEqual([
        e1.id,
        e2.id,
        e3.id,
        e4.id,
        e5.id,
        e6.id,
      ]);

      const replayedEvents: OutboxReplayedEventDetail[] = [];
      const onReplayed = (event: Event) => {
        replayedEvents.push((event as CustomEvent<OutboxReplayedEventDetail>).detail);
      };
      window.addEventListener(OUTBOX_REPLAYED_EVENT, onReplayed);

      setNavigatorOnline(true);
      const result = await reloaded.flush();
      await reloaded.waitForPersistence();
      window.removeEventListener(OUTBOX_REPLAYED_EVENT, onReplayed);

      expect(result).toEqual({
        sentCount: 6,
        remainingCount: 0,
        lockedClassIds: [],
        failed: [],
      });
      expect(apiJsonMock).toHaveBeenCalledTimes(6);
      expect(
        apiJsonMock.mock.calls.map((c) => [c[0], c[1]?.method, c[1]?.headers?.['Idempotency-Key']]),
      ).toEqual([
        ['/cards', 'POST', e1.id],
        ['/cards', 'POST', e2.id],
        ['/timeouts', 'POST', e3.id],
        ['/timeouts', 'POST', e4.id],
        ['/timeouts/to-1/resolve', 'POST', e5.id],
        ['/cards/card-1/revoke', 'POST', e6.id],
      ]);
      expect(replayedEvents).toHaveLength(6);
      expect(replayedEvents[0]?.affectedClassIds).toEqual([3]);
      expect(reloaded.getTotalCount()).toBe(0);
    } finally {
      reloaded.dispose();
    }
  });

  it('supports all 11 OutboxMutationKind command descriptors including bulk_card, note, card_note_edit, timeout_delete, and rating', async () => {
    const cases: Array<{
      kind: OutboxMutationKind;
      path: string;
      expectedMethod: string;
      payload: Record<string, unknown>;
    }> = [
      {
        kind: 'card',
        path: '/cards',
        expectedMethod: 'POST',
        payload: { pupilId: 1, classId: 1, cardType: 'green' },
      },
      {
        kind: 'red_card',
        path: '/cards',
        expectedMethod: 'POST',
        payload: { pupilId: 1, classId: 1, cardType: 'red', note: 'Grund' },
      },
      {
        kind: 'bulk_card',
        path: '/cards/bulk',
        expectedMethod: 'POST',
        payload: { items: [{ pupilId: 1, classId: 1 }], cardType: 'green' },
      },
      {
        kind: 'note',
        path: '/cards',
        expectedMethod: 'POST',
        payload: { pupilId: 1, classId: 1, cardType: 'green', note: 'Notiz' },
      },
      {
        kind: 'card_note_edit',
        path: '/cards/c1/note',
        expectedMethod: 'PUT',
        payload: { cardId: 'c1', note: 'Neu' },
      },
      {
        kind: 'card_revoke',
        path: '/cards/c1/revoke',
        expectedMethod: 'POST',
        payload: { cardId: 'c1' },
      },
      {
        kind: 'timeout',
        path: '/timeouts',
        expectedMethod: 'POST',
        payload: { pupilId: 1, classId: 1, kind: 'timeout', taskAssignment: 'Aufgabe' },
      },
      {
        kind: 'cooldown',
        path: '/timeouts',
        expectedMethod: 'POST',
        payload: { pupilId: 1, classId: 1, kind: 'cooldown' },
      },
      {
        kind: 'timeout_resolve',
        path: '/timeouts/t1/resolve',
        expectedMethod: 'POST',
        payload: { timeoutId: 't1', resolutionNote: 'Erledigt' },
      },
      {
        kind: 'timeout_delete',
        path: '/timeouts/t1',
        expectedMethod: 'DELETE',
        payload: { timeoutId: 't1' },
      },
      {
        kind: 'rating',
        path: '/evaluations/batch-items',
        expectedMethod: 'POST',
        payload: { pupilId: 1, classId: 1, subjectCode: 'M', items: [] },
      },
    ];

    for (const item of cases) {
      offlineOutbox.enqueue({
        kind: item.kind,
        label: item.kind,
        classId: 1,
        path: item.path,
        payload: item.payload,
      });
    }

    const result = await offlineOutbox.flush();
    expect(result.sentCount).toBe(11);
    expect(apiJsonMock).toHaveBeenCalledTimes(11);
    for (let i = 0; i < cases.length; i++) {
      expect(apiJsonMock.mock.calls[i]?.[0]).toBe(cases[i]!.path);
      expect(apiJsonMock.mock.calls[i]?.[1]?.method).toBe(cases[i]!.expectedMethod);
      expect(apiJsonMock.mock.calls[i]?.[1]?.headers?.['Idempotency-Key']).toBeTruthy();
    }
  });

  it('isolates entries per userId and purges persisted entries on user switch or SESSION_EXPIRED_EVENT', async () => {
    offlineOutbox.enqueue({
      kind: 'card',
      label: 'Gelbe Karte',
      classId: 1,
      path: '/cards',
      payload: { pupilId: 1, classId: 1, cardType: 'yellow' },
    });
    await offlineOutbox.waitForPersistence();
    expect(offlineOutbox.getTotalCount()).toBe(1);

    // Switching to another user on a shared iPad must not reveal teacher-1's entries.
    const otherSession = new OfflineOutboxService();
    try {
      await otherSession.activateUser('teacher-2');
      expect(otherSession.getTotalCount()).toBe(0);
    } finally {
      otherSession.dispose();
    }

    // Switching the active service to teacher-2 and back to teacher-1 confirms teacher-1's entries were purged.
    await offlineOutbox.activateUser('teacher-2');
    expect(offlineOutbox.getTotalCount()).toBe(0);
    await offlineOutbox.activateUser('teacher-1');
    expect(offlineOutbox.getTotalCount()).toBe(0);

    offlineOutbox.enqueue({
      kind: 'card',
      label: 'Grüne Karte',
      classId: 1,
      path: '/cards',
      payload: { pupilId: 1, classId: 1, cardType: 'green' },
    });
    await offlineOutbox.waitForPersistence();
    expect(offlineOutbox.getTotalCount()).toBe(1);

    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    await offlineOutbox.waitForPersistence();

    expect(offlineOutbox.getTotalCount()).toBe(0);
    expect(localStorage.getItem('smile:offline-outbox:v1')).toBeNull();
  });

  it('refuses to queue authentication or destructive restore endpoints', () => {
    for (const path of ['/auth/login', '/auth/logout', '/auth/password', '/backup/restore']) {
      expect(() =>
        offlineOutbox.enqueue({
          kind: 'note',
          label: 'Verboten',
          path,
          payload: {},
        }),
      ).toThrow(/nicht in die Offline-Warteschlange/);
    }
    expect(offlineOutbox.getPendingCount()).toBe(0);
  });

  it('moves permanent 400/403 server errors into a visible failed state with retry and discard controls', async () => {
    apiJsonMock
      .mockRejectedValueOnce(
        Object.assign(new Error('Keine Berechtigung für diese Klasse.'), { status: 403 }),
      )
      .mockResolvedValueOnce({ card: { id: 'ok-2' } })
      .mockResolvedValueOnce({ card: { id: 'ok-1-retry' } });

    const first = offlineOutbox.enqueue({
      kind: 'red_card',
      label: 'Rote Karte für Lukas Berger',
      classId: 3,
      path: '/cards',
      payload: { pupilId: 1, classId: 3, cardType: 'red', note: 'Störung' },
    });
    offlineOutbox.enqueue({
      kind: 'card',
      label: 'Grüne Karte für Sofia Gruber',
      classId: 3,
      path: '/cards',
      payload: { pupilId: 4, classId: 3, cardType: 'green' },
    });

    const result = await offlineOutbox.flush();
    expect(result.sentCount).toBe(1);
    expect(result.failed).toHaveLength(1);
    expect(offlineOutbox.getFailedCount()).toBe(1);
    expect(offlineOutbox.getPendingCount()).toBe(0);

    const failedEntry = offlineOutbox.getEntries()[0]!;
    expect(failedEntry.id).toBe(first.id);
    expect(failedEntry.status).toBe('failed');
    expect(failedEntry.retryCount).toBe(1);
    expect(failedEntry.lastError).toBe('Keine Berechtigung für diese Klasse.');

    // Retrying the failed entry uses the same Idempotency-Key and clears it on success.
    const retryResult = await offlineOutbox.retry(first.id);
    expect(retryResult.sentCount).toBe(1);
    expect(offlineOutbox.getTotalCount()).toBe(0);
    expect(apiJsonMock.mock.calls[2]?.[1]?.headers?.['Idempotency-Key']).toBe(first.id);
  });

  it('stops replaying rating mutations for a class locked by conference and reports the classId', async () => {
    offlineOutbox.enqueue({
      kind: 'rating',
      label: 'Bewertung 1 (Klasse 10)',
      classId: 10,
      path: '/evaluations/batch-items',
      payload: { pupilId: 1, classId: 10, subjectCode: 'M', items: [] },
    });
    offlineOutbox.enqueue({
      kind: 'rating',
      label: 'Bewertung 2 (Klasse 10)',
      classId: 10,
      path: '/evaluations/batch-items',
      payload: { pupilId: 2, classId: 10, subjectCode: 'M', items: [] },
    });
    offlineOutbox.enqueue({
      kind: 'card',
      label: 'Grüne Karte (Klasse 10)',
      classId: 10,
      path: '/cards',
      payload: { pupilId: 1, classId: 10, cardType: 'green' },
    });

    const result = await offlineOutbox.flush({
      isClassLocked: (cid) => cid === 10,
    });

    expect(apiJsonMock).toHaveBeenCalledTimes(1);
    expect(apiJsonMock.mock.calls[0]?.[0]).toBe('/cards');
    expect(result.sentCount).toBe(1);
    expect(result.lockedClassIds).toEqual([10]);
    expect(result.remainingCount).toBe(0);
  });

  it('drops remaining ratings for a class when the server rejects a replay with CLASS_CONFERENCE_LOCKED', async () => {
    apiJsonMock.mockRejectedValueOnce(
      Object.assign(new Error('Gesperrt'), {
        status: 423,
        code: 'CLASS_CONFERENCE_LOCKED',
      }),
    );

    offlineOutbox.enqueue({
      kind: 'rating',
      label: 'Bewertung 1',
      classId: 5,
      path: '/evaluations/batch-items',
      payload: { pupilId: 1, classId: 5, subjectCode: 'D', items: [] },
    });
    offlineOutbox.enqueue({
      kind: 'rating',
      label: 'Bewertung 2',
      classId: 5,
      path: '/evaluations/batch-items',
      payload: { pupilId: 2, classId: 5, subjectCode: 'D', items: [] },
    });

    const result = await offlineOutbox.flush();
    expect(apiJsonMock).toHaveBeenCalledTimes(1);
    expect(result.lockedClassIds).toEqual([5]);
    expect(result.remainingCount).toBe(0);
  });

  it('preserves FIFO order and keeps entries pending when a transient network error occurs mid-flush', async () => {
    apiJsonMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    offlineOutbox.enqueue({
      kind: 'card',
      label: 'Karte 1',
      classId: 1,
      path: '/cards',
      payload: { pupilId: 1, classId: 1, cardType: 'green' },
    });
    offlineOutbox.enqueue({
      kind: 'card',
      label: 'Karte 2',
      classId: 1,
      path: '/cards',
      payload: { pupilId: 2, classId: 1, cardType: 'green' },
    });

    const result = await offlineOutbox.flush();
    expect(apiJsonMock).toHaveBeenCalledTimes(1);
    expect(result.sentCount).toBe(0);
    expect(result.remainingCount).toBe(2);
    expect(offlineOutbox.getPendingCount()).toBe(2);
    expect(offlineOutbox.getFailedCount()).toBe(0);
  });

  it('soft-deletes a single entry, pauses flush for it, and restores it chronologically with status and lastError on undo', async () => {
    vi.useFakeTimers();
    try {
      setNavigatorOnline(false);
      const e1 = offlineOutbox.enqueue({
        kind: 'card',
        label: 'Karte 1',
        classId: 1,
        path: '/cards',
        payload: { pupilId: 1, classId: 1, cardType: 'green' },
      });
      vi.advanceTimersByTime(10);
      const e2 = offlineOutbox.enqueue({
        kind: 'note',
        label: 'Notiz 2',
        classId: 1,
        path: '/cards/c1/note',
        payload: { cardId: 'c1', note: 'Wichtige Notiz' },
      });
      vi.advanceTimersByTime(10);
      const e3 = offlineOutbox.enqueue({
        kind: 'card',
        label: 'Karte 3',
        classId: 1,
        path: '/cards',
        payload: { pupilId: 3, classId: 1, cardType: 'yellow' },
      });

      // Turn e2 into a failed entry with a lastError to verify status + lastError preservation.
      setNavigatorOnline(true);
      apiJsonMock.mockRejectedValueOnce(new TypeError('Offline'));
      // Instead, fail e2 directly by mocking first succeeds, second fails with 400, third stays pending on network error.
      apiJsonMock.mockReset();
      apiJsonMock
        .mockResolvedValueOnce({ ok: true })
        .mockRejectedValueOnce(Object.assign(new Error('Validierungsfehler'), { status: 400 }))
        .mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await offlineOutbox.flush();
      expect(offlineOutbox.getEntries().map((e) => [e.id, e.status])).toEqual([
        [e2.id, 'failed'],
        [e3.id, 'pending'],
      ]);
      expect(e1.id).toBeTruthy();

      // Soft-delete e2 (failed) -> immediately hidden from list and not flushed
      const discarded = offlineOutbox.softRemove(e2.id, 7000);
      expect(discarded?.id).toBe(e2.id);
      expect(offlineOutbox.getEntries().map((e) => e.id)).toEqual([e3.id]);
      expect(offlineOutbox.getPendingDiscard()?.id).toBe(e2.id);

      // Flush while e2 is soft-deleted -> only e3 is attempted
      apiJsonMock.mockReset();
      apiJsonMock.mockRejectedValueOnce(new TypeError('Still offline'));
      await offlineOutbox.flush();
      expect(apiJsonMock).toHaveBeenCalledTimes(1);
      expect(apiJsonMock.mock.calls[0]?.[0]).toBe('/cards');

      // Undo before 7s expires -> e2 returns before e3 with original status & lastError
      const restored = offlineOutbox.undoDiscard(e2.id);
      expect(restored?.id).toBe(e2.id);
      expect(offlineOutbox.getPendingDiscard()).toBeNull();
      expect(offlineOutbox.getEntries().map((e) => e.id)).toEqual([e2.id, e3.id]);
      expect(offlineOutbox.getEntries()[0]?.status).toBe('failed');
      expect(offlineOutbox.getEntries()[0]?.lastError).toBe('Validierungsfehler');

      // Verify restored entry is persisted across reload
      await offlineOutbox.waitForPersistence();
      const reloaded = new OfflineOutboxService();
      try {
        await reloaded.activateUser('teacher-1');
        expect(reloaded.getEntries().map((e) => e.id)).toEqual([e2.id, e3.id]);
        expect(reloaded.getEntries()[0]?.status).toBe('failed');
        expect(reloaded.getEntries()[0]?.lastError).toBe('Validierungsfehler');
      } finally {
        reloaded.dispose();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('commits permanent deletion after the 7 second window expires, on commitPendingDiscard, or when replaced by a second discard', async () => {
    vi.useFakeTimers();
    try {
      setNavigatorOnline(false);
      const e1 = offlineOutbox.enqueue({
        kind: 'card',
        label: 'Eintrag 1',
        classId: 1,
        path: '/cards',
        payload: { pupilId: 1, classId: 1, cardType: 'green' },
      });
      vi.advanceTimersByTime(10);
      const e2 = offlineOutbox.enqueue({
        kind: 'card',
        label: 'Eintrag 2',
        classId: 1,
        path: '/cards',
        payload: { pupilId: 2, classId: 1, cardType: 'yellow' },
      });
      vi.advanceTimersByTime(10);
      const e3 = offlineOutbox.enqueue({
        kind: 'card',
        label: 'Eintrag 3',
        classId: 1,
        path: '/cards',
        payload: { pupilId: 3, classId: 1, cardType: 'green' },
      });
      await offlineOutbox.waitForPersistence();

      // Soft-delete e1, then immediately soft-delete e2 -> e1 commits permanently, e2 becomes pendingDiscard
      offlineOutbox.softRemove(e1.id, 7000);
      const onCommitE2 = vi.fn();
      offlineOutbox.softRemove(e2.id, 7000, onCommitE2);

      // Cannot undo e1 anymore
      expect(offlineOutbox.undoDiscard(e1.id)).toBeNull();
      expect(offlineOutbox.getPendingDiscard()?.id).toBe(e2.id);

      // Advance 7s -> e2 commits permanently
      vi.advanceTimersByTime(7000);
      expect(onCommitE2).toHaveBeenCalledTimes(1);
      expect(offlineOutbox.getPendingDiscard()).toBeNull();
      expect(offlineOutbox.undoDiscard(e2.id)).toBeNull();

      // Soft-delete e3 and commit explicitly (simulating drawer close)
      offlineOutbox.softRemove(e3.id, 7000);
      offlineOutbox.commitPendingDiscard();
      expect(offlineOutbox.getPendingDiscard()).toBeNull();

      await offlineOutbox.waitForPersistence();
      const reloaded = new OfflineOutboxService();
      try {
        await reloaded.activateUser('teacher-1');
        expect(reloaded.getEntries()).toEqual([]);
      } finally {
        reloaded.dispose();
      }
    } finally {
      vi.useRealTimers();
    }
  });
});
