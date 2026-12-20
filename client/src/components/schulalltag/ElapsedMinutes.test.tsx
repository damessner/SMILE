import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ElapsedMinutes } from './ElapsedMinutes';

describe('ElapsedMinutes', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-12T08:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
  });

  it('updates elapsed minutes on timer ticks and cleans up on unmount', () => {
    const { unmount } = render(
      <span data-testid="elapsed">
        <ElapsedMinutes sentAt="2026-10-12T08:00:00.000Z" />
      </span>,
    );

    expect(screen.getByTestId('elapsed')).toHaveTextContent('1 min');
    expect(vi.getTimerCount()).toBe(1);

    act(() => {
      vi.advanceTimersByTime(2 * 60_000);
    });
    expect(screen.getByTestId('elapsed')).toHaveTextContent('2 min');

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('updates immediately when the page becomes visible again', () => {
    render(
      <span data-testid="elapsed">
        <ElapsedMinutes sentAt="2026-10-12T08:00:00.000Z" />
      </span>,
    );

    expect(screen.getByTestId('elapsed')).toHaveTextContent('1 min');

    vi.setSystemTime(new Date('2026-10-12T08:09:00.000Z'));
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(screen.getByTestId('elapsed')).toHaveTextContent('9 min');
  });

  it('renders aktiv for invalid timestamps', () => {
    render(
      <span data-testid="elapsed">
        <ElapsedMinutes sentAt="bad-date" />
      </span>,
    );

    expect(screen.getByTestId('elapsed')).toHaveTextContent('aktiv');
  });
});
