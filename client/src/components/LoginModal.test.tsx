import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LoginModal } from './LoginModal';
import * as api from '../services/api';

vi.mock('../services/api', () => ({
  login: vi.fn(),
}));

describe('LoginModal', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('renders inside a main landmark and links credential errors to both inputs', async () => {
    vi.mocked(api.login).mockRejectedValueOnce(new Error('Ungültige Zugangsdaten'));

    render(<LoginModal onSuccess={vi.fn()} />);

    expect(screen.getByRole('main')).toBeInTheDocument();

    const usernameInput = screen.getByLabelText('Benutzername / Lehrerkürzel');
    const passwordInput = screen.getByLabelText('Passwort');

    expect(usernameInput).not.toHaveAttribute('aria-invalid');
    expect(passwordInput).not.toHaveAttribute('aria-invalid');

    await userEvent.type(usernameInput, 'ofj');
    await userEvent.type(passwordInput, 'wrong-password');
    await userEvent.click(screen.getByRole('button', { name: 'Anmelden' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Ungültige Zugangsdaten');
    expect(usernameInput).toBeInvalid();
    expect(passwordInput).toBeInvalid();
    expect(usernameInput).toHaveAccessibleDescription('Ungültige Zugangsdaten');
    expect(passwordInput).toHaveAccessibleDescription('Ungültige Zugangsdaten');
  });

  it('preserves an accessible button name and sets aria-busy while loading', async () => {
    let resolveLogin:
      | ((value: { user: { id: string; username: string; role: 'teacher' } }) => void)
      | undefined;
    vi.mocked(api.login).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveLogin = resolve as typeof resolveLogin;
        }),
    );

    const onSuccess = vi.fn();
    render(<LoginModal onSuccess={onSuccess} />);

    await userEvent.type(screen.getByLabelText('Benutzername / Lehrerkürzel'), 'ofj');
    await userEvent.type(screen.getByLabelText('Passwort'), 'ValidPass123!');
    await userEvent.click(screen.getByRole('button', { name: 'Anmelden' }));

    const loadingButton = screen.getByRole('button', { name: 'Anmeldung läuft' });
    expect(loadingButton).toBeDisabled();
    expect(loadingButton).toHaveAttribute('aria-busy', 'true');

    resolveLogin?.({ user: { id: 'u1', username: 'ofj', role: 'teacher' } });
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
  });
});
