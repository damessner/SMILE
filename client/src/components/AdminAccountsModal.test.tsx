import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminAccountsModal } from './AdminAccountsModal';
import { ConfirmProvider } from './ConfirmDialog';
import { ToastProvider } from './Toast';
import {
  getAdminUsers,
  resetStartPassword,
  requestPasswordReset,
  startViewAs,
  updateAdminUserEmail,
} from '../services/api';

vi.mock('../services/api', () => ({
  getAdminUsers: vi.fn(),
  resetStartPassword: vi.fn(),
  requestPasswordReset: vi.fn(),
  startViewAs: vi.fn(),
  updateAdminUserEmail: vi.fn(),
}));

const ACCOUNTS = [
  {
    id: 'u1',
    username: 'admin',
    email: 'admin@schule.at',
    hasRecoveryEmail: true,
    role: 'admin' as const,
    teacherId: 1,
    teacherShort: 'ADM',
    teacherName: 'Administrator',
    mustChangePassword: false,
  },
  {
    id: 'u2',
    username: 'maria',
    email: null,
    hasRecoveryEmail: false,
    role: 'teacher' as const,
    teacherId: 42,
    teacherShort: 'MED',
    teacherName: 'Maria Meier',
    mustChangePassword: true,
  },
];

function renderModal() {
  return render(
    <ToastProvider>
      <ConfirmProvider>
        <AdminAccountsModal onClose={() => {}} />
      </ConfirmProvider>
    </ToastProvider>
  );
}

describe('AdminAccountsModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getAdminUsers).mockResolvedValue({ users: ACCOUNTS });
    vi.mocked(resetStartPassword).mockResolvedValue({
      success: true,
      username: 'maria',
      temporaryPassword: 'kQ7bTn2pLmZ9xR4w',
      mustChangePassword: true,
      notice: 'Dieses Passwort wird genau einmal angezeigt.',
    });
    vi.mocked(requestPasswordReset).mockResolvedValue({ success: true } as any);
    vi.mocked(startViewAs).mockResolvedValue({ success: true } as any);
  });

  it('lists accounts and marks which ones still owe a password choice', async () => {
    renderModal();

    await waitFor(() => expect(screen.getByText('maria')).toBeInTheDocument());
    expect(screen.getByText('admin')).toBeInTheDocument();
    // Non-participation is the actionable state, so it must be visible without opening
    // anything.
    expect(screen.getByText('Passwort offen')).toBeInTheDocument();
  });

  it('requires danger confirmation before issuing a one-time password and never copies it to the clipboard', async () => {
    const writeText = vi.fn();
    Object.assign(navigator, { clipboard: { writeText } });

    const user = userEvent.setup();
    renderModal();
    await waitFor(() => expect(screen.getByText('maria')).toBeInTheDocument());

    const issueButtons = screen.getAllByRole('button', { name: /einmal-passwort/i });
    await user.click(issueButtons[1]);

    // Cancelling the confirmation dialog must not call the API.
    const cancelDialog = screen.getByRole('alertdialog');
    const cancelBtn = within(cancelDialog).getByRole('button', { name: /abbrechen/i });
    expect(cancelBtn).toHaveFocus();
    await user.click(cancelBtn);
    expect(resetStartPassword).not.toHaveBeenCalled();

    // Confirming calls the API and displays the temporary password once.
    await user.click(issueButtons[1]);
    const confirmDialog = screen.getByRole('alertdialog');
    await user.click(
      within(confirmDialog).getByRole('button', { name: /einmal-passwort erstellen/i })
    );

    await waitFor(() => expect(screen.getByText('kQ7bTn2pLmZ9xR4w')).toBeInTheDocument());
    expect(screen.getByText('kQ7bTn2pLmZ9xR4w').closest('[role="status"]')).toBeInTheDocument();
    expect(resetStartPassword).toHaveBeenCalledWith('maria');

    // A clipboard copy would outlive the dialog and defeat "shown once".
    expect(writeText).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /notiert/i }));
    await waitFor(() =>
      expect(screen.queryByText('kQ7bTn2pLmZ9xR4w')).not.toBeInTheDocument()
    );
  });

  it('surfaces a load failure instead of an empty account list', async () => {
    vi.mocked(getAdminUsers).mockRejectedValue(new Error('Zugriff verweigert'));
    renderModal();

    await waitFor(() =>
      expect(
        screen.getAllByRole('alert').some((el) => el.textContent?.includes('Zugriff verweigert')),
      ).toBe(true),
    );
    // An empty list would read as "no accounts exist", which is a different claim.
    expect(screen.queryByRole('button', { name: /einmal-passwort/i })).not.toBeInTheDocument();
  });

  it('enables force-reset for active accounts, disables it when already pending, and requires danger confirmation', async () => {
    const user = userEvent.setup();
    renderModal();
    await waitFor(() => expect(screen.getByText('maria')).toBeInTheDocument());

    const buttons = screen.getAllByRole('button', { name: /passwortwechsel erzwingen/i });
    const adminRow = buttons[0];
    const mariaRow = buttons[1];

    // 'admin' is active (mustChangePassword: false) -> force-reset is enabled.
    // 'maria' already owes a password change (mustChangePassword: true) -> disabled.
    expect(adminRow).toBeEnabled();
    expect(mariaRow).toBeDisabled();

    // Clicking opens a danger confirm dialog focused on Abbrechen; cancelling does not call API.
    await user.click(adminRow);
    const firstDialog = screen.getByRole('alertdialog');
    const cancelBtn = within(firstDialog).getByRole('button', { name: /abbrechen/i });
    expect(cancelBtn).toHaveFocus();
    await user.click(cancelBtn);
    expect(requestPasswordReset).not.toHaveBeenCalled();

    // Confirming calls requestPasswordReset for 'admin'.
    await user.click(adminRow);
    const confirmDialog = screen.getByRole('alertdialog');
    await user.click(
      within(confirmDialog).getByRole('button', { name: /passwortwechsel erzwingen/i })
    );
    await waitFor(() => expect(requestPasswordReset).toHaveBeenCalledWith('admin'));
  });

  it('requires default confirmation before switching to read-only view-as mode', async () => {
    const user = userEvent.setup();
    renderModal();
    await waitFor(() => expect(screen.getByText('maria')).toBeInTheDocument());

    const viewAsButton = screen.getByRole('button', { name: /ansehen als/i });
    await user.click(viewAsButton);

    const dialog = screen.getByRole('alertdialog');
    const confirmBtn = within(dialog).getByRole('button', { name: /ansicht öffnen/i });
    expect(confirmBtn).toHaveFocus();

    await user.click(within(dialog).getByRole('button', { name: /abbrechen/i }));
    expect(startViewAs).not.toHaveBeenCalled();

    await user.click(viewAsButton);
    const confirmDialog = screen.getByRole('alertdialog');
    await user.click(within(confirmDialog).getByRole('button', { name: /ansicht öffnen/i }));
    await waitFor(() => expect(startViewAs).toHaveBeenCalledWith('maria'));
  });

  it('displays stored email or missing-email prompt and supports inline recovery email editing', async () => {
    vi.mocked(updateAdminUserEmail).mockResolvedValueOnce({
      success: true,
      username: 'maria',
      email: 'maria.meier@schule.at',
      hasRecoveryEmail: true,
    });
    const user = userEvent.setup();
    renderModal();

    await waitFor(() => expect(screen.getByText('maria')).toBeInTheDocument());
    expect(screen.getByText('admin@schule.at')).toBeInTheDocument();
    expect(screen.getByText('Keine E-Mail hinterlegt')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /E-Mail-Adresse für maria hinterlegen/i }));
    const emailInput = screen.getByLabelText('E-Mail-Adresse für maria');
    await user.type(emailInput, 'Maria.Meier@Schule.AT');
    await user.click(screen.getByRole('button', { name: /^Speichern$/i }));

    await waitFor(() =>
      expect(updateAdminUserEmail).toHaveBeenCalledWith('maria', 'maria.meier@schule.at'),
    );
    expect(screen.getByText('maria.meier@schule.at')).toBeInTheDocument();
  });

  it('hides email edit button on admin row for non-admin leadership', async () => {
    render(
      <ToastProvider>
        <ConfirmProvider>
          <AdminAccountsModal currentUserRole="head_teacher" onClose={() => {}} />
        </ConfirmProvider>
      </ToastProvider>,
    );

    await waitFor(() => expect(screen.getByText('admin')).toBeInTheDocument());
    expect(
      screen.queryByRole('button', { name: /E-Mail-Adresse für admin/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /E-Mail-Adresse für maria hinterlegen/i }),
    ).toBeInTheDocument();
  });
});