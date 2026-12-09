import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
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

const leadershipUsers: Array<{ label: string; user: User }> = [
  {
    label: 'admin',
    user: {
      id: 'user-admin',
      username: 'admin',
      role: 'admin',
      teacherId: 1,
      mustChangePassword: false,
    },
  },
  {
    label: 'SLC',
    user: {
      id: 'user-slc',
      username: 'slc',
      role: 'teacher',
      teacherId: 2,
      mustChangePassword: false,
      teacher: { id: 2, shortName: 'SLC', fullName: 'Schulleitung C' },
    },
  },
  {
    label: 'MED',
    user: {
      id: 'user-med',
      username: 'med',
      role: 'teacher',
      teacherId: 3,
      mustChangePassword: false,
      teacher: { id: 3, shortName: 'MED', fullName: 'Schulleitung D' },
    },
  },
];

function makeRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  } as DOMRect;
}

function renderTour(
  onClose: () => void,
  options?: {
    currentUser?: User | null;
    activeTab?: 'schulalltag' | 'webuntis' | 'statistics' | 'bewertung';
    setActiveTab?: (tab: 'schulalltag' | 'webuntis' | 'statistics' | 'bewertung') => void;
    isOpen?: boolean;
  },
) {
  return render(
    <OnboardingTour
      isOpen={options?.isOpen ?? true}
      onClose={onClose}
      currentUser={options?.currentUser !== undefined ? options.currentUser : user}
      activeTab={options?.activeTab ?? 'schulalltag'}
      setActiveTab={options?.setActiveTab ?? vi.fn()}
    />,
  );
}

afterEach(() => {
  setTabVisibilityOverrideForTests(null);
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

  it('closes from the Escape key as well', () => {
    const onClose = vi.fn();
    renderTour(onClose);

    fireEvent.keyDown(window, { key: 'Escape' });

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('OnboardingTour step filtering and role gating', () => {
  it('shows only active modules for a regular teacher while bewertung is hidden', () => {
    renderTour(vi.fn());

    expect(screen.getByText('Schritt 1 von 5')).toBeInTheDocument();

    const titles: string[] = [];
    for (let i = 0; i < 5; i++) {
      titles.push(screen.getByRole('heading', { level: 2 }).textContent ?? '');
      if (i === 1) {
        // Step 2 lists Schulalltag, Lernwerkstatt, and Statistik — never Bewertung
        expect(screen.getByText('Schulalltag')).toBeInTheDocument();
        expect(screen.getByText('Lernwerkstatt')).toBeInTheDocument();
        expect(screen.getByText('Statistik')).toBeInTheDocument();
        expect(screen.queryByText('Bewertung')).not.toBeInTheDocument();
      }
      if (i < 4) {
        fireEvent.click(screen.getByRole('button', { name: /Weiter/i }));
      }
    }

    expect(titles).not.toContain('Einstufung für die Konferenz');
    expect(titles).not.toContain('Notenkonferenz & Beschluss');
    expect(screen.getByRole('button', { name: /SMILE starten/i })).toBeInTheDocument();
  });

  it.each(leadershipUsers)(
    'includes the Konferenz step for school leadership user ($label)',
    ({ user: leadershipUser }) => {
      renderTour(vi.fn(), { currentUser: leadershipUser });

      expect(screen.getByText('Schritt 1 von 6')).toBeInTheDocument();

      // Jump to step 5 (index 4), which is the Konferenz step when bewertung is hidden
      fireEvent.click(screen.getByRole('button', { name: 'Gehe zu Schritt 5' }));
      expect(
        screen.getByRole('heading', { level: 2, name: 'Notenkonferenz & Beschluss' }),
      ).toBeInTheDocument();
    },
  );

  it('includes the Bewertung step targeting rating-classes when bewertung tab is visible', () => {
    setTabVisibilityOverrideForTests(() => true);
    const setActiveTab = vi.fn();

    const ratingBar = document.createElement('nav');
    ratingBar.setAttribute('data-tour', 'rating-classes');
    ratingBar.getBoundingClientRect = () => makeRect(0, 64, 1024, 48);
    document.body.appendChild(ratingBar);

    try {
      renderTour(vi.fn(), { activeTab: 'bewertung', setActiveTab });

      expect(screen.getByText('Schritt 1 von 6')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Gehe zu Schritt 5' }));

      expect(
        screen.getByRole('heading', { level: 2, name: 'Einstufung für die Konferenz' }),
      ).toBeInTheDocument();

      const spot = document.querySelector('.tour-spot') as HTMLElement | null;
      expect(spot).not.toBeNull();
      expect(spot?.style.getPropertyValue('--spot-top')).toBe('56px');
      expect(spot?.style.getPropertyValue('--spot-h')).toBe('64px');
    } finally {
      ratingBar.remove();
    }
  });
});

describe('OnboardingTour spotlight geometry and fallback', () => {
  it('falls back from zero-size nav-tabs to visible mobile-nav on a 390px viewport', () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390);
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(844);

    const hiddenDesktopNav = document.createElement('nav');
    hiddenDesktopNav.setAttribute('data-tour', 'nav-tabs');
    hiddenDesktopNav.getBoundingClientRect = () => makeRect(0, 0, 0, 0);

    const visibleMobileNav = document.createElement('nav');
    visibleMobileNav.setAttribute('data-tour', 'mobile-nav');
    visibleMobileNav.getBoundingClientRect = () => makeRect(0, 780, 390, 64);

    document.body.append(hiddenDesktopNav, visibleMobileNav);

    try {
      renderTour(vi.fn());
      fireEvent.click(screen.getByRole('button', { name: /Weiter/i }));

      expect(screen.getByText('Schritt 2 von 5')).toBeInTheDocument();
      const spot = document.querySelector('.tour-spot') as HTMLElement | null;
      expect(spot).not.toBeNull();
      expect(spot?.style.getPropertyValue('--spot-top')).toBe('772px');
      expect(spot?.style.getPropertyValue('--spot-left')).toBe('4px');
      expect(spot?.style.getPropertyValue('--spot-w')).toBe('382px');
      expect(spot?.style.getPropertyValue('--spot-h')).toBe('68px');
    } finally {
      hiddenDesktopNav.remove();
      visibleMobileNav.remove();
    }
  });

  it('falls back to user-menu-button when conference-button has zero-size rect on mobile', () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390);
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(844);

    const hiddenConfBtn = document.createElement('button');
    hiddenConfBtn.setAttribute('data-tour', 'conference-button');
    hiddenConfBtn.getBoundingClientRect = () => makeRect(0, 0, 0, 0);

    const visibleMenuBtn = document.createElement('button');
    visibleMenuBtn.setAttribute('data-tour', 'user-menu-button');
    visibleMenuBtn.getBoundingClientRect = () => makeRect(340, 14, 36, 36);

    document.body.append(hiddenConfBtn, visibleMenuBtn);

    try {
      renderTour(vi.fn(), { currentUser: leadershipUsers[0]!.user });
      fireEvent.click(screen.getByRole('button', { name: 'Gehe zu Schritt 5' }));

      const spot = document.querySelector('.tour-spot') as HTMLElement | null;
      expect(spot).not.toBeNull();
      expect(spot?.style.getPropertyValue('--spot-left')).toBe('332px');
      expect(spot?.style.getPropertyValue('--spot-top')).toBe('6px');
    } finally {
      hiddenConfBtn.remove();
      visibleMenuBtn.remove();
    }
  });

  it('renders centered card over .scrim without spotlight when targets have 0x0 rects', () => {
    const zeroLogo = document.createElement('div');
    zeroLogo.setAttribute('data-tour', 'welcome-logo');
    zeroLogo.getBoundingClientRect = () => makeRect(0, 0, 0, 0);
    document.body.appendChild(zeroLogo);

    try {
      renderTour(vi.fn());

      expect(document.querySelector('.tour-spot')).toBeNull();
      expect(document.querySelector('.scrim')).not.toBeNull();
      expect(screen.queryByText('Hervorgehobener Bereich')).not.toBeInTheDocument();
    } finally {
      zeroLogo.remove();
    }
  });
});

describe('OnboardingTour dialog accessibility and step state', () => {
  it('exposes modal dialog ARIA, traps Tab focus, and restores focus on close', () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Hilfe öffnen';
    document.body.appendChild(trigger);
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    const onClose = vi.fn();
    const { rerender } = renderTour(onClose);

    try {
      const dialog = screen.getByRole('dialog');
      expect(dialog).toHaveAttribute('aria-modal', 'true');
      const labelledBy = dialog.getAttribute('aria-labelledby');
      expect(labelledBy).toBeTruthy();
      expect(document.getElementById(labelledBy!)).toHaveTextContent('SMILE Tour & Hilfestellung');

      // Focus moved into the dialog on open
      expect(dialog.contains(document.activeElement)).toBe(true);

      // Mock getClientRects so useDialogA11y sees focusable buttons inside jsdom
      const buttons = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button'));
      expect(buttons.length).toBeGreaterThan(1);
      for (const btn of buttons) {
        btn.getClientRects = () => [makeRect(0, 0, 40, 24)] as unknown as DOMRectList;
      }

      const firstBtn = buttons[0]!;
      const lastBtn = buttons[buttons.length - 1]!;

      // Tab from last wraps to first
      lastBtn.focus();
      fireEvent.keyDown(dialog, { key: 'Tab' });
      expect(document.activeElement).toBe(firstBtn);

      // Shift+Tab from first wraps to last
      firstBtn.focus();
      fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
      expect(document.activeElement).toBe(lastBtn);

      // Closing unmounts dialog and restores focus to trigger
      rerender(
        <OnboardingTour
          isOpen={false}
          onClose={onClose}
          currentUser={user}
          activeTab="schulalltag"
          setActiveTab={vi.fn()}
        />,
      );
      expect(document.activeElement).toBe(trigger);
    } finally {
      trigger.remove();
    }
  });

  it('resets to step 1 when reopened and clamps step index when step count shrinks', () => {
    const onClose = vi.fn();
    const { rerender } = renderTour(onClose, { currentUser: leadershipUsers[0]!.user });

    // Move to last step (step 6 of 6 for leadership)
    fireEvent.click(screen.getByRole('button', { name: 'Gehe zu Schritt 6' }));
    expect(screen.getByText('Schritt 6 von 6')).toBeInTheDocument();

    // Switch to regular teacher (5 steps) while open -> clamps to step 5 of 5
    rerender(
      <OnboardingTour
        isOpen
        onClose={onClose}
        currentUser={user}
        activeTab="schulalltag"
        setActiveTab={vi.fn()}
      />,
    );
    expect(screen.getByText('Schritt 5 von 5')).toBeInTheDocument();

    // Close and reopen -> resets to step 1 of 5
    rerender(
      <OnboardingTour
        isOpen={false}
        onClose={onClose}
        currentUser={user}
        activeTab="schulalltag"
        setActiveTab={vi.fn()}
      />,
    );
    rerender(
      <OnboardingTour
        isOpen
        onClose={onClose}
        currentUser={user}
        activeTab="schulalltag"
        setActiveTab={vi.fn()}
      />,
    );
    expect(screen.getByText('Schritt 1 von 5')).toBeInTheDocument();
  });
});
