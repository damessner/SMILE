import React, { useEffect, useId, useState } from 'react';
import { KeyRound, LogOut, ShieldAlert } from 'lucide-react';
import { changePassword, getPasswordResetStatus, ApiError } from '../services/api';
import { User } from '../types';
import { FormField } from './ui/FormField';
import { IconButton } from './ui/IconButton';
import { StatusBanner } from './ui/StatusBanner';

interface Props {
  user: User;
  onChanged: (user: User) => void;
  onLogout: () => void;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Shown when an account is still on its bootstrap password.
 *
 * The server independently rejects every mutating endpoint with
 * PASSWORD_CHANGE_REQUIRED while `must_change_password` is set, so this is a
 * convenience layer rather than the only control.
 */
export const ForcePasswordChange: React.FC<Props> = ({ user, onChanged, onLogout }) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [recoveryEmail, setRecoveryEmail] = useState(user.email ?? '');
  const [smtpResetEnabled, setSmtpResetEnabled] = useState(false);
  const [error, setError] = useState('');
  const [newPasswordError, setNewPasswordError] = useState('');
  const [confirmPasswordError, setConfirmPasswordError] = useState('');
  const [recoveryEmailError, setRecoveryEmailError] = useState('');
  const [loading, setLoading] = useState(false);
  const serverErrorId = useId();

  useEffect(() => {
    if (user.role === 'pupil' || typeof getPasswordResetStatus !== 'function') return;
    let active = true;
    void getPasswordResetStatus()
      .then((res) => {
        if (active) setSmtpResetEnabled(Boolean(res?.enabled));
      })
      .catch(() => {
        if (active) setSmtpResetEnabled(false);
      });
    return () => {
      active = false;
    };
  }, [user.role]);

  const handleSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError('');
    setNewPasswordError('');
    setConfirmPasswordError('');
    setRecoveryEmailError('');

    if (newPassword !== confirmPassword) {
      setConfirmPasswordError('Die neuen Passwörter stimmen nicht überein.');
      return;
    }
    if (newPassword.length < 12) {
      setNewPasswordError('Das neue Passwort muss mindestens 12 Zeichen lang sein.');
      return;
    }
    if (!/[a-z]/.test(newPassword) || !/[A-Z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      setNewPasswordError(
        'Das Passwort muss Groß- und Kleinbuchstaben sowie eine Ziffer enthalten.',
      );
      return;
    }
    if (newPassword === currentPassword) {
      setNewPasswordError('Das neue Passwort muss sich vom bisherigen unterscheiden.');
      return;
    }

    const trimmedEmail = recoveryEmail.trim().toLowerCase();
    if (smtpResetEnabled && trimmedEmail && !EMAIL_RE.test(trimmedEmail)) {
      setRecoveryEmailError('Bitte geben Sie eine gültige E-Mail-Adresse an.');
      return;
    }

    setLoading(true);
    try {
      const result =
        smtpResetEnabled && trimmedEmail
          ? await changePassword(currentPassword, newPassword, trimmedEmail)
          : await changePassword(currentPassword, newPassword);
      onChanged(result.user);
    } catch (err: any) {
      setError(
        err instanceof ApiError
          ? err.message
          : err.message || 'Das Passwort konnte nicht geändert werden.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="min-h-screen flex items-center justify-center bg-surface-0 p-4">
      <div className="w-full max-w-lg bg-surface-1 border border-hairline rounded-3xl p-8 shadow-lg">
        <div className="text-center mb-6">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-caution/15 text-caution mb-4 border border-caution/30">
            <KeyRound className="w-8 h-8" aria-hidden="true" />
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-on-surface mb-2">
            Passwort ändern
          </h1>
          <p className="text-sm text-on-surface-muted">
            Guten Tag {user.teacher?.fullName || user.username}. Bevor Sie fortfahren
            können, muss das Startpasswort geändert werden.
          </p>
        </div>

        <StatusBanner
          tone="warning"
          liveMode="off"
          icon={<ShieldAlert className="w-5 h-5 mt-0.5" aria-hidden="true" />}
          className="mb-6 p-4 items-start"
        >
          Das bisherige Startpasswort gilt für mehrere Konten und ist damit nicht mehr
          sicher. Bewerten, Karten und Konferenzentscheidungen sind bis zur Änderung
          gesperrt.
        </StatusBanner>

        {error && (
          <StatusBanner id={serverErrorId} tone="error" className="mb-5 p-4 text-center">
            {error}
          </StatusBanner>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <FormField
            id="cur"
            label="Bisheriges Passwort"
            labelClassName="block text-sm font-semibold text-on-surface-muted uppercase tracking-wider mb-2"
            className=""
          >
            <input
              type="password"
              required
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => {
                setCurrentPassword(e.target.value);
                if (error) setError('');
              }}
              aria-invalid={Boolean(error) || undefined}
              aria-describedby={error ? serverErrorId : undefined}
              className="field w-full px-4 py-3.5 rounded-xl bg-surface-2/80 focus:border-amber-400 focus-ring transition"
            />
          </FormField>

          <FormField
            id="new"
            label="Neues Passwort"
            labelClassName="block text-sm font-semibold text-on-surface-muted uppercase tracking-wider mb-2"
            hint="Mindestens 12 Zeichen, davon Groß- und Kleinbuchstaben sowie eine Ziffer."
            hintClassName="mt-1.5 text-sm text-on-surface-muted"
            error={newPasswordError || undefined}
            errorClassName="mt-1.5 text-2xs text-critical"
            className=""
          >
            <input
              type="password"
              required
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => {
                setNewPassword(e.target.value);
                if (newPasswordError) setNewPasswordError('');
                if (confirmPasswordError) setConfirmPasswordError('');
              }}
              className="field w-full px-4 py-3.5 rounded-xl bg-surface-2/80 focus:border-amber-400 focus-ring transition"
            />
          </FormField>

          <FormField
            id="conf"
            label="Neues Passwort bestätigen"
            labelClassName="block text-sm font-semibold text-on-surface-muted uppercase tracking-wider mb-2"
            error={confirmPasswordError || undefined}
            errorClassName="mt-1.5 text-2xs text-critical"
            className=""
          >
            <input
              type="password"
              required
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                if (confirmPasswordError) setConfirmPasswordError('');
              }}
              className="field w-full px-4 py-3.5 rounded-xl bg-surface-2/80 focus:border-amber-400 focus-ring transition"
            />
          </FormField>

          {smtpResetEnabled && (
            <FormField
              id="recovery-email"
              label="E-Mail-Adresse für Passwort-Reset (optional)"
              labelClassName="block text-sm font-semibold text-on-surface-muted uppercase tracking-wider mb-2"
              hint="Ermöglicht das selbstständige Zurücksetzen Ihres Passworts ohne Klassen-Benachrichtigungen."
              hintClassName="mt-1.5 text-sm text-on-surface-muted"
              error={recoveryEmailError || undefined}
              errorClassName="mt-1.5 text-2xs text-critical"
              className=""
            >
              <input
                type="email"
                autoComplete="email"
                placeholder="lehrkraft@schule.at"
                value={recoveryEmail}
                onChange={(e) => {
                  setRecoveryEmail(e.target.value);
                  if (recoveryEmailError) setRecoveryEmailError('');
                }}
                className="field w-full px-4 py-3.5 rounded-xl bg-surface-2/80 focus:border-amber-400 focus-ring transition"
              />
            </FormField>
          )}

          <div className="flex gap-3 pt-2">
            <button
              type="submit"
              disabled={loading}
              className="flex-1 py-4 rounded-xl bg-linear-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-on-accent font-bold shadow-lg shadow-sm transition disabled:opacity-50"
            >
              {loading ? 'Wird gespeichert …' : 'Passwort ändern'}
            </button>
            <IconButton
              label="Abmelden"
              tooltip
              variant="secondary"
              size="lg"
              onClick={onLogout}
              className="px-5 py-4 bg-surface-2 border-hairline-strong text-on-surface-variant hover:bg-surface-3"
            >
              <LogOut className="w-5 h-5" />
            </IconButton>
          </div>
        </form>
      </div>
    </main>
  );
};