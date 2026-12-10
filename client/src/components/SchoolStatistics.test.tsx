import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { SchoolStatistics } from './SchoolStatistics';
import * as api from '../services/api';
import type { User } from '../types';

vi.mock('../services/api', () => ({
  getStatistics: vi.fn(),
  getPupilBehaviorProfile: vi.fn(),
  savePupilBehaviorAction: vi.fn(),
  deletePupilBehaviorAction: vi.fn(),
}));

describe('SchoolStatistics component (minimalistic factual dashboard)', () => {
  const mockUser: User = {
    id: 'u1',
    username: 'teacher1',
    role: 'teacher',
  };

  const mockData = {
    classes: [{ id: 10, name: '3a', grade: 3 }],
    meta: { lastUntisSyncAt: new Date().toISOString() },
    pupils: [
      { id: 1, fullName: 'Anna Muster', conferenceDecision: { rank: 'Geselle' } },
      { id: 2, fullName: 'Ben Problem', conferenceDecision: { rank: 'Lehrling' } },
    ],
    cardsSummary: {
      totals: {
        green: 5,
        yellow: 2,
        red: 1,
        timeout: 1,
        cooldown: 1,
        total: 10,
      },
      incidentsByDayOfWeek: [
        { day: 1, dayName: 'Mo', count: 1 },
        { day: 2, dayName: 'Di', count: 0 },
        { day: 3, dayName: 'Mi', count: 2 },
        { day: 4, dayName: 'Do', count: 1 },
        { day: 5, dayName: 'Fr', count: 0 },
      ],
      incidentsByPeriod: [
        { period: 1, label: '1. Stunde', time: '07:45 - 08:35', count: 0 },
        { period: 2, label: '2. Stunde', time: '08:40 - 09:30', count: 1 },
        { period: 3, label: '3. Stunde', time: '09:45 - 10:35', count: 2 },
        { period: 4, label: '4. Stunde', time: '10:40 - 11:30', count: 1 },
        { period: 5, label: '5. Stunde', time: '11:35 - 12:25', count: 0 },
        { period: 6, label: '6. Stunde', time: '12:30 - 13:20', count: 0 },
      ],
      incidentsByDayPeriod: [
        [0, 1, 0, 0, 0, 0],
        [0, 0, 2, 0, 0, 0],
        [0, 0, 0, 1, 0, 0],
        [0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0],
      ],
    },
    classBreakdown: [
      {
        classId: 10,
        className: '3a',
        grade: 3,
        pupilCount: 2,
        green: 5,
        yellow: 2,
        red: 1,
        timeout: 1,
        cooldown: 1,
        totalCards: 10,
        totalIncidents: 4,
      },
    ],
    pupilCardStats: [
      {
        id: 1,
        fullName: 'Anna Muster',
        classId: 10,
        className: '3a',
        grade: 3,
        green: 5,
        yellow: 0,
        red: 0,
        timeout: 0,
        cooldown: 0,
        total: 5,
        stage: { level: 5, title: 'Auszeichnung', type: 'green' },
        trend14d: { prev: 2, curr: 1, delta: -1 },
        lastAction: null,
      },
      {
        id: 2,
        fullName: 'Ben Problem',
        classId: 10,
        className: '3a',
        grade: 3,
        green: 0,
        yellow: 2,
        red: 1,
        timeout: 1,
        cooldown: 1,
        total: 5,
        stage: { level: -5, title: 'Wiedergutmachung, Aufträge f.d. Gemeinschaft', type: 'red' },
        trend14d: { prev: 0, curr: 2, delta: 2 },
        lastAction: {
          date: new Date().toISOString(),
          stageLevel: -5,
          stageTitle: 'Gespräch in der Direktion',
          status: 'pending',
          notes: 'Elterngespräch vereinbart',
        },
      },
    ],
  };

  beforeEach(() => {
    vi.clearAllMocks();
    (api.getStatistics as any).mockResolvedValue(mockData);
  });

  it('renders top KPI cards with pure factual counts', async () => {
    render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);

    await waitFor(() => {
      expect(screen.getByText('Schulstatistik')).toBeInTheDocument();
    });

    // Totals
    expect(screen.getAllByText('5').length).toBeGreaterThanOrEqual(1); // green
    expect(screen.getAllByText('2').length).toBeGreaterThanOrEqual(1); // yellow
    expect(screen.getAllByText('1').length).toBeGreaterThanOrEqual(1); // red
    expect(screen.getAllByText('10').length).toBeGreaterThanOrEqual(1); // total
  });

  it('renders global and class colorful distribution bars with tooltip information', async () => {
    const { container } = render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);

    await waitFor(() => {
      expect(screen.getByText(/Gesamte Farb- & Vorfallsverteilung/i)).toBeInTheDocument();
    });

    // Check that colored segment divs exist in DOM
    expect(container.querySelector('.bg-emerald-500')).toBeInTheDocument();
    expect(container.querySelector('.bg-amber-400')).toBeInTheDocument();
    expect(container.querySelector('.bg-rose-500')).toBeInTheDocument();
    expect(container.querySelector('.bg-orange-500')).toBeInTheDocument();
    expect(container.querySelector('.bg-sky-400')).toBeInTheDocument();

    // Check class overview table
    expect(screen.getByText(/Klassenübersicht \(Karten & Vorfälle\)/i)).toBeInTheDocument();
    expect(screen.getAllByText('3a').length).toBeGreaterThanOrEqual(1);
  });

  it('renders temporal incident distribution (weekday and period)', async () => {
    render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);

    await waitFor(() => {
      expect(screen.getByText(/Vorfälle nach Wochentag/i)).toBeInTheDocument();
    });

    expect(screen.getByText(/Vorfälle nach Unterrichtsstunde/i)).toBeInTheDocument();
    // 'Mo' appears in the MiniBars AND in the heatmap row labels
    expect(screen.getAllByText('Mo').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('Fr').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('1. Std')).toBeInTheDocument();
  });

  it('renders searchable pupil table and filters by name and card type', async () => {
    const { container } = render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);

    // The pupil table is the last table (class overview first); the Hotspots
    // panel also lists pupil names, so scope assertions to the pupil table.
    const pupilTableText = () => {
      const tables = container.querySelectorAll('table');
      return tables[tables.length - 1]?.textContent ?? '';
    };

    await waitFor(() => {
      expect(pupilTableText()).toContain('Anna Muster');
      expect(pupilTableText()).toContain('Ben Problem');
    });

    // Search for Anna
    const searchInput = screen.getByPlaceholderText(/Schüler nach Name suchen.../i);
    fireEvent.change(searchInput, { target: { value: 'Anna' } });

    expect(pupilTableText()).toContain('Anna Muster');
    expect(pupilTableText()).not.toContain('Ben Problem');

    // Clear search
    fireEvent.change(searchInput, { target: { value: '' } });
    expect(pupilTableText()).toContain('Ben Problem');

    // Filter by yellow cards
    fireEvent.click(screen.getByRole('button', { name: /🟡 Gelb/i }));
    expect(pupilTableText()).not.toContain('Anna Muster');
    expect(pupilTableText()).toContain('Ben Problem');
  });

  it('renders the weekday × period heatmap with cell tooltips and sums', async () => {
    const { container } = render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);

    await waitFor(() => {
      expect(screen.getByText(/Heatmap: Wochentag/i)).toBeInTheDocument();
    });

    // heat cells exist and carry the count + tooltip
    const cells = container.querySelectorAll('.heat-cell');
    expect(cells.length).toBe(30); // 5 days × 6 periods
    const hot = container.querySelector('.heat-cell[data-hot]');
    expect(hot).not.toBeNull();
    expect(hot!.getAttribute('title')).toMatch(/Di, 3\. Stunde: 2 Vorfalle/);
    // row/col sums: total 4 appears in the footer
    expect(container.querySelector('.vt-stats')!.textContent).toContain('4');
    // hotspots panel renders the busiest class
    expect(screen.getByText(/Hotspots/i)).toBeInTheDocument();
    expect(screen.getByText(/Ø 5\.0\/Schüler/)).toBeInTheDocument();
  });

  it('renders the Untis sync badge from meta.lastUntisSyncAt', async () => {
    render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);

    await waitFor(() => {
      expect(screen.getByText(/Untis Sync: Heute/i)).toBeInTheDocument();
    });
  });

  it('renders the 4:1 positiv/intervention goal line and the Positiv-Anteil KPI', async () => {
    render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);

    await waitFor(() => {
      // green 5, interventions 2+1+1+1 = 5 -> 1.0 : 1 -> below the 4:1 goal
      expect(screen.getByText(/Positiv : Intervention = 1\.0 : 1/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/Noch unter Ziel/i)).toBeInTheDocument();
    // Positiv-Anteil KPI: 5 of 10 -> 50% (also appears as the green bar segment)
    expect(screen.getAllByText('50%').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Positiv-Anteil/)).toBeInTheDocument();
  });

  it('renders the computed heatmap peak chip (Schwerpunkt)', async () => {
    render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);

    await waitFor(() => {
      // matrix max is 2 at Di (index 1), period index 2 -> 3. Stunde
      expect(screen.getByText(/Schwerpunkt: Dienstag · 3\. Std \(2\)/i)).toBeInTheDocument();
    });
  });

  it('groups the class overview by Jahrgang with expandable class rows', async () => {
    const { container } = render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);

    await waitFor(() => {
      expect(screen.getByText('3. Jg.')).toBeInTheDocument();
    });
    expect(screen.getByText(/1 Klassen · 2 Sch\./i)).toBeInTheDocument();
    // class row is visible while the grade group is expanded
    const tables = container.querySelectorAll('table');
    const classTable = tables[0]!;
    expect(classTable.textContent).toContain('3a');

    // collapse the grade group -> class row disappears
    fireEvent.click(screen.getByText('3. Jg.'));
    expect(classTable.textContent).not.toContain('3a');
    // expand again
    fireEvent.click(screen.getByText('3. Jg.'));
    expect(classTable.textContent).toContain('3a');
  });

  it('renders Rang, Mahnstufe, Trend 14T and Maßnahme columns in the pupil table', async () => {
    const { container } = render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);

    const pupilTableText = () => {
      const tables = container.querySelectorAll('table');
      return tables[tables.length - 1]?.textContent ?? '';
    };

    await waitFor(() => {
      expect(pupilTableText()).toContain('Anna Muster');
    });

    // column headers
    expect(pupilTableText()).toContain('Rang');
    expect(pupilTableText()).toContain('Mahnstufe');
    expect(pupilTableText()).toContain('Trend 14T');
    expect(pupilTableText()).toContain('Maßnahme');

    // rank chips from pupils[].conferenceDecision
    expect(pupilTableText()).toContain('Geselle');
    expect(pupilTableText()).toContain('Lehrling');

    // Ben: stage level -5 -> stage title chip; Anna: level 5 -> no chip
    expect(pupilTableText()).toContain('Wiedergutmachung, Aufträge f.d. Gemeinschaft');

    // trend deltas: Anna -1, Ben +2
    expect(pupilTableText()).toContain('-1');
    expect(pupilTableText()).toContain('+2');

    // lastAction for Ben, none for Anna
    expect(pupilTableText()).toContain('Gespräch in der Direktion');
  });

  it('STRICT CONSTRAINT: no subjective evaluation and no mention of "Konferenz" in UI', async () => {
    const { container } = render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);

    await waitFor(() => {
      expect(screen.getByText('Schulstatistik')).toBeInTheDocument();
    });

    // Zero mention of Konferenz
    expect(container.textContent).not.toMatch(/konferenz/i);

    // No subjective rating terms
    expect(container.textContent).not.toMatch(/vorbildlich/i);
    expect(container.textContent).not.toMatch(/handlungsbedarf/i);
    expect(container.textContent).not.toMatch(/klimastatus/i);
    expect(container.textContent).not.toMatch(/förder.*radar/i);
  });

  it('triggers a single filtered API request when clicking period presets', async () => {
    render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);

    await waitFor(() => {
      expect(screen.getByText('Schulstatistik')).toBeInTheDocument();
    });

    // Initial unfiltered load ("Gesamt")
    expect(api.getStatistics).toHaveBeenCalledTimes(1);
    expect(api.getStatistics).toHaveBeenLastCalledWith('10');

    // Click "Diese Woche"
    fireEvent.click(screen.getByRole('button', { name: 'Diese Woche' }));
    await waitFor(() => {
      expect(api.getStatistics).toHaveBeenCalledTimes(2);
    });
    const weekArgs = (api.getStatistics as any).mock.calls[1];
    expect(weekArgs[0]).toBe('10');
    expect(weekArgs[1].startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(weekArgs[1].endDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(weekArgs[1].startDate <= weekArgs[1].endDate).toBe(true);

    // Click "Letzte 30 Tage"
    fireEvent.click(screen.getByRole('button', { name: 'Letzte 30 Tage' }));
    await waitFor(() => {
      expect(api.getStatistics).toHaveBeenCalledTimes(3);
    });
    const last30Args = (api.getStatistics as any).mock.calls[2];
    expect(last30Args[0]).toBe('10');
    expect(last30Args[1].startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(last30Args[1].endDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    // Click "Schuljahr"
    fireEvent.click(screen.getByRole('button', { name: 'Schuljahr' }));
    await waitFor(() => {
      expect(api.getStatistics).toHaveBeenCalledTimes(4);
    });
    const schoolYearArgs = (api.getStatistics as any).mock.calls[3];
    expect(schoolYearArgs[0]).toBe('10');
    expect(schoolYearArgs[1].startDate).toMatch(/^\d{4}-09-01$/);

    // Back to "Gesamt"
    fireEvent.click(screen.getByRole('button', { name: 'Gesamt' }));
    await waitFor(() => {
      expect(api.getStatistics).toHaveBeenCalledTimes(5);
    });
    expect(api.getStatistics).toHaveBeenLastCalledWith('10');
  });

  it('supports custom Von/Bis date inputs, validates inverted ranges, tags CSV filenames, and displays print header period', async () => {
    const createObjectURL = vi.fn(() => 'blob:mock-csv');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, writable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, writable: true });

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const originalCreateElement = document.createElement.bind(document);
    const anchors: HTMLAnchorElement[] = [];
    const createElementSpy = vi.spyOn(document, 'createElement').mockImplementation(((tagName: string, options?: ElementCreationOptions) => {
      const el = originalCreateElement(tagName, options);
      if (tagName.toLowerCase() === 'a') anchors.push(el as HTMLAnchorElement);
      return el;
    }) as typeof document.createElement);

    try {
      const { container } = render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);

      await waitFor(() => {
        expect(screen.getByText('Schulstatistik')).toBeInTheDocument();
      });

      // Activate custom range
      fireEvent.click(screen.getByRole('button', { name: 'Benutzerdefiniert' }));

      const vonInput = screen.getByLabelText('Von') as HTMLInputElement;
      const bisInput = screen.getByLabelText('Bis') as HTMLInputElement;
      expect(vonInput).toBeInTheDocument();
      expect(bisInput).toBeInTheDocument();

      // Enter valid custom range
      fireEvent.change(vonInput, { target: { value: '2026-10-01' } });
      fireEvent.change(bisInput, { target: { value: '2026-10-31' } });

      await waitFor(() => {
        expect(api.getStatistics).toHaveBeenLastCalledWith('10', {
          startDate: '2026-10-01',
          endDate: '2026-10-31',
        });
      });

      // Active period is shown in the header and print header
      expect(screen.getAllByText(/Zeitraum: 01\.10\.2026 – 31\.10\.2026/).length).toBeGreaterThanOrEqual(2);
      expect(container.querySelector('.print\\:block')?.textContent).toContain('01.10.2026 – 31.10.2026');

      // Export CSV -> filename includes start and end dates
      fireEvent.click(screen.getByRole('button', { name: /CSV/i }));
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(anchors.at(-1)?.download).toBe('schulstatistik_schueler_10_2026-10-01_2026-10-31.csv');

      // Enter inverted range -> inline German error, no additional API call
      const callsBeforeInvalid = (api.getStatistics as any).mock.calls.length;
      fireEvent.change(vonInput, { target: { value: '2026-11-10' } });
      fireEvent.change(bisInput, { target: { value: '2026-11-01' } });

      expect(screen.getByRole('alert')).toHaveTextContent(/Startdatum darf nicht nach dem Enddatum liegen/i);
      expect(api.getStatistics).toHaveBeenCalledTimes(callsBeforeInvalid);
    } finally {
      clickSpy.mockRestore();
      createElementSpy.mockRestore();
    }
  });

  it('renders clean zero state and empty heatmap message when selected range has no incidents', async () => {
    const emptyData = {
      ...mockData,
      meta: { lastUntisSyncAt: null, dateRange: { startDate: '2026-12-24', endDate: '2026-12-31' } },
      cardsSummary: {
        totals: { green: 0, yellow: 0, red: 0, timeout: 0, cooldown: 0, total: 0 },
        incidentsByDayOfWeek: [
          { day: 1, dayName: 'Mo', count: 0 },
          { day: 2, dayName: 'Di', count: 0 },
          { day: 3, dayName: 'Mi', count: 0 },
          { day: 4, dayName: 'Do', count: 0 },
          { day: 5, dayName: 'Fr', count: 0 },
        ],
        incidentsByPeriod: [
          { period: 1, label: '1. Stunde', time: '07:45 - 08:35', count: 0 },
          { period: 2, label: '2. Stunde', time: '08:40 - 09:30', count: 0 },
          { period: 3, label: '3. Stunde', time: '09:45 - 10:35', count: 0 },
          { period: 4, label: '4. Stunde', time: '10:40 - 11:30', count: 0 },
          { period: 5, label: '5. Stunde', time: '11:35 - 12:25', count: 0 },
          { period: 6, label: '6. Stunde', time: '12:30 - 13:20', count: 0 },
        ],
        incidentsByDayPeriod: [
          [0, 0, 0, 0, 0, 0],
          [0, 0, 0, 0, 0, 0],
          [0, 0, 0, 0, 0, 0],
          [0, 0, 0, 0, 0, 0],
          [0, 0, 0, 0, 0, 0],
        ],
      },
      classBreakdown: [
        {
          classId: 10,
          className: '3a',
          grade: 3,
          pupilCount: 2,
          green: 0,
          yellow: 0,
          red: 0,
          timeout: 0,
          cooldown: 0,
          totalCards: 0,
          totalIncidents: 0,
        },
      ],
      pupilCardStats: mockData.pupilCardStats.map((p) => ({
        ...p,
        green: 0,
        yellow: 0,
        red: 0,
        timeout: 0,
        cooldown: 0,
        total: 0,
      })),
    };
    (api.getStatistics as any).mockResolvedValueOnce(emptyData);

    render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);

    await waitFor(() => {
      expect(screen.getByText('Keine Vorfälle im gewählten Zeitraum.')).toBeInTheDocument();
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getAllByText('0').length).toBeGreaterThanOrEqual(5);
  });
});
