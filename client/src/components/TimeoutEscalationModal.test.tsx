import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TimeoutEscalationModal } from './TimeoutEscalationModal';
import { getTimeoutEscalations } from '../services/api';

vi.mock('../services/api', () => ({
  getTimeoutEscalations: vi.fn(),
  acknowledgeTimeoutEscalation: vi.fn(),
}));

describe('TimeoutEscalationModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getTimeoutEscalations).mockResolvedValue({
      pendingEscalations: [],
      handledEscalations: [],
    });
  });

  it('renders plain German Schulleitung and Time-Out-Eskalation copy without SLC or raw LaTeX', async () => {
    render(<TimeoutEscalationModal onClose={() => {}} />);

    await waitFor(() =>
      expect(screen.getByText('Keine offenen Time-Out-Eskalationen!')).toBeInTheDocument()
    );

    expect(screen.getByText('Schulleitung')).toBeInTheDocument();
    expect(screen.getByText('Time-Out-Eskalationen (3., 6., 9. …)')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Alle Schüler*innen mit mindestens 3 Time-Outs wurden bereits von der Schulleitung bearbeitet.'
      )
    ).toBeInTheDocument();

    const bodyText = document.body.textContent ?? '';
    expect(bodyText).not.toContain('SLC');
    expect(bodyText).not.toContain('$\\ge 3$');
  });

  it('renders an error panel with Erneut versuchen and hides the green empty-list success view on initial fetch failure', async () => {
    vi.mocked(getTimeoutEscalations)
      .mockRejectedValueOnce(new Error('DB connection lost'))
      .mockResolvedValueOnce({
        pendingEscalations: [],
        handledEscalations: [],
      } as any);

    render(<TimeoutEscalationModal onClose={vi.fn()} />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Time-Out-Eskalationen konnten nicht geladen werden/i);
    expect(alert).not.toHaveTextContent(/DB connection lost/i);
    expect(screen.queryByText(/Keine offenen Time-Out-Eskalationen!/i)).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));

    expect(await screen.findByText(/Keine offenen Time-Out-Eskalationen!/i)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(getTimeoutEscalations).toHaveBeenCalledTimes(2);
  });

  it('exposes ARIA tablist, roving tabIndex, arrow-key navigation, and linked tabpanel', async () => {
    render(<TimeoutEscalationModal onClose={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByText('Keine offenen Time-Out-Eskalationen!')).toBeInTheDocument()
    );

    const tablist = screen.getByRole('tablist', { name: 'Eskalationslisten' });
    expect(tablist).toHaveAttribute('aria-orientation', 'horizontal');

    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(2);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[0]).toHaveAttribute('tabindex', '0');
    expect(tabs[1]).toHaveAttribute('tabindex', '-1');

    const panel = screen.getByRole('tabpanel');
    expect(panel).toHaveAttribute('id', tabs[0]!.getAttribute('aria-controls'));
    expect(panel).toHaveAttribute('aria-labelledby', tabs[0]!.id);

    tabs[0]!.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[1]).toHaveAttribute('tabindex', '0');
    expect(document.activeElement).toBe(tabs[1]);

    const handledPanel = screen.getByRole('tabpanel');
    expect(handledPanel).toHaveAttribute('id', tabs[1]!.getAttribute('aria-controls'));
    expect(handledPanel).toHaveAttribute('aria-labelledby', tabs[1]!.id);
  });
});
