import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { LW_CLASS_ID } from './guards.js';

const {
  updateReturningMock,
  selectWhereMock,
  insertMock,
  insertValuesMock,
  broadcastMock,
  poolQueryMock,
} = vi.hoisted(() => {
  const insertValuesMock = vi.fn(async (_rows?: unknown) => undefined);
  return {
    updateReturningMock: vi.fn(),
    selectWhereMock: vi.fn(),
    insertMock: vi.fn(() => ({ values: insertValuesMock })),
    insertValuesMock,
    broadcastMock: vi.fn(),
    poolQueryMock: vi.fn(
      async (): Promise<{
        rows: Array<{
          pupil_id?: number;
          class_id?: number;
          pupil_name?: string | null;
          class_name?: string | null;
        }>;
      }> => ({
        rows: [{ pupil_id: 10, class_id: 3, pupil_name: 'Max Muster', class_name: '3a' }],
      }),
    ),
  };
});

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
    insert: insertMock,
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
    insertValuesMock.mockResolvedValue(undefined);
    poolQueryMock.mockResolvedValue({
      rows: [{ pupil_id: 10, class_id: 3, pupil_name: 'Max Muster', class_name: '3a' }],
    });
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

    // Audit log has null actor (no invented teacher) and is inserted as a batch array
    expect(insertMock).toHaveBeenCalledTimes(1);
    expect(insertValuesMock).toHaveBeenCalledTimes(1);
    expect(insertValuesMock).toHaveBeenCalledWith([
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
    ]);

    expect(poolQueryMock).toHaveBeenCalledTimes(1);
    expect(poolQueryMock).toHaveBeenCalledWith(
      expect.stringContaining('unnest($1::int[], $2::int[])'),
      [[10], [3]],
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
    poolQueryMock.mockResolvedValueOnce({
      rows: [{ pupil_id: 12, class_id: 4, pupil_name: 'Max Muster', class_name: '3a' }],
    });

    const count = await sweepExpiredTimeouts(now);
    expect(count).toBe(1);

    expect(insertMock).toHaveBeenCalledTimes(1);
    expect(insertValuesMock).toHaveBeenCalledWith([
      expect.objectContaining({
        actorId: null,
        action: 'TIME_OUT_AUTO_NO_SHOW',
        entity: 'timeout_incident',
        entityId: 'incident-2',
      }),
    ]);
    expect(poolQueryMock).toHaveBeenCalledTimes(1);
    expect(poolQueryMock).toHaveBeenCalledWith(
      expect.stringContaining('unnest($1::int[], $2::int[])'),
      [[12], [4]],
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

  it('batches audit inserts and name lookups into constant query counts for multi-incident sweeps', async () => {
    const now = new Date(2026, 9, 7, 10, 35, 0, 0);
    const resolvedIncidents = Array.from({ length: 10 }, (_, idx) => ({
      id: `resolved-${idx + 1}`,
      pupilId: 100 + idx,
      classId: 1 + (idx % 4),
      sentByTeacherId: 7,
      status: 'resolved',
      arrivedAt: new Date(2026, 9, 7, 10, 5, 0, 0),
      resolvedAt: now,
      resolvedBy: null,
      resolutionNote: AUTO_RESOLVE_NOTE,
      expiresAt: now,
    }));
    const noShowIncidents = Array.from({ length: 10 }, (_, idx) => ({
      id: `no-show-${idx + 1}`,
      pupilId: 200 + idx,
      classId: 5 + (idx % 4),
      sentByTeacherId: 9,
      status: 'no_show',
      arrivedAt: null,
      resolvedAt: now,
      resolvedBy: null,
      resolutionNote: AUTO_NO_SHOW_NOTE,
      expiresAt: now,
    }));

    updateReturningMock
      .mockResolvedValueOnce(resolvedIncidents)
      .mockResolvedValueOnce(noShowIncidents);
    poolQueryMock.mockResolvedValueOnce({
      rows: [...resolvedIncidents, ...noShowIncidents].map((incident) => ({
        pupil_id: incident.pupilId,
        class_id: incident.classId,
        pupil_name: `Pupil ${incident.pupilId}`,
        class_name: `Class ${incident.classId}`,
      })),
    });

    const count = await sweepExpiredTimeouts(now);
    expect(count).toBe(20);

    // Exactly 2 UPDATEs + 1 batched INSERT + 1 batched name lookup = 4 DB queries total
    expect(updateReturningMock).toHaveBeenCalledTimes(2);
    expect(insertMock).toHaveBeenCalledTimes(1);
    expect(insertValuesMock).toHaveBeenCalledTimes(1);
    expect(poolQueryMock).toHaveBeenCalledTimes(1);

    const insertedRows = insertValuesMock.mock.calls[0][0] as Array<{
      action: string;
      entityId: string;
    }>;
    expect(insertedRows).toHaveLength(20);
    expect(insertedRows.slice(0, 10).every((row) => row.action === 'TIME_OUT_AUTO_RESOLVED')).toBe(
      true,
    );
    expect(insertedRows.slice(10).every((row) => row.action === 'TIME_OUT_AUTO_NO_SHOW')).toBe(
      true,
    );

    // 20 incidents × 2 rooms (incident.classId + LW_CLASS_ID) = 40 broadcasts
    expect(broadcastMock).toHaveBeenCalledTimes(40);
    expect(broadcastMock).toHaveBeenCalledWith(
      resolvedIncidents[0].classId,
      expect.objectContaining({
        type: 'TIMEOUT_RESOLVED',
        incident: resolvedIncidents[0],
        pupilName: 'Pupil 100',
        className: 'Class 1',
      }),
    );
    expect(broadcastMock).toHaveBeenCalledWith(
      noShowIncidents[9].classId,
      expect.objectContaining({
        type: 'TIMEOUT_NO_SHOW',
        incident: noShowIncidents[9],
        pupilName: 'Pupil 209',
        className: 'Class 6',
      }),
    );
  });

  it('logs error and still broadcasts when batched audit insert fails', async () => {
    const now = new Date(2026, 9, 7, 10, 35, 0, 0);
    const resolvedIncident = {
      id: 'incident-err-1',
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
    const noShowIncident = {
      id: 'incident-err-2',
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
    updateReturningMock
      .mockResolvedValueOnce([resolvedIncident])
      .mockResolvedValueOnce([noShowIncident]);
    insertValuesMock.mockRejectedValueOnce(new Error('audit write failed'));
    poolQueryMock.mockResolvedValueOnce({
      rows: [
        { pupil_id: 10, class_id: 3, pupil_name: 'Max Muster', class_name: '3a' },
        { pupil_id: 12, class_id: 4, pupil_name: 'Anna Beispiel', class_name: '4b' },
      ],
    });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const count = await sweepExpiredTimeouts(now);
      expect(count).toBe(2);
      expect(errorSpy).toHaveBeenCalledWith(
        'Failed to log audit entries for expired timeouts:',
        expect.any(Error),
      );
      expect(broadcastMock).toHaveBeenCalledTimes(4);
      expect(broadcastMock).toHaveBeenCalledWith(
        3,
        expect.objectContaining({
          type: 'TIMEOUT_RESOLVED',
          pupilName: 'Max Muster',
          className: '3a',
        }),
      );
      expect(broadcastMock).toHaveBeenCalledWith(
        4,
        expect.objectContaining({
          type: 'TIMEOUT_NO_SHOW',
          pupilName: 'Anna Beispiel',
          className: '4b',
        }),
      );
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('falls back to null names when batch lookup fails or omits rows', async () => {
    const now = new Date(2026, 9, 7, 10, 35, 0, 0);
    const resolvedIncident = {
      id: 'incident-missing-1',
      pupilId: 30,
      classId: 5,
      sentByTeacherId: 7,
      status: 'resolved',
      arrivedAt: new Date(2026, 9, 7, 10, 5, 0, 0),
      resolvedAt: now,
      resolvedBy: null,
      resolutionNote: AUTO_RESOLVE_NOTE,
      expiresAt: now,
    };
    const noShowIncident = {
      id: 'incident-missing-2',
      pupilId: 31,
      classId: 6,
      sentByTeacherId: 9,
      status: 'no_show',
      arrivedAt: null,
      resolvedAt: now,
      resolvedBy: null,
      resolutionNote: AUTO_NO_SHOW_NOTE,
      expiresAt: now,
    };

    // Case 1: partial rows returned (missing class_name on first, missing second row entirely)
    updateReturningMock
      .mockResolvedValueOnce([resolvedIncident])
      .mockResolvedValueOnce([noShowIncident]);
    poolQueryMock.mockResolvedValueOnce({
      rows: [{ pupil_id: 30, class_id: 5, pupil_name: 'Only Pupil', class_name: null }],
    });

    const firstCount = await sweepExpiredTimeouts(now);
    expect(firstCount).toBe(2);
    expect(broadcastMock).toHaveBeenCalledWith(
      5,
      expect.objectContaining({
        type: 'TIMEOUT_RESOLVED',
        pupilName: 'Only Pupil',
        className: null,
      }),
    );
    expect(broadcastMock).toHaveBeenCalledWith(
      6,
      expect.objectContaining({ type: 'TIMEOUT_NO_SHOW', pupilName: null, className: null }),
    );

    // Case 2: pool.query rejects
    broadcastMock.mockClear();
    updateReturningMock.mockResolvedValueOnce([resolvedIncident]).mockResolvedValueOnce([]);
    poolQueryMock.mockRejectedValueOnce(new Error('pool connection lost'));

    const secondCount = await sweepExpiredTimeouts(now);
    expect(secondCount).toBe(1);
    expect(broadcastMock).toHaveBeenCalledWith(
      5,
      expect.objectContaining({ type: 'TIMEOUT_RESOLVED', pupilName: null, className: null }),
    );
    expect(broadcastMock).toHaveBeenCalledWith(
      LW_CLASS_ID,
      expect.objectContaining({ type: 'TIMEOUT_RESOLVED', pupilName: null, className: null }),
    );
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
    expect(updateReturningMock).toHaveBeenCalledTimes(2);
    expect(insertMock).not.toHaveBeenCalled();
    expect(insertValuesMock).not.toHaveBeenCalled();
    expect(poolQueryMock).not.toHaveBeenCalled();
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
