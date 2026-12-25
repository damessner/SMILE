import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ForcePasswordChange } from './ForcePasswordChange';
import * as api from '../services/api';

vi.mock('../services/api', () => ({
  changePassword: vi.fn(),
  ApiError: class ApiError extends Error {},
}));

const mockUser = {
  id: 'u1',
  username: 'ofj',
  role: 'teacher' as const,
  mustChangePassword: true,
};

describe('ForcePasswordChange', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders inside a main landmark and links the 12-character hint to the new password input', () => {
    render(<ForcePasswordChange user={mockUser} onChanged={vi.fn()} onLogout={vi.fn()} />);

    expect(screen.getByRole('main')).toBeInTheDocument();

    const newPasswordInput = screen.getByLabelText('Neues Passwort');
    expect(newPasswordInput).toHaveAccessibleDescription(
      'Mindestens 12 Zeichen, davon Groß- und Kleinbuchstaben sowie eine Ziffer.',
    );
  });

  it('exposes per-field validation errors on #conf and #new and clears them on edit', async () => {
    render(<ForcePasswordChange user={mockUser} onChanged={vi.fn()} onLogout={vi.fn()} />);

    const curInput = screen.getByLabelText('Bisheriges Passwort');
    const newInput = screen.getByLabelText('Neues Passwort');
    const confInput = screen.getByLabelText('Neues Passwort bestätigen');
    const submitBtn = screen.getByRole('button', { name: 'Passwort ändern' });

    await userEvent.type(curInput, 'OldStartPass1');
    await userEvent.type(newInput, 'short1A');
    await userEvent.type(confInput, 'different');
    await userEvent.click(submitBtn);

    expect(confInput).toBeInvalid();
    expect(confInput).toHaveAccessibleDescription('Die neuen Passwörter stimmen nicht überein.');
    expect(newInput).toBeValid();

    await userEvent.clear(confInput);
    await userEvent.type(confInput, 'short1A');
    expect(confInput).toBeValid();

    await userEvent.click(submitBtn);
    expect(newInput).toBeInvalid();
    expect(newInput).toHaveAccessibleDescription(
      /Das neue Passwort muss mindestens 12 Zeichen lang sein\./,
    );

    await userEvent.clear(newInput);
    await userEvent.type(newInput, 'StrongPassword123');
    expect(newInput).toBeValid();
  });

  it('links server error banner to the current password input', async () => {
    vi.mocked(api.changePassword).mockRejectedValueOnce(
      new Error('Das bisherige Passwort ist falsch.'),
    );

    render(<ForcePasswordChange user={mockUser} onChanged={vi.fn()} onLogout={vi.fn()} />);

    const curInput = screen.getByLabelText('Bisheriges Passwort');
    const newInput = screen.getByLabelText('Neues Passwort');
    const confInput = screen.getByLabelText('Neues Passwort bestätigen');

    await userEvent.type(curInput, 'WrongCurrent1');
    await userEvent.type(newInput, 'StrongPassword123');
    await userEvent.type(confInput, 'StrongPassword123');
    await userEvent.click(screen.getByRole('button', { name: 'Passwort ändern' }));

    await waitFor(() => {
      expect(curInput).toBeInvalid();
    });
    expect(curInput).toHaveAccessibleDescription('Das bisherige Passwort ist falsch.');
  });

  it('submits an optional recovery email alongside the new password and validates syntax', async () => {
    const onChanged = vi.fn();
    vi.mocked(api.changePassword).mockResolvedValueOnce({
      success: true,
      user: {
        ...mockUser,
        mustChangePassword: false,
        email: 'ofj@schule.at',
        hasRecoveryEmail: true,
      },
    });

    render(<ForcePasswordChange user={mockUser} onChanged={onChanged} onLogout={vi.fn()} />);

    const curInput = screen.getByLabelText('Bisheriges Passwort');
    const newInput = screen.getByLabelText('Neues Passwort');
    const confInput = screen.getByLabelText('Neues Passwort bestätigen');
    const emailInput = screen.getByLabelText('Wiederherstellungs-E-Mail (optional)');

    await userEvent.type(curInput, 'OldStartPass1');
    await userEvent.type(newInput, 'StrongPassword123');
    await userEvent.type(confInput, 'StrongPassword123');
    await userEvent.type(emailInput, 'not-an-email');
    await userEvent.click(screen.getByRole('button', { name: 'Passwort ändern' }));

    expect(api.changePassword).not.toHaveBeenCalled();

    await userEvent.clear(emailInput);
    await userEvent.type(emailInput, 'ofj@schule.at');
    await userEvent.click(screen.getByRole('button', { name: 'Passwort ändern' }));

    await waitFor(() =>
      expect(api.changePassword).toHaveBeenCalledWith(
        'OldStartPass1',
        'StrongPassword123',
        'ofj@schule.at',
      ),
    );
    expect(onChanged).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'ofj@schule.at', hasRecoveryEmail: true }),
    );
  });
});
