import React, { useState } from 'react';
import { Mail, Save, Trash2, X } from 'lucide-react';
import { ApiError, updateMyRecoveryEmail } from '../services/api';
import type { User } from '../types';
import { useToast } from './Toast';
import { Button, Dialog, FormField, StatusBanner } from './ui';

interface AccountEmailModalProps {
  currentUser: User;
  onEmailUpdated: (email: string | null) => void;
  onClose: () => void;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Focused self-service recovery email dialog accessible from the header user menu.
 * Lets staff store, update, or remove `users.email` without subscribing to class
 * behavior notifications.
 */
export function AccountEmailModal({
  currentUser,
  onEmailUpdated,
  onClose,
}: AccountEmailModalProps) {
  const toast = useToast();
  const [email, setEmail] = useState(currentUser.email ?? '');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const hasSavedEmail = Boolean(currentUser.email?.trim());

  const persistEmail = async (nextRaw: string | null) => {
    setFieldError(null);
    setServerError(null);

    const trimmed = nextRaw?.trim().toLowerCase() ?? '';
    if (trimmed && !EMAIL_RE.test(trimmed)) {
      setFieldError('Bitte geben Sie eine gültige E-Mail-Adresse an.');
      return;
    }

    setSaving(true);
    try {
      const result = await updateMyRecoveryEmail(trimmed || null);
      const persisted = result.user?.email ?? (trimmed || null);
      onEmailUpdated(persisted);
      toast.success(
        persisted
          ? 'E-Mail-Adresse für die Passwort-Wiederherstellung gespeichert.'
          : 'E-Mail-Adresse aus dem Konto entfernt.',
      );
      onClose();
    } catch (err: unknown) {
      const message =
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'E-Mail-Adresse konnte nicht gespeichert werden.';
      setServerError(message);
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void persistEmail(email);
  };

  return (
    <Dialog
      onClose={onClose}
      labelledBy="account-email-modal-title"
      panelClassName="w-full max-w-lg rounded-3xl border border-hairline-strong bg-surface-1 shadow-2xl overflow-hidden text-on-surface"
    >
      <div className="flex items-start justify-between gap-3 border-b border-hairline px-6 py-4">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 rounded-xl bg-accent/15 p-2 text-accent">
            <Mail className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 id="account-email-modal-title" className="text-lg font-bold text-on-surface">
              Konto &amp; E-Mail
            </h2>
            <p className="mt-0.5 text-sm text-on-surface-muted">
              {currentUser.teacher?.fullName || currentUser.username} ({currentUser.username})
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Schließen"
          className="rounded-xl bg-surface-2 p-2 text-on-surface-muted transition hover:bg-surface-3 hover:text-on-surface focus-ring"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4 px-6 py-5" noValidate>
        <p className="text-sm leading-relaxed text-on-surface-variant">
          Hinterlegen Sie Ihre schulische E-Mail-Adresse, um Ihr Passwort bei Bedarf selbstständig
          zurücksetzen zu können — unabhängig von Klassen-Benachrichtigungen.
        </p>

        {serverError && (
          <StatusBanner tone="error" className="rounded-2xl px-4 py-3">
            {serverError}
          </StatusBanner>
        )}

        <FormField
          id="account-recovery-email"
          label="E-Mail-Adresse für Passwort-Reset"
          labelClassName="mb-1.5 block text-2xs font-bold uppercase tracking-wide text-on-surface-muted"
          hint="Leer lassen oder entfernen, falls keine E-Mail-Adresse gespeichert sein soll."
          hintClassName="mt-1.5 text-2xs text-on-surface-muted"
          error={fieldError ?? undefined}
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
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (fieldError) setFieldError(null);
                  if (serverError) setServerError(null);
                }}
                disabled={saving}
                placeholder="lehrkraft@schule.at"
                autoComplete="email"
                className="field min-h-[44px] w-full rounded-xl bg-surface-0 pl-9 pr-3 text-sm focus:border-amber-400 focus-ring disabled:cursor-not-allowed disabled:opacity-60"
              />
            </div>
          )}
        </FormField>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-4">
          <div>
            {hasSavedEmail && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={saving}
                onClick={() => void persistEmail(null)}
                className="gap-1.5 rounded-xl text-critical hover:bg-critical/10"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                E-Mail entfernen
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={saving}
              onClick={onClose}
              className="min-h-[44px] rounded-xl"
            >
              Abbrechen
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={saving}
              className="min-h-[44px] gap-1.5 rounded-xl"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              {saving ? 'Speichere…' : 'Speichern'}
            </Button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}
