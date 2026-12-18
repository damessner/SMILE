import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { LW_CLASS_ID } from './guards.js';

const { updateReturningMock, selectWhereMock, insertValuesMock, broadcastMock, poolQueryMock } = vi.hoisted(() => ({
  updateReturningMock: vi.fn(),
  selectWhereMock: vi.fn(),
  insertValuesMock: vi.fn(async () => undefined),
  broadcastMock: vi.fn(),
  poolQueryMock: vi.fn(async () => ({ rows: [{ pupil_name: 'Max Muster', class_name: '3a' }] })),
}));

vi.mock('../db/index.js', () => ({
  getPool: vi.fn(() => ({ query: poolQueryMock })),
  db: {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        innerJoin: vi.fn(() => ({
          innerJoin: vi.fn(() => ({
            where: selectWhereMock,
          })),
        })),
      })),
    })),
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: vi.fn(() => ({
          returning: updateReturningMock,
        })),
      })),
    })),
    insert: vi.fn(() => ({
      values: insertValuesMock,
    })),
  },
}));

vi.mock('../ws/live-sync.js', () => ({
  broadcastToClass: broadcastMock,
}));

import {
  AUTO_NO_SHOW_NOTE,
  AUTO_RESOLVE_NOTE,
  registerTimeoutSweeper,
  resetOverdueNotificationsForTests,
  sweepExpiredTimeouts,
  sweepOverdueTimeouts,
} from './timeout-sweeper.js';
import { endRestore, resetRestoreGateForTests, tryBeginRestore } from './restore-lock.js';

describe('timeout sweeper', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetRestoreGateForTests();
    resetOverdueNotificationsForTests();
    updateReturningMock.mockResolvedValue([]);
    selectWhereMock.mockResolvedValue([]);
    poolQueryMock.mockResolvedValue({ rows: [{ pupil_name: 'Max Muster', class_name: '3a' }] });
  });

  it('updates only expired active rows and sets resolvedBy to null', async () => {
    const now = new Date(2026, 9, 7, 10, 35, 0, 0);
    const sampleIncident = {
      id: 'incident-1',
      pupilId: 10,
      classId: 3,
      sentByTeacherId: 7,
      status: 'resolved',
      arrivedAt: new Date(2026, 9, 7, 10, 5, 0, 0),
      resolvedAt: now,
      resolvedBy: null,
      resolutionNote: AUTO_RESOLVE_NOTE,
      expiresAt: now,
    };
    updateReturningMock.mockResolvedValueOnce([sampleIncident]).mockResolvedValueOnce([]);

    const count = await sweepExpiredTimeouts(now);
    expect(count).toBe(1);

    // Audit log has null actor (no invented teacher)
    expect(insertValuesMock).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: null,
        action: 'TIME_OUT_AUTO_RESOLVED',
        entity: 'timeout_incident',
        entityId: 'incident-1',
        payload: {
          pupilId: 10,
          classId: 3,
          expiredAt: now,
        },
      }),
    );

    // Broadcasts enriched payload to both pupil class and LW room 999
    const expectedEvent = {
      type: 'TIMEOUT_RESOLVED',
      classId: 3,
      incident: sampleIncident,
      pupilName: 'Max Muster',
      className: '3a',
      sentByTeacherId: 7,
      resolvedByShort: null,
      resolutionNote: AUTO_RESOLVE_NOTE,
    };
    expect(broadcastMock).toHaveBeenCalledWith(3, expectedEvent);
    expect(broadcastMock).toHaveBeenCalledWith(LW_CLASS_ID, expectedEvent);
  });

  it('marks expired unchecked rows as no_show with TIME_OUT_AUTO_NO_SHOW and TIMEOUT_NO_SHOW', async () => {
    const now = new Date(2026, 9, 7, 10, 35, 0, 0);
    const noShowIncident = {
      id: 'incident-2',
      pupilId: 12,
      classId: 4,
      sentByTeacherId: 9,
      status: 'no_show',
      arrivedAt: null,
      resolvedAt: now,
      resolvedBy: null,
      resolutionNote: AUTO_NO_SHOW_NOTE,
      expiresAt: now,
    };
    updateReturningMock.mockResolvedValueOnce([]).mockResolvedValueOnce([noShowIncident]);

    const count = await sweepExpiredTimeouts(now);
    expect(count).toBe(1);

    expect(insertValuesMock).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: null,
        action: 'TIME_OUT_AUTO_NO_SHOW',
        entity: 'timeout_incident',
        entityId: 'incident-2',
      }),
    );

    const expectedEvent = {
      type: 'TIMEOUT_NO_SHOW',
      classId: 4,
      incident: noShowIncident,
      pupilName: 'Max Muster',
      className: '3a',
      sentByTeacherId: 9,
      resolvedByShort: null,
      resolutionNote: AUTO_NO_SHOW_NOTE,
    };
    expect(broadcastMock).toHaveBeenCalledWith(4, expectedEvent);
    expect(broadcastMock).toHaveBeenCalledWith(LW_CLASS_ID, expectedEvent);
  });

  it('broadcasts TIMEOUT_OVERDUE once for unchecked rows past the grace period', async () => {
    const now = new Date(2026, 9, 7, 10, 10, 0, 0);
    const overdueIncident = {
      id: 'incident-overdue-1',
      pupilId: 15,
      classId: 3,
      sentByTeacherId: 7,
      status: 'active',
      arrivedAt: null,
      sentAt: new Date(2026, 9, 7, 10, 2, 0, 0),
    };
    selectWhereMock.mockResolvedValue([
      { incident: overdueIncident, pupilName: 'Lena Huber', className: '3a' },
    ]);

    const first = await sweepOverdueTimeouts(now, 5);
    expect(first).toBe(1);
    const expectedOverdueEvent = {
      type: 'TIMEOUT_OVERDUE',
      classId: 3,
      incident: overdueIncident,
      pupilName: 'Lena Huber',
      className: '3a',
      sentByTeacherId: 7,
      resolvedByShort: null,
      resolutionNote: null,
    };
    expect(broadcastMock).toHaveBeenCalledWith(3, expectedOverdueEvent);
    expect(broadcastMock).toHaveBeenCalledWith(LW_CLASS_ID, expectedOverdueEvent);

    broadcastMock.mockClear();
    const second = await sweepOverdueTimeouts(now, 5);
    expect(second).toBe(0);
    expect(broadcastMock).not.toHaveBeenCalled();
  });

  it('does nothing when no timeouts are expired', async () => {
    updateReturningMock.mockResolvedValue([]);
    const count = await sweepExpiredTimeouts();
    expect(count).toBe(0);
    expect(insertValuesMock).not.toHaveBeenCalled();
    expect(broadcastMock).not.toHaveBeenCalled();
  });

  it('leaves expired rows untouched while a restore holds the gate', async () => {
    expect(tryBeginRestore()).toBe(true);
    try {
      updateReturningMock.mockResolvedValue([
        { id: 'incident-1', pupilId: 10, classId: 3, expiresAt: new Date(2026, 9, 7, 10, 35) },
      ]);
      const count = await sweepExpiredTimeouts(new Date(2026, 9, 7, 10, 36));

      expect(count).toBe(0);
      expect(updateReturningMock).not.toHaveBeenCalled();
      expect(insertValuesMock).not.toHaveBeenCalled();
      expect(broadcastMock).not.toHaveBeenCalled();
    } finally {
      endRestore();
    }
  });

  it('stops timer on onClose hook', async () => {
    let closeHook: (() => void) | null = null;
    const fakeApp = {
      addHook: vi.fn((event: string, fn: any) => {
        if (event === 'onClose') closeHook = () => fn(fakeApp, () => {});
      }),
    } as unknown as FastifyInstance;

    const sweeper = registerTimeoutSweeper(fakeApp, 60_000);
    expect(fakeApp.addHook).toHaveBeenCalledWith('onClose', expect.any(Function));

    // Calling the close hook should stop the timer without error
    expect(closeHook).not.toBeNull();
    closeHook!();
    sweeper.stop();
  });
});
