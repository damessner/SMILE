import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TimeoutItem } from '../../app/hooks/useBehaviorData';
import type { SchoolClass } from '../../types';
import {
  LernwerkstattHistoryPanel,
  buildTimeoutHistoryCsv,
  computeHistoryDateFrom,
} from './LernwerkstattHistoryPanel';

const getTimeoutHistoryMock = vi.fn();

vi.mock('../../services/api', () => ({
  getTimeoutHistory: (...args: unknown[]) => getTimeoutHistoryMock(...args),
}));

const CLASSES: SchoolClass[] = [
  { id: 3, name: '3a', grade: 3, mySubjects: [] },
  { id: 4, name: '4b', grade: 4, mySubjects: [] },
];

function makeHistoryItem(overrides: Partial<TimeoutItem> = {}): TimeoutItem {
  return {
    id: 'h1',
    pupil_id: 10,
    class_id: 3,
    sent_by_teacher_id: 1,
    sent_at: '2026-10-12T08:10:00.000Z',
    task_assignment: 'Deutsch Arbeitsblatt S. 19',
    kind: 'timeout',
    status: 'resolved',
    pupil_name: 'Jonas Weber',
    class_name: '3a',
    sent_by_short: 'MEY',
    sent_by_name: 'Meyer',
    resolved_at: '2026-10-12T08:35:00.000Z',
    resolved_by: 2,
    resolved_by_short: 'HUB',
    resolution_note: 'Arbeitsauftrag ruhig erledigt',
    ...overrides,
  };
}

describe('LernwerkstattHistoryPanel', () => {
  beforeEach(() => {
    getTimeoutHistoryMock.mockReset();
    getTimeoutHistoryMock.mockResolvedValue([]);
  });

  it('displays resolution_note as Rückmeldung and resolved_by_short alongside task_assignment', () => {
    render(
      <LernwerkstattHistoryPanel
        defaultHistory={[makeHistoryItem()]}
        classes={CLASSES}
        refreshKey={0}
        canDeleteTimeout={() => false}
        onDeleteTimeout={vi.fn()}
      />,
    );

    expect(screen.getByText('Jonas Weber')).toBeInTheDocument();
    expect(screen.getByText(/Deutsch Arbeitsblatt S\. 19/)).toBeInTheDocument();
    expect(
      screen.getByText(/Rückmeldung: Arbeitsauftrag ruhig erledigt · Erledigt von HUB/),
    ).toBeInTheDocument();
    expect(getTimeoutHistoryMock).not.toHaveBeenCalled();
  });

  it('queries backend with filter params when class, kind, date preset, or search changes', async () => {
    const filteredRow = makeHistoryItem({
      id: 'h2',
      pupil_name: 'Elena Novak',
      class_id: 4,
      class_name: '4b',
      kind: 'cooldown',
      resolution_note: 'Gespräch geführt',
      resolved_by_short: 'KRA',
    });
    getTimeoutHistoryMock.mockResolvedValue([filteredRow]);

    render(
      <LernwerkstattHistoryPanel
        defaultHistory={[makeHistoryItem()]}
        classes={CLASSES}
        refreshKey={0}
        canDeleteTimeout={() => false}
        onDeleteTimeout={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Klasse filtern'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('Art filtern'), { target: { value: 'cooldown' } });
    fireEvent.change(screen.getByLabelText('Zeitraum filtern'), { target: { value: '30d' } });

    await waitFor(() => {
      expect(getTimeoutHistoryMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          classId: 4,
          kind: 'cooldown',
          limit: 200,
          from: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        }),
      );
    });

    expect(await screen.findByText('Elena Novak')).toBeInTheDocument();
    expect(
      screen.getByText(/Rückmeldung: Gespräch geführt · Erledigt von KRA/),
    ).toBeInTheDocument();
  });

  it('computes Austrian school year start date correctly', () => {
    expect(computeHistoryDateFrom('48h', new Date('2026-10-15T10:00:00Z'))).toBeUndefined();
    expect(computeHistoryDateFrom('7d', new Date('2026-10-15T10:00:00Z'))).toBe('2026-10-08');
    expect(computeHistoryDateFrom('30d', new Date('2026-10-15T10:00:00Z'))).toBe('2026-09-15');
    expect(computeHistoryDateFrom('school_year', new Date('2026-10-15T10:00:00Z'))).toBe(
      '2026-09-01',
    );
    expect(computeHistoryDateFrom('school_year', new Date('2026-03-15T10:00:00Z'))).toBe(
      '2025-09-01',
    );
  });

  it('builds CSV with all required columns and escapes formula injection prefixes', () => {
    const csv = buildTimeoutHistoryCsv([
      makeHistoryItem({
        pupil_name: '=CMD() Weber',
        task_assignment: '+1+1 Aufgabe',
        resolution_note: '@SUM(A1) erledigt',
        resolved_by_short: '-HUB',
      }),
    ]);

    const lines = csv.split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(
      '"Schüler*in";"Klasse";"Art";"Gesendet am";"Gesendet von";"Arbeitsauftrag / Notiz";"Erledigt am";"Erledigt von";"Rückmeldung"',
    );
    expect(lines[1]).toContain('"\'=CMD() Weber"');
    expect(lines[1]).toContain('"\'+1+1 Aufgabe"');
    expect(lines[1]).toContain('"\'@SUM(A1) erledigt"');
    expect(lines[1]).toContain('"\'-HUB"');
    expect(lines[1]).toContain('"Time-Out"');
    expect(lines[1]).toContain('"MEY"');
  });

  it('announces loading, filtered result counts, and zero-match messages in a persistent polite LiveRegion', async () => {
    let resolveFetch: ((rows: TimeoutItem[]) => void) | undefined;
    getTimeoutHistoryMock.mockImplementationOnce(
      () =>
        new Promise<TimeoutItem[]>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    render(
      <LernwerkstattHistoryPanel
        defaultHistory={[makeHistoryItem()]}
        classes={CLASSES}
        refreshKey={0}
        canDeleteTimeout={() => false}
        onDeleteTimeout={vi.fn()}
      />,
    );

    const statusRegion = screen.getByRole('status');
    expect(statusRegion).toHaveAttribute('aria-atomic', 'true');
    expect(statusRegion).toHaveClass('sr-only');
    expect(statusRegion).toBeEmptyDOMElement();

    const classSelect = screen.getByLabelText('Klasse filtern');
    classSelect.focus();
    fireEvent.change(classSelect, { target: { value: '4' } });

    await waitFor(
      () => {
        expect(statusRegion).toHaveTextContent('Lade Verlauf…');
      },
      { timeout: 1000 },
    );
    expect(document.activeElement).toBe(classSelect);

    resolveFetch?.([
      makeHistoryItem({ id: 'h2', pupil_name: 'Elena Novak', class_id: 4, class_name: '4b' }),
      makeHistoryItem({ id: 'h3', pupil_name: 'Lukas Hofer', class_id: 4, class_name: '4b' }),
    ]);

    await waitFor(
      () => {
        expect(statusRegion).toHaveTextContent('2 Lernwerkstatt-Einträge gefunden.');
      },
      { timeout: 1000 },
    );
    expect(screen.getByRole('status')).toBe(statusRegion);

    getTimeoutHistoryMock.mockResolvedValueOnce([]);
    fireEvent.change(screen.getByLabelText('Art filtern'), { target: { value: 'cooldown' } });

    await waitFor(
      () => {
        expect(statusRegion).toHaveTextContent(
          'Keine Lernwerkstatt-Einträge für die gewählten Filter gefunden.',
        );
      },
      { timeout: 1000 },
    );
    expect(screen.getByRole('status')).toBe(statusRegion);
  });
});
