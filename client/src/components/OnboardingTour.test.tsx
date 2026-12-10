import React, { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OnboardingTour } from './OnboardingTour';
import type { User } from '../types';

const user: User = {
  id: 'user-1',
  username: 'Lehrer',
  role: 'teacher',
  teacherId: 101,
  mustChangePassword: false,
};

function renderTour(onClose: () => void) {
  return render(
    <OnboardingTour
      isOpen
      onClose={onClose}
      currentUser={user}
      activeTab="schulalltag"
      setActiveTab={vi.fn()}
    />,
  );
}

describe('OnboardingTour dismissal', () => {
  it('closes and records the seen flags', () => {
    const onClose = vi.fn();
    renderTour(onClose);

    fireEvent.click(screen.getByTitle('Tour schließen'));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('smile_onboarding_seen')).toBe('true');
    expect(localStorage.getItem('smile_tour_seen_lehrer')).toBe('true');
  });

  it('still closes when Web Storage refuses the write', () => {
    // Safari private mode and browsers with site data disabled throw from setItem
    // instead of reporting a missing storage object. The exception must not escape
    // the close handler when the teacher dismisses the tour.
    const setItem = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError', 'QuotaExceededError');
    });
    const onClose = vi.fn();
    renderTour(onClose);

    expect(() => fireEvent.click(screen.getByTitle('Tour schließen'))).not.toThrow();

    expect(onClose).toHaveBeenCalledTimes(1);
    setItem.mockRestore();
  });

  it('closes from the Escape key as well', async () => {
    const keyboardUser = userEvent.setup();
    const onClose = vi.fn();
    renderTour(onClose);

    await keyboardUser.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('exposes dialog semantics, supports ArrowRight/ArrowLeft navigation, traps Tab, and restores focus', async () => {
    const keyboardUser = userEvent.setup();

    function TourHarness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Tour starten
          </button>
          <OnboardingTour
            isOpen={open}
            onClose={() => setOpen(false)}
            currentUser={user}
            activeTab="schulalltag"
            setActiveTab={vi.fn()}
          />
        </div>
      );
    }

    render(<TourHarness />);
    const launcher = screen.getByRole('button', { name: 'Tour starten' });
    await keyboardUser.click(launcher);

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', 'onboarding-tour-title');

    const closeBtn = screen.getByRole('button', { name: 'Tour schließen' });
    expect(closeBtn).toHaveFocus();

    // ArrowRight advances step, ArrowLeft goes back
    expect(screen.getByText(/Schritt 1 von/i)).toBeInTheDocument();
    await keyboardUser.keyboard('{ArrowRight}');
    expect(screen.getByText(/Schritt 2 von/i)).toBeInTheDocument();
    await keyboardUser.keyboard('{ArrowLeft}');
    expect(screen.getByText(/Schritt 1 von/i)).toBeInTheDocument();

    // Tab wraps from the last button ("Weiter") back to the close button
    const nextBtn = screen.getByRole('button', { name: /Weiter/i });
    nextBtn.focus();
    await keyboardUser.tab();
    expect(closeBtn).toHaveFocus();

    // Escape closes and restores focus to launcher
    await keyboardUser.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(launcher).toHaveFocus();
  });

  it('exposes an accessible name and step text on the tour progress bar', () => {
    renderTour(vi.fn());

    const progressbar = screen.getByRole('progressbar', { name: 'Einführungstour Fortschritt' });
    expect(progressbar).toHaveAttribute('aria-valuetext', expect.stringMatching(/^Schritt 1 von \d+$/));
  });
});
