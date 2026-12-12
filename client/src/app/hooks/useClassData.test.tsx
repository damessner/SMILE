import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useClassData } from './useClassData';
import * as api from '../../services/api';

vi.mock('../../services/api', () => ({
  getClasses: vi.fn(),
  getClassPupils: vi.fn(),
  getClassRubric: vi.fn(),
  getCurrentTimetable: vi.fn(),
}));

const testUser = {
  id: 'u1',
  username: 'teacher',
  role: 'teacher' as const,
  teacherId: 10,
};

describe('useClassData', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState(null, '', '/');
    vi.mocked(api.getClassPupils).mockResolvedValue({
      pupils: [],
      submissionDeadline: null,
      isLockedByConference: false,
      canRate: true,
    });
    vi.mocked(api.getClassRubric).mockResolvedValue({ criteria: [] });
  });

  it('does not let a delayed timetable auto-detect overwrite a manual class selection', async () => {
    vi.mocked(api.getClasses).mockResolvedValue([
      { id: 1, name: '1A', grade: 1, canRate: true },
      { id: 2, name: '2B', grade: 2, canRate: true },
      { id: 3, name: '3C', grade: 3, canRate: true },
    ]);

    let resolveTimetable!: (v: any) => void;
    vi.mocked(api.getCurrentTimetable).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveTimetable = resolve;
        }),
    );

    const refreshYellowCardAlerts = vi.fn().mockResolvedValue(undefined);
    const seedClassSyncState = vi.fn();

    const { result } = renderHook(() =>
      useClassData({ refreshYellowCardAlerts, seedClassSyncState }),
    );

    let loadPromise!: Promise<void>;
    act(() => {
      loadPromise = result.current.loadClasses(testUser);
    });

    await waitFor(() => {
      expect(result.current.selectedClassId).toBe(1);
    });

    const firstLoadClassDataRef = result.current.loadClassData;

    // User manually selects 3C before timetable responds with 2B.
    act(() => {
      result.current.setSelectedClassId(3);
    });
    expect(result.current.selectedClassId).toBe(3);

    await act(async () => {
      resolveTimetable({
        currentSlot: { classes: [{ id: 2, name: '2B' }] },
      });
      await loadPromise;
    });

    expect(result.current.selectedClassId).toBe(3);
    expect(result.current.loadClassData).toBe(firstLoadClassDataRef);
  });

  it('initializes selectedClassId from ?class= URL param, resists timetable override, and syncs updates', async () => {
    window.history.replaceState(null, '', '/?class=2');
    vi.mocked(api.getClasses).mockResolvedValue([
      { id: 1, name: '1A', grade: 1, canRate: true },
      { id: 2, name: '2B', grade: 2, canRate: true },
      { id: 3, name: '3C', grade: 3, canRate: true },
    ]);
    vi.mocked(api.getCurrentTimetable).mockResolvedValue({
      currentSlot: { classes: [{ id: 1, name: '1A' }] },
    });

    const { result } = renderHook(() =>
      useClassData({
        refreshYellowCardAlerts: vi.fn().mockResolvedValue(undefined),
        seedClassSyncState: vi.fn(),
      }),
    );

    await act(async () => {
      await result.current.loadClasses(testUser);
    });

    expect(result.current.selectedClassId).toBe(2);
    expect(window.location.search).toBe('?class=2');

    act(() => {
      result.current.setSelectedClassId(3);
    });

    await waitFor(() => {
      expect(window.location.search).toBe('?class=3');
    });

    act(() => {
      result.current.clearClassState();
    });

    expect(window.location.search).toBe('');
  });

  it('captures round.name and officialConferenceDate from getClassPupils and resets them on clearClassState', async () => {
    vi.mocked(api.getClassPupils).mockResolvedValue({
      pupils: [],
      round: { id: 'r1', name: '1. Semester 2026/27', isLocked: false },
      submissionDeadline: '2026-10-30T21:59:59.000Z',
      officialConferenceDate: '2026-11-03T21:59:00.000Z',
      isLockedByConference: false,
      canRate: true,
    });

    const { result } = renderHook(() =>
      useClassData({
        refreshYellowCardAlerts: vi.fn().mockResolvedValue(undefined),
        seedClassSyncState: vi.fn(),
      }),
    );

    await act(async () => {
      await result.current.loadClassData(1);
    });

    expect(result.current.roundName).toBe('1. Semester 2026/27');
    expect(result.current.submissionDeadline).toBe('2026-10-30T21:59:59.000Z');
    expect(result.current.officialConferenceDate).toBe('2026-11-03T21:59:00.000Z');

    act(() => {
      result.current.clearClassState();
    });

    expect(result.current.roundName).toBeNull();
    expect(result.current.submissionDeadline).toBeNull();
    expect(result.current.officialConferenceDate).toBeNull();
  });

  it('retains loaded criteria on same-class refresh without re-fetching getClassRubric, and fetches on class switch or retry', async () => {
    const class1Criteria = [
      { id: 'c1', name: 'Kriterium 1', position: 0, items: [{ key: 'i1', label: 'Item 1' }] },
    ];
    const class2Criteria = [
      { id: 'c2', name: 'Kriterium 2', position: 0, items: [{ key: 'i2', label: 'Item 2' }] },
    ];
    vi.mocked(api.getClassRubric).mockImplementation(async (cid: number) => ({
      criteria: cid === 1 ? class1Criteria : class2Criteria,
    }));

    const { result } = renderHook(() =>
      useClassData({
        refreshYellowCardAlerts: vi.fn().mockResolvedValue(undefined),
        seedClassSyncState: vi.fn(),
      }),
    );

    // Initial load of class 1 fetches both pupils and rubric.
    await act(async () => {
      await result.current.loadClassData(1);
    });
    expect(api.getClassPupils).toHaveBeenCalledTimes(1);
    expect(api.getClassRubric).toHaveBeenCalledTimes(1);
    expect(result.current.criteria).toEqual(class1Criteria);

    // Same-class refresh fetches pupils only and keeps existing criteria.
    await act(async () => {
      await result.current.loadClassData(1);
    });
    expect(api.getClassPupils).toHaveBeenCalledTimes(2);
    expect(api.getClassRubric).toHaveBeenCalledTimes(1);
    expect(result.current.criteria).toEqual(class1Criteria);

    // Switching to class 2 always fetches rubric for class 2.
    await act(async () => {
      await result.current.loadClassData(2);
    });
    expect(api.getClassPupils).toHaveBeenCalledTimes(3);
    expect(api.getClassRubric).toHaveBeenCalledTimes(2);
    expect(api.getClassRubric).toHaveBeenLastCalledWith(2);
    expect(result.current.criteria).toEqual(class2Criteria);

    // Failed load on class 3 leaves rubric unloaded, so retry fetches rubric again.
    vi.mocked(api.getClassRubric).mockRejectedValueOnce(new Error('network error'));
    await act(async () => {
      await result.current.loadClassData(3);
    });
    expect(api.getClassRubric).toHaveBeenCalledTimes(3);
    expect(result.current.classLoadError).not.toBeNull();

    await act(async () => {
      await result.current.loadClassData(3);
    });
    expect(api.getClassRubric).toHaveBeenCalledTimes(4);
    expect(api.getClassRubric).toHaveBeenLastCalledWith(3);
  });
});
