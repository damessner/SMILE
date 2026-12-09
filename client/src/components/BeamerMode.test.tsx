import React, { useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BeamerMode } from './BeamerMode';
import { ToastProvider } from './Toast';
import * as api from '../services/api';

vi.mock('../services/api', () => ({
  getConferenceSummary: vi.fn(),
  lockVoting: vi.fn(),
  conferenceOverride: vi.fn(),
}));

const mockSummary = {
  isLocked: false,
  round: { name: 'Herbstkonferenz 2026', isLocked: false },
  summary: [
    {
      id: 1,
      fullName: 'Anna Muster',
      finalRank: 'Geselle',
      isConfirmed: false,
      subjectEvidence: [],
    },
  ],
};

describe('BeamerMode accessibility and nested dialog coordination', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getConferenceSummary).mockResolvedValue(mockSummary as any);
  });

  it('exposes dialog semantics and a close button even while loading, and closes on Escape', async () => {
    const user = userEvent.setup();
    // Keep promise pending to inspect loading state
    vi.mocked(api.getConferenceSummary).mockReturnValue(new Promise(() => {}));

    const onClose = vi.fn();
    render(
      <ToastProvider>
        <BeamerMode classId={1} className="2A" onClose={onClose} />
      </ToastProvider>,
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', 'beamer-mode-title');

    const closeBtn = screen.getByRole('button', { name: 'Schließen' });
    expect(closeBtn).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('isolates Escape to the nested Konferenzbeschluss modal, restores focus to Gavel, then closes BeamerMode on second Escape', async () => {
    const user = userEvent.setup();

    function BeamerHarness() {
      const [open, setOpen] = useState(false);
      return (
        <ToastProvider>
          <button type="button" onClick={() => setOpen(true)}>
            Beamer starten
          </button>
          {open && <BeamerMode classId={1} className="2A" onClose={() => setOpen(false)} />}
        </ToastProvider>
      );
    }

    render(<BeamerHarness />);
    const launcher = screen.getByRole('button', { name: 'Beamer starten' });
    await user.click(launcher);

    // Wait for loaded state
    const gavelBtn = await screen.findByRole('button', {
      name: /Konferenzbeschluss für Anna Muster/i,
    });
    const outerDialog = screen.getByRole('dialog', { name: 'Klasse 2A' });
    expect(outerDialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('button', { name: 'Schließen' })).toBeInTheDocument();

    // Open nested Konferenzbeschluss modal via Gavel button
    await user.click(gavelBtn);

    const innerDialog = screen.getByRole('dialog', { name: 'Konferenzbeschluss' });
    expect(innerDialog).toHaveAttribute('aria-modal', 'true');
    expect(innerDialog).toHaveAttribute('aria-labelledby', 'beamer-override-title');

    // Tab wraps inside the inner modal
    const saveBtn = screen.getByRole('button', { name: 'Beschluss sichern' });
    saveBtn.focus();
    await user.tab();
    expect(innerDialog.contains(document.activeElement)).toBe(true);

    // First Escape closes ONLY the nested modal and restores focus to the Gavel button
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Konferenzbeschluss' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Klasse 2A' })).toBeInTheDocument();
    expect(gavelBtn).toHaveFocus();

    // Second Escape closes BeamerMode and restores focus to the launcher button
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(launcher).toHaveFocus();
  });
});
