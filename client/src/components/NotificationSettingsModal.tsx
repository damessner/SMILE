import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Bell, CalendarDays, Mail, RefreshCw, Save, X } from 'lucide-react';
import type { NotificationClassSubscription } from '../types';
import { getNotificationPreferences, saveNotificationPreferences } from '../services/api';
import { useToast } from './Toast';
import { Dialog, FormField, StatusBanner } from './ui';

interface NotificationSettingsModalProps {
  onClose: () => void;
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

export function NotificationSettingsModal({ onClose }: NotificationSettingsModalProps) {
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [classes, setClasses] = useState<NotificationClassSubscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadReqRef = useRef(0);
  const mountedRef = useRef(true);

  const loadPreferences = useCallback(() => {
    const reqId = ++loadReqRef.current;
    setLoading(true);
    setLoadError(null);
    getNotificationPreferences()
      .then((data) => {
        if (!mountedRef.current || reqId !== loadReqRef.current) return;
        setEmail(data.email ?? '');
        setClasses(data.classes ?? []);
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

  const setFlag = (classId: number, key: FlagKey, value: boolean) => {
    setClasses((prev) =>
      prev.map((row) => (row.classId === classId ? { ...row, [key]: value } : row)),
    );
  };

  const toggleAll = (key: FlagKey) => {
    const allOn = classes.every((row) => row[key]);
    setClasses((prev) => prev.map((row) => ({ ...row, [key]: !allOn })));
  };

  const handleSave = async () => {
    if (loading || loadFailed) return;

    const active = classes.filter(hasAnyFlag);
    if (active.length > 0 && !EMAIL_RE.test(email.trim())) {
      toast.error('Bitte eine gültige E-Mail-Adresse eingeben.');
      return;
    }

    setSaving(true);
    try {
      await saveNotificationPreferences({
        email: email.trim(),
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
      toast.success(
        active.length > 0
          ? `Benachrichtigungen für ${active.length} Klasse(n) gespeichert.`
          : 'Benachrichtigungen entfernt.',
      );
      onClose();
    } catch (e: any) {
      toast.error(e.message || 'Benachrichtigungen konnten nicht gespeichert werden.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      onClose={onClose}
      labelledBy="notification-settings-title"
      backdropClassName="p-3 backdrop-blur-md sm:p-6"
      panelClassName="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-3xl border border-slate-700 bg-slate-900 shadow-2xl"
    >
      <div className="flex items-start justify-between gap-3 border-b border-slate-800 px-5 py-4">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 rounded-xl bg-accent/15 p-2 text-accent">
            <Bell className="h-5 w-5" />
          </div>
          <div>
            <h2 id="notification-settings-title" className="text-lg font-bold text-slate-50">
              E-Mail-Benachrichtigungen
            </h2>
              <p className="mt-0.5 text-sm text-slate-400">
                Eigene Meldungen pro Klasse zusammenstellen. Die Adresse wird ohne Bestätigung
                gespeichert.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-xl bg-slate-800 p-2 text-slate-400 transition hover:bg-slate-700 hover:text-slate-50"
            aria-label="Schließen"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          <FormField
            label="Empfängeradresse"
            labelClassName="mb-1.5 block text-2xs font-bold uppercase tracking-wide text-slate-400"
            hint="Die Mails enthalten Schülernamen, Klasse und die Notiz der Lehrkraft. Nur für Schulpersonal bestimmt. Bitte die Adresse sorgfältig eingeben."
            hintClassName="mt-2 max-w-2xl text-2xs leading-relaxed text-amber-300/90"
            className=""
          >
            {(fieldProps) => (
              <div className="relative max-w-xl">
                <Mail
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
                  aria-hidden="true"
                />
                <input
                  {...fieldProps}
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  disabled={loading || loadFailed}
                  placeholder="lehrkraft@schule.at"
                  className="min-h-[44px] w-full rounded-xl border border-slate-700 bg-slate-950 pl-9 pr-3 text-sm text-slate-50 placeholder-slate-600 focus:border-amber-400 disabled:cursor-not-allowed disabled:opacity-60"
                  autoComplete="email"
                />
              </div>
            )}
          </FormField>

          {error && !loadFailed ? (
            <StatusBanner
              tone="error"
              className="mt-4 border-rose-500/40 bg-rose-500/10 py-2 text-rose-200"
            >
              {error}
            </StatusBanner>
          ) : null}
          {loading ? (
            <div className="py-12 text-center text-sm text-slate-500">Lade Klassen…</div>
          ) : loadFailed ? (
            <div
              role="alert"
              className="mt-5 flex items-start gap-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-5"
            >
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/20 text-rose-300">
                <AlertCircle className="h-5 w-5" />
              </div>
              <div className="flex-1 space-y-3">
                <div className="space-y-1">
                  <h3 className="text-base font-semibold text-slate-100">
                    Benachrichtigungen konnten nicht geladen werden
                  </h3>
                  <p className="text-sm leading-relaxed text-slate-300">
                    {loadError} Ihre gespeicherten Einstellungen bleiben unverändert.
                  </p>
                </div>
                <div>
                  <button
                    type="button"
                    onClick={loadPreferences}
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-sm font-semibold text-slate-100 transition hover:bg-slate-700"
                  >
                    <RefreshCw className="h-4 w-4" />
                    <span>Erneut laden</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-5 overflow-x-auto rounded-2xl border border-slate-800">
              <table className="w-full min-w-[720px] border-collapse text-left text-sm">
                <thead className="sticky top-0 z-10 bg-slate-950/95 text-2xs uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="px-3 py-2.5 font-bold">Klasse</th>
                    {FLAGS.map((flag) => (
                      <th key={flag.key} className="px-2 py-2.5 text-center font-bold">
                        <button
                          type="button"
                          onClick={() => toggleAll(flag.key)}
                          className="inline-flex flex-col items-center gap-0.5 text-slate-400 transition hover:text-slate-100"
                          title={`${flag.label}: alle Klassen ein-/ausschalten`}
                        >
                          <span>{flag.short}</span>
                          <span className="text-2xs font-normal normal-case text-slate-600">
                            alle
                          </span>
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {classes.map((row) => (
                    <tr
                      key={row.classId}
                      className={hasAnyFlag(row) ? 'bg-slate-800/30' : 'hover:bg-slate-800/20'}
                    >
                      <td className="whitespace-nowrap px-3 py-2 font-bold text-slate-100">
                        {row.className}
                      </td>
                      {FLAGS.map((flag) => (
                        <td key={flag.key} className="px-2 py-2 text-center">
                          <input
                            type="checkbox"
                            checked={row[flag.key]}
                            onChange={(event) => setFlag(row.classId, flag.key, event.target.checked)}
                            className={`h-5 w-5 cursor-pointer rounded border-slate-600 bg-slate-900 ${flag.className}`}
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
        </div>

        <div className="flex flex-col gap-3 border-t border-slate-800 bg-slate-950/60 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-sm text-slate-400">
            <CalendarDays className="h-4 w-4 text-violet-400" />
            <span>
              Wochenübersicht: montags ab 07:00 für die Vorwoche, pro ausgewählter Klasse.
            </span>
          </div>
          <div className="flex items-center justify-end gap-2">
            {!loadFailed && (
              <span className="mr-2 text-sm text-slate-500">
                {selectedCount} Klasse(n) aktiv
              </span>
            )}
            <button
              onClick={onClose}
              className="min-h-[44px] rounded-xl bg-slate-800 px-4 text-sm font-bold text-slate-300 transition hover:bg-slate-700"
            >
              Abbrechen
            </button>
            <button
              onClick={handleSave}
              disabled={saving || loading || loadFailed}
              className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 px-4 text-sm font-bold text-slate-950 shadow-lg transition hover:from-amber-400 hover:to-amber-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {saving ? 'Speichere…' : 'Speichern'}
            </button>
          </div>
        </div>
      </Dialog>
  );
}
