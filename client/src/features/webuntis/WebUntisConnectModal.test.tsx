import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfirmProvider } from '../../components/ConfirmDialog';
import { WebUntisConnectModal } from './WebUntisConnectModal';
import * as api from '../../services/api';

const renderWithConfirm = (ui: React.ReactElement) =>
  render(ui, { wrapper: ConfirmProvider });

vi.mock('../../services/api', () => ({
  connectWebUntisAccount: vi.fn(),
  disconnectWebUntisAccount: vi.fn(),
  setWebUntisAutoSyncCards: vi.fn(),
}));

describe('WebUntisConnectModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('does not render when isOpen is false', () => {
    const { container } = renderWithConfirm(
      <WebUntisConnectModal
        isOpen={false}
        onClose={vi.fn()}
        accountStatus={null}
        onSuccess={vi.fn()}
        onDisconnected={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders modal with default MS-Telfs preset and inputs when isOpen is true', () => {
    renderWithConfirm(
      <WebUntisConnectModal
        isOpen={true}
        onClose={vi.fn()}
        accountStatus={null}
        onSuccess={vi.fn()}
        onDisconnected={vi.fn()}
      />,
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Eigenes WebUntis-Konto verknüpfen')).toBeInTheDocument();
    expect(screen.getByText('MS-Telfs (Live)')).toBeInTheDocument();
    expect(screen.getByText('Spielwiese (Test)')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('z. B. dames oder Lehrkraft-Kürzel')).toBeInTheDocument();
    // Only password authentication exists; the old login-key toggle was dead code.
    expect(screen.queryByText('Untis-Login-Key / 2FA')).not.toBeInTheDocument();
  });

  it('allows switching to playground preset', () => {
    renderWithConfirm(
      <WebUntisConnectModal
        isOpen={true}
        onClose={vi.fn()}
        accountStatus={null}
        onSuccess={vi.fn()}
        onDisconnected={vi.fn()}
      />,
    );

    const playgroundBtn = screen.getByText('Spielwiese (Test)');
    fireEvent.click(playgroundBtn);

    const schoolInput = screen.getByDisplayValue('PG6ef0f7d3-abdf-49b5-ab74-044ef932d877');
    expect(schoolInput).toBeInTheDocument();
  });

  it('submits credentials and calls onSuccess on success', async () => {
    vi.mocked(api.connectWebUntisAccount).mockResolvedValue({
      success: true,
      teacherShort: 'OFJ',
      teacherName: 'Ofner Johannes',
    });

    const onSuccess = vi.fn();
    const onClose = vi.fn();

    renderWithConfirm(
      <WebUntisConnectModal
        isOpen={true}
        onClose={onClose}
        accountStatus={null}
        onSuccess={onSuccess}
        onDisconnected={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText('z. B. dames oder Lehrkraft-Kürzel'), {
      target: { value: 'OFJ' },
    });
    fireEvent.change(screen.getByPlaceholderText('••••••••••••'), {
      target: { value: 'Secret123!' },
    });

    const submitBtn = screen.getByText('Verbindung testen & verknüpfen');
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(api.connectWebUntisAccount).toHaveBeenCalledWith({
        server: 'ms-telfs.webuntis.com',
        school: 'ms-telfs',
        username: 'OFJ',
        secret: 'Secret123!',
      });
      expect(onSuccess).toHaveBeenCalledWith(
        expect.objectContaining({
          teacherShort: 'OFJ',
        }),
      );
    });
  });

  it('shows error message if API fails', async () => {
    vi.mocked(api.connectWebUntisAccount).mockRejectedValue(
      new Error('Ungültiger Benutzername oder Passwort'),
    );

    renderWithConfirm(
      <WebUntisConnectModal
        isOpen={true}
        onClose={vi.fn()}
        accountStatus={null}
        onSuccess={vi.fn()}
        onDisconnected={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText('z. B. dames oder Lehrkraft-Kürzel'), {
      target: { value: 'WRONG' },
    });
    fireEvent.change(screen.getByPlaceholderText('••••••••••••'), {
      target: { value: 'badpass' },
    });

    fireEvent.click(screen.getByText('Verbindung testen & verknüpfen'));

    expect(await screen.findByText('Ungültiger Benutzername oder Passwort')).toBeInTheDocument();
  });

  it('opens ConfirmDialog with Abbrechen focused on disconnect, cancels cleanly, and disconnects only on confirmation', async () => {
    const onDisconnected = vi.fn();
    const onClose = vi.fn();
    vi.mocked(api.disconnectWebUntisAccount).mockResolvedValue({ success: true });
    const confirmSpy = vi.spyOn(window, 'confirm');

    renderWithConfirm(
      <WebUntisConnectModal
        isOpen={true}
        onClose={onClose}
        accountStatus={{
          connected: true,
          account: {
            username: 'OFJ',
            teacherShort: 'OFJ',
            school: 'ms-telfs',
            server: 'ms-telfs.webuntis.com',
            authMethod: 'password',
            lastVerifiedAt: new Date().toISOString(),
          },
        }}
        onSuccess={vi.fn()}
        onDisconnected={onDisconnected}
      />,
    );

    expect(screen.getByText(/Aktuell verbunden als Lehrkraft: OFJ/)).toBeInTheDocument();
    const disconnectBtn = screen.getByRole('button', { name: 'Konto trennen' });
    fireEvent.click(disconnectBtn);

    const alertDialog = await screen.findByRole('alertdialog');
    expect(within(alertDialog).getByText('WebUntis-Konto trennen?')).toBeInTheDocument();
    expect(
      within(alertDialog).getByText(
        'Möchten Sie Ihr persönliches WebUntis-Konto wirklich trennen?',
      ),
    ).toBeInTheDocument();
    const cancelBtn = within(alertDialog).getByRole('button', { name: 'Abbrechen' });
    expect(cancelBtn).toHaveFocus();
    expect(confirmSpy).not.toHaveBeenCalled();

    // Cancelling closes ConfirmDialog without disconnecting
    fireEvent.click(cancelBtn);
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
    expect(api.disconnectWebUntisAccount).not.toHaveBeenCalled();
    expect(onDisconnected).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    // Confirming disconnects, notifies parent, and closes modal
    fireEvent.click(disconnectBtn);
    const confirmDialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Konto trennen' }));

    await waitFor(() => {
      expect(api.disconnectWebUntisAccount).toHaveBeenCalledTimes(1);
      expect(onDisconnected).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it('highlights Spielwiese (Test) only for the playground school ID and not arbitrary custom schools', () => {
    renderWithConfirm(
      <WebUntisConnectModal
        isOpen={true}
        onClose={vi.fn()}
        accountStatus={null}
        onSuccess={vi.fn()}
        onDisconnected={vi.fn()}
      />,
    );

    const playgroundBtn = screen.getByRole('button', { name: /Spielwiese \(Test\)/ });
    const telfsBtn = screen.getByRole('button', { name: /MS-Telfs \(Live\)/ });
    const schoolInput = screen.getByDisplayValue('ms-telfs');

    expect(telfsBtn.className).toContain('bg-sky-500/20');
    expect(playgroundBtn.className).not.toContain('bg-amber-500/20');

    // Typing a custom school should highlight neither preset
    fireEvent.change(schoolInput, { target: { value: 'custom-school' } });
    expect(telfsBtn.className).not.toContain('bg-sky-500/20');
    expect(playgroundBtn.className).not.toContain('bg-amber-500/20');

    // Selecting playground preset highlights Spielwiese (Test)
    fireEvent.click(playgroundBtn);
    expect(playgroundBtn.className).toContain('bg-amber-500/20');
  });

  it('reflects updated accountStatus and clears prior errors when reopened', async () => {
    vi.mocked(api.connectWebUntisAccount).mockRejectedValueOnce(new Error('Falsches Passwort'));

    const { rerender } = renderWithConfirm(
      <WebUntisConnectModal
        isOpen={true}
        onClose={vi.fn()}
        accountStatus={null}
        onSuccess={vi.fn()}
        onDisconnected={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText('z. B. dames oder Lehrkraft-Kürzel'), {
      target: { value: 'WRONG' },
    });
    fireEvent.change(screen.getByPlaceholderText('••••••••••••'), {
      target: { value: 'badpass' },
    });
    fireEvent.click(screen.getByText('Verbindung testen & verknüpfen'));
    expect(await screen.findByText('Falsches Passwort')).toBeInTheDocument();

    // Close modal
    rerender(
      <WebUntisConnectModal
        isOpen={false}
        onClose={vi.fn()}
        accountStatus={null}
        onSuccess={vi.fn()}
        onDisconnected={vi.fn()}
      />,
    );

    // Reopen with updated accountStatus
    rerender(
      <WebUntisConnectModal
        isOpen={true}
        onClose={vi.fn()}
        accountStatus={{
          connected: true,
          account: {
            username: 'NEU',
            teacherShort: 'NEU',
            school: 'PG6ef0f7d3-abdf-49b5-ab74-044ef932d877',
            server: 'playground.webuntis.com',
            authMethod: 'password',
            lastVerifiedAt: new Date().toISOString(),
          },
        }}
        onSuccess={vi.fn()}
        onDisconnected={vi.fn()}
      />,
    );

    expect(screen.queryByText('Falsches Passwort')).not.toBeInTheDocument();
    expect(screen.getByDisplayValue('NEU')).toBeInTheDocument();
    expect(screen.getByDisplayValue('playground.webuntis.com')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Spielwiese \(Test\)/ }).className).toContain('bg-amber-500/20');
  });

  it('focuses the username input via initialFocusRef, traps Tab, closes on Escape, and restores focus', async () => {
    const user = userEvent.setup();

    function Harness() {
      const [open, setOpen] = React.useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            WebUntis verbinden
          </button>
          <WebUntisConnectModal
            isOpen={open}
            onClose={() => setOpen(false)}
            accountStatus={null}
            onSuccess={vi.fn()}
            onDisconnected={vi.fn()}
          />
        </div>
      );
    }

    renderWithConfirm(<Harness />);
    const trigger = screen.getByRole('button', { name: 'WebUntis verbinden' });
    await user.click(trigger);

    const dialog = screen.getByRole('dialog', { name: 'Eigenes WebUntis-Konto verknüpfen' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', 'connect-modal-title');

    const usernameInput = screen.getByPlaceholderText('z. B. dames oder Lehrkraft-Kürzel');
    expect(usernameInput).toHaveFocus();

    const submitBtn = screen.getByRole('button', { name: /Verbindung testen & verknüpfen/i });
    const closeBtn = screen.getByRole('button', { name: 'Schließen' });
    submitBtn.focus();
    await user.tab();
    expect(closeBtn).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('sets autoComplete attributes, wires per-field empty errors, and links server errors to both inputs', async () => {
    vi.mocked(api.connectWebUntisAccount).mockRejectedValueOnce(
      new Error('Ungültige WebUntis-Zugangsdaten'),
    );

    renderWithConfirm(
      <WebUntisConnectModal
        isOpen={true}
        onClose={vi.fn()}
        accountStatus={null}
        onSuccess={vi.fn()}
        onDisconnected={vi.fn()}
      />,
    );

    const usernameInput = screen.getByLabelText('WebUntis Benutzername');
    const secretInput = screen.getByLabelText('WebUntis Passwort');

    expect(usernameInput).toHaveAttribute('autocomplete', 'username');
    expect(secretInput).toHaveAttribute('autocomplete', 'current-password');

    // Submit whitespace-only values to trigger client-side FormField validation
    fireEvent.change(usernameInput, { target: { value: '   ' } });
    fireEvent.change(secretInput, { target: { value: '   ' } });
    fireEvent.submit(usernameInput.closest('form')!);

    expect(usernameInput).toBeInvalid();
    expect(secretInput).toBeInvalid();
    expect(usernameInput).toHaveAccessibleDescription(
      'Bitte geben Sie Ihren WebUntis-Benutzernamen ein.',
    );
    expect(secretInput).toHaveAccessibleDescription(
      'Bitte geben Sie Ihr WebUntis-Passwort ein.',
    );

    // Editing clears per-field errors
    fireEvent.change(usernameInput, { target: { value: 'OFJ' } });
    expect(usernameInput).toBeValid();
    expect(secretInput).toBeInvalid();

    fireEvent.change(secretInput, { target: { value: 'wrong-pass' } });
    expect(secretInput).toBeValid();

    // Server auth error links to both inputs without leaking which field failed
    fireEvent.submit(usernameInput.closest('form')!);

    await waitFor(() => {
      expect(usernameInput).toBeInvalid();
      expect(secretInput).toBeInvalid();
    });
    expect(usernameInput).toHaveAccessibleDescription('Ungültige WebUntis-Zugangsdaten');
    expect(secretInput).toHaveAccessibleDescription('Ungültige WebUntis-Zugangsdaten');
  });

  it('renders auto-sync preference in a labelled ToggleGroup with aria-pressed, guards active clicks, and disables during save', async () => {
    let resolveSave!: () => void;
    vi.mocked(api.setWebUntisAutoSyncCards).mockImplementation(
      () =>
        new Promise<{ success: boolean; webuntisAutoSyncCards: boolean }>((resolve) => {
          resolveSave = () => resolve({ success: true, webuntisAutoSyncCards: false });
        }),
    );

    const onAutoSyncCardsChanged = vi.fn();
    const { rerender } = renderWithConfirm(
      <WebUntisConnectModal
        isOpen={true}
        onClose={vi.fn()}
        accountStatus={null}
        onSuccess={vi.fn()}
        onDisconnected={vi.fn()}
        autoSyncCards={true}
        onAutoSyncCardsChanged={onAutoSyncCardsChanged}
      />,
    );

    const group = screen.getByRole('group', {
      name: 'Karten automatisch als Klassenbucheintrag',
    });
    expect(group).toHaveAttribute('aria-labelledby');

    const yesBtn = screen.getByRole('button', { name: 'Ja (Standard)' });
    const noBtn = screen.getByRole('button', { name: 'Nein' });
    expect(yesBtn).toHaveAttribute('aria-pressed', 'true');
    expect(noBtn).toHaveAttribute('aria-pressed', 'false');

    // Clicking the already active option must not trigger an API call
    fireEvent.click(yesBtn);
    expect(api.setWebUntisAutoSyncCards).not.toHaveBeenCalled();

    // Clicking the inactive option disables both buttons while saving
    fireEvent.click(noBtn);
    expect(api.setWebUntisAutoSyncCards).toHaveBeenCalledTimes(1);
    expect(api.setWebUntisAutoSyncCards).toHaveBeenCalledWith(false);
    expect(yesBtn).toBeDisabled();
    expect(noBtn).toBeDisabled();

    resolveSave();

    await waitFor(() => {
      expect(onAutoSyncCardsChanged).toHaveBeenCalledWith(false);
      expect(yesBtn).not.toBeDisabled();
      expect(noBtn).not.toBeDisabled();
    });

    rerender(
      <WebUntisConnectModal
        isOpen={true}
        onClose={vi.fn()}
        accountStatus={null}
        onSuccess={vi.fn()}
        onDisconnected={vi.fn()}
        autoSyncCards={false}
        onAutoSyncCardsChanged={onAutoSyncCardsChanged}
      />,
    );

    expect(screen.getByRole('button', { name: 'Ja (Standard)' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(screen.getByRole('button', { name: 'Nein' })).toHaveAttribute('aria-pressed', 'true');
  });
});
