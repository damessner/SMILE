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

    render(<AllClassesConferenceExportHarness classes={mockClasses} currentUser={mockUser} />);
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

function AllClassesConferenceExportHarness({
  classes,
  currentUser,
}: {
  classes: React.ComponentProps<typeof AllClassesConferenceExportModal>['classes'];
  currentUser: React.ComponentProps<typeof AllClassesConferenceExportModal>['currentUser'];
}) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        Gesamtexport öffnen
      </button>
      {open && (
        <AllClassesConferenceExportModal
          classes={classes}
          currentUser={currentUser}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
