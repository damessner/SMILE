import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoginModal } from './LoginModal';
import {
  confirmPasswordReset,
  getPasswordResetStatus,
  login,
  requestSelfServicePasswordReset,
} from '../services/api';

vi.mock('../services/api', () => ({
  login: vi.fn(),
  getPasswordResetStatus: vi.fn(),
  requestSelfServicePasswordReset: vi.fn(),
  confirmPasswordReset: vi.fn(),
}));

describe('LoginModal', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    window.history.replaceState(null, '', '/');
    vi.mocked(getPasswordResetStatus).mockResolvedValue({ enabled: true });
    vi.mocked(requestSelfServicePasswordReset).mockResolvedValue({
      success: true,
      notice:
        'Falls ein passendes Konto mit hinterlegter E-Mail-Adresse existiert, wurde ein Link zum Zurücksetzen versendet.',
    });
    vi.mocked(confirmPasswordReset).mockResolvedValue({
      success: true,
      notice: 'Ihr Passwort wurde erfolgreich geändert. Sie können sich jetzt anmelden.',
    });
  });

  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('renders inside a main landmark and links credential errors to both inputs', async () => {
    vi.mocked(login).mockRejectedValueOnce(new Error('Ungültige Zugangsdaten'));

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
    vi.mocked(login).mockImplementationOnce(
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

  it('shows the Passwort vergessen? trigger when SMTP recovery is enabled and switches to the forgot view', async () => {
    const user = userEvent.setup();
    render(<LoginModal onSuccess={vi.fn()} />);

    const trigger = await screen.findByRole('button', { name: /passwort vergessen\?/i });
    await user.click(trigger);

    expect(
      screen.getByRole('heading', { name: /passwort zurücksetzen/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/wenn für ihr konto eine wiederherstellungs-e-mail gespeichert ist/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/keine e-mail-adresse hinterlegt\? bitte die schulleitung kontaktieren\./i),
    ).toBeInTheDocument();

    const input = screen.getByLabelText(/benutzername oder e-mail-adresse/i);
    await user.type(input, 'ofj');
    await user.click(screen.getByRole('button', { name: /link zum zurücksetzen senden/i }));

    await waitFor(() =>
      expect(requestSelfServicePasswordReset).toHaveBeenCalledWith('ofj'),
    );
    expect(screen.getByRole('status')).toHaveTextContent(
      /falls ein passendes konto mit hinterlegter e-mail-adresse existiert/i,
    );

    await user.click(screen.getByRole('button', { name: /zurück zur anmeldung/i }));
    expect(screen.getByRole('button', { name: /anmelden/i })).toBeInTheDocument();
  });

  it('shows the static school-leadership fallback notice when SMTP recovery is disabled', async () => {
    vi.mocked(getPasswordResetStatus).mockResolvedValue({ enabled: false });
    render(<LoginModal onSuccess={vi.fn()} />);

    await waitFor(() => expect(getPasswordResetStatus).toHaveBeenCalled());
    expect(
      screen.queryByRole('button', { name: /passwort vergessen\?/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/passwort vergessen\? bitte die schulleitung kontaktieren\./i),
    ).toBeInTheDocument();
  });

  it('extracts #resetToken from the URL hash, clears the fragment via replaceState, validates policy, and resets the password', async () => {
    const replaceSpy = vi.spyOn(window.history, 'replaceState');
    window.location.hash = '#resetToken=raw-secret-token-1234567890';

    const user = userEvent.setup();
    render(<LoginModal onSuccess={vi.fn()} />);

    expect(
      screen.getByRole('heading', { name: /neues passwort festlegen/i }),
    ).toBeInTheDocument();
    expect(replaceSpy).toHaveBeenCalledWith(null, '', '/');
    expect(window.location.hash).toBe('');

    const newPwInput = screen.getByLabelText(/^neues passwort$/i);
    const confirmPwInput = screen.getByLabelText(/neues passwort bestätigen/i);
    const submitBtn = screen.getByRole('button', { name: /passwort speichern/i });

    // Mismatched passwords are rejected client-side
    await user.type(newPwInput, 'ValidPasswort2026');
    await user.type(confirmPwInput, 'DifferentPass2026');
    await user.click(submitBtn);
    expect(screen.getByRole('alert')).toHaveTextContent(/stimmen nicht überein/i);
    expect(confirmPasswordReset).not.toHaveBeenCalled();

    // Weak password rejected client-side
    await user.clear(newPwInput);
    await user.clear(confirmPwInput);
    await user.type(newPwInput, 'short1A');
    await user.type(confirmPwInput, 'short1A');
    await user.click(submitBtn);
    expect(screen.getByRole('alert')).toHaveTextContent(/mindestens 12 zeichen/i);
    expect(confirmPasswordReset).not.toHaveBeenCalled();

    // Valid password succeeds and returns to login with confirmation banner
    await user.clear(newPwInput);
    await user.clear(confirmPwInput);
    await user.type(newPwInput, 'SicheresPasswort2026');
    await user.type(confirmPwInput, 'SicheresPasswort2026');
    await user.click(submitBtn);

    await waitFor(() =>
      expect(confirmPasswordReset).toHaveBeenCalledWith(
        'raw-secret-token-1234567890',
        'SicheresPasswort2026',
      ),
    );
    expect(screen.getByRole('button', { name: /anmelden/i })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/erfolgreich geändert/i);
    replaceSpy.mockRestore();
  });

  it('surfaces server errors for expired or invalid reset tokens and offers a link to request a new one', async () => {
    window.location.hash = '#resetToken=expired-token-1234567890';
    vi.mocked(confirmPasswordReset).mockRejectedValue(
      new Error('Der Link zum Zurücksetzen ist ungültig oder abgelaufen.'),
    );

    const user = userEvent.setup();
    render(<LoginModal onSuccess={vi.fn()} />);

    await user.type(screen.getByLabelText(/^neues passwort$/i), 'SicheresPasswort2026');
    await user.type(screen.getByLabelText(/neues passwort bestätigen/i), 'SicheresPasswort2026');
    await user.click(screen.getByRole('button', { name: /passwort speichern/i }));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(/ungültig oder abgelaufen/i),
    );

    const newLinkBtn = await screen.findByRole('button', { name: /neuen link anfordern/i });
    await user.click(newLinkBtn);
    expect(
      screen.getByRole('heading', { name: /passwort zurücksetzen/i }),
    ).toBeInTheDocument();
  });

  it('submits normal login credentials and calls onSuccess', async () => {
    const onSuccess = vi.fn();
    vi.mocked(login).mockResolvedValue({
      user: { id: 'u1', username: 'ofj', role: 'teacher', mustChangePassword: false },
    });

    const user = userEvent.setup();
    render(<LoginModal onSuccess={onSuccess} />);

    await user.type(screen.getByLabelText(/benutzername/i), 'ofj');
    await user.type(screen.getByLabelText(/passwort/i), 'MyPassword1234');
    await user.click(screen.getByRole('button', { name: /anmelden/i }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining({ username: 'ofj' })));
  });

  it('hands off focus to the next view input on keyboard view switches and skips initial mount', async () => {
    const user = userEvent.setup();
    render(<LoginModal onSuccess={vi.fn()} />);

    // Initial mount does not hijack focus.
    const usernameInput = screen.getByLabelText('Benutzername / Lehrerkürzel');
    expect(document.activeElement).not.toBe(usernameInput);

    // Keyboard activation of "Passwort vergessen?" moves focus to #reset-identifier.
    const forgotTrigger = await screen.findByRole('button', { name: /passwort vergessen\?/i });
    forgotTrigger.focus();
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(screen.getByLabelText(/benutzername oder e-mail-adresse/i));

    // Keyboard activation of "Zurück zur Anmeldung" returns focus to #username.
    const backBtn = screen.getByRole('button', { name: /zurück zur anmeldung/i });
    backBtn.focus();
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(screen.getByLabelText('Benutzername / Lehrerkürzel'));
  });

  it('hands off focus from reset view on Neuen Link anfordern, Zurück zur Anmeldung, and reset completion', async () => {
    window.location.hash = '#resetToken=focus-token-1234567890';
    const user = userEvent.setup();
    const { unmount } = render(<LoginModal onSuccess={vi.fn()} />);

    // Hash-driven transition to reset view focuses #reset-new-password.
    const newPwInput = screen.getByLabelText(/^neues passwort$/i);
    expect(document.activeElement).toBe(newPwInput);

    // "Neuen Link anfordern" moves focus to #reset-identifier.
    const newLinkBtn = await screen.findByRole('button', { name: /neuen link anfordern/i });
    newLinkBtn.focus();
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(screen.getByLabelText(/benutzername oder e-mail-adresse/i));
    unmount();

    // "Zurück zur Anmeldung" from reset view moves focus to #username.
    window.location.hash = '#resetToken=focus-token-back-1234';
    const secondRender = render(<LoginModal onSuccess={vi.fn()} />);
    const resetBackBtn = screen.getByRole('button', { name: /zurück zur anmeldung/i });
    resetBackBtn.focus();
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(screen.getByLabelText('Benutzername / Lehrerkürzel'));
    secondRender.unmount();

    // Completing password reset moves focus to #username.
    window.location.hash = '#resetToken=focus-token-complete-1234';
    render(<LoginModal onSuccess={vi.fn()} />);
    await user.type(screen.getByLabelText(/^neues passwort$/i), 'SicheresPasswort2026');
    await user.type(screen.getByLabelText(/neues passwort bestätigen/i), 'SicheresPasswort2026');
    await user.click(screen.getByRole('button', { name: /passwort speichern/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /anmelden/i })).toBeInTheDocument();
    });
    expect(document.activeElement).toBe(screen.getByLabelText('Benutzername / Lehrerkürzel'));
  });
});
