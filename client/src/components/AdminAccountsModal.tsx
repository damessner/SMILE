import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Eye, KeyRound, Mail, Pencil, RefreshCw, ShieldAlert, Users, X } from 'lucide-react';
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
import { EmptyState } from './ui/EmptyState';
import { SearchInput } from './ui/SearchInput';
import { StatusBanner } from './ui/StatusBanner';
import { ToggleGroup } from './ui/ToggleGroup';

interface Props {
  onClose: () => void;
  currentUserRole?: User['role'];
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type AccountStatusFilter = 'all' | 'missing_email' | 'password_open' | 'recovery_ready';

const ROLE_LABEL: Record<AdminUserAccount['role'], string> = {
  admin: 'Administration',
  head_teacher: 'Klassenvorstand',
  teacher: 'Lehrkraft',
  pupil: 'Schüler/in',
};

/**
 * Administrator-only credential handover.
 *
 * This is the delivery channel that replaces the shared bootstrap password. There is no
 * mail on this LAN, so the administrator generates a one-time credential here and hands it
 * over out of band; the account is flagged `mustChangePassword` and every mutating
 * endpoint stays closed until its owner picks their own value.
 *
 * The generated credential is shown once, in the open dialog, and deliberately not copied
 * to the clipboard automatically: a clipboard is reachable by other code on the page, and
 * the administrator is present to read and relay it.
 */
export const AdminAccountsModal: React.FC<Props> = ({ onClose, currentUserRole }) => {
  const confirm = useConfirm();
  const toast = useToast();
  const [accounts, setAccounts] = useState<AdminUserAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyUsername, setBusyUsername] = useState<string | null>(null);
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [emailDraft, setEmailDraft] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [savingEmailId, setSavingEmailId] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ username: string; password: string; notice: string } | null>(
    null
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<AccountStatusFilter>('all');

  const recoverySummary = useMemo(() => {
    const eligible = accounts.filter((account) => account.role !== 'admin');
    const ready = eligible.filter((account) => account.recoveryReady).length;
    const missing = eligible.length - ready;
    return { total: eligible.length, ready, missing };
  }, [accounts]);

  const filterCounts = useMemo(
    () => ({
      all: accounts.length,
      missing_email: accounts.filter(
        (account) => account.role !== 'admin' && !account.recoveryReady,
      ).length,
      password_open: accounts.filter((account) => account.mustChangePassword).length,
      recovery_ready: accounts.filter(
        (account) => account.role !== 'admin' && account.recoveryReady,
      ).length,
    }),
    [accounts],
  );

  const filteredAccounts = useMemo(() => {
    const normalizedQuery = searchQuery.trim().toLowerCase();
    return accounts.filter((account) => {
      if (statusFilter === 'missing_email') {
        if (account.role === 'admin' || account.recoveryReady) return false;
      } else if (statusFilter === 'password_open') {
        if (!account.mustChangePassword) return false;
      } else if (statusFilter === 'recovery_ready') {
        if (account.role === 'admin' || !account.recoveryReady) return false;
      }

      if (!normalizedQuery) return true;
      const fields = [
        account.username,
        account.teacherName,
        account.teacherShort,
        account.email,
      ];
      return fields.some((field) => field?.toLowerCase().includes(normalizedQuery));
    });
  }, [accounts, searchQuery, statusFilter]);

  const hasActiveFilters = searchQuery.trim().length > 0 || statusFilter !== 'all';

  const handleResetFilters = () => {
    setSearchQuery('');
    setStatusFilter('all');
  };

  const startEditingEmail = (account: AdminUserAccount) => {
    setEditingAccountId(account.id);
    setEmailDraft(account.email ?? '');
    setEmailError(null);
  };

  const cancelEditingEmail = () => {
    setEditingAccountId(null);
    setEmailDraft('');
    setEmailError(null);
  };

  const handleSaveEmail = async (account: AdminUserAccount, rawValue: string) => {
    const trimmed = rawValue.trim();
    if (trimmed && !EMAIL_RE.test(trimmed)) {
      setEmailError('Bitte eine gültige E-Mail-Adresse angeben.');
      return;
    }

    setSavingEmailId(account.id);
    setEmailError(null);
    try {
      await updateAdminUserEmail(account.id, trimmed || null);
      toast.success(
        trimmed
          ? `Wiederherstellungs-E-Mail für ${account.username} gespeichert.`
          : `Wiederherstellungs-E-Mail für ${account.username} entfernt.`,
      );
      setEditingAccountId(null);
      setEmailDraft('');
      await load();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'E-Mail-Adresse konnte nicht gespeichert werden.';
      setEmailError(message);
      toast.error(message);
    } finally {
      setSavingEmailId(null);
    }
  };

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
      panelClassName="w-full max-w-4xl max-h-[90vh] bg-surface-1 border border-hairline rounded-2xl shadow-lg flex flex-col overflow-hidden text-on-surface"
    >
        <div className="flex items-center justify-between border-b border-hairline px-6 py-4">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-accent" />
            <h2 id="admin-accounts-modal-title" className="text-lg font-bold">Konten &amp; Zugangsdaten</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Schließen"
            className="rounded-full p-2 text-on-surface-muted transition hover:bg-surface-2 hover:text-on-surface"
          >
            <X className="h-5 w-5" />
          </button>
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

        <div className="flex flex-wrap items-center justify-between gap-3 px-6 pt-4">
          <div className="space-y-1.5">
            <p className="text-sm text-on-surface-muted">
              Konten mit <span className="font-semibold text-caution">„Passwort offen“</span> haben ihre
              Zugangsdaten noch nicht selbst gewählt.
            </p>
            {!loading && !loadError && recoverySummary.total > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Chip tone="green" className="rounded-full">
                  Reset bereit: {recoverySummary.ready} / {recoverySummary.total}
                </Chip>
                {recoverySummary.missing > 0 && (
                  <Chip tone="amber" className="rounded-full">
                    {recoverySummary.missing} ohne Wiederherstellungs-E-Mail
                  </Chip>
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            aria-label="Neu laden"
            className="rounded-xl bg-surface-2 p-2 text-on-surface-variant transition hover:bg-surface-3 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <div className="mt-3 flex-1 overflow-y-auto px-6 pb-6">
          {!loading && !loadError && (
            <div className="mb-3 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <SearchInput
                value={searchQuery}
                onChange={setSearchQuery}
                aria-label="Konten durchsuchen"
                placeholder="Name, Kürzel oder E-Mail suchen…"
                className="relative w-full sm:max-w-xs"
              />
              <ToggleGroup<AccountStatusFilter>
                aria-label="Konten nach Status filtern"
                value={statusFilter}
                onChange={setStatusFilter}
                className="flex flex-wrap items-center gap-1.5"
                itemClassName="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-semibold transition"
                activeItemClassName="border-accent/40 bg-accent/15 text-accent"
                inactiveItemClassName="border-hairline bg-surface-2/60 text-on-surface-muted hover:bg-surface-3 hover:text-on-surface"
                items={[
                  {
                    value: 'all',
                    label: 'Alle',
                    badge: (
                      <span className="rounded-full bg-surface-1/80 px-1.5 py-0.5 text-2xs tabular">
                        {filterCounts.all}
                      </span>
                    ),
                  },
                  {
                    value: 'missing_email',
                    label: 'Ohne E-Mail',
                    badge: (
                      <span className="rounded-full bg-surface-1/80 px-1.5 py-0.5 text-2xs tabular">
                        {filterCounts.missing_email}
                      </span>
                    ),
                  },
                  {
                    value: 'password_open',
                    label: 'Passwort offen',
                    badge: (
                      <span className="rounded-full bg-surface-1/80 px-1.5 py-0.5 text-2xs tabular">
                        {filterCounts.password_open}
                      </span>
                    ),
                  },
                  {
                    value: 'recovery_ready',
                    label: 'Reset bereit',
                    badge: (
                      <span className="rounded-full bg-surface-1/80 px-1.5 py-0.5 text-2xs tabular">
                        {filterCounts.recovery_ready}
                      </span>
                    ),
                  },
                ]}
              />
            </div>
          )}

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

          {!loading && !loadError && filteredAccounts.length === 0 && (
            <EmptyState
              announce
              icon={<Users className="h-5 w-5" aria-hidden="true" />}
              title="Keine passenden Konten gefunden"
              description={
                hasActiveFilters
                  ? 'Für die aktuelle Suche oder Filterauswahl gibt es keine Treffer.'
                  : 'Derzeit sind keine Konten vorhanden.'
              }
              action={
                hasActiveFilters ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handleResetFilters}
                  >
                    Filter zurücksetzen
                  </Button>
                ) : undefined
              }
              className="py-10"
            />
          )}

          {!loading && !loadError && filteredAccounts.length > 0 && (
            <ul className="space-y-2">
              {filteredAccounts.map((account) => {
                const isEditingEmail = editingAccountId === account.id;
                const isSavingEmail = savingEmailId === account.id;
                const canEditEmail =
                  account.role !== 'admin' || !currentUserRole || currentUserRole === 'admin';

                return (
                <li
                  key={account.id}
                  className="flex flex-col gap-3 rounded-2xl bg-surface-2/60 px-4 py-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <p className="flex flex-wrap items-center gap-2 font-bold">
                        <span className="truncate">{account.username}</span>
                        {account.mustChangePassword && (
                          <Chip tone="amber" className="rounded-full uppercase tracking-wide">
                            Passwort offen
                          </Chip>
                        )}
                        {account.role === 'admin' ? (
                          <Chip tone="muted" className="rounded-full">
                            Kein Self-Service-Reset
                          </Chip>
                        ) : account.recoveryReady ? (
                          <Chip tone="green" className="rounded-full">
                            Reset bereit
                          </Chip>
                        ) : (
                          <Chip tone="amber" className="rounded-full">
                            Keine E-Mail
                          </Chip>
                        )}
                      </p>
                      <p className="text-sm text-on-surface-muted">
                        {ROLE_LABEL[account.role]}
                        {account.teacherShort ? ` · ${account.teacherShort}` : ''}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-on-surface-variant">
                        <Mail className="h-3.5 w-3.5 shrink-0 text-on-surface-muted" aria-hidden="true" />
                        {account.email ? (
                          <span className="truncate font-medium text-on-surface">{account.email}</span>
                        ) : account.hasNotificationEmailFallback ? (
                          <span className="text-on-surface-muted">
                            Keine Konto-E-Mail (Fallback über Benachrichtigungen aktiv)
                          </span>
                        ) : (
                          <span className="text-on-surface-muted">
                            Keine Wiederherstellungs-E-Mail hinterlegt
                          </span>
                        )}
                        {canEditEmail && !isEditingEmail && (
                          <button
                            type="button"
                            onClick={() => startEditingEmail(account)}
                            className="focus-ring inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-xs font-semibold text-accent transition hover:bg-surface-3"
                          >
                            <Pencil className="h-3 w-3" aria-hidden="true" />
                            <span>{account.email ? 'E-Mail ändern' : 'E-Mail hinterlegen'}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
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
                        className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-3 py-1.5 text-sm font-bold text-on-accent transition hover:opacity-90 disabled:opacity-50"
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
                        className="rounded-xl bg-surface-3 px-3 py-1.5 text-sm font-bold text-on-surface transition hover:bg-surface-highest disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        Passwortwechsel erzwingen
                      </button>
                    </div>
                  </div>

                  {isEditingEmail && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleSaveEmail(account, emailDraft);
                      }}
                      className="flex flex-col gap-2 rounded-xl border border-hairline bg-surface-1 p-3 sm:flex-row sm:items-end"
                    >
                      <div className="flex-1 space-y-1">
                        <label
                          htmlFor={`admin-email-${account.id}`}
                          className="block text-xs font-semibold text-on-surface-muted"
                        >
                          Wiederherstellungs-E-Mail für {account.username}
                        </label>
                        <input
                          id={`admin-email-${account.id}`}
                          type="email"
                          value={emailDraft}
                          onChange={(e) => {
                            setEmailDraft(e.target.value);
                            if (emailError) setEmailError(null);
                          }}
                          placeholder="vorname.nachname@schule.at"
                          disabled={isSavingEmail}
                          aria-invalid={Boolean(emailError) || undefined}
                          className="field min-h-[38px] w-full rounded-lg bg-surface-0 px-3 text-sm focus:border-amber-400 focus-ring"
                        />
                        {emailError && (
                          <p role="alert" className="text-xs font-semibold text-critical">
                            {emailError}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <Button
                          type="submit"
                          variant="primary"
                          size="sm"
                          disabled={isSavingEmail}
                          className="rounded-lg"
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{isSavingEmail ? 'Speichere…' : 'Speichern'}</span>
                        </Button>
                        {account.email && (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={isSavingEmail}
                            onClick={() => void handleSaveEmail(account, '')}
                            className="rounded-lg"
                          >
                            Entfernen
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={isSavingEmail}
                          onClick={cancelEditingEmail}
                          className="rounded-lg"
                        >
                          Abbrechen
                        </Button>
                      </div>
                    </form>
                  )}
                </li>
                );
              })}
            </ul>
          )}
        </div>
    </Dialog>
  );
};