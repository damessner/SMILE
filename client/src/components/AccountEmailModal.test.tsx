import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountEmailModal } from './AccountEmailModal';
import { ToastProvider } from './Toast';
import { ApiError, updateMyRecoveryEmail } from '../services/api';
import type { User } from '../types';

vi.mock('../services/api', () => ({
  updateMyRecoveryEmail: vi.fn(),
  ApiError: class ApiError extends Error {
    status: number;
    constructor(message: string, status = 400) {
      super(message);
      this.status = status;
    }
  },
}));

const teacherUser: User = {
  id: 'u-ofj',
  username: 'ofj',
  email: null,
  role: 'teacher',
  teacherId: 10,
  teacher: { id: 10, shortName: 'OFJ', fullName: 'Otto Fischer' },
  mustChangePassword: false,
};

describe('AccountEmailModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('saves a new recovery email and updates currentUser state', async () => {
    vi.mocked(updateMyRecoveryEmail).mockResolvedValueOnce({
      success: true,
      user: { ...teacherUser, email: 'o.fischer@schule.at', hasRecoveryEmail: true },
    });
    const onEmailUpdated = vi.fn();
    const onClose = vi.fn();
    const user = userEvent.setup();

    render(
      <ToastProvider>
        <AccountEmailModal
          currentUser={teacherUser}
          onEmailUpdated={onEmailUpdated}
          onClose={onClose}
        />
      </ToastProvider>,
    );

    const input = screen.getByLabelText('E-Mail-Adresse für Passwort-Reset');
    await user.type(input, '  O.Fischer@Schule.AT ');
    await user.click(screen.getByRole('button', { name: /Speichern/i }));

    await waitFor(() => {
      expect(updateMyRecoveryEmail).toHaveBeenCalledWith('o.fischer@schule.at');
    });
    expect(onEmailUpdated).toHaveBeenCalledWith('o.fischer@schule.at');
    expect(onClose).toHaveBeenCalled();
  });

  it('shows a German validation error for malformed email addresses', async () => {
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <AccountEmailModal
          currentUser={teacherUser}
          onEmailUpdated={vi.fn()}
          onClose={vi.fn()}
        />
      </ToastProvider>,
    );

    const input = screen.getByLabelText('E-Mail-Adresse für Passwort-Reset');
    await user.type(input, 'ungueltige-adresse');
    await user.click(screen.getByRole('button', { name: /Speichern/i }));

    expect(input).toBeInvalid();
    expect(input).toHaveAccessibleDescription(/Bitte geben Sie eine gültige E-Mail-Adresse an\./);
    expect(updateMyRecoveryEmail).not.toHaveBeenCalled();
  });

  it('allows removing an existing recovery email and surfaces duplicate server errors', async () => {
    vi.mocked(updateMyRecoveryEmail)
      .mockRejectedValueOnce(
        new ApiError('Diese E-Mail-Adresse wird bereits von einem anderen Konto verwendet.', 409),
      )
      .mockResolvedValueOnce({
        success: true,
        user: { ...teacherUser, email: null, hasRecoveryEmail: false },
      });

    const onEmailUpdated = vi.fn();
    const onClose = vi.fn();
    const user = userEvent.setup();

    render(
      <ToastProvider>
        <AccountEmailModal
          currentUser={{ ...teacherUser, email: 'o.fischer@schule.at' }}
          onEmailUpdated={onEmailUpdated}
          onClose={onClose}
        />
      </ToastProvider>,
    );

    await user.click(screen.getByRole('button', { name: /Speichern/i }));
    expect(
      await screen.findByText('Diese E-Mail-Adresse wird bereits von einem anderen Konto verwendet.'),
    ).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /E-Mail entfernen/i }));
    await waitFor(() => {
      expect(updateMyRecoveryEmail).toHaveBeenCalledWith(null);
    });
    expect(onEmailUpdated).toHaveBeenCalledWith(null);
    expect(onClose).toHaveBeenCalled();
  });
});
