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
    email: null,
    hasNotificationEmailFallback: false,
    recoveryReady: false,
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
    hasNotificationEmailFallback: false,
    recoveryReady: false,
    role: 'teacher' as const,
    teacherId: 42,
    teacherShort: 'MED',
    teacherName: 'Maria Meier',
    mustChangePassword: true,
  },
];

function renderModal(currentUserRole?: 'admin' | 'head_teacher' | 'teacher' | 'pupil') {
  return render(
    <ToastProvider>
      <ConfirmProvider>
        <AdminAccountsModal currentUserRole={currentUserRole} onClose={() => {}} />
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
    vi.mocked(updateAdminUserEmail).mockResolvedValue({
      success: true,
      id: 'u2',
      username: 'maria',
      email: 'maria.meier@schule.at',
      hasRecoveryEmail: true,
      hasNotificationEmailFallback: false,
      recoveryReady: true,
    });
  });

  it('lists accounts and marks which ones still owe a password choice', async () => {
    renderModal();

    await waitFor(() => expect(screen.getByText('maria')).toBeInTheDocument());
    expect(screen.getByText('admin')).toBeInTheDocument();
    // Non-participation is the actionable state, so it must be visible without opening
    // anything.
    const mariaRow = screen.getByText('maria').closest('li');
    expect(mariaRow).not.toBeNull();
    expect(within(mariaRow as HTMLElement).getByText('Passwort offen')).toBeInTheDocument();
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

  it('displays readiness counters, flags missing emails, and saves inline recovery email edits', async () => {
    const user = userEvent.setup();
    vi.mocked(getAdminUsers)
      .mockResolvedValueOnce({ users: ACCOUNTS })
      .mockResolvedValueOnce({
        users: [
          ACCOUNTS[0],
          { ...ACCOUNTS[1], email: 'maria.meier@schule.at', recoveryReady: true },
        ],
      });

    renderModal('admin');
    await waitFor(() => expect(screen.getByText('maria')).toBeInTheDocument());

    expect(screen.getByText('Reset bereit: 0 / 1')).toBeInTheDocument();
    expect(screen.getByText('1 ohne Wiederherstellungs-E-Mail')).toBeInTheDocument();
    expect(screen.getByText('Keine E-Mail')).toBeInTheDocument();

    const editButtons = screen.getAllByRole('button', { name: /e-mail hinterlegen/i });
    expect(editButtons[1]).toHaveClass('min-h-6', 'focus-ring');
    await user.click(editButtons[1]);

    const emailInput = screen.getByLabelText('Wiederherstellungs-E-Mail für maria');
    await user.type(emailInput, 'maria.meier@schule.at');
    await user.click(screen.getByRole('button', { name: /^speichern$/i }));

    await waitFor(() =>
      expect(updateAdminUserEmail).toHaveBeenCalledWith('u2', 'maria.meier@schule.at'),
    );
    await waitFor(() => expect(screen.getByText('maria.meier@schule.at')).toBeInTheDocument());
    expect(screen.getByText('Reset bereit: 1 / 1')).toBeInTheDocument();
  });

  it('hides the admin email editor for non-admin leadership accounts', async () => {
    renderModal('head_teacher');
    await waitFor(() => expect(screen.getByText('maria')).toBeInTheDocument());

    // Only the non-admin teacher row exposes the email edit trigger
    const editButtons = screen.getAllByRole('button', { name: /e-mail hinterlegen/i });
    expect(editButtons).toHaveLength(1);
  });

  it('filters accounts by search query across username, teacher name, short name, and email', async () => {
    const user = userEvent.setup();
    vi.mocked(getAdminUsers).mockResolvedValueOnce({
      users: [
        ...ACCOUNTS,
        {
          id: 'u3',
          username: 'lukas',
          email: 'lukas.gruber@schule.at',
          hasNotificationEmailFallback: false,
          recoveryReady: true,
          role: 'head_teacher' as const,
          teacherId: 43,
          teacherShort: 'GRU',
          teacherName: 'Lukas Gruber',
          mustChangePassword: false,
        },
      ],
    });

    renderModal('admin');
    await waitFor(() => expect(screen.getByText('lukas')).toBeInTheDocument());

    const searchInput = screen.getByRole('textbox', { name: 'Konten durchsuchen' });

    // Search by teacher full name
    await user.type(searchInput, 'Maria Meier');
    expect(screen.getByText('maria')).toBeInTheDocument();
    expect(screen.queryByText('lukas')).not.toBeInTheDocument();
    expect(screen.queryByText('admin')).not.toBeInTheDocument();

    // Clear and search by teacher short name
    await user.click(screen.getByRole('button', { name: 'Suche leeren' }));
    await user.type(searchInput, 'gru');
    expect(screen.getByText('lukas')).toBeInTheDocument();
    expect(screen.queryByText('maria')).not.toBeInTheDocument();

    // Clear and search by email
    await user.click(screen.getByRole('button', { name: 'Suche leeren' }));
    await user.type(searchInput, 'lukas.gruber@schule.at');
    expect(screen.getByText('lukas')).toBeInTheDocument();
    expect(screen.queryByText('admin')).not.toBeInTheDocument();

    // Search with no match renders EmptyState and allows resetting filters
    await user.click(screen.getByRole('button', { name: 'Suche leeren' }));
    await user.type(searchInput, 'unbekannt');
    expect(screen.getByText('Keine passenden Konten gefunden')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Filter zurücksetzen' }));
    expect(screen.getByText('admin')).toBeInTheDocument();
    expect(screen.getByText('maria')).toBeInTheDocument();
    expect(screen.getByText('lukas')).toBeInTheDocument();
  });

  it('filters accounts via ToggleGroup status filters with live counts', async () => {
    const user = userEvent.setup();
    vi.mocked(getAdminUsers).mockResolvedValueOnce({
      users: [
        ...ACCOUNTS,
        {
          id: 'u3',
          username: 'lukas',
          email: 'lukas.gruber@schule.at',
          hasNotificationEmailFallback: false,
          recoveryReady: true,
          role: 'head_teacher' as const,
          teacherId: 43,
          teacherShort: 'GRU',
          teacherName: 'Lukas Gruber',
          mustChangePassword: false,
        },
      ],
    });

    renderModal('admin');
    await waitFor(() => expect(screen.getByText('lukas')).toBeInTheDocument());

    const filterGroup = screen.getByRole('group', { name: 'Konten nach Status filtern' });
    const allBtn = within(filterGroup).getByRole('button', { name: /Alle/i });
    const missingEmailBtn = within(filterGroup).getByRole('button', { name: /Ohne E-Mail/i });
    const passwordOpenBtn = within(filterGroup).getByRole('button', { name: /Passwort offen/i });
    const recoveryReadyBtn = within(filterGroup).getByRole('button', { name: /Reset bereit/i });

    expect(allBtn).toHaveTextContent('3');
    expect(missingEmailBtn).toHaveTextContent('1');
    expect(passwordOpenBtn).toHaveTextContent('1');
    expect(recoveryReadyBtn).toHaveTextContent('1');

    await user.click(missingEmailBtn);
    expect(missingEmailBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('maria')).toBeInTheDocument();
    expect(screen.queryByText('admin')).not.toBeInTheDocument();
    expect(screen.queryByText('lukas')).not.toBeInTheDocument();

    await user.click(recoveryReadyBtn);
    expect(recoveryReadyBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('lukas')).toBeInTheDocument();
    expect(screen.queryByText('maria')).not.toBeInTheDocument();

    await user.click(passwordOpenBtn);
    expect(passwordOpenBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('maria')).toBeInTheDocument();
    expect(screen.queryByText('lukas')).not.toBeInTheDocument();

    await user.click(allBtn);
    expect(screen.getByText('admin')).toBeInTheDocument();
    expect(screen.getByText('maria')).toBeInTheDocument();
    expect(screen.getByText('lukas')).toBeInTheDocument();
  });
});