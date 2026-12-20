import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReleaseHistoryModal } from './ReleaseNotes';
import { LATEST_RELEASE, RELEASES } from '../lib/releases';

describe('release data', () => {
  it('lists the newest release first with unique versions in date order', () => {
    expect(RELEASES.length).toBeGreaterThanOrEqual(2);
    expect(RELEASES[0]).toBe(LATEST_RELEASE);
    expect(new Set(RELEASES.map((release) => release.version)).size).toBe(RELEASES.length);

    const dates = RELEASES.map((release) => Date.parse(`${release.date}T12:00:00`));
    expect([...dates].sort((a, b) => b - a)).toEqual(dates);
    expect(LATEST_RELEASE.notes.length).toBeGreaterThan(0);
  });
});

describe('ReleaseHistoryModal', () => {
  it('lists every release, renders Hilfe & Support links, and starts the onboarding tour on request', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onStartTour = vi.fn();

    render(<ReleaseHistoryModal onClose={onClose} onStartTour={onStartTour} />);

    expect(
      screen.getByRole('heading', { name: /Hilfe & Versionsverlauf/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Hilfe & Support' })).toBeInTheDocument();

    const manualLink = screen.getByRole('link', { name: /Benutzerhandbuch \(PDF\)/ });
    expect(manualLink).toHaveAttribute('href', '/docs/SMILE_Benutzerhandbuch.pdf');
    expect(manualLink).toHaveAttribute('target', '_blank');
    expect(manualLink).toHaveAttribute('rel', 'noopener noreferrer');

    const guideLink = screen.getByRole('link', { name: /Bewertungs-Guide \(PDF\)/ });
    expect(guideLink).toHaveAttribute('href', '/docs/SMILE_Bewertungs_Guide.pdf');
    expect(guideLink).toHaveAttribute('target', '_blank');
    expect(guideLink).toHaveAttribute('rel', 'noopener noreferrer');

    const supportLink = screen.getByRole('link', { name: /FAQ & Support-Seite/ });
    expect(supportLink).toHaveAttribute('href', '/docs/support.html');
    expect(supportLink).toHaveAttribute('target', '_blank');
    expect(supportLink).toHaveAttribute('rel', 'noopener noreferrer');

    const emailLink = screen.getByRole('link', { name: /Support per E-Mail/ });
    expect(emailLink).toHaveAttribute('href', 'mailto:smile@ms-telfs.at');
    expect(emailLink).not.toHaveAttribute('target');

    for (const release of RELEASES) {
      expect(screen.getByText(`v${release.version}`)).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: release.title })).toBeInTheDocument();
    }
    expect(screen.getAllByText('Aktuell')).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: /Einführung & Tour starten/ }));
    expect(onStartTour).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Schließen' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
