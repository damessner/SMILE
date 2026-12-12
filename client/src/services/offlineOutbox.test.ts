import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { offlineOutbox } from './offlineOutbox';
import { SESSION_EXPIRED_EVENT } from './networkErrors';

const apiMocks = vi.hoisted(() => ({
  issueCard: vi.fn(),
  issueBulkCards: vi.fn(),
  updateCardNote: vi.fn(),
  sendToTimeout: vi.fn(),
  sendToCooldown: vi.fn(),
  resolveTimeout: vi.fn(),
  savePupilBehaviorAction: vi.fn(),
  batchUpdateItems: vi.fn(),
}));

vi.mock('./api', () => apiMocks);

function setNavigatorOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', {
    value,
    configurable: true,
    writable: true,
  });
}

describe('offlineOutbox', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    setNavigatorOnline(true);
    offlineOutbox.setActiveUser(null);
    offlineOutbox.clear();
  });

  afterEach(() => {
    offlineOutbox.clear();
    offlineOutbox.setActiveUser(null);
    localStorage.clear();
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

  it('executes all 9 serializable typed commands in FIFO order', async () => {
    const order: string[] = [];
    apiMocks.issueCard.mockImplementation(async (...args) => {
      order.push(`issueCard:${args[2]}`);
      return { card: { id: 'c1' } };
    });
    apiMocks.issueBulkCards.mockImplementation(async () => {
      order.push('issueBulkCards');
      return { cards: [] };
    });
    apiMocks.updateCardNote.mockImplementation(async () => {
      order.push('updateCardNote');
      return { ok: true };
    });
    apiMocks.sendToTimeout.mockImplementation(async () => {
      order.push('sendToTimeout');
      return { incident: { id: 't1' } };
    });
    apiMocks.sendToCooldown.mockImplementation(async () => {
      order.push('sendToCooldown');
      return { incident: { id: 't2' } };
    });
    apiMocks.resolveTimeout.mockImplementation(async () => {
      order.push('resolveTimeout');
      return { ok: true };
    });
    apiMocks.savePupilBehaviorAction.mockImplementation(async () => {
      order.push('savePupilBehaviorAction');
      return { id: 'a1' };
    });
    apiMocks.batchUpdateItems.mockImplementation(async () => {
      order.push('batchUpdateItems');
      return { items: [] };
    });

    offlineOutbox.enqueue({
      kind: 'card',
      label: 'Rote Karte für Lukas Berger',
      classId: 1,
      path: '/cards',
      command: { type: 'issue_card', pupilId: 10, classId: 1, cardType: 'red', note: 'Vorfall', tagId: 'tag-1' },
    });
    offlineOutbox.enqueue({
      kind: 'card',
      label: 'Grüne Karte für 2 Schüler*innen',
      classId: 1,
      path: '/cards/bulk',
      command: {
        type: 'issue_bulk_cards',
        items: [{ pupilId: 10, classId: 1 }, { pupilId: 11, classId: 1 }],
        cardType: 'green',
        note: 'Super',
      },
    });
    offlineOutbox.enqueue({
      kind: 'note',
      label: 'Notiz speichern',
      classId: 1,
      path: '/cards',
      command: { type: 'inline_note', pupilId: 10, classId: 1, note: 'Kurze Notiz' },
    });
    offlineOutbox.enqueue({
      kind: 'note',
      label: 'Kartennotiz aktualisieren',
      path: '/cards/c1/note',
      command: { type: 'update_card_note', cardId: 'c1', note: 'Geändert' },
    });
    offlineOutbox.enqueue({
      kind: 'timeout',
      label: 'Time-Out für Mia Novak',
      classId: 1,
      path: '/timeouts',
      command: {
        type: 'send_timeout',
        pupilId: 12,
        classId: 1,
        taskAssignment: 'Seite 14',
        retroactive: { date: '2026-12-11', period: 2 },
        tagId: 'tag-2',
      },
    });
    offlineOutbox.enqueue({
      kind: 'timeout',
      label: 'Cool-Down für Jonas Weber',
      classId: 1,
      path: '/timeouts',
      command: { type: 'send_cooldown', pupilId: 13, classId: 1, note: 'Kurze Pause' },
    });
    offlineOutbox.enqueue({
      kind: 'timeout',
      label: 'Rückkehr aus Lernwerkstatt für Mia Novak',
      path: '/timeouts/t1/resolve',
      command: { type: 'resolve_timeout', timeoutId: 't1', resolutionNote: 'Erledigt' },
    });
    offlineOutbox.enqueue({
      kind: 'action',
      label: 'Stufenmaßnahme für Elena Gruber',
      classId: 1,
      path: '/pupils/14/behavior-actions',
      command: {
        type: 'record_stage_action',
        pupilId: 14,
        classId: 1,
        data: { stageLevel: 2, stageTitle: 'Elterngespräch', notes: 'Terminiert', status: 'completed' },
      },
    });
    offlineOutbox.enqueue({
      kind: 'rating',
      label: 'Bewertung (D)',
      classId: 1,
      path: '/evaluations/batch-items',
      command: {
        type: 'update_rating',
        pupilId: 10,
        classId: 1,
        subjectCode: 'D',
        criterionId: 'c1',
        itemKey: 'i1',
        rating: 'M',
        expectedVersion: 1,
      },
    });

    const result = await offlineOutbox.flush();
    expect(result.sentCount).toBe(9);
    expect(result.remainingCount).toBe(0);
    expect(result.failed).toEqual([]);
    expect(order).toEqual([
      'issueCard:red',
      'issueBulkCards',
      'issueCard:green',
      'updateCardNote',
      'sendToTimeout',
      'sendToCooldown',
      'resolveTimeout',
      'savePupilBehaviorAction',
      'batchUpdateItems',
    ]);
    expect(apiMocks.issueCard).toHaveBeenCalledWith(10, 1, 'red', 'Vorfall', 'tag-1');
    expect(apiMocks.sendToTimeout).toHaveBeenCalledWith(
      12,
      1,
      'Seite 14',
      { date: '2026-12-11', period: 2 },
      'tag-2',
    );
    expect(apiMocks.resolveTimeout).toHaveBeenCalledWith('t1', 'Erledigt');
    expect(apiMocks.savePupilBehaviorAction).toHaveBeenCalledWith(14, {
      stageLevel: 2,
      stageTitle: 'Elterngespräch',
      notes: 'Terminiert',
      status: 'completed',
    });
  });

  it('persists pending and failed entries per user ID and hydrates them for the same teacher after reload', async () => {
    offlineOutbox.setActiveUser('teacher-42');
    apiMocks.issueCard.mockRejectedValueOnce(new Error('Konferenzsperre aktiv oder Eintrag ungültig'));

    offlineOutbox.enqueue({
      kind: 'card',
      label: 'Rote Karte für Lukas Berger · 3a',
      classId: 1,
      path: '/cards',
      command: { type: 'issue_card', pupilId: 10, classId: 1, cardType: 'red', note: 'Störung' },
    });

    await offlineOutbox.flush();
    expect(offlineOutbox.getFailedCount()).toBe(1);

    setNavigatorOnline(false);
    offlineOutbox.enqueue({
      kind: 'timeout',
      label: 'Cool-Down für Jonas Weber · 3a',
      classId: 1,
      path: '/timeouts',
      command: { type: 'send_cooldown', pupilId: 11, classId: 1, note: 'Pause' },
    });
    expect(offlineOutbox.getPendingCount()).toBe(1);
    expect(localStorage.getItem('smile_offline_outbox_v1_teacher-42')).toBeTruthy();

    // Simulate a page reload (in-memory state reset without wiping storage)
    offlineOutbox.clear({ clearStorage: false });
    // Force activeUserId reset without clearing storage by simulating fresh boot
    (offlineOutbox as unknown as { activeUserId: string | null }).activeUserId = null;

    offlineOutbox.setActiveUser('teacher-42');
    expect(offlineOutbox.getPendingCount()).toBe(1);
    expect(offlineOutbox.getFailedCount()).toBe(1);
    expect(offlineOutbox.getEntries()[0]?.label).toBe('Cool-Down für Jonas Weber · 3a');
    expect(offlineOutbox.getFailedEntries()[0]?.errorMessage).toBe(
      'Konferenzsperre aktiv oder Eintrag ungültig',
    );
  });

  it('clears persisted and in-memory entries immediately on logout, user switch, and SESSION_EXPIRED_EVENT', () => {
    offlineOutbox.setActiveUser('teacher-42');
    offlineOutbox.enqueue({
      kind: 'card',
      label: 'Gelbe Karte',
      classId: 1,
      path: '/cards',
      command: { type: 'issue_card', pupilId: 1, classId: 1, cardType: 'yellow' },
    });
    expect(localStorage.getItem('smile_offline_outbox_v1_teacher-42')).toBeTruthy();

    // Switch to another user on a shared device
    offlineOutbox.setActiveUser('teacher-99');
    expect(offlineOutbox.getPendingCount()).toBe(0);
    expect(localStorage.getItem('smile_offline_outbox_v1_teacher-42')).toBeNull();

    // Enqueue for teacher-99 and fire SESSION_EXPIRED_EVENT
    offlineOutbox.enqueue({
      kind: 'card',
      label: 'Grüne Karte',
      classId: 2,
      path: '/cards',
      command: { type: 'issue_card', pupilId: 2, classId: 2, cardType: 'green' },
    });
    expect(localStorage.getItem('smile_offline_outbox_v1_teacher-99')).toBeTruthy();

    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    expect(offlineOutbox.getPendingCount()).toBe(0);
    expect(localStorage.getItem('smile_offline_outbox_v1_teacher-99')).toBeNull();
  });

  it('retains all failed entries with their exact error messages and supports per-item retry, dismiss, and clearFailed', async () => {
    apiMocks.issueCard
      .mockRejectedValueOnce(new Error('Konferenzsperre aktiv oder Eintrag ungültig'))
      .mockResolvedValueOnce({ card: { id: 'c-retry' } });
    apiMocks.sendToTimeout.mockRejectedValueOnce(
      new Error('Schülerin ist bereits in der Lernwerkstatt'),
    );

    offlineOutbox.enqueue({
      kind: 'card',
      label: 'Rote Karte für Lukas Berger · 3a',
      classId: 1,
      path: '/cards',
      command: { type: 'issue_card', pupilId: 10, classId: 1, cardType: 'red', note: 'Vorfall' },
    });
    offlineOutbox.enqueue({
      kind: 'timeout',
      label: 'Time-Out für Mia Novak · 3a',
      classId: 1,
      path: '/timeouts',
      command: { type: 'send_timeout', pupilId: 11, classId: 1, taskAssignment: 'Aufgabe' },
    });

    const flushResult = await offlineOutbox.flush();
    expect(flushResult.sentCount).toBe(0);
    expect(flushResult.failed).toHaveLength(2);
    expect(offlineOutbox.getPendingCount()).toBe(0);
    expect(offlineOutbox.getFailedCount()).toBe(2);

    const [firstFailed, secondFailed] = offlineOutbox.getFailedEntries();
    expect(firstFailed?.errorMessage).toBe('Konferenzsperre aktiv oder Eintrag ungültig');
    expect(secondFailed?.errorMessage).toBe('Schülerin ist bereits in der Lernwerkstatt');

    // Retry first failed entry -> succeeds and leaves second failed entry intact
    const retryResult = await offlineOutbox.retryEntry(firstFailed!.id);
    expect(retryResult.sentCount).toBe(1);
    expect(offlineOutbox.getFailedCount()).toBe(1);
    expect(offlineOutbox.getFailedEntries()[0]?.id).toBe(secondFailed!.id);

    // Clear remaining failed entries
    offlineOutbox.clearFailed();
    expect(offlineOutbox.getFailedCount()).toBe(0);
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
    expect(offlineOutbox.getFailedCount()).toBe(0);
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
    expect(offlineOutbox.getFailedCount()).toBe(0);
  });
});
