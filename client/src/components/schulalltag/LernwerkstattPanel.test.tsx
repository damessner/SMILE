import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TimeoutItem } from '../../app/hooks/useBehaviorData';
import { LernwerkstattPanel } from './LernwerkstattPanel';

function makeTimeout(overrides: Partial<TimeoutItem> = {}): TimeoutItem {
  return {
    id: 'h-1',
    pupil_id: 10,
    class_id: 3,
    sent_by_teacher_id: 1,
    sent_at: '2026-12-18T08:05:00.000Z',
    task_assignment: 'Mathe S. 42 Nr. 1–4',
    kind: 'timeout',
    status: 'resolved',
    pupil_name: 'Mia Gruber',
    class_name: '3B',
    sent_by_short: 'MÜL',
    sent_by_name: 'Müller',
    resolved_at: '2026-12-18T08:30:00.000Z',
    resolved_by: 2,
    resolved_by_short: 'KRA',
    resolution_note: 'Arbeitsauftrag vollständig erledigt',
    ...overrides,
  };
}

describe('LernwerkstattPanel 48-hour history', () => {
  it('maps no_show, resolved, and active statuses accurately and renders resolution_note and resolved_by_short', () => {
    const history: TimeoutItem[] = [
      makeTimeout({
        id: 'h-noshow',
        pupil_name: 'Lukas Berger',
        status: 'no_show',
        task_assignment: 'Mathe S. 42 Nr. 1–4',
        resolution_note: 'Nicht in der Lernwerkstatt erschienen',
        resolved_by_short: null,
      }),
      makeTimeout({
        id: 'h-resolved',
        pupil_name: 'Mia Gruber',
        kind: 'cooldown',
        status: 'resolved',
        task_assignment: 'Kurze Auszeit zur Beruhigung',
        resolution_note: 'Arbeitsauftrag vollständig erledigt',
        resolved_by_short: 'KRA',
      }),
      makeTimeout({
        id: 'h-active',
        pupil_name: 'Jonas Hofer',
        status: 'active',
        task_assignment: 'Deutsch S. 28',
        resolution_note: undefined,
        resolved_by_short: null,
      }),
    ];

    render(
      <LernwerkstattPanel
        activeTimeouts={[]}
        timeoutHistory={history}
        loadingTimeouts={false}
        timeoutsError={null}
        onRefresh={vi.fn()}
        onResolveTimeout={vi.fn()}
        canDeleteTimeout={() => false}
        onDeleteTimeout={vi.fn()}
      />,
    );

    const noShowLabel = screen.getByText('Nicht erschienen');
    expect(noShowLabel).toHaveClass('text-critical-soft');
    expect(
      screen.getByText('Rückmeldung: Nicht in der Lernwerkstatt erschienen'),
    ).toHaveClass('text-critical-soft');

    const resolvedLabel = screen.getByText('Erledigt');
    expect(resolvedLabel).toHaveClass('text-positive');
    expect(
      screen.getByText('Rückmeldung: Arbeitsauftrag vollständig erledigt · Erledigt von KRA'),
    ).toHaveClass('text-positive');

    const activeLabel = screen.getByText('Aktiv');
    expect(activeLabel).toHaveClass('text-accent');
  });
});
