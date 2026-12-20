import { useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AllClassesConferenceExportModal } from './AllClassesConferenceExportModal';
import type { SchoolClass, User } from '../types';
import * as api from '../services/api';

vi.mock('../services/api', () => ({
  getAllClasses: vi.fn(),
  getConferenceSummary: vi.fn(),
}));

const mockClasses: SchoolClass[] = [{ id: 1, name: '1A', grade: 1 }];
const mockUser: User = {
  id: 'u1',
  username: 'headmaster',
  role: 'admin',
};

describe('AllClassesConferenceExportModal accessibility', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getAllClasses).mockResolvedValue(mockClasses as any);
    vi.mocked(api.getConferenceSummary).mockResolvedValue({
      summary: [],
      totalClassTeachers: 4,
      isAuthorized: true,
    } as any);
  });

  it('exposes dialog semantics, preserves print IDs/classes, traps Tab, closes on Escape, and restores focus', async () => {
    const user = userEvent.setup();

    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Gesamtexport öffnen
          </button>
          {open && (
            <AllClassesConferenceExportModal
              classes={mockClasses}
              currentUser={mockUser}
              onClose={() => setOpen(false)}
            />
          )}
        </div>
      );
    }

    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Gesamtexport öffnen' });
    await user.click(trigger);

    const dialog = screen.getByRole('dialog', {
      name: /Gesamtexport Konferenz \(Alle Klassen\)/i,
    });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', 'all-classes-export-title');
    expect(dialog).toHaveAttribute('id', 'all-classes-export-card');

    const backdrop = document.getElementById('all-classes-export-modal-backdrop');
    expect(backdrop).not.toBeNull();
    expect(backdrop?.className).toContain('print:static');
    expect(backdrop?.className).toContain('print:bg-white');

    const portalRoot = document.querySelector('[data-print-modal-root="true"]');
    expect(portalRoot).not.toBeNull();
    expect(portalRoot?.parentElement).toBe(document.body);
    expect(portalRoot?.contains(backdrop)).toBe(true);
    expect(dialog.querySelector('style')?.textContent ?? '').not.toContain(
      'div#root > div > *:not(#all-classes-export-modal-backdrop)',
    );

    const closeBtn = screen.getByRole('button', { name: 'Schließen' });
    expect(closeBtn).toBeInTheDocument();

    // Wait for loading to finish so print/download buttons are enabled
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /HTML herunterladen/i })).toBeEnabled();
    });

    // Tab wraps from last button (Schließen) back to first button (Vollständig)
    closeBtn.focus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Vollständig' })).toHaveFocus();

    // Escape closes and restores focus to trigger
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('marks stacked distribution meters decorative without unnamed progressbar roles', async () => {
    vi.mocked(api.getConferenceSummary).mockResolvedValue({
      totalClassTeachers: 3,
      isAuthorized: true,
      summary: [
        {
          id: 10,
          fullName: 'Anna Muster',
          suggestedRank: 'Meister',
          finalRank: 'Meister',
          hasRedCardDemotion: false,
          isConfirmed: true,
          teacherVotes: [],
          voteStats: {
            Lehrling: 1,
            Geselle: 1,
            Meister: 2,
            pctLehrling: 25,
            pctGeselle: 25,
            pctMeister: 50,
          },
          cards: { green: [], yellow: [], red: [] },
        },
      ],
    } as never);

    const { baseElement } = render(
      <AllClassesConferenceExportModal
        classes={[{ id: 1, name: '3a', grade: 3 } as SchoolClass]}
        currentUser={{
          id: 'admin-1',
          username: 'slc',
          role: 'head_teacher',
          mustChangePassword: false,
        }}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /HTML herunterladen/i })).toBeEnabled();
      expect(screen.getByText('Anna Muster')).toBeInTheDocument();
      expect(baseElement.querySelectorAll('.meter-fill').length).toBeGreaterThanOrEqual(4);
    });

    const classPage = baseElement.querySelector('.print-class-page');
    expect(classPage).not.toBeNull();
    expect(classPage?.className).toContain('print-paper');
    const smileHeading = screen.getByText('SMILE');
    expect(smileHeading.className).toContain('text-accent');
    expect(smileHeading.className).not.toContain('text-on-accent');
    const classTitle = screen.getByRole('heading', { name: /Klasse 1A/i });
    expect(classTitle.className).toContain('text-accent');
    expect(classTitle.className).not.toContain('text-on-accent');

    expect(screen.queryByRole('progressbar')).toBeNull();
    const fills = baseElement.querySelectorAll('.meter-fill');
    expect(fills.length).toBeGreaterThanOrEqual(4);
    for (const fill of fills) {
      expect(fill).toHaveAttribute('aria-hidden', 'true');
      expect(fill).not.toHaveAttribute('role');
    }

    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        level: 2,
        name: /Gesamtexport Konferenz \(Alle Klassen\)/i,
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Klasse 1A' })).toBeInTheDocument();
  });
});

describe('AllClassesConferenceExportModal phase filters, live dates, print CSS, and retry', () => {
  const mixedSummary = [
    {
      id: 101,
      fullName: 'Lena Gruber',
      suggestedRank: 'Geselle',
      finalRank: 'Meister',
      hasRedCardDemotion: false,
      isConfirmed: true,
      teacherVotes: [],
      voteStats: {
        Lehrling: 0,
        Geselle: 2,
        Meister: 3,
        pctLehrling: 0,
        pctGeselle: 40,
        pctMeister: 60,
      },
      cards: { green: [], yellow: [], red: [] },
    },
    {
      id: 102,
      fullName: 'Lukas Hofer',
      suggestedRank: 'Lehrling',
      finalRank: null,
      hasRedCardDemotion: false,
      isConfirmed: false,
      teacherVotes: [],
      voteStats: {
        Lehrling: 3,
        Geselle: 1,
        Meister: 0,
        pctLehrling: 75,
        pctGeselle: 25,
        pctMeister: 0,
      },
      cards: { green: [], yellow: [], red: [] },
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getAllClasses).mockResolvedValue([
      { id: 1, name: '4A', grade: 4 },
    ] as any);
  });

  it('switches rows, columns, and rank counts between Vollständig, Vor Konferenz, and Nach Konferenz', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getConferenceSummary).mockResolvedValue({
      totalClassTeachers: 5,
      isAuthorized: true,
      round: {
        id: 'r-2026',
        name: '2. Semester 2025/26',
        isLocked: false,
        endsOn: '2026-06-15T12:00:00.000Z',
      },
      summary: mixedSummary,
    } as any);

    render(
      <AllClassesConferenceExportModal
        classes={[{ id: 1, name: '4A', grade: 4 }]}
        currentUser={mockUser}
        officialConferenceDate="2026-06-19T12:00:00.000Z"
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Lena Gruber')).toBeInTheDocument();
      expect(screen.getByText('Lukas Hofer')).toBeInTheDocument();
    });

    // Live round metadata from res.round fallback + officialConferenceDate prop, no hardcoded dates
    expect(screen.getByText(/2\. Semester 2025\/26/)).toBeInTheDocument();
    expect(screen.getByText(/15\.06\.2026/)).toBeInTheDocument();
    expect(screen.getByText(/19\.06\.2026/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('2026/27');
    expect(document.body.textContent).not.toContain('30.10.2026');
    expect(document.body.textContent).not.toContain('03.11.2026');

    // Vollständig shows all columns
    expect(screen.getByRole('columnheader', { name: 'Konferenz-Beschluss' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Vorschlag' })).toBeInTheDocument();

    // Vor Konferenz hides Konferenz-Beschluss and computes counts from suggestedRank (1 Lehrling, 1 Geselle, 0 Meister)
    await user.click(screen.getByRole('button', { name: 'Vor Konferenz' }));
    expect(screen.queryByRole('columnheader', { name: 'Konferenz-Beschluss' })).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Vorschlag' })).toBeInTheDocument();
    expect(screen.getByText('Lena Gruber')).toBeInTheDocument();
    expect(screen.getByText('Lukas Hofer')).toBeInTheDocument();

    // Nach Konferenz excludes unconfirmed Lukas Hofer and counts only confirmed finalRank (Meister = 100%)
    await user.click(screen.getByRole('button', { name: 'Nach Konferenz' }));
    expect(screen.getByText('Lena Gruber')).toBeInTheDocument();
    expect(screen.queryByText('Lukas Hofer')).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Konferenz-Beschluss' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Vorschlag' })).not.toBeInTheDocument();
    expect(
      screen.getByText(/Klassenstatistik \(1 bestätigte Beschlüsse · 1 offen\)/),
    ).toBeInTheDocument();
  });

  it('uses natural multi-page print pagination CSS without 275mm clipping', async () => {
    vi.mocked(api.getConferenceSummary).mockResolvedValue({
      totalClassTeachers: 4,
      isAuthorized: true,
      summary: mixedSummary,
    } as any);

    render(
      <AllClassesConferenceExportModal
        classes={[{ id: 1, name: '4A', grade: 4 }]}
        currentUser={mockUser}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Lena Gruber')).toBeInTheDocument();
    });

    const dialog = screen.getByRole('dialog');
    const styleText = dialog.querySelector('style')?.textContent ?? '';
    expect(styleText).not.toContain('275mm');
    expect(styleText).not.toContain('overflow: hidden');
    expect(styleText).toContain('display: table-header-group');
    expect(styleText).toContain('.print-signature-footer');
    expect(screen.getByText(/Automatischer Seitenumbruch je Klasse/i)).toBeInTheDocument();
  });

  it('retries only failed classes inline and re-enables export actions on success', async () => {
    const user = userEvent.setup();
    const twoClasses: SchoolClass[] = [
      { id: 1, name: '4A', grade: 4 },
      { id: 2, name: '3B', grade: 3 },
    ];
    vi.mocked(api.getAllClasses).mockResolvedValue(twoClasses as any);
    vi.mocked(api.getConferenceSummary).mockImplementation(async (classId) => {
      if (classId === 2) {
        throw new Error('Zeitüberschreitung');
      }
      return {
        totalClassTeachers: 4,
        isAuthorized: true,
        summary: [mixedSummary[0]],
      } as any;
    });

    render(
      <AllClassesConferenceExportModal
        classes={twoClasses}
        currentUser={mockUser}
        onClose={vi.fn()}
      />,
    );

    const retryButton = await screen.findByRole('button', {
      name: /Fehlgeschlagene Klassen erneut laden/i,
    });
    expect(retryButton).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Drucken \/ Als PDF speichern/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /HTML herunterladen/i })).toBeDisabled();
    expect(api.getConferenceSummary).toHaveBeenCalledTimes(2);

    // Resolve class 2 on retry
    vi.mocked(api.getConferenceSummary).mockResolvedValueOnce({
      totalClassTeachers: 5,
      isAuthorized: true,
      summary: [mixedSummary[1]],
    } as any);

    await user.click(retryButton);

    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: /Fehlgeschlagene Klassen erneut laden/i }),
      ).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Drucken \/ Als PDF speichern/i })).toBeEnabled();
      expect(screen.getByRole('button', { name: /HTML herunterladen/i })).toBeEnabled();
    });

    // Only the failed class (id: 2) was re-fetched
    expect(api.getConferenceSummary).toHaveBeenCalledTimes(3);
    expect(api.getConferenceSummary).toHaveBeenLastCalledWith(2);
    expect(screen.getByText('Lukas Hofer')).toBeInTheDocument();
  });
});
