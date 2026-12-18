import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TimeoutItem } from '../../app/hooks/useBehaviorData';
import type { SchoolClass } from '../../types';
import {
  LernwerkstattHistoryPanel,
  buildTimeoutHistoryCsv,
  computeHistoryDateFrom,
} from './LernwerkstattHistoryPanel';

const getTimeoutHistoryPageMock = vi.fn();
const downloadTimeoutHistoryCsvMock = vi.fn();

vi.mock('../../services/api', () => ({
  getTimeoutHistoryPage: (...args: unknown[]) => getTimeoutHistoryPageMock(...args),
  downloadTimeoutHistoryCsv: (...args: unknown[]) => downloadTimeoutHistoryCsvMock(...args),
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
    tag_label: 'Unterrichtsstörung',
    ...overrides,
  };
}

describe('LernwerkstattHistoryPanel', () => {
  beforeEach(() => {
    getTimeoutHistoryPageMock.mockReset();
    downloadTimeoutHistoryCsvMock.mockReset();
    getTimeoutHistoryPageMock.mockResolvedValue({
      items: [],
      total: 0,
      hasMore: false,
      limit: 200,
      offset: 0,
    });
    downloadTimeoutHistoryCsvMock.mockResolvedValue({
      blob: new Blob(['\ufeff"Schüler*in"\r\n'], { type: 'text/csv;charset=utf-8' }),
      filename: 'lernwerkstatt_verlauf_2026-12-12.csv',
    });
  });

  it('displays resolution_note, resolved_by_short, tag_label, and no_show details consistently', () => {
    render(
      <LernwerkstattHistoryPanel
        defaultHistory={[
          makeHistoryItem(),
          makeHistoryItem({
            id: 'h-noshow',
            pupil_name: 'Lukas Gruber',
            task_assignment: 'Mathematik S. 42 Nr. 1–4',
            status: 'no_show',
            tag_label: 'Material vergessen',
            resolution_note: 'Nicht in der Lernwerkstatt erschienen',
            resolved_by_short: 'KRA',
          }),
        ]}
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
    expect(screen.getByText('Unterrichtsstörung')).toBeInTheDocument();

    expect(screen.getByText('Lukas Gruber')).toBeInTheDocument();
    expect(screen.getByText('Nicht erschienen')).toBeInTheDocument();
    expect(screen.getByText('Material vergessen')).toBeInTheDocument();
    expect(
      screen.getByText(/Rückmeldung: Nicht in der Lernwerkstatt erschienen · Erfasst von KRA/),
    ).toBeInTheDocument();
    expect(getTimeoutHistoryPageMock).not.toHaveBeenCalled();
  });

  it('queries backend with filter params and supports pagination via Mehr laden', async () => {
    const firstRow = makeHistoryItem({
      id: 'h2',
      pupil_name: 'Elena Novak',
      class_id: 4,
      class_name: '4b',
      kind: 'cooldown',
      resolution_note: 'Gespräch geführt',
      resolved_by_short: 'KRA',
    });
    const secondRow = makeHistoryItem({
      id: 'h3',
      pupil_name: 'Sofia Maier',
      class_id: 4,
      class_name: '4b',
      kind: 'cooldown',
      status: 'no_show',
      resolution_note: 'Eltern informiert',
      resolved_by_short: 'HUB',
    });
    getTimeoutHistoryPageMock.mockImplementation(async (params?: { offset?: number }) => {
      if ((params?.offset ?? 0) > 0) {
        return {
          items: [secondRow],
          total: 3,
          hasMore: false,
          limit: 200,
          offset: 1,
        };
      }
      return {
        items: [firstRow],
        total: 3,
        hasMore: true,
        limit: 200,
        offset: 0,
      };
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
      expect(getTimeoutHistoryPageMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          classId: 4,
          kind: 'cooldown',
          limit: 200,
          offset: 0,
          from: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        }),
      );
    });

    expect(await screen.findByText('Elena Novak')).toBeInTheDocument();
    expect(screen.getByText('1 von 3 Einträgen')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'CSV exportieren (3)' })).toBeInTheDocument();
    expect(
      screen.getByText('Zeige 1–1 von 3 Einträgen · CSV exportiert alle 3 Einträge'),
    ).toBeInTheDocument();

    const loadMoreBtn = screen.getByRole('button', { name: 'Mehr laden (2 weitere)' });
    fireEvent.click(loadMoreBtn);

    await waitFor(() => {
      expect(getTimeoutHistoryPageMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          classId: 4,
          kind: 'cooldown',
          limit: 200,
          offset: 1,
        }),
      );
    });

    expect(await screen.findByText('Sofia Maier')).toBeInTheDocument();
    expect(screen.getByText('Elena Novak')).toBeInTheDocument();
  });

  it('shows Erneut versuchen in filterError alert and retries active query without resetting filters', async () => {
    const recoveredRow = makeHistoryItem({ id: 'h-ok', pupil_name: 'Recovered Pupil' });
    getTimeoutHistoryPageMock
      .mockRejectedValueOnce(new Error('Verbindung kurz unterbrochen'))
      .mockResolvedValueOnce({
        items: [recoveredRow],
        total: 1,
        hasMore: false,
        limit: 200,
        offset: 0,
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

    fireEvent.change(screen.getByLabelText('Zeitraum filtern'), {
      target: { value: 'school_year' },
    });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Verbindung kurz unterbrochen');

    const retryBtn = screen.getByRole('button', { name: 'Erneut versuchen' });
    fireEvent.click(retryBtn);

    expect(await screen.findByText('Recovered Pupil')).toBeInTheDocument();
    expect((screen.getByLabelText('Zeitraum filtern') as HTMLSelectElement).value).toBe(
      'school_year',
    );
    expect(getTimeoutHistoryPageMock).toHaveBeenCalledTimes(2);
  });

  it('triggers server-side CSV download with active filter parameters', async () => {
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const createObjectURLMock = vi.fn().mockReturnValue('blob:mock-csv');
    const revokeObjectURLMock = vi.fn();
    URL.createObjectURL = createObjectURLMock;
    URL.revokeObjectURL = revokeObjectURLMock;
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    getTimeoutHistoryPageMock.mockResolvedValue({
      items: [makeHistoryItem()],
      total: 342,
      hasMore: true,
      limit: 200,
      offset: 0,
    });

    try {
      render(
        <LernwerkstattHistoryPanel
          defaultHistory={[]}
          classes={CLASSES}
          refreshKey={0}
          canDeleteTimeout={() => false}
          onDeleteTimeout={vi.fn()}
        />,
      );

      fireEvent.change(screen.getByLabelText('Klasse filtern'), { target: { value: '3' } });
      fireEvent.change(screen.getByLabelText('Zeitraum filtern'), {
        target: { value: 'school_year' },
      });

      const exportBtn = await screen.findByRole('button', { name: 'CSV exportieren (342)' });
      fireEvent.click(exportBtn);

      await waitFor(() => {
        expect(downloadTimeoutHistoryCsvMock).toHaveBeenCalledWith(
          expect.objectContaining({
            classId: 3,
            from: expect.stringMatching(/^\d{4}-09-01$/),
          }),
        );
      });
      expect(clickSpy).toHaveBeenCalledTimes(1);
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      clickSpy.mockRestore();
    }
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

  it('builds CSV with Status, Verhaltenstag, and formula injection escaping', () => {
    const csv = buildTimeoutHistoryCsv([
      makeHistoryItem({
        pupil_name: '=CMD() Weber',
        status: 'no_show',
        tag_label: 'Unterrichtsstörung',
        task_assignment: '+1+1 Aufgabe',
        resolution_note: '@SUM(A1) erledigt',
        resolved_by_short: '-HUB',
      }),
    ]);

    const lines = csv.split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(
      '"Schüler*in";"Klasse";"Art";"Status";"Verhaltenstag";"Gesendet am";"Gesendet von";"Arbeitsauftrag / Notiz";"Erledigt am";"Erledigt von";"Rückmeldung"',
    );
    expect(lines[1]).toContain('"\'=CMD() Weber"');
    expect(lines[1]).toContain('"Time-Out";"Nicht erschienen";"Unterrichtsstörung"');
    expect(lines[1]).toContain('"\'+1+1 Aufgabe"');
    expect(lines[1]).toContain('"\'@SUM(A1) erledigt"');
    expect(lines[1]).toContain('"\'-HUB"');
    expect(lines[1]).toContain('"MEY"');
  });
});
