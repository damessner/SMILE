import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildActiveAbsenceMap,
  formatAbsenceTime,
  isAbsenceActiveAt,
  parseAbsenceTimeToMinutes,
  useClassAbsences,
  useSchoolAbsences,
} from './useClassAbsences';
import * as api from '../services/api';
import type { WebUntisAbsenceItem } from '../services/api';

vi.mock('../services/api', () => ({
  getWebUntisAbsences: vi.fn(),
}));

function absence(overrides: Partial<WebUntisAbsenceItem> = {}): WebUntisAbsenceItem {
  return {
    id: 1,
    studentId: 101,
    classId: 3,
    startTime: '0800',
    endTime: '1300',
    startDate: '2026-12-11',
    endDate: '2026-12-11',
    excused: false,
    ...overrides,
  };
}

describe('useClassAbsences time-window helpers', () => {
  it('parses RPC 4-digit, 3-digit, REST HH:MM, HH:MM:SS, and ISO timestamps', () => {
    expect(parseAbsenceTimeToMinutes('0800')).toBe(480);
    expect(parseAbsenceTimeToMinutes('755')).toBe(475);
    expect(parseAbsenceTimeToMinutes('08:00')).toBe(480);
    expect(parseAbsenceTimeToMinutes('13:15:00')).toBe(795);
    expect(parseAbsenceTimeToMinutes('2026-12-11T09:30:00')).toBe(570);
    expect(parseAbsenceTimeToMinutes('24:00')).toBe(1440);
    expect(parseAbsenceTimeToMinutes('25:00')).toBeNull();
    expect(parseAbsenceTimeToMinutes('')).toBeNull();
    expect(parseAbsenceTimeToMinutes(undefined)).toBeNull();
    expect(formatAbsenceTime('0800')).toBe('08:00');
    expect(formatAbsenceTime('13:05')).toBe('13:05');
  });

  it('evaluates whether an absence covers the current local time', () => {
    const item = absence({ startTime: '0800', endTime: '1300' });
    expect(isAbsenceActiveAt(item, new Date(2026, 11, 11, 7, 59))).toBe(false);
    expect(isAbsenceActiveAt(item, new Date(2026, 11, 11, 8, 0))).toBe(true);
    expect(isAbsenceActiveAt(item, new Date(2026, 11, 11, 10, 30))).toBe(true);
    expect(isAbsenceActiveAt(item, new Date(2026, 11, 11, 13, 0))).toBe(true);
    expect(isAbsenceActiveAt(item, new Date(2026, 11, 11, 13, 1))).toBe(false);
  });

  it('treats 00:00-00:00 or missing timestamps as all-day absences and respects date bounds', () => {
    const allDayZero = absence({ startTime: '0000', endTime: '0000' });
    const allDayBlank = absence({ startTime: '', endTime: '' });
    const midday = new Date(2026, 11, 11, 11, 15);
    expect(isAbsenceActiveAt(allDayZero, midday)).toBe(true);
    expect(isAbsenceActiveAt(allDayBlank, midday)).toBe(true);

    const otherDay = absence({ startDate: '2026-12-12', endDate: '2026-12-12' });
    expect(isAbsenceActiveAt(otherDay, midday)).toBe(false);
  });

  it('maps active absences by studentId and merges overlapping active windows', () => {
    const now = new Date(2026, 11, 11, 10, 0);
    const map = buildActiveAbsenceMap(
      [
        absence({ id: 1, studentId: 10, startTime: '0800', endTime: '1100', excused: false }),
        absence({
          id: 2,
          studentId: 10,
          startTime: '0930',
          endTime: '1300',
          excused: true,
          reason: 'Krank',
        }),
        absence({ id: 3, studentId: 20, startTime: '1100', endTime: '1300', excused: false }),
        absence({ id: 4, studentId: 30, startTime: '0000', endTime: '0000', excused: true }),
      ],
      now,
    );

    expect(map.size).toBe(2);
    expect(map.get(10)).toMatchObject({
      studentId: 10,
      timeRangeLabel: '08:00–13:00',
      excused: true,
      reason: 'Krank',
    });
    expect(map.has(20)).toBe(false);
    expect(map.get(30)).toMatchObject({
      studentId: 30,
      timeRangeLabel: null,
      excused: true,
    });
  });
});

function setDocumentVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  });
}

describe('useClassAbsences hook', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setDocumentVisibility('visible');
  });

  afterEach(() => {
    setDocumentVisibility('visible');
    vi.useRealTimers();
  });

  it('fetches daily absences for the active class and refetches when classId changes', async () => {
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

    vi.mocked(api.getWebUntisAbsences)
      .mockResolvedValueOnce({
        absences: [
          absence({
            id: 1,
            studentId: 5,
            startDate: today,
            endDate: today,
            startTime: '0000',
            endTime: '2359',
            excused: true,
          }),
        ],
      })
      .mockResolvedValueOnce({ absences: [] });

    const { result, rerender } = renderHook(({ classId }) => useClassAbsences(classId), {
      initialProps: { classId: 3 as number | null },
    });

    await waitFor(() => expect(result.current.status).toBe('loaded'));
    expect(api.getWebUntisAbsences).toHaveBeenCalledWith(today, 3);
    expect(result.current.activeAbsenceByPupilId.has(5)).toBe(true);

    rerender({ classId: 4 });
    await waitFor(() => expect(api.getWebUntisAbsences).toHaveBeenCalledWith(today, 4));
    await waitFor(() => expect(result.current.activeAbsenceByPupilId.size).toBe(0));
  });

  it('fails open with disconnected status on 409 WEBUNTIS_NOT_CONNECTED', async () => {
    vi.mocked(api.getWebUntisAbsences).mockRejectedValueOnce(
      Object.assign(new Error('WebUntis nicht verbunden'), {
        status: 409,
        code: 'WEBUNTIS_NOT_CONNECTED',
      }),
    );

    const { result } = renderHook(() => useClassAbsences(3));

    await waitFor(() => expect(result.current.status).toBe('disconnected'));
    expect(result.current.activeAbsenceByPupilId.size).toBe(0);
  });

  it('fails open with unavailable status on network or upstream errors', async () => {
    vi.mocked(api.getWebUntisAbsences).mockRejectedValueOnce(new Error('Network error'));

    const { result } = renderHook(() => useClassAbsences(3));

    await waitFor(() => expect(result.current.status).toBe('unavailable'));
    expect(result.current.activeAbsenceByPupilId.size).toBe(0);
  });

  it('ignores stale responses when classId changes before an earlier request resolves', async () => {
    let resolveFirst!: (val: { absences: WebUntisAbsenceItem[] }) => void;
    const firstPromise = new Promise<{ absences: WebUntisAbsenceItem[] }>((res) => {
      resolveFirst = res;
    });
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

    vi.mocked(api.getWebUntisAbsences)
      .mockReturnValueOnce(firstPromise)
      .mockResolvedValueOnce({
        absences: [
          absence({
            id: 2,
            studentId: 99,
            startDate: today,
            endDate: today,
            startTime: '0000',
            endTime: '2359',
          }),
        ],
      });

    const { result, rerender } = renderHook(({ classId }) => useClassAbsences(classId), {
      initialProps: { classId: 3 },
    });

    rerender({ classId: 4 });
    await waitFor(() => expect(result.current.activeAbsenceByPupilId.has(99)).toBe(true));

    await act(async () => {
      resolveFirst({
        absences: [
          absence({
            id: 1,
            studentId: 11,
            startDate: today,
            endDate: today,
            startTime: '0000',
            endTime: '2359',
          }),
        ],
      });
    });

    expect(result.current.activeAbsenceByPupilId.has(99)).toBe(true);
    expect(result.current.activeAbsenceByPupilId.has(11)).toBe(false);
  });

  it('reloads absences automatically when WebUntis account connection changes', async () => {
    vi.mocked(api.getWebUntisAbsences)
      .mockRejectedValueOnce(
        Object.assign(new Error('Nicht verbunden'), {
          status: 409,
          code: 'WEBUNTIS_NOT_CONNECTED',
        }),
      )
      .mockResolvedValueOnce({ absences: [] });

    const { result } = renderHook(() => useClassAbsences(3));
    await waitFor(() => expect(result.current.status).toBe('disconnected'));

    await act(async () => {
      window.dispatchEvent(new CustomEvent('smile:webuntis-account-changed'));
    });

    await waitFor(() => expect(result.current.status).toBe('loaded'));
    expect(api.getWebUntisAbsences).toHaveBeenCalledTimes(2);
  });

  it('pauses clockTick while hidden and immediately updates active absences when visible again', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 11, 8, 59, 0));

    vi.mocked(api.getWebUntisAbsences).mockResolvedValueOnce({
      absences: [
        absence({
          id: 1,
          studentId: 10,
          startDate: '2026-12-11',
          endDate: '2026-12-11',
          startTime: '0800',
          endTime: '0859',
          excused: true,
        }),
        absence({
          id: 2,
          studentId: 20,
          startDate: '2026-12-11',
          endDate: '2026-12-11',
          startTime: '0900',
          endTime: '1000',
          excused: false,
        }),
      ],
    });

    const { result, unmount } = renderHook(() => useClassAbsences(3));

    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.status).toBe('loaded');
    expect(result.current.activeAbsenceByPupilId.has(10)).toBe(true);
    expect(result.current.activeAbsenceByPupilId.has(20)).toBe(false);

    const mapBeforeHidden = result.current.activeAbsenceByPupilId;

    // Hide tab and advance by 60 seconds (now 09:00): clockTick must not advance
    setDocumentVisibility('hidden');
    await act(async () => {
      vi.advanceTimersByTime(60_000);
      await Promise.resolve();
    });

    expect(result.current.activeAbsenceByPupilId).toBe(mapBeforeHidden);
    expect(result.current.activeAbsenceByPupilId.has(10)).toBe(true);
    expect(result.current.activeAbsenceByPupilId.has(20)).toBe(false);

    // Return tab to visible: clockTick updates immediately to 09:00
    setDocumentVisibility('visible');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });

    expect(result.current.activeAbsenceByPupilId).not.toBe(mapBeforeHidden);
    expect(result.current.activeAbsenceByPupilId.has(10)).toBe(false);
    expect(result.current.activeAbsenceByPupilId.has(20)).toBe(true);

    unmount();
  });
});

describe('useSchoolAbsences hook', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('fetches school-wide absences without classId when enabled and stays idle when disabled', async () => {
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

    vi.mocked(api.getWebUntisAbsences).mockResolvedValueOnce({
      absences: [
        absence({
          id: 10,
          studentId: 42,
          classId: 4,
          startDate: today,
          endDate: today,
          startTime: '0000',
          endTime: '2359',
          excused: false,
        }),
      ],
    });

    const { result, rerender } = renderHook(({ enabled }) => useSchoolAbsences(enabled), {
      initialProps: { enabled: false },
    });

    expect(result.current.status).toBe('idle');
    expect(api.getWebUntisAbsences).not.toHaveBeenCalled();

    rerender({ enabled: true });

    await waitFor(() => expect(result.current.status).toBe('loaded'));
    expect(api.getWebUntisAbsences).toHaveBeenCalledWith(today);
    expect(result.current.activeAbsenceByPupilId.has(42)).toBe(true);
  });

  it('fails open with disconnected status on 409 WEBUNTIS_NOT_CONNECTED', async () => {
    vi.mocked(api.getWebUntisAbsences).mockRejectedValueOnce(
      Object.assign(new Error('WebUntis nicht verbunden'), {
        status: 409,
        code: 'WEBUNTIS_NOT_CONNECTED',
      }),
    );

    const { result } = renderHook(() => useSchoolAbsences(true));

    await waitFor(() => expect(result.current.status).toBe('disconnected'));
    expect(result.current.activeAbsenceByPupilId.size).toBe(0);
  });
});
