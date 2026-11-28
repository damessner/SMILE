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
});
