import React, { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OnboardingTour } from './OnboardingTour';
import { setTabVisibilityOverrideForTests } from '../app/types';
import type { User } from '../types';

const user: User = {
  id: 'user-1',
  username: 'Lehrer',
  role: 'teacher',
  teacherId: 101,
  mustChangePassword: false,
};

function renderTour(
  onClose: () => void,
  overrides: Partial<React.ComponentProps<typeof OnboardingTour>> = {},
) {
  return render(
    <OnboardingTour
      isOpen
      onClose={onClose}
      currentUser={user}
      activeTab="schulalltag"
      setActiveTab={vi.fn()}
      {...overrides}
    />,
  );
}

afterEach(() => {
  cleanup();
  setTabVisibilityOverrideForTests(null);
  window.localStorage.clear();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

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

    // biome-ignore lint/correctness/noComponentHookFactories: Single-use test harness component for tour open/close lifecycle.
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
    expect(progressbar).toHaveAttribute(
      'aria-valuetext',
      expect.stringMatching(/^Schritt 1 von \d+$/),
    );

    const firstStepDot = screen.getByRole('button', { name: 'Gehe zu Schritt 1' });
    expect(firstStepDot).toHaveClass(
      'min-w-6',
      'min-h-6',
      'inline-flex',
      'items-center',
      'justify-center',
      'focus-ring',
    );
    const visualDot = firstStepDot.querySelector('span[aria-hidden="true"]');
    expect(visualDot).toBeInTheDocument();
    expect(visualDot).toHaveClass('h-1.5', 'w-6');
  });

  it('does not write storage flags in a read-only viewAs session', () => {
    const onClose = vi.fn();
    renderTour(onClose, {
      currentUser: { ...user, viewAs: true },
    });

    fireEvent.click(screen.getByTitle('Tour schließen'));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('smile_tour_seen_lehrer')).toBeNull();
    expect(localStorage.getItem('smile_onboarding_seen')).toBeNull();
  });
});

describe('OnboardingTour role and visibility filtering', () => {
  it('omits Bewertung and Konferenz for a regular teacher while bewertung is hidden', () => {
    const viewTransitions: Array<'class' | 'lw' | 'all'> = [];
    // biome-ignore lint/correctness/noComponentHookFactories: Single-use test harness component for stateful view transitions.
    function StatefulTour() {
      const [view, setView] = React.useState<'class' | 'lw' | 'all'>('class');
      return (
        <OnboardingTour
          isOpen
          onClose={vi.fn()}
          currentUser={user}
          activeTab="schulalltag"
          setActiveTab={vi.fn()}
          schulalltagView={view}
          setSchulalltagView={(next) => {
            viewTransitions.push(next);
            setView(next);
          }}
          canAccessConference={false}
        />
      );
    }
    render(<StatefulTour />);

    const titles: string[] = [];
    // Walk through every step
    for (let i = 0; i < 10; i++) {
      titles.push(screen.getByRole('heading', { level: 2 }).textContent ?? '');
      const nextBtn = screen.queryByRole('button', { name: /Weiter/i });
      if (!nextBtn) break;
      fireEvent.click(nextBtn);
    }

    expect(titles).toEqual([
      'Willkommen bei SMILE!',
      'Die 3 aktiven Bereiche von SMILE',
      'Klassen-Schnellwahl & Stundenplan',
      'Lernwerkstatt (LW)',
      'Verhaltenskarten im Unterricht',
      'Sie sind startklar!',
    ]);
    expect(viewTransitions).toEqual(['lw', 'class']);
  });

  it('describes Schulalltag, Lernwerkstatt, and Statistik on step 2 without Einstufung when hidden', () => {
    renderTour(vi.fn(), { canAccessConference: false });

    fireEvent.click(screen.getByRole('button', { name: /Weiter/i }));

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      'Die 3 aktiven Bereiche von SMILE',
    );
    expect(screen.getByRole('heading', { level: 3, name: 'Schulalltag' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Lernwerkstatt' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Statistik' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 3, name: 'Einstufung' })).toBeNull();
  });

  it('includes Konferenz step when canAccessConference is true', () => {
    renderTour(vi.fn(), { canAccessConference: true });

    const titles: string[] = [];
    for (let i = 0; i < 10; i++) {
      titles.push(screen.getByRole('heading', { level: 2 }).textContent ?? '');
      const nextBtn = screen.queryByRole('button', { name: /Weiter/i });
      if (!nextBtn) break;
      fireEvent.click(nextBtn);
    }

    expect(titles).toContain('Notenkonferenz & Beschluss');
    expect(titles).not.toContain('Einstufung für die Konferenz');
  });

  it('includes Einstufung in step 2 and Bewertung step when bewertung tab is visible', () => {
    setTabVisibilityOverrideForTests(() => true);
    renderTour(vi.fn(), { canAccessConference: false });

    fireEvent.click(screen.getByRole('button', { name: /Weiter/i }));
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      'Die 4 aktiven Bereiche von SMILE',
    );
    expect(screen.getByRole('heading', { level: 3, name: 'Einstufung' })).toBeInTheDocument();

    const titles: string[] = [];
    for (let i = 0; i < 10; i++) {
      titles.push(screen.getByRole('heading', { level: 2 }).textContent ?? '');
      const nextBtn = screen.queryByRole('button', { name: /Weiter/i });
      if (!nextBtn) break;
      fireEvent.click(nextBtn);
    }
    expect(titles).toContain('Einstufung für die Konferenz');
  });
});

describe('OnboardingTour replay reset and spotlight fallback guards', () => {
  it('resets to step 1 whenever the tour is closed and reopened', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <OnboardingTour
        isOpen
        onClose={onClose}
        currentUser={user}
        activeTab="schulalltag"
        setActiveTab={vi.fn()}
        canAccessConference={false}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Weiter/i }));
    fireEvent.click(screen.getByRole('button', { name: /Weiter/i }));
    expect(screen.getByText('Schritt 3 von 6')).toBeInTheDocument();

    rerender(
      <OnboardingTour
        isOpen={false}
        onClose={onClose}
        currentUser={user}
        activeTab="schulalltag"
        setActiveTab={vi.fn()}
        canAccessConference={false}
      />,
    );
    rerender(
      <OnboardingTour
        isOpen
        onClose={onClose}
        currentUser={user}
        activeTab="schulalltag"
        setActiveTab={vi.fn()}
        canAccessConference={false}
      />,
    );

    expect(screen.getByText('Schritt 1 von 6')).toBeInTheDocument();
  });

  it('skips 0x0 desktop anchors and falls back to the visible mobile anchor', () => {
    const desktopNav = document.createElement('nav');
    desktopNav.setAttribute('data-tour', 'nav-tabs');
    desktopNav.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
    document.body.appendChild(desktopNav);

    const mobileNav = document.createElement('nav');
    mobileNav.setAttribute('data-tour', 'mobile-nav-tabs');
    mobileNav.getBoundingClientRect = () => new DOMRect(0, 780, 390, 64);
    document.body.appendChild(mobileNav);

    renderTour(vi.fn(), { canAccessConference: false });

    // Move to step 2 (navigation)
    fireEvent.click(screen.getByRole('button', { name: /Weiter/i }));

    const spotlight = screen.getByTestId('tour-spotlight');
    expect(spotlight.style.getPropertyValue('--spot-w')).toBe('406px');
    expect(spotlight.style.getPropertyValue('--spot-h')).toBe('80px');
  });

  it('falls back to a centered modal layout when all candidate rects are 0x0', () => {
    const collapsedLogo = document.createElement('div');
    collapsedLogo.setAttribute('data-tour', 'welcome-logo');
    collapsedLogo.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
    document.body.appendChild(collapsedLogo);

    renderTour(vi.fn(), { canAccessConference: false });

    expect(screen.queryByTestId('tour-spotlight')).toBeNull();
    expect(screen.getByTestId('tour-centered-backdrop')).toBeInTheDocument();
  });

  it('targets rating-classes when the bewertung step is visible', () => {
    setTabVisibilityOverrideForTests(() => true);
    const ratingBar = document.createElement('nav');
    ratingBar.setAttribute('data-tour', 'rating-classes');
    ratingBar.getBoundingClientRect = () => new DOMRect(0, 64, 1024, 48);
    document.body.appendChild(ratingBar);

    renderTour(vi.fn(), { activeTab: 'bewertung', canAccessConference: false });

    // Step 6 of 7 is the Bewertung step when bewertung is visible
    fireEvent.click(screen.getByRole('button', { name: 'Gehe zu Schritt 6' }));
    expect(
      screen.getByRole('heading', { level: 2, name: 'Einstufung für die Konferenz' }),
    ).toBeInTheDocument();

    const spotlight = screen.getByTestId('tour-spotlight');
    expect(spotlight.style.getPropertyValue('--spot-top')).toBe('56px');
    expect(spotlight.style.getPropertyValue('--spot-h')).toBe('64px');
  });

  it('falls back to pupil-row when card-actions is absent on the cards step', () => {
    const pupilRow = document.createElement('div');
    pupilRow.setAttribute('data-tour', 'pupil-row');
    pupilRow.getBoundingClientRect = () => new DOMRect(16, 220, 358, 72);
    document.body.appendChild(pupilRow);

    renderTour(vi.fn(), { canAccessConference: false });

    // Step 5 of 6 is the Verhaltenskarten step
    fireEvent.click(screen.getByRole('button', { name: 'Gehe zu Schritt 5' }));
    expect(
      screen.getByRole('heading', { level: 2, name: 'Verhaltenskarten im Unterricht' }),
    ).toBeInTheDocument();

    const spotlight = screen.getByTestId('tour-spotlight');
    expect(spotlight.style.getPropertyValue('--spot-top')).toBe('212px');
    expect(spotlight.style.getPropertyValue('--spot-h')).toBe('88px');
  });

  it('falls back to account-menu-button when conference-button is 0x0 on mobile', () => {
    const hiddenConfBtn = document.createElement('button');
    hiddenConfBtn.setAttribute('data-tour', 'conference-button');
    hiddenConfBtn.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
    document.body.appendChild(hiddenConfBtn);

    const visibleMenuBtn = document.createElement('button');
    visibleMenuBtn.setAttribute('data-tour', 'account-menu-button');
    visibleMenuBtn.getBoundingClientRect = () => new DOMRect(340, 14, 36, 36);
    document.body.appendChild(visibleMenuBtn);

    renderTour(vi.fn(), {
      currentUser: { ...user, role: 'admin', username: 'admin' },
    });

    // Step 6 of 7 is the Konferenz step for leadership users
    fireEvent.click(screen.getByRole('button', { name: 'Gehe zu Schritt 6' }));
    expect(
      screen.getByRole('heading', { level: 2, name: 'Notenkonferenz & Beschluss' }),
    ).toBeInTheDocument();

    const spotlight = screen.getByTestId('tour-spotlight');
    expect(spotlight.style.getPropertyValue('--spot-left')).toBe('332px');
    expect(spotlight.style.getPropertyValue('--spot-top')).toBe('6px');
  });

  it('clamps the active step index if the filtered step list shrinks while open', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <OnboardingTour
        isOpen
        onClose={onClose}
        currentUser={{ ...user, role: 'admin', username: 'admin' }}
        activeTab="schulalltag"
        setActiveTab={vi.fn()}
      />,
    );

    // Move to last step (step 7 of 7 for leadership)
    fireEvent.click(screen.getByRole('button', { name: 'Gehe zu Schritt 7' }));
    expect(screen.getByText('Schritt 7 von 7')).toBeInTheDocument();

    // Switch to regular teacher (6 steps) while open -> clamps to step 6 of 6
    rerender(
      <OnboardingTour
        isOpen
        onClose={onClose}
        currentUser={user}
        activeTab="schulalltag"
        setActiveTab={vi.fn()}
      />,
    );
    expect(screen.getByText('Schritt 6 von 6')).toBeInTheDocument();
  });

  it('portals to document.body, marks #root inert behind the spotlight, and preserves focus at step boundaries', async () => {
    const keyboardUser = userEvent.setup();
    const rootEl = document.createElement('div');
    rootEl.id = 'root';
    document.body.appendChild(rootEl);

    const { unmount } = render(
      <>
        <nav
          data-tour="mobile-nav-tabs"
          ref={(el) => {
            if (el) {
              el.getBoundingClientRect = () => new DOMRect(0, 780, 390, 64);
            }
          }}
        />
        <OnboardingTour
          isOpen
          onClose={vi.fn()}
          currentUser={user}
          activeTab="schulalltag"
          setActiveTab={vi.fn()}
          canAccessConference={false}
        />
      </>,
      { container: rootEl },
    );

    // #root is inert and aria-hidden while the tour is open
    expect(rootEl).toHaveAttribute('inert');
    expect(rootEl).toHaveAttribute('aria-hidden', 'true');
    const dialog = screen.getByRole('dialog');
    expect(rootEl.contains(dialog)).toBe(false);

    // Move to step 2 (which displays the spotlight over the anchor inside #root)
    await keyboardUser.click(screen.getByRole('button', { name: /Weiter/i }));
    expect(screen.getByTestId('tour-spotlight')).toBeInTheDocument();
    expect(rootEl).toHaveAttribute('inert');
    expect(rootEl).toHaveAttribute('aria-hidden', 'true');

    // Step back from step 2 -> step 1 via Zurück: focus moves to Weiter (not dialog container)
    const backBtn = screen.getByRole('button', { name: /Zurück/i });
    await keyboardUser.click(backBtn);
    expect(screen.getByText('Schritt 1 von 6')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Weiter/i })).toHaveFocus();

    // Advance to the final step via Weiter: focus moves to SMILE starten (not dialog container)
    for (let i = 0; i < 5; i++) {
      await keyboardUser.click(screen.getByRole('button', { name: /Weiter/i }));
    }
    expect(screen.getByText('Schritt 6 von 6')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /SMILE starten/i })).toHaveFocus();

    // Closing/unmounting restores #root
    unmount();
    expect(rootEl).not.toHaveAttribute('inert');
    expect(rootEl).not.toHaveAttribute('aria-hidden');
  });
});
