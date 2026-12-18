import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useTimeoutEscalations } from './useTimeoutEscalations';

const getTimeoutEscalationsMock = vi.fn();

vi.mock('../../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/api')>();
  return {
    ...actual,
    getTimeoutEscalations: (...args: unknown[]) => getTimeoutEscalationsMock(...args),
  };
});

describe('useTimeoutEscalations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads escalations for homeroom teachers (hasKvClass = true) with readOnly flag', async () => {
    getTimeoutEscalationsMock.mockResolvedValueOnce({
      totalPendingCount: 2,
      readOnly: true,
      pendingEscalations: [],
      handledEscalations: [],
    });

    const user = { id: 'u-kv', username: 'kv', role: 'teacher' as const, teacherId: 7 };
    const { result } = renderHook(() => useTimeoutEscalations(user, false, true));

    await waitFor(() => expect(result.current.pendingTimeoutCount).toBe(2));
    expect(result.current.readOnly).toBe(true);
    expect(getTimeoutEscalationsMock).toHaveBeenCalledTimes(1);
  });

  it('does not fetch escalations for non-KV non-leadership teachers', () => {
    const user = { id: 'u-sub', username: 'sub', role: 'teacher' as const, teacherId: 8 };
    const { result } = renderHook(() => useTimeoutEscalations(user, false, false));

    expect(result.current.pendingTimeoutCount).toBe(0);
    expect(result.current.escalations).toBeNull();
    expect(getTimeoutEscalationsMock).not.toHaveBeenCalled();
  });
});
