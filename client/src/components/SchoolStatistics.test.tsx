import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { SchoolStatistics } from './SchoolStatistics';
import { ToastProvider } from './Toast';
import { ConfirmProvider } from './ConfirmDialog';
import * as api from '../services/api';
import type { User } from '../types';

vi.mock('../services/api', () => ({
  getStatistics: vi.fn(),
  getStatisticsIncidents: vi.fn(),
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
    window.history.replaceState({}, '', '/');
    (api.getStatistics as any).mockResolvedValue(mockData);
    (api.getStatisticsIncidents as any).mockResolvedValue({
      items: [],
      total: 0,
      limit: 50,
      offset: 0,
      hasMore: false,
    });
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
    expect(container.querySelector('.bg-positive')).toBeInTheDocument();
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
    // hotspots panel renders the busiest class by incidents per pupil (4 / 2 = 2.0)
    expect(screen.getByText(/Hotspots/i)).toBeInTheDocument();
    expect(screen.getByText(/Ø 2\.0\/Schüler/)).toBeInTheDocument();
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

  it('exposes native keyboard-accessible buttons for grade expansion and class filtering', async () => {
    const user = userEvent.setup();
    const { container } = render(<SchoolStatistics initialClassId={null} currentUser={mockUser} />);

    await waitFor(() => {
      expect(screen.getByText('3. Jg.')).toBeInTheDocument();
    });

    const classTable = container.querySelectorAll('table')[0]!;

    // Grade summary row exposes a native button with aria-expanded
    const gradeButton = within(classTable).getByRole('button', { name: /3\. Jg\./i });
    expect(gradeButton).toHaveAttribute('type', 'button');
    expect(gradeButton).toHaveAttribute('aria-expanded', 'true');
    expect(gradeButton).toHaveClass('focus-ring');

    // Keyboard activation (Enter) collapses the grade group
    gradeButton.focus();
    await user.keyboard('{Enter}');
    expect(gradeButton).toHaveAttribute('aria-expanded', 'false');
    expect(classTable.textContent).not.toContain('3a');

    // Keyboard activation (Space) expands the grade group again
    await user.keyboard(' ');
    expect(gradeButton).toHaveAttribute('aria-expanded', 'true');
    expect(classTable.textContent).toContain('3a');

    // Class row exposes a native button with class name in aria-label and aria-current state
    const classButton = within(classTable).getByRole('button', { name: /Auf Klasse 3a filtern/i });
    expect(classButton).toHaveAttribute('type', 'button');
    expect(classButton).toHaveClass('focus-ring');
    expect(classButton).not.toHaveAttribute('aria-current');

    // Keyboard activation filters to class 3a and marks aria-current="true"
    classButton.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(api.getStatistics).toHaveBeenCalledWith('10');
      expect(classButton).toHaveAttribute('aria-current', 'true');
    });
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

  it('excludes zero-incident green pupils from Hotspots and hides Hotspots when all incidents are zero', async () => {
    const { container, unmount } = render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);

    await waitFor(() => {
      expect(screen.getByText(/Hotspots/i)).toBeInTheDocument();
    });

    const hotspotsHeading = screen.getByText('Hotspots');
    const hotspotsCard = hotspotsHeading.closest('.surface-1')!;
    expect(hotspotsCard.textContent).toContain('Klasse mit den meisten Vorfällen pro Schüler');
    expect(hotspotsCard.textContent).toContain('4 Vorfälle bei 2 Schülern');
    expect(hotspotsCard.textContent).toContain('Ø 2.0/Schüler');
    expect(hotspotsCard.textContent).toContain('Schüler mit den meisten Vorfällen');
    expect(hotspotsCard.textContent).toContain('Ben Problem');
    expect(hotspotsCard.textContent).toContain('4 Vorfälle');
    // Anna Muster has 5 green cards and 0 incidents -> must not appear in Hotspots
    expect(hotspotsCard.textContent).not.toContain('Anna Muster');

    unmount();

    // When all classes and pupils have 0 incidents (only green cards), hide HotspotsPanel
    (api.getStatistics as any).mockResolvedValue({
      ...mockData,
      classBreakdown: [
        {
          ...mockData.classBreakdown[0],
          yellow: 0,
          red: 0,
          timeout: 0,
          cooldown: 0,
          totalCards: 12,
          totalIncidents: 0,
        },
      ],
      pupilCardStats: [
        {
          ...mockData.pupilCardStats[0],
          green: 12,
          yellow: 0,
          red: 0,
          timeout: 0,
          cooldown: 0,
          total: 12,
        },
      ],
    });

    render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);
    await waitFor(() => {
      expect(screen.getByText('Schulstatistik')).toBeInTheDocument();
    });
    expect(screen.queryByText('Hotspots')).not.toBeInTheDocument();
    expect(container.textContent).not.toContain('Schüler mit den meisten Vorfällen');
  });

  it('uses amber for Meister, sky for Geselle, and rose for Lehrling rank chips', async () => {
    (api.getStatistics as any).mockResolvedValue({
      ...mockData,
      pupils: [
        { id: 1, fullName: 'Anna Muster', conferenceDecision: { rank: 'Meister' } },
        { id: 2, fullName: 'Ben Problem', conferenceDecision: { rank: 'Geselle' } },
        { id: 3, fullName: 'Clara Test', conferenceDecision: { rank: 'Lehrling' } },
      ],
      pupilCardStats: [
        mockData.pupilCardStats[0],
        mockData.pupilCardStats[1],
        {
          id: 3,
          fullName: 'Clara Test',
          classId: 10,
          className: '3a',
          grade: 3,
          green: 1,
          yellow: 1,
          red: 0,
          timeout: 0,
          cooldown: 0,
          total: 2,
          stage: null,
          trend14d: { prev: 1, curr: 1, delta: 0 },
          lastAction: null,
        },
      ],
    });

    render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);

    await waitFor(() => {
      expect(screen.getByText('Meister')).toBeInTheDocument();
    });

    const meisterChip = screen.getByText('Meister').closest('span[class*="chip-"]')!;
    const geselleChip = screen.getByText('Geselle').closest('span[class*="chip-"]')!;
    const lehrlingChip = screen.getByText('Lehrling').closest('span[class*="chip-"]')!;

    expect(meisterChip.className).toContain('--chip-amber-fg');
    expect(geselleChip.className).toContain('--chip-sky-fg');
    expect(lehrlingChip.className).toContain('--chip-rose-fg');
  });

  it('provides keyboard-accessible Jahrgang toggle and class filter buttons without double-firing', async () => {
    const { container } = render(<SchoolStatistics initialClassId={null} currentUser={mockUser} />);

    await waitFor(() => {
      expect(screen.getByText('3. Jg.')).toBeInTheDocument();
    });

    const gradeButton = screen.getByRole('button', { name: /3\. Jg\./i });
    expect(gradeButton).toHaveAttribute('type', 'button');
    expect(gradeButton).toHaveAttribute('aria-expanded', 'true');

    const classTable = container.querySelectorAll('table')[0]!;
    expect(classTable.textContent).toContain('3a');

    // Clicking the Jahrgang button toggles once (stopPropagation prevents double toggle)
    fireEvent.click(gradeButton);
    expect(gradeButton).toHaveAttribute('aria-expanded', 'false');
    expect(classTable.textContent).not.toContain('3a');

    fireEvent.click(gradeButton);
    expect(gradeButton).toHaveAttribute('aria-expanded', 'true');
    expect(classTable.textContent).toContain('3a');

    // Class row button filters to class 3a once without double-firing
    const callsBefore = (api.getStatistics as any).mock.calls.length;
    const classButton = screen.getByRole('button', { name: 'Auf Klasse 3a filtern' });
    expect(classButton).toHaveAttribute('type', 'button');
    fireEvent.click(classButton);

    await waitFor(() => {
      expect(api.getStatistics).toHaveBeenCalledWith('10');
    });
    expect((api.getStatistics as any).mock.calls.length).toBe(callsBefore + 1);
  });

  it('supports keyboard-accessible sorting on Rang, Mahnstufe, and Trend 14T with null values last', async () => {
    (api.getStatistics as any).mockResolvedValue({
      ...mockData,
      pupils: [
        { id: 1, fullName: 'Anna Muster', conferenceDecision: { rank: 'Geselle' } },
        { id: 2, fullName: 'Ben Problem', conferenceDecision: { rank: 'Lehrling' } },
        { id: 3, fullName: 'Clara Meister', conferenceDecision: { rank: 'Meister' } },
        { id: 4, fullName: 'Dora Unranked', conferenceDecision: null },
      ],
      pupilCardStats: [
        {
          ...mockData.pupilCardStats[0],
          id: 1,
          fullName: 'Anna Muster',
          green: 5,
          stage: { level: -1, title: 'Stufe 1', type: 'yellow' },
          trend14d: { prev: 2, curr: 1, delta: -1 },
        },
        {
          ...mockData.pupilCardStats[1],
          id: 2,
          fullName: 'Ben Problem',
          green: 0,
          stage: { level: -5, title: 'Stufe 5', type: 'red' },
          trend14d: { prev: 0, curr: 2, delta: 2 },
        },
        {
          id: 3,
          fullName: 'Clara Meister',
          classId: 10,
          className: '3a',
          grade: 3,
          green: 10,
          yellow: 0,
          red: 0,
          timeout: 0,
          cooldown: 0,
          total: 10,
          stage: { level: 5, title: 'Auszeichnung', type: 'green' },
          trend14d: { prev: 1, curr: 1, delta: 0 },
          lastAction: null,
        },
        {
          id: 4,
          fullName: 'Dora Unranked',
          classId: 10,
          className: '3a',
          grade: 3,
          green: 2,
          yellow: 0,
          red: 0,
          timeout: 0,
          cooldown: 0,
          total: 2,
          stage: null,
          trend14d: undefined,
          lastAction: null,
        },
      ],
    });

    const { container } = render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);

    const getPupilOrder = () => {
      const tables = container.querySelectorAll('table');
      const pupilTable = tables[tables.length - 1]!;
      return Array.from(pupilTable.querySelectorAll('tbody tr')).map(
        (tr) => tr.querySelector('th[scope="row"]')?.textContent?.trim(),
      );
    };

    await waitFor(() => {
      expect(getPupilOrder()).toEqual(['Clara Meister', 'Anna Muster', 'Dora Unranked', 'Ben Problem']);
    });

    // SortTh button labels stay distinct from card filter buttons
    expect(screen.getByRole('button', { name: 'Nach Gelb sortieren' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /🟡 Gelb/i })).toBeInTheDocument();

    // Sort by Rang (desc: Meister -> Geselle -> Lehrling -> unranked last)
    const rangBtn = screen.getByRole('button', { name: 'Nach Rang sortieren' });
    fireEvent.click(rangBtn);
    expect(getPupilOrder()).toEqual(['Clara Meister', 'Anna Muster', 'Ben Problem', 'Dora Unranked']);

    // Sort by Rang (asc: Lehrling -> Geselle -> Meister -> unranked still last)
    fireEvent.click(rangBtn);
    expect(getPupilOrder()).toEqual(['Ben Problem', 'Anna Muster', 'Clara Meister', 'Dora Unranked']);

    // Sort by Mahnstufe (desc: Stufe 5 -> Stufe 1 -> no Mahnstufe / positive stage at bottom)
    const stageBtn = screen.getByRole('button', { name: 'Nach Mahnstufe sortieren' });
    fireEvent.click(stageBtn);
    const stageDesc = getPupilOrder();
    expect(stageDesc.slice(0, 2)).toEqual(['Ben Problem', 'Anna Muster']);
    expect(stageDesc.slice(2).sort()).toEqual(['Clara Meister', 'Dora Unranked']);

    // Sort by Mahnstufe (asc: Stufe 1 -> Stufe 5 -> no Mahnstufe still at bottom)
    fireEvent.click(stageBtn);
    const stageAsc = getPupilOrder();
    expect(stageAsc.slice(0, 2)).toEqual(['Anna Muster', 'Ben Problem']);
    expect(stageAsc.slice(2).sort()).toEqual(['Clara Meister', 'Dora Unranked']);

    // Sort by Trend 14T (desc: +2 -> 0 -> -1 -> missing trend last)
    const trendBtn = screen.getByRole('button', { name: 'Nach Trend 14T sortieren' });
    fireEvent.click(trendBtn);
    expect(getPupilOrder()).toEqual(['Ben Problem', 'Clara Meister', 'Anna Muster', 'Dora Unranked']);

    // Sort by Trend 14T (asc: -1 -> 0 -> +2 -> missing trend still last)
    fireEvent.click(trendBtn);
    expect(getPupilOrder()).toEqual(['Anna Muster', 'Clara Meister', 'Ben Problem', 'Dora Unranked']);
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

  it('neutralizes formula-leading strings in CSV export while keeping negative trend deltas numeric', async () => {
    const formulaData = {
      ...mockData,
      pupils: [
        { id: 1, fullName: '+1+1', conferenceDecision: { rank: 'Geselle' } },
        { id: 2, fullName: 'Ben Problem', conferenceDecision: { rank: 'Lehrling' } },
      ],
      pupilCardStats: [
        {
          ...mockData.pupilCardStats[0],
          fullName: '+1+1',
          trend14d: { prev: 2, curr: 1, delta: -1 },
          lastAction: {
            date: new Date().toISOString(),
            stageLevel: -5,
            stageTitle: '=1+1',
            status: 'pending',
            notes: '',
          },
        },
        mockData.pupilCardStats[1],
      ],
    };
    (api.getStatistics as any).mockResolvedValueOnce(formulaData);

    let capturedBlob: Blob | null = null;
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((blob: Blob | MediaSource) => {
      capturedBlob = blob as Blob;
      return 'blob:mock-csv';
    });
    URL.revokeObjectURL = vi.fn();
    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    try {
      render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);

      await waitFor(() => {
        expect(screen.getByTitle('Gefilterte Schülerliste als CSV herunterladen')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTitle('Gefilterte Schülerliste als CSV herunterladen'));

      expect(capturedBlob).not.toBeNull();
      const csvText = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(capturedBlob!);
      });

      expect(csvText).toContain('"\'=1+1"');
      expect(csvText).toContain('"\'+1+1"');
      expect(csvText).not.toContain('"=1+1"');
      expect(csvText).not.toContain('"+1+1"');
      // Negative numeric trend14d.delta stays numeric (not single-quote prefixed)
      expect(csvText).toContain('";"-1";');
      expect(csvText).not.toContain('"\'-1"');
    } finally {
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      anchorClickSpy.mockRestore();
    }
  });

  it('does not render a duplicate Klassenauswahl bar and follows the controlled scope prop from ClassNavBar', async () => {
    const multiClassData = {
      ...mockData,
      classes: [
        { id: 10, name: '3a', grade: 3 },
        { id: 20, name: '3b', grade: 3 },
      ],
    };
    (api.getStatistics as any).mockResolvedValue(multiClassData);
    const onAvailableClassesChange = vi.fn();

    const { rerender } = render(
      <SchoolStatistics
        currentUser={mockUser}
        scope="all"
        onAvailableClassesChange={onAvailableClassesChange}
        classes={[{ id: 10, name: '3a', grade: 3 } as any]}
      />,
    );

    await waitFor(() => {
      expect(api.getStatistics).toHaveBeenCalledWith('all');
    });
    expect(screen.queryByRole('group', { name: 'Klassenauswahl' })).toBeNull();
    expect(screen.getByRole('group', { name: 'Zeitraumauswahl' })).toBeInTheDocument();
    expect(onAvailableClassesChange).toHaveBeenCalledWith(multiClassData.classes);

    // Parent updates scope to class 10 -> fetches class 10 stats
    rerender(
      <SchoolStatistics
        currentUser={mockUser}
        scope={10}
        onAvailableClassesChange={onAvailableClassesChange}
        classes={[{ id: 10, name: '3a', grade: 3 } as any]}
      />,
    );

    await waitFor(() => {
      expect(api.getStatistics).toHaveBeenCalledWith('10');
    });
    expect(screen.getByRole('button', { name: 'Auf Klasse 3a filtern' })).toHaveAttribute(
      'aria-current',
      'true',
    );

    // Parent updates scope back to 'all' -> fetches school-wide stats
    rerender(
      <SchoolStatistics
        currentUser={mockUser}
        scope="all"
        onAvailableClassesChange={onAvailableClassesChange}
        classes={[{ id: 10, name: '3a', grade: 3 } as any]}
      />,
    );

    await waitFor(() => {
      expect(api.getStatistics).toHaveBeenLastCalledWith('all');
    });
    expect(screen.getByRole('button', { name: 'Auf Klasse 3a filtern' })).not.toHaveAttribute(
      'aria-current',
    );
  });

  it('notifies onScopeChange and calls onSelectClass only for classes present in ClassNavBar when clicking class table rows', async () => {
    const multiClassData = {
      ...mockData,
      classes: [
        { id: 10, name: '3a', grade: 3 },
        { id: 99, name: '4c', grade: 4 },
      ],
      classBreakdown: [
        mockData.classBreakdown[0],
        {
          classId: 99,
          className: '4c',
          grade: 4,
          pupilCount: 1,
          green: 1,
          yellow: 0,
          red: 0,
          timeout: 0,
          cooldown: 0,
          totalCards: 1,
          totalIncidents: 0,
        },
      ],
    };
    (api.getStatistics as any).mockResolvedValue(multiClassData);
    const onSelectClass = vi.fn();
    const onScopeChange = vi.fn();

    render(
      <SchoolStatistics
        currentUser={mockUser}
        classes={[{ id: 10, name: '3a', grade: 3 } as any]}
        onSelectClass={onSelectClass}
        onScopeChange={onScopeChange}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Auf Klasse 3a filtern' })).toBeInTheDocument();
    });

    // Picking a class present in ClassNavBar syncs both scope and selected class
    fireEvent.click(screen.getByRole('button', { name: 'Auf Klasse 3a filtern' }));
    expect(onScopeChange).toHaveBeenCalledWith(10);
    expect(onSelectClass).toHaveBeenCalledTimes(1);
    expect(onSelectClass).toHaveBeenCalledWith(10);

    // Picking a school-wide class absent from ClassNavBar updates scope without calling onSelectClass
    fireEvent.click(screen.getByRole('button', { name: 'Auf Klasse 4c filtern' }));
    await waitFor(() => {
      expect(api.getStatistics).toHaveBeenCalledWith('99');
    });
    expect(onScopeChange).toHaveBeenCalledWith(99);
    expect(onSelectClass).toHaveBeenCalledTimes(1);
  });

  it('names KPI progressbars and marks stacked and mini-bar meters decorative', async () => {
    const { container } = render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);

    await waitFor(() => {
      expect(screen.getByText('Schulstatistik')).toBeInTheDocument();
    });

    const progressbars = screen.getAllByRole('progressbar');
    expect(progressbars.length).toBeGreaterThan(0);
    for (const bar of progressbars) {
      expect(bar.getAttribute('aria-label')?.trim()).toBeTruthy();
      expect(bar.getAttribute('aria-valuetext')).toMatch(/% aller Einträge$/);
    }

    const decorativeFills = container.querySelectorAll('.meter-fill[aria-hidden="true"]');
    expect(decorativeFills.length).toBeGreaterThan(0);
    for (const fill of decorativeFills) {
      expect(fill).not.toHaveAttribute('role');
    }
  });

  it('renders all eight sortable pupil columns as keyboard-accessible buttons inside <th aria-sort>', async () => {
    const user = userEvent.setup();
    render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);

    await waitFor(() => {
      expect(screen.getByText('Schulstatistik')).toBeInTheDocument();
    });

    const expectedLabels = [
      'Nach Klasse sortieren',
      'Nach Schüler sortieren',
      'Nach Grün sortieren',
      'Nach Gelb sortieren',
      'Nach Rot sortieren',
      'Nach Time-Out sortieren',
      'Nach Cool-Down sortieren',
      'Nach Gesamt sortieren',
    ];

    for (const label of expectedLabels) {
      const btn = screen.getByRole('button', { name: label });
      expect(btn).toHaveAttribute('type', 'button');
      expect(btn.closest('th')).toHaveAttribute('aria-sort');
    }

    // Default sort is green descending
    const greenTh = screen.getByRole('button', { name: 'Nach Grün sortieren' }).closest('th');
    expect(greenTh).toHaveAttribute('aria-sort', 'descending');

    // Keyboard activation with Enter and Space toggles sort order on yellow column
    const yellowBtn = screen.getByRole('button', { name: 'Nach Gelb sortieren' });
    const yellowTh = yellowBtn.closest('th');
    expect(yellowTh).toHaveAttribute('aria-sort', 'none');

    yellowBtn.focus();
    await user.keyboard('{Enter}');
    expect(yellowTh).toHaveAttribute('aria-sort', 'descending');
    expect(greenTh).toHaveAttribute('aria-sort', 'none');

    await user.keyboard(' ');
    expect(yellowTh).toHaveAttribute('aria-sort', 'ascending');

    // Filter button accessible name remains unique
    expect(screen.getByRole('button', { name: /🟡 Gelb/i })).toBeInTheDocument();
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

  it('opens the drill-down drawer when clicking a heatmap cell, weekday bar, or behavior tag and syncs URL', async () => {
    const taggedData = {
      ...mockData,
      tagBreakdown: [
        {
          tagId: 'tag-stoerung',
          targetType: 'yellow' as const,
          label: 'Unterrichtsstörung',
          isActive: true,
          count: 3,
        },
      ],
    };
    (api.getStatistics as any).mockResolvedValue(taggedData);
    (api.getStatisticsIncidents as any).mockResolvedValue({
      items: [
        {
          id: 'inc-1',
          source: 'card',
          type: 'yellow',
          pupilId: 2,
          pupilName: 'Ben Problem',
          classId: 10,
          className: '3a',
          teacherShort: 'MK',
          tagId: 'tag-stoerung',
          tagLabel: 'Unterrichtsstörung',
          note: 'Zwischenrufen in der 3. Stunde',
          timestamp: new Date(2026, 10, 3, 10, 0, 0).toISOString(),
          weekday: 2,
          period: 3,
        },
      ],
      total: 1,
      limit: 50,
      offset: 0,
      hasMore: false,
    });

    render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);
    await screen.findByText(/Heatmap: Wochentag/i);

    // Click heatmap cell Di, 3. Stunde
    const cellBtn = screen.getByTitle(/Di, 3\. Stunde: 2 Vorfalle/i);
    await userEvent.click(cellBtn);

    expect(cellBtn).toHaveAttribute('aria-pressed', 'true');
    await screen.findByText('Vorfälle: Di · 3. Stunde');
    expect(await screen.findByText('Zwischenrufen in der 3. Stunde')).toBeInTheDocument();
    expect(api.getStatisticsIncidents).toHaveBeenCalledWith(
      expect.objectContaining({
        classId: '10',
        weekday: 2,
        period: 3,
      }),
    );
    expect(window.location.search).toContain('day=2');
    expect(window.location.search).toContain('period=3');

    // Click behavior tag card
    const tagBtn = screen.getByRole('button', { name: /Unterrichtsstörung/i });
    await userEvent.click(tagBtn);
    expect(tagBtn).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => {
      expect(api.getStatisticsIncidents).toHaveBeenLastCalledWith(
        expect.objectContaining({
          tagId: 'tag-stoerung',
        }),
      );
    });
    expect(window.location.search).toContain('tagId=tag-stoerung');

    // Click weekday bar Mo
    const moBar = screen.getByTitle(/^Mo:/i);
    await userEvent.click(moBar);
    await waitFor(() => {
      expect(api.getStatisticsIncidents).toHaveBeenLastCalledWith(
        expect.objectContaining({
          weekday: 1,
          period: null,
        }),
      );
    });
  });

  it('filters class, jumps to Schulalltag, and opens PupilProfileModal on history tab from HotspotsPanel', async () => {
    const onNavigateToClass = vi.fn();
    (api.getPupilBehaviorProfile as any).mockResolvedValue({
      pupil: { id: 2, fullName: 'Ben Problem', classId: 10, className: '3a', currentRank: 'Lehrling' },
      calculation: { currentStage: -5, behaviorGrade: 'Wenig zufriedenstellend', positiveCount: 0, negativeCount: 4 },
      stages: [],
      cards: [],
      timeouts: [],
      actions: [],
    });

    render(
      <ToastProvider>
        <ConfirmProvider>
          <SchoolStatistics
            initialClassId={null}
            currentUser={mockUser}
            onNavigateToClass={onNavigateToClass}
          />
        </ConfirmProvider>
      </ToastProvider>,
    );
    await screen.findByText(/Hotspots/i);

    // Click hotspot class button to filter dashboard to class 10
    const hotspotClassBtn = screen.getByRole('button', { name: /3a.*Ø 2\.0\/Schüler/i });
    await userEvent.click(hotspotClassBtn);
    await waitFor(() => {
      expect(api.getStatistics).toHaveBeenLastCalledWith('10');
    });

    // Click direct Schulalltag jump link
    await userEvent.click(screen.getByRole('button', { name: /Klasse 3a im Schulalltag öffnen/i }));
    expect(onNavigateToClass).toHaveBeenCalledWith(10);

    // Click top pupil row -> opens PupilProfileModal directly on history tab
    const topPupilBtn = screen.getByRole('button', { name: /1\.\s*Ben Problem/i });
    await userEvent.click(topPupilBtn);
    await waitFor(() => {
      expect(api.getPupilBehaviorProfile).toHaveBeenCalledWith(2);
    });
    expect(await screen.findByText('Vergebene Verhaltenskarten')).toBeInTheDocument();
  });

  it('restores class, date range, and drill-down drawer from URL query parameters on mount', async () => {
    window.history.replaceState(
      {},
      '',
      '/?tab=statistics&class=10&startDate=2026-10-01&endDate=2026-10-31&day=2&period=3',
    );
    (api.getStatisticsIncidents as any).mockResolvedValue({
      items: [],
      total: 0,
      limit: 50,
      offset: 0,
      hasMore: false,
    });

    render(<SchoolStatistics currentUser={mockUser} />);

    await waitFor(() => {
      expect(api.getStatistics).toHaveBeenCalledWith('10', {
        startDate: '2026-10-01',
        endDate: '2026-10-31',
      });
    });
    await waitFor(() => {
      expect(api.getStatisticsIncidents).toHaveBeenCalledWith(
        expect.objectContaining({
          classId: '10',
          startDate: '2026-10-01',
          endDate: '2026-10-31',
          weekday: 2,
          period: 3,
        }),
      );
    });
    expect(await screen.findByText('Vorfälle: Di · 3. Stunde')).toBeInTheDocument();
  });

  it('announces share-link copy, pupil table search counts/empty state, and drill-down drawer status without moving focus', async () => {
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });

    let resolveIncidents: ((payload: unknown) => void) | undefined;
    (api.getStatisticsIncidents as any).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveIncidents = resolve;
        }),
    );

    render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);
    await screen.findByText('Schulstatistik');

    // 1. Share-link copy confirmation in persistent sr-only LiveRegion without moving focus
    const copyButton = screen.getByRole('button', { name: /Link kopieren/i });
    const statusRegionsBefore = screen.getAllByRole('status');
    expect(statusRegionsBefore.length).toBeGreaterThanOrEqual(2);
    for (const region of statusRegionsBefore) {
      expect(region).toHaveAttribute('aria-atomic', 'true');
      expect(region).toHaveClass('sr-only');
    }

    copyButton.focus();
    await userEvent.click(copyButton);
    await waitFor(() => {
      expect(
        screen
          .getAllByRole('status')
          .some((el) => el.textContent?.includes('Link in die Zwischenablage kopiert.')),
      ).toBe(true);
    });
    expect(document.activeElement).toBe(copyButton);

    // 2. Pupil table search announces debounced match count and empty state without moving focus
    const searchInput = screen.getByLabelText('Schüler nach Name suchen');
    searchInput.focus();
    await userEvent.type(searchInput, 'Anna');
    await waitFor(
      () => {
        expect(
          screen
            .getAllByRole('status')
            .some((el) => el.textContent?.includes('1 Schüler gefunden.')),
        ).toBe(true);
      },
      { timeout: 1000 },
    );
    expect(document.activeElement).toBe(searchInput);

    await userEvent.clear(searchInput);
    await userEvent.type(searchInput, 'Niemand');
    await waitFor(
      () => {
        expect(
          screen
            .getAllByRole('status')
            .some((el) => el.textContent?.includes('Keine Schüler gefunden.')),
        ).toBe(true);
      },
      { timeout: 1000 },
    );
    expect(document.activeElement).toBe(searchInput);

    // 3. Drill-down drawer announces loading, match count, and empty state without moving focus
    const cellBtn = screen.getByTitle(/Di, 3\. Stunde: 2 Vorfalle/i);
    await userEvent.click(cellBtn);

    const drawer = await screen.findByRole('complementary', { name: 'Vorfallsdetails' });
    const drawerStatus = within(drawer).getByRole('status');
    expect(drawerStatus).toHaveAttribute('aria-atomic', 'true');
    expect(drawerStatus).toHaveClass('sr-only');
    expect(drawerStatus).toHaveTextContent('Vorfälle werden geladen');

    resolveIncidents?.({
      items: [
        {
          id: 'inc-1',
          source: 'card',
          type: 'yellow',
          pupilId: 2,
          pupilName: 'Ben Problem',
          classId: 10,
          className: '3a',
          teacherShort: 'MK',
          tagId: 'tag-1',
          tagLabel: 'Störung',
          note: 'Zwischenrufen',
          timestamp: new Date(2026, 10, 3, 10, 0, 0).toISOString(),
          weekday: 2,
          period: 3,
        },
        {
          id: 'inc-2',
          source: 'card',
          type: 'red',
          pupilId: 2,
          pupilName: 'Ben Problem',
          classId: 10,
          className: '3a',
          teacherShort: 'SL',
          tagId: 'tag-1',
          tagLabel: 'Störung',
          note: 'Wiederholte Störung',
          timestamp: new Date(2026, 10, 3, 10, 15, 0).toISOString(),
          weekday: 2,
          period: 3,
        },
      ],
      total: 2,
      limit: 50,
      offset: 0,
      hasMore: false,
    });

    await waitFor(
      () => {
        expect(drawerStatus).toHaveTextContent('2 Vorfälle gefunden.');
      },
      { timeout: 1000 },
    );

    // Search inside drawer for zero matches
    (api.getStatisticsIncidents as any).mockResolvedValueOnce({
      items: [],
      total: 0,
      limit: 50,
      offset: 0,
      hasMore: false,
    });
    const drawerSearch = within(drawer).getByLabelText('Vorfälle durchsuchen');
    drawerSearch.focus();
    await userEvent.type(drawerSearch, 'unbekannt');

    await waitFor(
      () => {
        expect(drawerStatus).toHaveTextContent(
          'Keine passenden Vorfälle für diesen Filter gefunden.',
        );
      },
      { timeout: 1500 },
    );
    expect(document.activeElement).toBe(drawerSearch);
    expect(within(drawer).getByRole('status')).toBe(drawerStatus);
  });

  it('opens and toggles the drill-down drawer from card-type KPI tiles and legend chips while keeping Positiv-Anteil static', async () => {
    const user = userEvent.setup();
    (api.getStatisticsIncidents as any).mockResolvedValue({
      items: [
        {
          id: 'inc-yellow-1',
          source: 'card',
          type: 'yellow',
          pupilId: 2,
          pupilName: 'Ben Problem',
          classId: 10,
          className: '3a',
          teacherShort: 'MED',
          tagId: 'tag-stoerung',
          tagLabel: 'Unterrichtsstörung',
          note: 'Zwischenrufen',
          timestamp: new Date(2026, 10, 3, 10, 15, 0).toISOString(),
          weekday: 2,
          period: 3,
        },
      ],
      total: 1,
      limit: 50,
      offset: 0,
      hasMore: false,
    });

    render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);
    await screen.findByText('Schulstatistik');

    // Positiv-Anteil remains a static non-interactive container (not a button)
    const positiveShareHeading = screen.getByText(/Positiv-Anteil/i);
    expect(positiveShareHeading.closest('button')).toBeNull();
    await user.click(positiveShareHeading);
    expect(screen.queryByRole('complementary', { name: 'Vorfallsdetails' })).not.toBeInTheDocument();

    // Clicking the Gelb KPI tile opens the drawer filtered by cardType=yellow
    const yellowKpiBtn = screen.getByRole('button', { name: /Gelb: 2 Gelbe Karten/i });
    const yellowLegendBtn = screen.getByRole('button', { name: 'Gelb: 2' });
    expect(yellowKpiBtn).toHaveAttribute('aria-pressed', 'false');
    expect(yellowLegendBtn).toHaveAttribute('aria-pressed', 'false');

    await user.click(yellowKpiBtn);

    expect(yellowKpiBtn).toHaveAttribute('aria-pressed', 'true');
    expect(yellowLegendBtn).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByText('Vorfälle: Gelbe Karte')).toBeInTheDocument();
    expect(api.getStatisticsIncidents).toHaveBeenCalledWith(
      expect.objectContaining({
        classId: '10',
        cardType: 'yellow',
      }),
    );
    expect(window.location.search).toContain('cardType=yellow');

    // Clicking the active Gelb legend chip toggles the drawer closed
    await user.click(yellowLegendBtn);
    expect(screen.queryByRole('complementary', { name: 'Vorfallsdetails' })).not.toBeInTheDocument();
    expect(yellowKpiBtn).toHaveAttribute('aria-pressed', 'false');
    expect(yellowLegendBtn).toHaveAttribute('aria-pressed', 'false');
    expect(window.location.search).not.toContain('cardType=');

    // Clicking the Time-Out legend chip opens the drawer for timeout
    const timeoutLegendBtn = screen.getByRole('button', { name: 'Time-Out: 1' });
    const timeoutKpiBtn = screen.getByRole('button', { name: /Time-Out: 1 Time-Out Vorfälle/i });
    await user.click(timeoutLegendBtn);
    expect(timeoutLegendBtn).toHaveAttribute('aria-pressed', 'true');
    expect(timeoutKpiBtn).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByText('Vorfälle: Time-Out')).toBeInTheDocument();
    expect(api.getStatisticsIncidents).toHaveBeenLastCalledWith(
      expect.objectContaining({
        classId: '10',
        cardType: 'timeout',
      }),
    );
  });

  it('exports multi-page filtered incidents as UTF-8 BOM CSV with formula escaping and disables export when empty', async () => {
    const user = userEvent.setup();
    const makeIncident = (
      id: string,
      overrides: Partial<api.StatisticsIncidentItem> = {},
    ): api.StatisticsIncidentItem => ({
      id,
      source: 'card',
      type: 'yellow',
      pupilId: 2,
      pupilName: 'Ben Problem',
      classId: 10,
      className: '3a',
      teacherShort: 'MED',
      tagId: 'tag-1',
      tagLabel: 'Unterrichtsstörung',
      note: 'Hinweis',
      timestamp: new Date(2026, 4, 12, 9, 5, 0).toISOString(),
      weekday: 2,
      period: 2,
      ...overrides,
    });

    (api.getStatisticsIncidents as any).mockImplementation(
      async (params: api.StatisticsIncidentsParams) => {
        if (params.cardType === 'cooldown') {
          return { items: [], total: 0, limit: params.limit ?? 50, offset: 0, hasMore: false };
        }
        if (params.limit === 200 && (params.offset ?? 0) === 0) {
          return {
            items: [
              makeIncident('p1', {
                pupilName: '=SUM(A1:A2)',
                note: '+cmd|calc',
                tagLabel: '-danger',
                teacherShort: '@MED',
              }),
              makeIncident('p2', { pupilName: 'Lena Weber', note: 'Seite 1 Eintrag 2' }),
            ],
            total: 3,
            limit: 200,
            offset: 0,
            hasMore: true,
          };
        }
        if (params.limit === 200 && params.offset === 2) {
          return {
            items: [
              makeIncident('p3', {
                pupilName: 'Jonas Gruber',
                className: '2c',
                note: 'Seite 2 Eintrag',
                weekday: 4,
                period: 5,
              }),
            ],
            total: 3,
            limit: 200,
            offset: 2,
            hasMore: false,
          };
        }
        return {
          items: [makeIncident('p1')],
          total: 3,
          limit: 50,
          offset: 0,
          hasMore: true,
        };
      },
    );

    let capturedBlob: Blob | null = null;
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((blob: Blob | MediaSource) => {
      capturedBlob = blob as Blob;
      return 'blob:mock-incidents-csv';
    });
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const originalCreateElement = document.createElement.bind(document);
    const anchors: HTMLAnchorElement[] = [];
    const createElementSpy = vi
      .spyOn(document, 'createElement')
      .mockImplementation(((tagName: string, options?: ElementCreationOptions) => {
        const el = originalCreateElement(tagName, options);
        if (tagName.toLowerCase() === 'a') anchors.push(el as HTMLAnchorElement);
        return el;
      }) as typeof document.createElement);

    try {
      render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);
      await screen.findByText('Schulstatistik');

      // Open empty cooldown drawer -> CSV exportieren is disabled
      await user.click(screen.getByRole('button', { name: 'Cool-Down: 1' }));
      await screen.findByText('Vorfälle: Cool-Down');
      const drawer = screen.getByRole('complementary', { name: 'Vorfallsdetails' });
      const emptyExportBtn = within(drawer).getByRole('button', { name: /CSV exportieren/i });
      expect(emptyExportBtn).toBeDisabled();

      // Switch to yellow drawer with 3 items across 2 export pages
      await user.click(screen.getByRole('button', { name: /Gelb: 2 Gelbe Karten/i }));
      await screen.findByText('Vorfälle: Gelbe Karte');
      const exportBtn = within(drawer).getByRole('button', { name: /CSV exportieren/i });
      await waitFor(() => expect(exportBtn).toBeEnabled());

      await user.click(exportBtn);

      await waitFor(() => {
        expect(clickSpy).toHaveBeenCalledTimes(1);
      });
      expect(api.getStatisticsIncidents).toHaveBeenCalledWith(
        expect.objectContaining({ cardType: 'yellow', limit: 200, offset: 0 }),
      );
      expect(api.getStatisticsIncidents).toHaveBeenCalledWith(
        expect.objectContaining({ cardType: 'yellow', limit: 200, offset: 2 }),
      );
      expect(anchors.at(-1)?.download).toBe('schulstatistik_vorfaelle_10_yellow.csv');
      expect(capturedBlob).not.toBeNull();

      const csvBytes = await new Promise<Uint8Array>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(capturedBlob!);
      });
      // UTF-8 BOM: 0xEF, 0xBB, 0xBF
      expect(Array.from(csvBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
      const csvText = new TextDecoder('utf-8').decode(csvBytes.slice(3));

      expect(csvText).toContain('"Datum";"Typ";"Schüler";"Klasse";"Lehrkraft";"Tag";"Notiz";"Wochentag";"Stunde"');
      expect(csvText).toContain('"\'=SUM(A1:A2)"');
      expect(csvText).toContain('"\'+cmd|calc"');
      expect(csvText).toContain('"\'-danger"');
      expect(csvText).toContain('"\'@MED"');
      expect(csvText).toContain('"Jonas Gruber";"2c"');
      expect(csvText).toContain('"Do";"5. Stunde"');
    } finally {
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      clickSpy.mockRestore();
      createElementSpy.mockRestore();
    }
  });

  it('caps incident CSV export at 2,000 rows with a notice and cancels stale export on filter change', async () => {
    const user = userEvent.setup();
    const makeBatch = (offset: number, count: number): api.StatisticsIncidentItem[] =>
      Array.from({ length: count }, (_, idx) => ({
        id: `row-${offset + idx}`,
        source: 'card',
        type: 'red',
        pupilId: 2,
        pupilName: `Schüler ${offset + idx}`,
        classId: 10,
        className: '3a',
        teacherShort: 'MED',
        tagId: null,
        tagLabel: null,
        note: null,
        timestamp: new Date(2026, 4, 12, 9, 5, 0).toISOString(),
        weekday: 2,
        period: 2,
      }));

    let resolvePendingExport: ((value: api.StatisticsIncidentsResponse) => void) | null = null;
    (api.getStatisticsIncidents as any).mockImplementation(
      (params: api.StatisticsIncidentsParams) => {
        if (params.cardType === 'green' && params.limit === 200) {
          return new Promise<api.StatisticsIncidentsResponse>((resolve) => {
            resolvePendingExport = resolve;
          });
        }
        if (params.cardType === 'green') {
          return Promise.resolve({
            items: makeBatch(0, 1),
            total: 1,
            limit: 50,
            offset: 0,
            hasMore: false,
          });
        }
        if (params.limit === 200) {
          const offset = params.offset ?? 0;
          return Promise.resolve({
            items: makeBatch(offset, 200),
            total: 2500,
            limit: 200,
            offset,
            hasMore: offset + 200 < 2500,
          });
        }
        return Promise.resolve({
          items: makeBatch(0, 1),
          total: 2500,
          limit: 50,
          offset: 0,
          hasMore: true,
        });
      },
    );

    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:mock-cap-csv');
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    try {
      render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);
      await screen.findByText('Schulstatistik');

      // Open Red drawer with 2,500 total incidents -> export stops at 2,000 (10 pages × 200) and shows notice
      await user.click(screen.getByRole('button', { name: 'Rot: 1' }));
      await screen.findByText('Vorfälle: Rote Karte');
      const drawer = screen.getByRole('complementary', { name: 'Vorfallsdetails' });
      const exportBtn = within(drawer).getByRole('button', { name: /CSV exportieren/i });
      await waitFor(() => expect(exportBtn).toBeEnabled());

      await user.click(exportBtn);

      await waitFor(() => {
        expect(clickSpy).toHaveBeenCalledTimes(1);
      });
      expect(
        within(drawer).getByText(/Export auf 2[.\s]000 von 2[.\s]500 Vorfällen begrenzt/i),
      ).toBeInTheDocument();

      // Switch to Green drawer, start export, then change filter before export resolves -> stale export canceled
      await user.click(screen.getByRole('button', { name: 'Grün: 5' }));
      await screen.findByText('Vorfälle: Grüne Karte');
      const greenExportBtn = within(drawer).getByRole('button', { name: /CSV exportieren/i });
      await waitFor(() => expect(greenExportBtn).toBeEnabled());

      await user.click(greenExportBtn);
      await waitFor(() => expect(resolvePendingExport).not.toBeNull());

      // Change filter while green export is in-flight
      await user.click(screen.getByRole('button', { name: 'Rot: 1' }));
      await screen.findByText('Vorfälle: Rote Karte');

      // Now resolve the stale green export request -> must NOT trigger a second download
      resolvePendingExport!({
        items: makeBatch(0, 1),
        total: 1,
        limit: 200,
        offset: 0,
        hasMore: false,
      });
      await new Promise((r) => setTimeout(r, 20));
      expect(clickSpy).toHaveBeenCalledTimes(1);
    } finally {
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      clickSpy.mockRestore();
    }
  });

  it('reveals 14-day trend and lastAction details via keyboard-accessible InfoPopover triggers', async () => {
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <ConfirmProvider>
          <SchoolStatistics currentUser={mockUser} />
        </ConfirmProvider>
      </ToastProvider>,
    );

    const trendBtn = await screen.findByRole('button', { name: /\+2 – 14-Tage-Trend Details/ });
    expect(trendBtn).not.toHaveAttribute('title');
    trendBtn.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByText('Letzte 14 Tage: 2 Einträge · davor: 0')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByText('Letzte 14 Tage: 2 Einträge · davor: 0')).toBeNull();
    expect(document.activeElement).toBe(trendBtn);

    const lastActionBtn = screen.getByRole('button', {
      name: /Gespräch in der Direktion – Details zur letzten Maßnahme/,
    });
    expect(lastActionBtn).not.toHaveAttribute('title');
    await user.click(lastActionBtn);
    expect(
      screen.getByText(/Gespräch in der Direktion \(pending\).*Elterngespräch vereinbart/),
    ).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(
      screen.queryByText(/Gespräch in der Direktion \(pending\).*Elterngespräch vereinbart/),
    ).toBeNull();
    expect(document.activeElement).toBe(lastActionBtn);
  });

  it('debounces rapid drawer search typing into one API call, aborts superseded requests, and resets search immediately on filter switch', async () => {
    const signals: AbortSignal[] = [];
    const pendingResolvers: Array<(val: api.StatisticsIncidentsResponse) => void> = [];
    (api.getStatisticsIncidents as any).mockImplementation((params: api.StatisticsIncidentsParams) => {
      if (params.signal) signals.push(params.signal);
      if (params.q === 'Mathematik') {
        return new Promise<api.StatisticsIncidentsResponse>((resolve) => {
          pendingResolvers.push(resolve);
        });
      }
      return Promise.resolve({
        items: [],
        total: 0,
        limit: 50,
        offset: 0,
        hasMore: false,
      });
    });

    render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);
    await screen.findByText(/Heatmap: Wochentag/i);

    // Open drawer on Di, 3. Stunde
    const cellBtn = screen.getByTitle(/Di, 3\. Stunde: 2 Vorfalle/i);
    fireEvent.click(cellBtn);
    await waitFor(() => {
      expect(api.getStatisticsIncidents).toHaveBeenCalledTimes(1);
    });

    const searchInput = await screen.findByLabelText('Vorfälle durchsuchen');

    // Simulate rapid typing of a 10-character query ("Mathematik")
    const queryText = 'Mathematik';
    for (let i = 1; i <= queryText.length; i++) {
      fireEvent.change(searchInput, { target: { value: queryText.slice(0, i) } });
    }
    expect((searchInput as HTMLInputElement).value).toBe('Mathematik');

    // Before 200ms debounce elapses, no additional API call has fired
    expect(api.getStatisticsIncidents).toHaveBeenCalledTimes(1);

    // After debounce elapses, exactly ONE search API call fires
    await waitFor(
      () => {
        expect(api.getStatisticsIncidents).toHaveBeenCalledTimes(2);
      },
      { timeout: 1000 },
    );
    expect(api.getStatisticsIncidents).toHaveBeenLastCalledWith(
      expect.objectContaining({
        q: 'Mathematik',
        signal: expect.any(AbortSignal),
      }),
    );

    const inFlightSignal = signals.at(-1)!;
    expect(inFlightSignal.aborted).toBe(false);

    // Switching filter while the search request is in flight aborts it and immediately resets search
    const moBar = screen.getByTitle(/^Mo:/i);
    fireEvent.click(moBar);

    expect((searchInput as HTMLInputElement).value).toBe('');
    await waitFor(() => {
      expect(api.getStatisticsIncidents).toHaveBeenCalledTimes(3);
    });
    expect(inFlightSignal.aborted).toBe(true);
    expect(api.getStatisticsIncidents).toHaveBeenLastCalledWith(
      expect.objectContaining({
        weekday: 1,
        period: null,
        q: null,
      }),
    );

    // Resolving the aborted request does not overwrite or error
    for (const resolve of pendingResolvers) {
      resolve({ items: [], total: 99, limit: 50, offset: 0, hasMore: true });
    }
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('filters class, jumps to Schulalltag, and opens PupilProfileModal on history tab from HotspotsPanel', async () => {
    const onNavigateToClass = vi.fn();
    (api.getPupilBehaviorProfile as any).mockResolvedValue({
      pupil: { id: 2, fullName: 'Ben Problem', classId: 10, className: '3a', currentRank: 'Lehrling' },
      calculation: { currentStage: -5, behaviorGrade: 'Wenig zufriedenstellend', positiveCount: 0, negativeCount: 4 },
      stages: [],
      cards: [],
      timeouts: [],
      actions: [],
    });

    render(
      <ToastProvider>
        <ConfirmProvider>
          <SchoolStatistics
            initialClassId={null}
            currentUser={mockUser}
            onNavigateToClass={onNavigateToClass}
          />
        </ConfirmProvider>
      </ToastProvider>,
    );
    await screen.findByText(/Hotspots/i);

    // Click hotspot class button to filter dashboard to class 10
    const hotspotClassBtn = screen.getByRole('button', { name: /3a.*Ø 2\.0\/Schüler/i });
    await userEvent.click(hotspotClassBtn);
    await waitFor(() => {
      expect(api.getStatistics).toHaveBeenLastCalledWith('10');
    });

    // Click direct Schulalltag jump link
    await userEvent.click(screen.getByRole('button', { name: /Klasse 3a im Schulalltag öffnen/i }));
    expect(onNavigateToClass).toHaveBeenCalledWith(10);

    // Click top pupil row -> opens PupilProfileModal directly on history tab
    const topPupilBtn = screen.getByRole('button', { name: /1\.\s*Ben Problem/i });
    await userEvent.click(topPupilBtn);
    await waitFor(() => {
      expect(api.getPupilBehaviorProfile).toHaveBeenCalledWith(2);
    });
    expect(await screen.findByText('Vergebene Verhaltenskarten')).toBeInTheDocument();
  });

  it('restores class, date range, and drill-down drawer from URL query parameters on mount', async () => {
    window.history.replaceState(
      {},
      '',
      '/?tab=statistics&class=10&startDate=2026-10-01&endDate=2026-10-31&day=2&period=3',
    );
    (api.getStatisticsIncidents as any).mockResolvedValue({
      items: [],
      total: 0,
      limit: 50,
      offset: 0,
      hasMore: false,
    });

    render(<SchoolStatistics currentUser={mockUser} />);

    await waitFor(() => {
      expect(api.getStatistics).toHaveBeenCalledWith('10', {
        startDate: '2026-10-01',
        endDate: '2026-10-31',
      });
    });
    await waitFor(() => {
      expect(api.getStatisticsIncidents).toHaveBeenCalledWith(
        expect.objectContaining({
          classId: '10',
          startDate: '2026-10-01',
          endDate: '2026-10-31',
          weekday: 2,
          period: 3,
        }),
      );
    });
    expect(await screen.findByText('Vorfälle: Di · 3. Stunde')).toBeInTheDocument();
  });

  it('toggles cardType drill-down and syncs URL when clicking card-type KPI tiles while keeping Positiv-Anteil static', async () => {
    (api.getStatisticsIncidents as any).mockResolvedValue({
      items: [],
      total: 0,
      limit: 50,
      offset: 0,
      hasMore: false,
    });

    render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);
    await screen.findByText(/Positiv-Anteil/i);

    // Positiv-Anteil must NOT be a button
    expect(screen.queryByRole('button', { name: /Positiv-Anteil/i })).not.toBeInTheDocument();

    // All 5 card-type KPI tiles are interactive buttons with aria-pressed="false"
    const yellowTile = screen.getByRole('button', { name: /Gelb.*Gelbe Karten/i });
    expect(yellowTile).toHaveAttribute('aria-pressed', 'false');

    await userEvent.click(yellowTile);
    expect(yellowTile).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByText('Vorfälle: Gelbe Karte')).toBeInTheDocument();
    await waitFor(() => {
      expect(api.getStatisticsIncidents).toHaveBeenCalledWith(
        expect.objectContaining({ cardType: 'yellow' }),
      );
    });
    expect(window.location.search).toContain('cardType=yellow');

    // Clicking the active tile again closes the drawer and clears cardType from URL
    await userEvent.click(yellowTile);
    expect(yellowTile).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByText('Vorfälle: Gelbe Karte')).not.toBeInTheDocument();
    expect(window.location.search).not.toContain('cardType=');
  });

  it('renders stage_action items with Maßnahme badge and opens PupilProfileModal on the actions tab', async () => {
    const actionTagData = {
      ...mockData,
      tagBreakdown: [
        {
          tagId: 'tag-eltern',
          targetType: 'stage_action' as const,
          label: 'Elterngespräch',
          isActive: true,
          count: 1,
        },
      ],
    };
    (api.getStatistics as any).mockResolvedValue(actionTagData);
    (api.getStatisticsIncidents as any).mockResolvedValue({
      items: [
        {
          id: 'act-1',
          source: 'action',
          type: 'stage_action',
          pupilId: 2,
          pupilName: 'Ben Problem',
          classId: 10,
          className: '3a',
          teacherShort: 'MÜL',
          tagId: 'tag-eltern',
          tagLabel: 'Elterngespräch',
          stageTitle: 'Mahnstufe 1',
          status: 'completed',
          note: 'Gespräch mit Eltern zur Lernvereinbarung',
          timestamp: new Date(2026, 11, 11, 10, 15, 0).toISOString(),
          weekday: 5,
          period: 3,
        },
      ],
      total: 1,
      limit: 50,
      offset: 0,
      hasMore: false,
    });
    (api.getPupilBehaviorProfile as any).mockResolvedValue({
      pupil: { id: 2, fullName: 'Ben Problem', classId: 10, className: '3a', currentRank: 'Lehrling' },
      calculation: { currentStage: -5, behaviorGrade: 'Wenig zufriedenstellend', positiveCount: 0, negativeCount: 4 },
      stages: [],
      cards: [],
      timeouts: [],
      actions: [],
    });

    render(
      <ToastProvider>
        <ConfirmProvider>
          <SchoolStatistics initialClassId={10} currentUser={mockUser} />
        </ConfirmProvider>
      </ToastProvider>,
    );
    await screen.findByText('Häufigste Verhaltenstags');

    await userEvent.click(screen.getByRole('button', { name: /Elterngespräch/i }));
    expect(await screen.findByText('Vorfälle: Elterngespräch')).toBeInTheDocument();
    expect(await screen.findByText('Erledigt')).toBeInTheDocument();
    expect(screen.getByText('Mahnstufe 1')).toBeInTheDocument();
    expect(screen.getByText('Gespräch mit Eltern zur Lernvereinbarung')).toBeInTheDocument();

    const openActionsBtn = screen.getByRole('button', { name: /Maßnahmen öffnen/i });
    await userEvent.click(openActionsBtn);
    await waitFor(() => {
      expect(api.getPupilBehaviorProfile).toHaveBeenCalledWith(2);
    });
    expect(await screen.findByText('Noch keine Maßnahmen dokumentiert')).toBeInTheDocument();
  });


  it('documents negative-incident scope (Gelb, Rot, Time-Out) in Trend 14T tooltips', async () => {
    const trendData = {
      ...mockData,
      pupilCardStats: [
        {
          ...mockData.pupilCardStats[0],
          trend14d: { prev: 2, curr: 1, delta: -1 },
        },
      ],
    };
    (api.getStatistics as any).mockResolvedValue(trendData);

    render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);
    expect(
      await screen.findByRole('button', { name: /Negative Vorfälle \(Gelb, Rot, Time-Out\) — Letzte 14 Tage: 1 · davor: 2/i }),
    ).toBeInTheDocument();
  });

  it('moves focus to the drilldown heading on open, exposes a keyboard-focusable incident region, hands off focus when final Mehr laden unmounts, and restores focus to the trigger on Schließen', async () => {
    const user = userEvent.setup();
    (api.getStatisticsIncidents as any)
      .mockResolvedValueOnce({
        items: [
          {
            id: 'inc-1',
            source: 'card',
            type: 'yellow',
            pupilId: 2,
            pupilName: 'Ben Problem',
            classId: 10,
            className: '3a',
            teacherShort: 'MÜL',
            tagId: null,
            tagLabel: null,
            note: 'Erster Vorfall',
            timestamp: new Date(2026, 11, 10, 9, 0, 0).toISOString(),
            weekday: 4,
            period: 2,
          },
        ],
        total: 2,
        limit: 50,
        offset: 0,
        hasMore: true,
      })
      .mockResolvedValueOnce({
        items: [
          {
            id: 'inc-2',
            source: 'card',
            type: 'yellow',
            pupilId: 2,
            pupilName: 'Ben Problem',
            classId: 10,
            className: '3a',
            teacherShort: 'MÜL',
            tagId: null,
            tagLabel: null,
            note: 'Zweiter Vorfall',
            timestamp: new Date(2026, 11, 11, 10, 0, 0).toISOString(),
            weekday: 5,
            period: 3,
          },
        ],
        total: 2,
        limit: 50,
        offset: 1,
        hasMore: false,
      });

    render(<SchoolStatistics initialClassId={10} />);
    await screen.findByText('Schulstatistik');

    const yellowKpiTrigger = screen.getByRole('button', { name: /Gelbe Karten/i });
    yellowKpiTrigger.focus();
    await user.keyboard('{Enter}');

    const aside = await screen.findByRole('complementary', { name: 'Vorfallsdetails' });
    const heading = within(aside).getByRole('heading', { level: 2 });
    expect(heading).toHaveAttribute('tabindex', '-1');
    expect(document.activeElement).toBe(heading);

    expect(await within(aside).findByText('Erster Vorfall')).toBeInTheDocument();
    const scrollRegion = within(aside).getByRole('region', { name: /Vorfallsliste:/i });
    expect(scrollRegion).toHaveAttribute('tabindex', '0');
    expect(scrollRegion).toHaveClass('focus-ring', 'overflow-y-auto');

    const loadMoreBtn = within(aside).getByRole('button', { name: /Mehr laden/i });
    loadMoreBtn.focus();
    await user.keyboard('{Enter}');

    const secondIncident = await within(aside).findByText('Zweiter Vorfall');
    await waitFor(() => {
      expect(within(aside).queryByRole('button', { name: /Mehr laden/i })).not.toBeInTheDocument();
    });
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toContainElement(secondIncident);

    const closeBtn = within(aside).getByRole('button', { name: 'Schließen' });
    await user.click(closeBtn);

    await waitFor(() => {
      expect(screen.queryByRole('complementary', { name: 'Vorfallsdetails' })).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(yellowKpiTrigger);
  });

  it('falls back safely to the filter toolbar when the saved drilldown trigger is disconnected before Schließen', async () => {
    const user = userEvent.setup();
    (api.getStatisticsIncidents as any).mockResolvedValue({
      items: [],
      total: 0,
      limit: 50,
      offset: 0,
      hasMore: false,
    });

    render(<SchoolStatistics initialClassId={10} currentUser={mockUser} />);
    await screen.findByText('Schulstatistik');

    const yellowKpiTrigger = screen.getByRole('button', { name: /Gelbe Karten/i });
    yellowKpiTrigger.focus();
    await user.keyboard('{Enter}');

    const aside = await screen.findByRole('complementary', { name: 'Vorfallsdetails' });
    // Simulate the triggering element being removed from the DOM before the panel closes.
    yellowKpiTrigger.remove();

    const closeBtn = within(aside).getByRole('button', { name: 'Schließen' });
    await user.click(closeBtn);

    await waitFor(() => {
      expect(screen.queryByRole('complementary', { name: 'Vorfallsdetails' })).not.toBeInTheDocument();
    });
    const periodToolbar = screen.getByRole('group', { name: 'Zeitraumauswahl' });
    expect(document.activeElement).not.toBe(document.body);
    expect(periodToolbar).toContainElement(document.activeElement as HTMLElement);
  });
});
