import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CalendarDays, Copy, Mail, RefreshCw, Save, X } from 'lucide-react';
import type { NotificationClassSubscription, User } from '../types';
import {
  getNotificationPreferences,
  saveNotificationPreferences,
  updateMyRecoveryEmail,
} from '../services/api';
import { useToast } from './Toast';
import { Button, Chip, Dialog, FormField, StatusBanner, useStickyScrollPadding } from './ui';

interface NotificationSettingsModalProps {
  onClose: () => void;
  currentUser?: User;
  onRecoveryEmailChanged?: (email: string | null) => void;
}

type FlagKey = 'green' | 'yellow' | 'red' | 'timeout' | 'cooldown' | 'weeklyDigest';

const FLAGS: Array<{ key: FlagKey; label: string; short: string; className: string }> = [
  { key: 'green', label: 'Grüne Karten', short: 'Grün', className: 'accent-emerald-500' },
  { key: 'yellow', label: 'Gelbe Karten', short: 'Gelb', className: 'accent-amber-500' },
  { key: 'red', label: 'Rote Karten', short: 'Rot', className: 'accent-rose-500' },
  { key: 'timeout', label: 'Time-Outs', short: 'Time-Out', className: 'accent-orange-500' },
  { key: 'cooldown', label: 'Cool-Downs', short: 'Cool-Down', className: 'accent-sky-500' },
  { key: 'weeklyDigest', label: 'Wochenübersicht', short: 'Woche', className: 'accent-violet-500' },
];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function hasAnyFlag(row: NotificationClassSubscription): boolean {
  return FLAGS.some((flag) => row[flag.key]);
}

export function NotificationSettingsModal({
  onClose,
  currentUser,
  onRecoveryEmailChanged,
}: NotificationSettingsModalProps) {
  const toast = useToast();
  const [recoveryEmail, setRecoveryEmail] = useState(currentUser?.email ?? '');
  const [savedRecoveryEmail, setSavedRecoveryEmail] = useState<string | null>(
    currentUser?.email ?? null,
  );
  const [recoveryEmailError, setRecoveryEmailError] = useState<string | null>(null);

  const [email, setEmail] = useState('');
  const [savedNotificationEmail, setSavedNotificationEmail] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [notificationSaveError, setNotificationSaveError] = useState<string | null>(null);
  const [classes, setClasses] = useState<NotificationClassSubscription[]>([]);
  const [savedClasses, setSavedClasses] = useState<NotificationClassSubscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadReqRef = useRef(0);
  const mountedRef = useRef(true);
  const bodyScrollRef = useRef<HTMLDivElement>(null);
  const tableHeadRef = useRef<HTMLTableSectionElement>(null);

  const isViewAs = Boolean(currentUser?.viewAs);
  const isAdminAccount = currentUser?.role === 'admin';

  useEffect(() => {
    const nextEmail = currentUser?.email ?? '';
    setRecoveryEmail(nextEmail);
    setSavedRecoveryEmail(currentUser?.email ?? null);
  }, [currentUser?.email]);

  const handleCopyRecoveryToNotification = () => {
    const trimmed = recoveryEmail.trim();
    if (!trimmed) return;
    setEmail(trimmed);
    if (emailError) setEmailError(null);
    if (notificationSaveError) setNotificationSaveError(null);
  };

  const loadPreferences = useCallback(() => {
    const reqId = ++loadReqRef.current;
    setLoading(true);
    setLoadError(null);
    setNotificationSaveError(null);
    getNotificationPreferences()
      .then((data) => {
        if (!mountedRef.current || reqId !== loadReqRef.current) return;
        const loadedEmail = data.email ?? '';
        const loadedClasses = data.classes ?? [];
        setEmail(loadedEmail);
        setSavedNotificationEmail(loadedEmail.trim());
        setClasses(loadedClasses);
        setSavedClasses(loadedClasses.map((row) => ({ ...row })));
      })
      .catch((e: unknown) => {
        if (!mountedRef.current || reqId !== loadReqRef.current) return;
        const message =
          e instanceof Error && e.message
            ? e.message
            : 'Server nicht erreichbar. Bitte später erneut versuchen.';
        setLoadError(message);
      })
      .finally(() => {
        if (!mountedRef.current || reqId !== loadReqRef.current) return;
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    loadPreferences();
    return () => {
      mountedRef.current = false;
    };
  }, [loadPreferences]);

  const loadFailed = loadError !== null;
  const selectedCount = useMemo(() => classes.filter(hasAnyFlag).length, [classes]);

  const isRecoveryDirty = useMemo(() => {
    if (isViewAs) return false;
    const draft = recoveryEmail.trim() || null;
    const saved = savedRecoveryEmail?.trim() || null;
    return draft !== saved;
  }, [isViewAs, recoveryEmail, savedRecoveryEmail]);

  const isNotificationsDirty = useMemo(() => {
    if (loading || loadFailed) return false;
    if (email.trim() !== savedNotificationEmail) return true;
    if (classes.length !== savedClasses.length) return true;
    for (let i = 0; i < classes.length; i += 1) {
      const current = classes[i];
      const baseline = savedClasses[i];
      if (!baseline || current.classId !== baseline.classId) return true;
      for (const flag of FLAGS) {
        if (current[flag.key] !== baseline[flag.key]) return true;
      }
    }
    return false;
  }, [loading, loadFailed, email, savedNotificationEmail, classes, savedClasses]);

  useStickyScrollPadding(bodyScrollRef, tableHeadRef, {
    enabled: !loading && !loadFailed,
  });

  useEffect(() => {
    if (selectedCount === 0 && emailError) {
      setEmailError(null);
    }
  }, [selectedCount, emailError]);

  const setFlag = (classId: number, key: FlagKey, value: boolean) => {
    setClasses((prev) =>
      prev.map((row) => (row.classId === classId ? { ...row, [key]: value } : row)),
    );
    if (notificationSaveError) setNotificationSaveError(null);
  };

  const toggleAll = (key: FlagKey) => {
    const allOn = classes.every((row) => row[key]);
    setClasses((prev) => prev.map((row) => ({ ...row, [key]: !allOn })));
    if (notificationSaveError) setNotificationSaveError(null);
  };

  const handleSave = async () => {
    const shouldSaveRecovery = isRecoveryDirty;
    const shouldSaveNotifications = !loading && !loadFailed && isNotificationsDirty;

    if (!shouldSaveRecovery && !shouldSaveNotifications) {
      if (!loading && !loadFailed) {
        onClose();
      }
      return;
    }

    const trimmedRecovery = recoveryEmail.trim();
    const trimmedNotificationEmail = email.trim();
    const active = classes.filter(hasAnyFlag);

    let hasValidationError = false;
    if (shouldSaveRecovery && trimmedRecovery && !EMAIL_RE.test(trimmedRecovery)) {
      setRecoveryEmailError('Bitte eine gültige E-Mail-Adresse eingeben.');
      hasValidationError = true;
    } else {
      setRecoveryEmailError(null);
    }

    if (shouldSaveNotifications && active.length > 0 && !EMAIL_RE.test(trimmedNotificationEmail)) {
      setEmailError('Bitte eine gültige E-Mail-Adresse eingeben.');
      hasValidationError = true;
    } else {
      setEmailError(null);
    }

    if (hasValidationError) return;

    setNotificationSaveError(null);
    setSaving(true);

    let recoverySaved = false;
    let persistedRecovery: string | null = savedRecoveryEmail;
    let recoveryFailed = false;
    let notificationsSaved = false;
    let notificationsFailed = false;

    try {
      if (shouldSaveRecovery) {
        try {
          const result = await updateMyRecoveryEmail(trimmedRecovery || null);
          persistedRecovery = result.user?.email ?? (trimmedRecovery || null);
          setRecoveryEmail(persistedRecovery ?? '');
          setSavedRecoveryEmail(persistedRecovery);
          setRecoveryEmailError(null);
          onRecoveryEmailChanged?.(persistedRecovery);
          recoverySaved = true;
        } catch (e: unknown) {
          recoveryFailed = true;
          const message =
            e instanceof Error && e.message
              ? e.message
              : 'Wiederherstellungs-E-Mail konnte nicht gespeichert werden.';
          setRecoveryEmailError(message);
        }
      }

      if (shouldSaveNotifications) {
        try {
          await saveNotificationPreferences({
            email: trimmedNotificationEmail,
            subscriptions: active.map((row) => ({
              classId: row.classId,
              green: row.green,
              yellow: row.yellow,
              red: row.red,
              timeout: row.timeout,
              cooldown: row.cooldown,
              weeklyDigest: row.weeklyDigest,
            })),
          });
          setEmail(trimmedNotificationEmail);
          setSavedNotificationEmail(trimmedNotificationEmail);
          setSavedClasses(classes.map((row) => ({ ...row })));
          setNotificationSaveError(null);
          notificationsSaved = true;
        } catch (e: unknown) {
          notificationsFailed = true;
          const message =
            e instanceof Error && e.message
              ? e.message
              : 'Benachrichtigungen konnten nicht gespeichert werden.';
          setNotificationSaveError(message);
        }
      }

      if (recoveryFailed || notificationsFailed) {
        if (recoveryFailed && notificationsFailed) {
          toast.error('Einstellungen konnten nicht gespeichert werden.');
        } else if (recoveryFailed) {
          toast.error('Wiederherstellungs-E-Mail konnte nicht gespeichert werden.');
        } else {
          toast.error('Benachrichtigungen konnten nicht gespeichert werden.');
        }
        return;
      }

      if (recoverySaved && notificationsSaved) {
        toast.success('Wiederherstellungs-E-Mail und Benachrichtigungen gespeichert.');
      } else if (recoverySaved) {
        toast.success(
          persistedRecovery
            ? 'Wiederherstellungs-E-Mail gespeichert.'
            : 'Wiederherstellungs-E-Mail entfernt.',
        );
      } else if (notificationsSaved) {
        toast.success(
          active.length > 0
            ? `Benachrichtigungen für ${active.length} Klasse(n) gespeichert.`
            : 'Benachrichtigungen entfernt.',
        );
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      onClose={onClose}
      labelledBy="notification-settings-title"
      backdropClassName="p-3 backdrop-blur-md sm:p-6"
      panelClassName="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-3xl border border-hairline-strong bg-surface-1 shadow-2xl"
    >
      <div className="flex items-start justify-between gap-3 border-b border-hairline px-5 py-4">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 rounded-xl bg-accent/15 p-2 text-accent">
            <Mail className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 id="notification-settings-title" className="text-lg font-bold text-on-surface">
              E-Mail &amp; Passwort-Reset
            </h2>
            <p className="mt-0.5 text-sm text-on-surface-muted">
              Wiederherstellungs-E-Mail und Klassen-Benachrichtigungen gemeinsam verwalten.
            </p>
          </div>
        </div>
          <button
            onClick={onClose}
            className="rounded-xl bg-surface-2 p-2 text-on-surface-muted transition hover:bg-surface-3 hover:text-on-surface"
            aria-label="Schließen"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div ref={bodyScrollRef} className="flex-1 overflow-y-auto space-y-6 px-5 py-4">
          <section
            aria-labelledby="recovery-email-section-title"
            className="rounded-2xl border border-hairline bg-surface-0/70 p-5 space-y-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3
                id="recovery-email-section-title"
                className="text-base font-bold text-on-surface"
              >
                Konto &amp; Passwort-Wiederherstellung
              </h3>
              {isAdminAccount ? (
                <Chip tone="muted" className="rounded-full">
                  Kein Self-Service-Reset
                </Chip>
              ) : savedRecoveryEmail ? (
                <Chip tone="green" className="rounded-full">
                  <span
                    aria-hidden="true"
                    className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-positive"
                  />
                  Reset bereit
                </Chip>
              ) : (
                <Chip tone="amber" className="rounded-full">
                  Keine Adresse hinterlegt
                </Chip>
              )}
            </div>
            <p className="text-sm text-on-surface-muted">
              Diese Adresse wird für „Passwort vergessen?“ genutzt und bleibt auch ohne
              Klassen-Benachrichtigungen gespeichert.
            </p>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex-1">
                <FormField
                  id="recovery-email-input"
                  label="Wiederherstellungs-E-Mail"
                  labelClassName="mb-1.5 block text-2xs font-bold uppercase tracking-wide text-on-surface-muted"
                  error={recoveryEmailError ?? undefined}
                  errorClassName="mt-1.5 text-2xs text-critical"
                  className=""
                >
                  {(fieldProps) => (
                    <div className="relative">
                      <Mail
                        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-on-surface-muted"
                        aria-hidden="true"
                      />
                      <input
                        {...fieldProps}
                        type="email"
                        value={recoveryEmail}
                        onChange={(event) => {
                          setRecoveryEmail(event.target.value);
                          if (recoveryEmailError) setRecoveryEmailError(null);
                        }}
                        disabled={saving || isViewAs}
                        placeholder="vorname.nachname@schule.at"
                        className="field min-h-[44px] w-full rounded-xl bg-surface-1 pl-9 pr-3 text-sm focus:border-amber-400 focus-ring disabled:cursor-not-allowed disabled:opacity-60"
                        autoComplete="email"
                      />
                    </div>
                  )}
                </FormField>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  disabled={!recoveryEmail.trim() || loading || loadFailed || saving}
                  onClick={handleCopyRecoveryToNotification}
                >
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  <span>Für Benachrichtigungen übernehmen</span>
                </Button>
              </div>
            </div>
          </section>

          <div className="border-t border-hairline" />

          <section aria-labelledby="class-notifications-section-title" className="space-y-4">
            <h3
              id="class-notifications-section-title"
              className="text-base font-bold text-on-surface"
            >
              Klassen-Benachrichtigungen
            </h3>
            {notificationSaveError && (
              <StatusBanner tone="error" className="rounded-2xl px-4 py-3">
                {notificationSaveError}
              </StatusBanner>
            )}
          <FormField
            label="Empfängeradresse"
            labelClassName="mb-1.5 block text-2xs font-bold uppercase tracking-wide text-on-surface-muted"
            hint="Die Mails enthalten Schülernamen, Klasse und die Notiz der Lehrkraft. Nur für Schulpersonal bestimmt. Bitte die Adresse sorgfältig eingeben."
            hintClassName="mt-2 max-w-2xl text-2xs leading-relaxed text-caution"
            error={emailError ?? undefined}
            errorClassName="mt-1.5 text-2xs text-critical"
            className=""
          >
            {(fieldProps) => (
              <div className="relative max-w-xl">
                <Mail
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-on-surface-muted"
                  aria-hidden="true"
                />
                <input
                  {...fieldProps}
                  type="email"
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    if (emailError) setEmailError(null);
                    if (notificationSaveError) setNotificationSaveError(null);
                  }}
                  disabled={loading || loadFailed || saving}
                  placeholder="lehrkraft@schule.at"
                  className="field min-h-[44px] w-full rounded-xl bg-surface-0 pl-9 pr-3 text-sm focus:border-amber-400 disabled:cursor-not-allowed disabled:opacity-60"
                  autoComplete="email"
                />
              </div>
            )}
          </FormField>

          {loading ? (
            <div className="py-12 text-center text-sm text-on-surface-muted">Lade Klassen…</div>
          ) : loadFailed ? (
            <div
              role="alert"
              className="mt-5 flex items-start gap-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-5"
            >
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/20 text-critical">
                <AlertCircle className="h-5 w-5" />
              </div>
              <div className="flex-1 space-y-3">
                <div className="space-y-1">
                  <h3 className="text-base font-semibold text-on-surface">
                    Benachrichtigungen konnten nicht geladen werden
                  </h3>
                  <p className="text-sm leading-relaxed text-on-surface-variant">
                    {loadError} Ihre gespeicherten Einstellungen bleiben unverändert.
                  </p>
                </div>
                <div>
                  <button
                    type="button"
                    onClick={loadPreferences}
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-hairline-strong bg-surface-2 px-3.5 py-2 text-sm font-semibold text-on-surface transition hover:bg-surface-3"
                  >
                    <RefreshCw className="h-4 w-4" />
                    <span>Erneut laden</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-5 overflow-x-auto rounded-2xl border border-hairline">
              <table className="w-full min-w-[720px] border-collapse text-left text-sm">
                <caption className="sr-only">E-Mail-Benachrichtigungen pro Klasse</caption>
                <thead
                  ref={tableHeadRef}
                  className="sticky top-0 z-10 bg-surface-0/95 text-2xs uppercase tracking-wider text-on-surface-muted"
                >
                  <tr>
                    <th scope="col" className="px-3 py-2.5 font-bold">Klasse</th>
                    {FLAGS.map((flag) => (
                      <th key={flag.key} scope="col" className="px-2 py-2.5 text-center font-bold">
                        <button
                          type="button"
                          onClick={() => toggleAll(flag.key)}
                          className="inline-flex flex-col items-center gap-0.5 text-on-surface-muted transition hover:text-on-surface"
                          title={`${flag.label}: alle Klassen ein-/ausschalten`}
                        >
                          <span>{flag.short}</span>
                          <span className="text-2xs font-normal normal-case text-on-surface-muted">
                            alle
                          </span>
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline/80">
                  {classes.map((row) => (
                    <tr
                      key={row.classId}
                      className={hasAnyFlag(row) ? 'bg-surface-2/30' : 'hover:bg-surface-2/20'}
                    >
                      <th
                        scope="row"
                        className="whitespace-nowrap px-3 py-2 text-left font-bold text-on-surface"
                      >
                        {row.className}
                      </th>
                      {FLAGS.map((flag) => (
                        <td key={flag.key} className="px-2 py-2 text-center">
                          <input
                            type="checkbox"
                            checked={row[flag.key]}
                            onChange={(event) => setFlag(row.classId, flag.key, event.target.checked)}
                            className={`h-5 w-5 cursor-pointer rounded border-(--field-border) bg-surface-1 ${flag.className}`}
                            aria-label={`${row.className}: ${flag.label}`}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          </section>
        </div>

        <div className="flex flex-col gap-3 border-t border-hairline bg-surface-0/60 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-sm text-on-surface-muted">
            <CalendarDays className="h-4 w-4 text-violet-400" />
            <span>
              Wochenübersicht: montags ab 07:00 für die Vorwoche, pro ausgewählter Klasse.
            </span>
          </div>
          <div className="flex items-center justify-end gap-2">
            {!loadFailed && (
              <span className="mr-2 text-sm text-on-surface-muted">
                {selectedCount} Klasse(n) aktiv
              </span>
            )}
            <button
              onClick={onClose}
              className="min-h-[44px] rounded-xl bg-surface-2 px-4 text-sm font-bold text-on-surface-variant transition hover:bg-surface-3"
            >
              Abbrechen
            </button>
            <button
              onClick={handleSave}
              disabled={saving || ((loading || loadFailed) && !isRecoveryDirty)}
              className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-linear-to-r from-amber-500 to-amber-600 px-4 text-sm font-bold text-on-accent shadow-lg transition hover:from-amber-400 hover:to-amber-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {saving ? 'Speichere…' : 'Speichern'}
            </button>
          </div>
        </div>
      </Dialog>
  );
}
