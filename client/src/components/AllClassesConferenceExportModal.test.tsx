import React, { useState } from 'react';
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
});
