import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TimeoutItem } from '../../app/hooks/useBehaviorData';
import { LernwerkstattPanel } from './LernwerkstattPanel';

function makeTimeoutItem(overrides: Partial<TimeoutItem> = {}): TimeoutItem {
  return {
    id: 'to-1',
    pupil_id: 10,
    class_id: 3,
    sent_by_teacher_id: 1,
    sent_at: '2026-10-12T08:00:00.000Z',
    task_assignment: 'Mathe Buch S. 42 Nr. 3',
    kind: 'timeout',
    status: 'active',
    arrived_at: null,
    pupil_name: 'Lukas Berger',
    class_name: '3a',
    sent_by_short: 'MEY',
    sent_by_name: 'Meyer',
    ...overrides,
  };
}

function renderPanel(activeTimeouts: TimeoutItem[]) {
  return render(
    <LernwerkstattPanel
      activeTimeouts={activeTimeouts}
      loadingTimeouts={false}
      timeoutsError={null}
      onRefresh={vi.fn()}
      onResolveTimeout={vi.fn()}
      onCheckInTimeout={vi.fn()}
      onNoShowTimeout={vi.fn()}
      canDeleteTimeout={() => false}
      onDeleteTimeout={vi.fn()}
    />,
  );
}

describe('LernwerkstattPanel', () => {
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

  it('ticks transit minutes live and transitions to overdue at 5 minutes', () => {
    renderPanel([makeTimeoutItem({ sent_at: '2026-10-12T08:00:00.000Z' })]);

    expect(screen.getByText(/Unterwegs · 0 Min\./)).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText(/Unterwegs · 1 Min\./)).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(3 * 60_000);
    });
    expect(screen.getByText(/Unterwegs · 4 Min\./)).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText(/Überfällig · 5 Min\./)).toBeInTheDocument();
  });

  it('clamps negative clock skew and invalid sent_at timestamps to 0 Min.', () => {
    renderPanel([
      makeTimeoutItem({ id: 'skew', pupil_name: 'Mia Huber', sent_at: '2026-10-12T08:05:00.000Z' }),
      makeTimeoutItem({ id: 'bad', pupil_name: 'Paul Gruber', sent_at: 'invalid-timestamp' }),
    ]);

    const badges = screen.getAllByText(/Unterwegs · 0 Min\./);
    expect(badges).toHaveLength(2);
  });

  it('tears down interval timers when idle, when all entries arrive, and on unmount', () => {
    const { rerender, unmount } = renderPanel([]);
    expect(vi.getTimerCount()).toBe(0);

    const arrivedItem = makeTimeoutItem({ arrived_at: '2026-10-12T08:01:00.000Z' });
    rerender(
      <LernwerkstattPanel
        activeTimeouts={[arrivedItem]}
        loadingTimeouts={false}
        timeoutsError={null}
        onRefresh={vi.fn()}
        onResolveTimeout={vi.fn()}
        onCheckInTimeout={vi.fn()}
        onNoShowTimeout={vi.fn()}
        canDeleteTimeout={() => false}
        onDeleteTimeout={vi.fn()}
      />,
    );
    expect(vi.getTimerCount()).toBe(0);

    const unarrivedItem = makeTimeoutItem({ arrived_at: null });
    rerender(
      <LernwerkstattPanel
        activeTimeouts={[unarrivedItem]}
        loadingTimeouts={false}
        timeoutsError={null}
        onRefresh={vi.fn()}
        onResolveTimeout={vi.fn()}
        onCheckInTimeout={vi.fn()}
        onNoShowTimeout={vi.fn()}
        canDeleteTimeout={() => false}
        onDeleteTimeout={vi.fn()}
      />,
    );
    expect(vi.getTimerCount()).toBe(1);

    rerender(
      <LernwerkstattPanel
        activeTimeouts={[{ ...unarrivedItem, arrived_at: '2026-10-12T08:02:00.000Z' }]}
        loadingTimeouts={false}
        timeoutsError={null}
        onRefresh={vi.fn()}
        onResolveTimeout={vi.fn()}
        onCheckInTimeout={vi.fn()}
        onNoShowTimeout={vi.fn()}
        canDeleteTimeout={() => false}
        onDeleteTimeout={vi.fn()}
      />,
    );
    expect(vi.getTimerCount()).toBe(0);

    rerender(
      <LernwerkstattPanel
        activeTimeouts={[unarrivedItem]}
        loadingTimeouts={false}
        timeoutsError={null}
        onRefresh={vi.fn()}
        onResolveTimeout={vi.fn()}
        onCheckInTimeout={vi.fn()}
        onNoShowTimeout={vi.fn()}
        canDeleteTimeout={() => false}
        onDeleteTimeout={vi.fn()}
      />,
    );
    expect(vi.getTimerCount()).toBe(1);

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('refreshes elapsed time immediately when document becomes visible again', () => {
    renderPanel([makeTimeoutItem({ sent_at: '2026-10-12T08:00:00.000Z' })]);
    expect(screen.getByText(/Unterwegs · 0 Min\./)).toBeInTheDocument();

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    vi.setSystemTime(new Date('2026-10-12T08:06:00.000Z'));

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(screen.getByText(/Überfällig · 6 Min\./)).toBeInTheDocument();
  });

  it('renders the intake action button when onOpenIntake is provided', () => {
    const onOpenIntake = vi.fn();
    render(
      <LernwerkstattPanel
        activeTimeouts={[]}
        loadingTimeouts={false}
        timeoutsError={null}
        onRefresh={vi.fn()}
        onOpenIntake={onOpenIntake}
        onResolveTimeout={vi.fn()}
        onCheckInTimeout={vi.fn()}
        onNoShowTimeout={vi.fn()}
        canDeleteTimeout={() => false}
        onDeleteTimeout={vi.fn()}
      />,
    );

    const btn = screen.getByRole('button', { name: /Schüler\*in eintragen/i });
    act(() => {
      btn.click();
    });
    expect(onOpenIntake).toHaveBeenCalledTimes(1);
  });

  it('shows Angekommen in green without resolve button once a pupil has arrived', () => {
    renderPanel([
      makeTimeoutItem({
        arrived_at: '2026-10-12T08:03:00.000Z',
      }),
    ]);

    const arrivedBadge = screen.getByTestId('lw-arrived-badge');
    expect(arrivedBadge).toHaveTextContent('Angekommen');
    expect(arrivedBadge.className).toContain('text-positive');
    expect(screen.queryByRole('button', { name: /Arbeitsauftrag erledigt/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Angekommen/i })).toBeNull();
  });
});
