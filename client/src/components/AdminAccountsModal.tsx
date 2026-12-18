import React, { useCallback, useEffect, useState } from 'react';
import { Eye, KeyRound, Pencil, Plus, RefreshCw, ShieldAlert, Users, X } from 'lucide-react';
import {
  getAdminUsers,
  resetStartPassword,
  requestPasswordReset,
  startViewAs,
  updateAdminUserEmail,
  type AdminUserAccount,
} from '../services/api';
import type { User } from '../types';
import { useConfirm } from './ConfirmDialog';
import { useToast } from './Toast';
import { Button } from './ui/Button';
import { Chip } from './ui/Chip';
import { Dialog } from './ui/Dialog';
import { StatusBanner } from './ui/StatusBanner';

interface Props {
  onClose: () => void;
  currentUserRole?: User['role'];
}

const ROLE_LABEL: Record<AdminUserAccount['role'], string> = {
  admin: 'Administration',
  head_teacher: 'Klassenvorstand',
  teacher: 'Lehrkraft',
  pupil: 'Schüler/in',
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Administrator-only credential handover and recovery email management.
 *
 * Lets school leadership store or update `users.email` inline so teachers can use
 * self-service password reset, while keeping one-time credentials and forced resets
 * available as fallbacks.
 */
export const AdminAccountsModal: React.FC<Props> = ({ onClose, currentUserRole = 'admin' }) => {
  const confirm = useConfirm();
  const toast = useToast();
  const [accounts, setAccounts] = useState<AdminUserAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyUsername, setBusyUsername] = useState<string | null>(null);
  const [editingUsername, setEditingUsername] = useState<string | null>(null);
  const [emailDraft, setEmailDraft] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [savingEmail, setSavingEmail] = useState(false);
  const [issued, setIssued] = useState<{ username: string; password: string; notice: string } | null>(
    null
  );

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const result = await getAdminUsers();
      setAccounts(result.users);
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : 'Konten konnten nicht geladen werden.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const startEditingEmail = (account: AdminUserAccount) => {
    setEditingUsername(account.username);
    setEmailDraft(account.email ?? '');
    setEmailError(null);
  };

  const cancelEditingEmail = () => {
    setEditingUsername(null);
    setEmailDraft('');
    setEmailError(null);
  };

  const handleSaveEmail = async (account: AdminUserAccount) => {
    const trimmed = emailDraft.trim().toLowerCase();
    if (trimmed && !EMAIL_RE.test(trimmed)) {
      setEmailError('Bitte geben Sie eine gültige E-Mail-Adresse an.');
      return;
    }

    setSavingEmail(true);
    setEmailError(null);
    try {
      const result = await updateAdminUserEmail(account.username, trimmed || null);
      setAccounts((prev) =>
        prev.map((item) =>
          item.username === account.username
            ? { ...item, email: result.email, hasRecoveryEmail: result.hasRecoveryEmail }
            : item,
        ),
      );
      toast.success(
        result.email
          ? `E-Mail-Adresse für ${account.username} gespeichert.`
          : `E-Mail-Adresse für ${account.username} entfernt.`,
      );
      cancelEditingEmail();
    } catch (error) {
      setEmailError(
        error instanceof Error ? error.message : 'E-Mail-Adresse konnte nicht gespeichert werden.',
      );
    } finally {
      setSavingEmail(false);
    }
  };

  const handleIssue = async (username: string) => {
    const ok = await confirm({
      title: `Einmal-Passwort für ${username} erstellen?`,
      message:
        'Das bisherige Passwort wird ungültig und aktive Sitzungen werden beendet. Das Einmal-Passwort wird genau einmal angezeigt.',
      confirmLabel: 'Einmal-Passwort erstellen',
      tone: 'danger',
    });
    if (!ok) return;

    setBusyUsername(username);
    try {
      const result = await resetStartPassword(username);
      // Only the most recent credential is shown; a previous one is no longer knowable.
      setIssued({
        username: result.username,
        password: result.temporaryPassword,
        notice: result.notice,
      });
      toast.success(`Zugangsdaten für ${username} erstellt.`);
      await load();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Zugangsdaten konnten nicht erstellt werden.'
      );
    } finally {
      setBusyUsername(null);
    }
  };

  const handleViewAs = async (username: string) => {
    const ok = await confirm({
      title: `App als ${username} ansehen?`,
      message:
        'Die Seite wird neu geladen und zeigt die schreibgeschützte Ansicht dieses Kontos.',
      confirmLabel: 'Ansicht öffnen',
      tone: 'default',
    });
    if (!ok) return;

    setBusyUsername(username);
    try {
      await startViewAs(username);
      // The server swapped the session cookie; a reload renders the target's view.
      window.location.reload();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Ansicht konnte nicht geöffnet werden.'
      );
      setBusyUsername(null);
    }
  };

  const handleForceReset = async (username: string) => {
    const ok = await confirm({
      title: `Passwortwechsel für ${username} erzwingen?`,
      message:
        'Alle aktiven Sitzungen werden sofort beendet. Die Lehrkraft muss beim nächsten Anmelden ein neues Passwort wählen.',
      confirmLabel: 'Passwortwechsel erzwingen',
      tone: 'danger',
    });
    if (!ok) return;

    setBusyUsername(username);
    try {
      await requestPasswordReset(username);
      toast.success(
        `${username} muss beim nächsten Anmelden ein neues Passwort setzen. Alle Sitzungen wurden beendet.`
      );
      await load();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Zurücksetzen ist nicht möglich.'
      );
    } finally {
      setBusyUsername(null);
    }
  };

  return (
    <Dialog
      onClose={onClose}
      labelledBy="admin-accounts-modal-title"
      panelClassName="w-full max-w-5xl max-h-[90vh] bg-surface-1 border border-hairline rounded-2xl shadow-lg flex flex-col overflow-hidden text-on-surface"
    >
      <div className="flex items-start justify-between gap-4 border-b border-hairline px-6 py-4">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-hairline bg-surface-2 text-accent">
            <Users className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 id="admin-accounts-modal-title" className="text-lg font-bold text-on-surface">
              Konten &amp; Zugangsdaten
            </h2>
            <p className="mt-0.5 text-sm text-on-surface-muted">
              Hinterlegte E-Mail-Adressen ermöglichen das selbstständige Zurücksetzen des Passworts.
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            aria-label="Neu laden"
            title="Aktualisieren"
            className="rounded-xl bg-surface-2 p-2 text-on-surface-variant transition hover:bg-surface-3 hover:text-on-surface disabled:opacity-50 focus-ring"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Schließen"
            title="Schließen"
            className="rounded-xl bg-surface-2 p-2 text-on-surface-muted transition hover:bg-surface-3 hover:text-on-surface focus-ring"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {issued && (
        <StatusBanner
          tone="warning"
          icon={<ShieldAlert className="mt-0.5 h-5 w-5" />}
          className="mx-6 mt-4 items-start rounded-2xl border-2 p-4"
        >
          <p className="text-sm font-bold">
            Einmal-Passwort für {issued.username}
          </p>
          <p className="mt-2 font-mono text-xl tracking-wider select-all">
            {issued.password}
          </p>
          <p className="mt-2 text-sm text-on-surface-variant">{issued.notice}</p>
          <Button
            variant="primary"
            size="sm"
            onClick={() => setIssued(null)}
            className="mt-3 rounded-xl"
          >
            Notiert — schließen
          </Button>
        </StatusBanner>
      )}

      <div className="flex-1 overflow-y-auto px-6 py-4">
        {loadError && (
          <StatusBanner
            tone="error"
            className="rounded-2xl px-4 py-3"
          >
            {loadError}
          </StatusBanner>
        )}
        {loading && !loadError && (
          <p className="px-1 py-6 text-center text-sm text-on-surface-muted">Konten werden geladen…</p>
        )}

        {!loading && !loadError && (
          <ul className="space-y-2.5">
            {accounts.map((account) => {
              const isEditing = editingUsername === account.username;
              const canEditEmail = account.role !== 'admin' || currentUserRole === 'admin';
              const roleText = `${ROLE_LABEL[account.role]}${account.teacherShort ? ` · ${account.teacherShort}` : ''}`;

              return (
                <li
                  key={account.id}
                  className={`flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-2xl border px-4 py-3.5 transition ${
                    isEditing
                      ? 'border-hairline-strong bg-surface-2/80'
                      : 'border-hairline bg-surface-2/50 hover:border-hairline-strong'
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-bold text-on-surface">{account.username}</span>
                      <span className="rounded-full border border-hairline bg-surface-3/70 px-2.5 py-0.5 text-2xs font-medium text-on-surface-variant">
                        {roleText}
                      </span>
                      {account.mustChangePassword && (
                        <Chip tone="amber" className="rounded-full uppercase tracking-wide">
                          Passwort offen
                        </Chip>
                      )}
                    </div>

                    {isEditing ? (
                      <div className="space-y-1.5 pt-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="email"
                            value={emailDraft}
                            onChange={(event) => {
                              setEmailDraft(event.target.value);
                              if (emailError) setEmailError(null);
                            }}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') {
                                event.preventDefault();
                                void handleSaveEmail(account);
                              } else if (event.key === 'Escape') {
                                event.preventDefault();
                                event.stopPropagation();
                                cancelEditingEmail();
                              }
                            }}
                            disabled={savingEmail}
                            aria-label={`E-Mail-Adresse für ${account.username}`}
                            aria-invalid={Boolean(emailError) || undefined}
                            placeholder="lehrkraft@schule.at"
                            className="field w-full sm:w-64 rounded-xl bg-surface-0 px-3 py-1.5 text-sm text-on-surface focus:border-info focus-ring"
                          />
                          <div className="flex shrink-0 items-center gap-2">
                            <Button
                              type="button"
                              variant="primary"
                              size="sm"
                              disabled={savingEmail}
                              onClick={() => void handleSaveEmail(account)}
                              className="rounded-xl px-3 py-1.5"
                            >
                              {savingEmail ? 'Speichere…' : 'Speichern'}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={savingEmail}
                              onClick={cancelEditingEmail}
                              className="rounded-xl px-3 py-1.5"
                            >
                              Abbrechen
                            </Button>
                          </div>
                        </div>
                        {emailError && (
                          <p role="alert" className="text-2xs font-medium text-critical">
                            {emailError}
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2.5">
                        {account.email ? (
                          <span className="truncate text-sm text-on-surface-variant">
                            {account.email}
                          </span>
                        ) : (
                          <span className="text-sm italic text-on-surface-muted">
                            Keine E-Mail hinterlegt
                          </span>
                        )}
                        {canEditEmail && (
                          <button
                            type="button"
                            onClick={() => startEditingEmail(account)}
                            disabled={busyUsername === account.username}
                            aria-label={
                              account.email
                                ? `E-Mail-Adresse für ${account.username} bearbeiten`
                                : `E-Mail-Adresse für ${account.username} hinterlegen`
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-surface-1 px-2.5 py-1 text-2xs font-medium text-on-surface-variant transition hover:bg-surface-3 hover:text-on-surface disabled:opacity-50 focus-ring"
                          >
                            {account.email ? (
                              <>
                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>E-Mail</span>
                              </>
                            ) : (
                              <>
                                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>E-Mail hinterlegen</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {(account.role === 'teacher' || account.role === 'head_teacher') && (
                      <Button
                        variant="info"
                        size="sm"
                        onClick={() => void handleViewAs(account.username)}
                        disabled={busyUsername === account.username}
                        title="App schreibgeschützt aus Sicht dieses Kontos ansehen"
                        className="rounded-xl px-3 py-1.5 gap-1.5"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Ansehen als
                      </Button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleIssue(account.username)}
                      disabled={busyUsername === account.username}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-3 py-1.5 text-sm font-bold text-on-accent transition hover:opacity-90 disabled:opacity-50 focus-ring"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      Einmal-Passwort
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleForceReset(account.username)}
                      disabled={busyUsername === account.username || account.mustChangePassword}
                      title={
                        account.mustChangePassword
                          ? 'Ein Passwortwechsel ist für dieses Konto bereits vorgemerkt'
                          : 'Sitzungen beenden und beim nächsten Anmelden zum Passwortwechsel zwingen'
                      }
                      className="rounded-xl bg-surface-3 px-3 py-1.5 text-sm font-bold text-on-surface transition hover:bg-surface-highest disabled:cursor-not-allowed disabled:opacity-40 focus-ring"
                    >
                      Passwortwechsel erzwingen
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Dialog>
  );
};