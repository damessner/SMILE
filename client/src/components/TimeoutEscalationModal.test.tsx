import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TimeoutEscalationModal } from './TimeoutEscalationModal';

vi.mock('../services/api', () => ({
  getTimeoutEscalations: vi.fn(),
  acknowledgeTimeoutEscalation: vi.fn(),
}));

describe('TimeoutEscalationModal error recovery', () => {
  it('renders an error panel with Erneut versuchen and hides the green empty-list success view on initial fetch failure', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getTimeoutEscalations)
      .mockRejectedValueOnce(new Error('DB connection lost'))
      .mockResolvedValueOnce({
        pendingEscalations: [],
        handledEscalations: [],
      } as any);

    render(<TimeoutEscalationModal onClose={vi.fn()} />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Mahnstufen konnten nicht geladen werden/i);
    expect(alert).not.toHaveTextContent(/DB connection lost/i);
    expect(screen.queryByText(/Keine offenen Time-Out Mahnstufen!/i)).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));

    expect(await screen.findByText(/Keine offenen Time-Out Mahnstufen!/i)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(api.getTimeoutEscalations).toHaveBeenCalledTimes(2);
  });
});
