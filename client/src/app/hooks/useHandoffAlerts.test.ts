import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PupilWithData, SchoolClass, User } from '../../types';
import type { TimeoutItem } from './useBehaviorData';
import {
  DISMISSED_HANDOFF_RETENTION_MS,
  HANDOFF_WINDOW_MS,
  deriveHandoffAlerts,
  getDismissedHandoffsStorageKey,
  readDismissedHandoffs,
  useHandoffAlerts,
} from './useHandoffAlerts';

const NOW = Date.parse('2026-12-18T09:20:00.000Z');

function makeTimeout(overrides: Partial<TimeoutItem> = {}): TimeoutItem {
  return {
    id: 'to-1',
    pupil_id: 10,
    class_id: 3,
    sent_by_teacher_id: 42,
    sent_at: '2026-12-18T08:50:00.000Z',
    task_assignment: 'Mathe S. 42 Nr. 1-4',
    kind: 'timeout',
    status: 'resolved',
    pupil_name: 'Mia Gruber',
    class_name: '3B',
    sent_by_short: 'MÜL',
    sent_by_name: 'Müller',
    resolved_at: '2026-12-18T09:14:00.000Z',
    resolved_by_short: 'KRA',
    resolution_note: 'Arbeitsauftrag vollständig erledigt',
    ...overrides,
  };
}

const PUPILS: Array<Pick<PupilWithData, 'id' | 'fullName'>> = [
  { id: 10, fullName: 'Mia Gruber' },
  { id: 11, fullName: 'Lukas Berger' },
];

const CLASSES: Array<Pick<SchoolClass, 'id' | 'name'>> = [
  { id: 3, name: '3B' },
  { id: 4, name: '4A' },
];

describe('deriveHandoffAlerts', () => {
  it('filters to no_show and resolved within 4 hours, orders no_show first, and deduplicates by id', () => {
    const olderThan4h = new Date(NOW - HANDOFF_WINDOW_MS - 60_000).toISOString();
    const classTimeouts: TimeoutItem[] = [
      makeTimeout({
        id: 'resolved-new',
        status: 'resolved',
        resolved_at: '2026-12-18T09:15:00.000Z',
        pupil_name: '',
        class_name: '',
        pupil_id: 10,
        class_id: 3,
      }),
      makeTimeout({
        id: 'active-1',
        status: 'active',
        resolved_at: undefined,
      }),
      makeTimeout({
        id: 'expired-1',
        status: 'no_show',
        resolved_at: olderThan4h,
      }),
      makeTimeout({
        id: 'noshow-1',
        status: 'no_show',
        pupil_id: 11,
        pupil_name: '',
        class_name: '',
        resolved_at: '2026-12-18T09:10:00.000Z',
        resolution_note: 'Nicht in der Lernwerkstatt erschienen',
      }),
    ];

    const timeoutHistory: TimeoutItem[] = [
      // Duplicate of noshow-1 with richer metadata
      makeTimeout({
        id: 'noshow-1',
        status: 'no_show',
        pupil_id: 11,
        pupil_name: 'Lukas Berger',
        class_name: '3B',
        resolved_at: '2026-12-18T09:10:00.000Z',
        resolution_note: 'Nicht in der Lernwerkstatt erschienen',
      }),
      // Sent by this teacher in another class -> included
      makeTimeout({
        id: 'other-class-own',
        status: 'resolved',
        class_id: 4,
        class_name: '4A',
        sent_by_teacher_id: 42,
        pupil_name: 'Anna Hofer',
        resolved_at: '2026-12-18T09:18:00.000Z',
        resolution_note: 'Ruhig zurückgekehrt',
      }),
      // Another class AND another teacher -> excluded
      makeTimeout({
        id: 'other-class-other-teacher',
        status: 'no_show',
        class_id: 4,
        class_name: '4A',
        sent_by_teacher_id: 99,
        pupil_name: 'Fremdes Kind',
        resolved_at: '2026-12-18T09:19:00.000Z',
      }),
    ];

    const alerts = deriveHandoffAlerts({
      classTimeouts,
      timeoutHistory,
      pupils: PUPILS,
      classes: CLASSES,
      selectedClassId: 3,
      currentTeacherId: 42,
      dismissedIds: {},
      now: NOW,
    });

    expect(alerts.map((a) => a.id)).toEqual(['noshow-1', 'other-class-own', 'resolved-new']);
    expect(alerts[0]).toMatchObject({
      status: 'no_show',
      pupilName: 'Lukas Berger',
      className: '3B',
      resolutionNote: 'Nicht in der Lernwerkstatt erschienen',
    });
    // Fallback pupil_name and class_name resolved from pupils/classes lists
    expect(alerts[2]).toMatchObject({
      status: 'resolved',
      pupilName: 'Mia Gruber',
      className: '3B',
    });
  });

  it('excludes dismissed alert IDs', () => {
    const alerts = deriveHandoffAlerts({
      classTimeouts: [makeTimeout({ id: 'dismissed-1', status: 'no_show' })],
      timeoutHistory: [],
      pupils: PUPILS,
      classes: CLASSES,
      selectedClassId: 3,
      currentTeacherId: 42,
      dismissedIds: { 'dismissed-1': NOW - 1000 },
      now: NOW,
    });

    expect(alerts).toEqual([]);
  });
});

describe('readDismissedHandoffs & useHandoffAlerts persistence', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('prunes dismissed entries older than 24 hours on startup', () => {
    const key = getDismissedHandoffsStorageKey('user-1');
    const staleTs = NOW - DISMISSED_HANDOFF_RETENTION_MS - 10_000;
    const freshTs = NOW - 60_000;
    window.localStorage.setItem(
      key,
      JSON.stringify({ 'old-id': staleTs, 'fresh-id': freshTs }),
    );

    const result = readDismissedHandoffs(key, NOW);
    expect(result).toEqual({ 'fresh-id': freshTs });
    expect(JSON.parse(window.localStorage.getItem(key) || '{}')).toEqual({
      'fresh-id': freshTs,
    });
  });

  it('persists single and bulk dismissals across remounts in localStorage', () => {
    const user: User = {
      id: 'user-1',
      username: 'mueller',
      role: 'teacher',
      teacherId: 42,
      mustChangePassword: false,
    };
    const nowIso = new Date().toISOString();
    const timeouts: TimeoutItem[] = [
      makeTimeout({ id: 't-1', status: 'no_show', resolved_at: nowIso }),
      makeTimeout({ id: 't-2', status: 'resolved', resolved_at: nowIso }),
    ];

    const { result, unmount } = renderHook(() =>
      useHandoffAlerts({
        classTimeouts: timeouts,
        timeoutHistory: [],
        pupils: PUPILS as PupilWithData[],
        classes: CLASSES as SchoolClass[],
        selectedClassId: 3,
        currentUser: user,
      }),
    );

    expect(result.current.handoffAlerts.map((a) => a.id)).toEqual(['t-1', 't-2']);

    act(() => {
      result.current.dismissHandoffAlert('t-1');
    });
    expect(result.current.handoffAlerts.map((a) => a.id)).toEqual(['t-2']);

    unmount();

    // Remounting simulates page reload: t-1 remains hidden
    const remounted = renderHook(() =>
      useHandoffAlerts({
        classTimeouts: timeouts,
        timeoutHistory: [],
        pupils: PUPILS as PupilWithData[],
        classes: CLASSES as SchoolClass[],
        selectedClassId: 3,
        currentUser: user,
      }),
    );
    expect(remounted.result.current.handoffAlerts.map((a) => a.id)).toEqual(['t-2']);

    act(() => {
      remounted.result.current.dismissAllHandoffAlerts();
    });
    expect(remounted.result.current.handoffAlerts).toEqual([]);
  });
});
