import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TimeoutItem } from '../../app/hooks/useBehaviorData';
import type { SchoolClass } from '../../types';
import {
  LernwerkstattHistoryPanel,
  buildTimeoutHistoryCsv,
  computeHistoryDateFrom,
} from './LernwerkstattHistoryPanel';

const getTimeoutHistoryMock = vi.fn();
const exportTimeoutHistoryCsvMock = vi.fn();

vi.mock('../../services/api', () => ({
  getTimeoutHistory: (...args: unknown[]) => getTimeoutHistoryMock(...args),
  exportTimeoutHistoryCsv: (...args: unknown[]) => exportTimeoutHistoryCsvMock(...args),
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
    exportTimeoutHistoryCsvMock.mockReset();
    getTimeoutHistoryMock.mockResolvedValue({
      items: [],
      total: 0,
      limit: 50,
      offset: 0,
      hasMore: false,
    });
    exportTimeoutHistoryCsvMock.mockResolvedValue({
      blob: new Blob(['\ufeff"Schüler*in"\r\n'], { type: 'text/csv;charset=utf-8' }),
      filename: 'lernwerkstatt_verlauf_2026-12-15.csv',
      truncated: false,
    });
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

  it('queries backend with paginated includeMeta params when class, kind, or date preset changes', async () => {
    const filteredRow = makeHistoryItem({
      id: 'h2',
      pupil_name: 'Elena Novak',
      class_id: 4,
      class_name: '4b',
      kind: 'cooldown',
      resolution_note: 'Gespräch geführt',
      resolved_by_short: 'KRA',
    });
    getTimeoutHistoryMock.mockResolvedValue({
      items: [filteredRow],
      total: 1,
      limit: 50,
      offset: 0,
      hasMore: false,
    });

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
          limit: 50,
          offset: 0,
          includeMeta: true,
          from: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        }),
      );
    });

    expect(await screen.findByText('Elena Novak')).toBeInTheDocument();
    expect(
      screen.getByText(/Rückmeldung: Gespräch geführt · Erledigt von KRA/),
    ).toBeInTheDocument();
  });

  it('reveals Von and Bis pickers for Benutzerdefiniert, queries both bounds, and rejects inverted ranges inline', async () => {
    getTimeoutHistoryMock.mockResolvedValue({
      items: [makeHistoryItem({ id: 'h-custom', pupil_name: 'Lukas Gruber' })],
      total: 1,
      limit: 50,
      offset: 0,
      hasMore: false,
    });

    render(
      <LernwerkstattHistoryPanel
        defaultHistory={[]}
        classes={CLASSES}
        refreshKey={0}
        canDeleteTimeout={() => false}
        onDeleteTimeout={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Zeitraum filtern'), { target: { value: 'custom' } });
    const fromInput = screen.getByLabelText('Von Datum');
    const toInput = screen.getByLabelText('Bis Datum');
    expect(fromInput).toBeInTheDocument();
    expect(toInput).toBeInTheDocument();

    fireEvent.change(fromInput, { target: { value: '2026-09-01' } });
    fireEvent.change(toInput, { target: { value: '2026-12-15' } });

    await waitFor(() => {
      expect(getTimeoutHistoryMock).toHaveBeenLastCalledWith({
        from: '2026-09-01',
        to: '2026-12-15',
        limit: 50,
        offset: 0,
        includeMeta: true,
      });
    });

    getTimeoutHistoryMock.mockClear();
    fireEvent.change(fromInput, { target: { value: '2026-12-20' } });

    expect(
      screen.getByText('Das Startdatum darf nicht nach dem Enddatum liegen.'),
    ).toBeInTheDocument();
    expect(getTimeoutHistoryMock).not.toHaveBeenCalled();
  });

  it('shows exact loaded/total count in header and appends next page without duplicates on Mehr laden', async () => {
    const initialItems = Array.from({ length: 50 }, (_, idx) =>
      makeHistoryItem({ id: `row-${idx}`, pupil_name: `Pupil ${idx}` }),
    );
    const secondPageItems = [
      // Duplicate of last item on page 1 must be deduplicated
      makeHistoryItem({ id: 'row-49', pupil_name: 'Pupil 49' }),
      makeHistoryItem({ id: 'row-50', pupil_name: 'Pupil 50' }),
      makeHistoryItem({ id: 'row-51', pupil_name: 'Pupil 51' }),
    ];

    getTimeoutHistoryMock.mockResolvedValueOnce({
      items: secondPageItems,
      total: 52,
      limit: 50,
      offset: 50,
      hasMore: false,
    });

    render(
      <LernwerkstattHistoryPanel
        defaultHistory={initialItems}
        defaultTotal={52}
        defaultHasMore={true}
        classes={CLASSES}
        refreshKey={0}
        canDeleteTimeout={() => false}
        onDeleteTimeout={vi.fn()}
      />,
    );

    expect(screen.getByTestId('history-count-badge')).toHaveTextContent('50 von 52 Einträgen');
    expect(screen.getByText('50 von 52 Einträgen geladen')).toBeInTheDocument();
    const loadMoreBtn = screen.getByRole('button', { name: /Mehr laden/i });
    expect(loadMoreBtn).toHaveTextContent('Mehr laden (2 weitere)');

    fireEvent.click(loadMoreBtn);

    await waitFor(() => {
      expect(getTimeoutHistoryMock).toHaveBeenCalledWith({
        limit: 50,
        offset: 50,
        includeMeta: true,
      });
    });

    expect(await screen.findByText('Pupil 50')).toBeInTheDocument();
    expect(screen.getByText('Pupil 51')).toBeInTheDocument();
    // Deduplicated: Pupil 49 only appears once
    expect(screen.getAllByText('Pupil 49')).toHaveLength(1);
    expect(screen.getByTestId('history-count-badge')).toHaveTextContent('52 Einträge');
  });

  it('exports all matching rows via server CSV endpoint with active filters and shows truncation notice', async () => {
    const createObjectUrlSpy = vi.fn(() => 'blob:mock-url');
    const revokeObjectUrlSpy = vi.fn();
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: createObjectUrlSpy,
      revokeObjectURL: revokeObjectUrlSpy,
    });

    getTimeoutHistoryMock.mockResolvedValue({
      items: [makeHistoryItem({ id: 'h-1', pupil_name: 'Lukas Gruber' })],
      total: 248,
      limit: 50,
      offset: 0,
      hasMore: true,
    });
    exportTimeoutHistoryCsvMock.mockResolvedValueOnce({
      blob: new Blob(['\ufeff"Schüler*in"\r\n'], { type: 'text/csv;charset=utf-8' }),
      filename: 'lernwerkstatt_verlauf_2026-12-15.csv',
      truncated: true,
    });

    render(
      <LernwerkstattHistoryPanel
        defaultHistory={[makeHistoryItem()]}
        classes={CLASSES}
        refreshKey={0}
        canDeleteTimeout={() => false}
        onDeleteTimeout={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Klasse filtern'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Zeitraum filtern'), { target: { value: 'custom' } });
    fireEvent.change(screen.getByLabelText('Von Datum'), { target: { value: '2026-09-01' } });
    fireEvent.change(screen.getByLabelText('Bis Datum'), { target: { value: '2026-12-15' } });

    const exportBtn = await screen.findByRole('button', { name: /CSV exportieren \(248\)/i });
    fireEvent.click(exportBtn);

    await waitFor(() => {
      expect(exportTimeoutHistoryCsvMock).toHaveBeenCalledWith({
        classId: 3,
        from: '2026-09-01',
        to: '2026-12-15',
      });
    });

    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:mock-url');
    expect(await screen.findByText(/auf 10\.000 Einträge begrenzt/i)).toBeInTheDocument();

    vi.unstubAllGlobals();
  });

  it('computes Austrian school year start date correctly', () => {
    expect(computeHistoryDateFrom('48h', new Date('2026-10-15T10:00:00Z'))).toBeUndefined();
    expect(computeHistoryDateFrom('custom', new Date('2026-10-15T10:00:00Z'))).toBeUndefined();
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

  it('renders the search-clear control via IconButton size="xs" with 24x24px bounds and hidden icon', () => {
    render(
      <LernwerkstattHistoryPanel
        defaultHistory={[makeHistoryItem()]}
        classes={CLASSES}
        refreshKey={0}
        canDeleteTimeout={() => false}
        onDeleteTimeout={vi.fn()}
      />,
    );

    const searchInput = screen.getByLabelText('Schüler*in im Verlauf suchen');
    fireEvent.change(searchInput, { target: { value: 'Jonas' } });

    const clearButton = screen.getByRole('button', { name: 'Suche leeren' });
    expect(clearButton).toHaveAttribute('type', 'button');
    expect(clearButton).toHaveClass('min-h-6', 'min-w-6', 'focus-ring');
    const icon = clearButton.querySelector('svg');
    expect(icon).not.toBeNull();
    expect(icon).toHaveAttribute('aria-hidden', 'true');

    fireEvent.click(clearButton);
    expect(searchInput).toHaveValue('');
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

  it('returns focus to the search input when clearing via keyboard on Suche leeren', async () => {
    const user = userEvent.setup();
    render(
      <LernwerkstattHistoryPanel
        defaultHistory={[makeHistoryItem()]}
        classes={CLASSES}
        refreshKey={0}
        canDeleteTimeout={() => false}
        onDeleteTimeout={vi.fn()}
      />,
    );

    const searchInput = screen.getByLabelText('Schüler*in im Verlauf suchen');
    await user.type(searchInput, 'Jonas');

    const clearBtn = screen.getByRole('button', { name: 'Suche leeren' });
    clearBtn.focus();
    expect(document.activeElement).toBe(clearBtn);

    await user.keyboard('{Enter}');

    expect(searchInput).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Suche leeren' })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(searchInput);
  });

  it('groups custom date range inputs in a fieldset and links dateRangeError via aria-invalid and aria-describedby', async () => {
    render(
      <LernwerkstattHistoryPanel
        defaultHistory={[]}
        classes={CLASSES}
        refreshKey={0}
        canDeleteTimeout={() => false}
        onDeleteTimeout={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Zeitraum filtern'), { target: { value: 'custom' } });

    const group = screen.getByRole('group', { name: 'Benutzerdefinierter Zeitraum' });
    expect(group.tagName).toBe('FIELDSET');

    const fromInput = screen.getByLabelText('Von Datum');
    const toInput = screen.getByLabelText('Bis Datum');
    expect(group).toContainElement(fromInput);
    expect(group).toContainElement(toInput);
    expect(fromInput).not.toHaveAttribute('aria-invalid');
    expect(toInput).not.toHaveAttribute('aria-invalid');
    expect(fromInput).not.toHaveAttribute('aria-describedby');
    expect(toInput).not.toHaveAttribute('aria-describedby');

    fireEvent.change(fromInput, { target: { value: '2026-12-20' } });
    fireEvent.change(toInput, { target: { value: '2026-12-10' } });

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Das Startdatum darf nicht nach dem Enddatum liegen.');
    const alertId = alert.getAttribute('id');
    expect(alertId).toBeTruthy();

    expect(fromInput).toHaveAttribute('aria-invalid', 'true');
    expect(toInput).toHaveAttribute('aria-invalid', 'true');
    expect(fromInput).toHaveAttribute('aria-describedby', alertId);
    expect(toInput).toHaveAttribute('aria-describedby', alertId);

    // Fixing either date clears aria-invalid and aria-describedby on both inputs
    fireEvent.change(toInput, { target: { value: '2026-12-22' } });

    await waitFor(() => {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
    expect(fromInput).not.toHaveAttribute('aria-invalid');
    expect(toInput).not.toHaveAttribute('aria-invalid');
    expect(fromInput).not.toHaveAttribute('aria-describedby');
    expect(toInput).not.toHaveAttribute('aria-describedby');
  });

  it('does not mark custom date range inputs as aria-invalid when a backend filterError occurs', async () => {
    getTimeoutHistoryMock.mockRejectedValue(new Error('Verlauf konnte nicht geladen werden.'));

    render(
      <LernwerkstattHistoryPanel
        defaultHistory={[]}
        classes={CLASSES}
        refreshKey={0}
        canDeleteTimeout={() => false}
        onDeleteTimeout={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Zeitraum filtern'), { target: { value: 'custom' } });
    const fromInput = screen.getByLabelText('Von Datum');
    const toInput = screen.getByLabelText('Bis Datum');

    fireEvent.change(fromInput, { target: { value: '2026-09-01' } });
    fireEvent.change(toInput, { target: { value: '2026-12-15' } });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Verlauf konnte nicht geladen werden.');
    expect(alert).not.toHaveAttribute('id');
    expect(fromInput).not.toHaveAttribute('aria-invalid');
    expect(toInput).not.toHaveAttribute('aria-invalid');
    expect(fromInput).not.toHaveAttribute('aria-describedby');
    expect(toInput).not.toHaveAttribute('aria-describedby');
  });
});
