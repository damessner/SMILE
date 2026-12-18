import type React from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import { ArrowLeft, KeyRound, LogIn, Mail } from 'lucide-react';
import {
  confirmPasswordReset,
  getPasswordResetStatus,
  login,
  requestSelfServicePasswordReset,
} from '../services/api';
import type { User } from '../types';
import { SCHOOL_NAME } from '../lib/school';
import { Button } from './ui/Button';
import { FormField } from './ui/FormField';
import { StatusBanner } from './ui/StatusBanner';
import { useFocusOnChange } from './ui/useFocusHandoff';

interface LoginModalProps {
  onSuccess: (user: User) => void;
}

type ModalView = 'login' | 'forgot' | 'reset';

const MAX_PASSWORD_BYTES = 72;

function extractResetTokenFromHash(hash: string): string | null {
  if (!hash || hash.length < 2) return null;
  const params = new URLSearchParams(hash.slice(1));
  const token = params.get('resetToken')?.trim();
  return token ? token : null;
}

function clearResetTokenFromUrl(): void {
  if (typeof window === 'undefined') return;
  const cleanUrl = `${window.location.pathname}${window.location.search}`;
  window.history.replaceState(null, '', cleanUrl);
}

function validateNewPasswordClient(password: string, confirmPassword: string): string | null {
  if (password !== confirmPassword) {
    return 'Die neuen Passwörter stimmen nicht überein.';
  }
  if (password.length < 12) {
    return 'Das neue Passwort muss mindestens 12 Zeichen lang sein.';
  }
  if (new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES) {
    return 'Das Passwort ist zu lang (höchstens 72 Byte; Umlaute zählen doppelt).';
  }
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    return 'Das Passwort muss Groß- und Kleinbuchstaben sowie eine Ziffer enthalten.';
  }
  return null;
}

export const LoginModal: React.FC<LoginModalProps> = ({ onSuccess }) => {
  const [view, setView] = useState<ModalView>('login');
  const [resetEnabled, setResetEnabled] = useState(false);

  // Login form state
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  // Forgot-password form state
  const [identifier, setIdentifier] = useState('');
  const [forgotNotice, setForgotNotice] = useState('');

  // Reset-password form state
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Shared feedback state
  const [loginNotice, setLoginNotice] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const errorId = useId();
  const usernameInputRef = useRef<HTMLInputElement>(null);
  const resetIdentifierInputRef = useRef<HTMLInputElement>(null);
  const resetNewPasswordInputRef = useRef<HTMLInputElement>(null);

  const activeViewInputRef =
    view === 'login'
      ? usernameInputRef
      : view === 'forgot'
        ? resetIdentifierInputRef
        : resetNewPasswordInputRef;

  useFocusOnChange(view, activeViewInputRef);

  useEffect(() => {
    let active = true;

    const applyHashToken = () => {
      if (typeof window === 'undefined') return;
      const token = extractResetTokenFromHash(window.location.hash);
      if (token) {
        setResetToken(token);
        setView('reset');
        setError('');
        setLoginNotice('');
        clearResetTokenFromUrl();
      }
    };

    applyHashToken();
    window.addEventListener('hashchange', applyHashToken);

    void getPasswordResetStatus()
      .then((status) => {
        if (active) setResetEnabled(Boolean(status.enabled));
      })
      .catch(() => {
        if (active) setResetEnabled(false);
      });

    return () => {
      active = false;
      window.removeEventListener('hashchange', applyHashToken);
    };
  }, []);

  const switchView = (next: ModalView) => {
    setView(next);
    setError('');
    setForgotNotice('');
    if (next !== 'login') {
      setLoginNotice('');
    }
  };

  const handleLoginSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!username || !password) return;
    setLoading(true);
    setError('');
    setLoginNotice('');

    try {
      // The session token is set as an httpOnly cookie by the server. Nothing is
      // stored in localStorage, so an XSS bug cannot read the session.
      const data = await login(username, password);
      onSuccess(data.user);
    } catch (err: unknown) {
      setError(err instanceof Error && err.message ? err.message : 'Anmeldung fehlgeschlagen');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = identifier.trim();
    if (!trimmed) {
      setError('Bitte geben Sie Ihren Benutzernamen oder Ihre E-Mail-Adresse ein.');
      return;
    }
    setLoading(true);
    setError('');
    setForgotNotice('');

    try {
      const result = await requestSelfServicePasswordReset(trimmed);
      setForgotNotice(
        result.notice ||
          'Falls ein passendes Konto mit hinterlegter E-Mail-Adresse existiert, wurde ein Link zum Zurücksetzen versendet.',
      );
      setIdentifier('');
    } catch (err: unknown) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Anfrage fehlgeschlagen. Bitte versuchen Sie es später erneut.',
      );
    } finally {
      setLoading(false);
    }
  };

  const handleResetSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError('');

    const validationError = validateNewPasswordClient(newPassword, confirmPassword);
    if (validationError) {
      setError(validationError);
      return;
    }

    setLoading(true);
    try {
      const result = await confirmPasswordReset(resetToken, newPassword);
      setResetToken('');
      setNewPassword('');
      setConfirmPassword('');
      setView('login');
      setLoginNotice(
        result.notice ||
          'Ihr Passwort wurde erfolgreich geändert. Sie können sich jetzt anmelden.',
      );
    } catch (err: unknown) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Der Link zum Zurücksetzen ist ungültig oder abgelaufen. Bitte fordern Sie einen neuen Link an.',
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="fixed inset-0 z-50 flex items-center justify-center scrim backdrop-blur-md p-4">
      <div className="w-full max-w-md bg-surface-1 border border-hairline rounded-3xl p-8 shadow-lg relative overflow-hidden">
        <div className="absolute -top-24 -left-24 w-48 h-48 bg-amber-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -right-24 w-48 h-48 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />

        <div className="text-center mb-8 relative">
          <div className="inline-flex items-center justify-center rounded-2xl bg-white/95 px-6 py-3.5 mb-4 shadow-md border border-hairline/70">
            <img src="/smile-logo.svg" alt="SMILE" className="h-12 w-auto" />
          </div>
          {view === 'login' && <h1 className="sr-only">SMILE Plattform</h1>}
          <p className="text-sm text-on-surface-muted">
            {SCHOOL_NAME} · Beobachtung &amp; Konferenz
          </p>
        </div>

        {error && (
          <StatusBanner id={errorId} tone="error" className="mb-6 p-4 text-center">
            {error}
          </StatusBanner>
        )}

        {view === 'login' && (
          <>
            {loginNotice && (
              <StatusBanner tone="success" className="mb-6 p-4 text-center">
                {loginNotice}
              </StatusBanner>
            )}

            <form onSubmit={handleLoginSubmit} className="space-y-5">
              <FormField
                id="username"
                label="Benutzername / Lehrerkürzel"
                labelClassName="block text-sm font-semibold text-on-surface-muted uppercase tracking-wider mb-2"
                className=""
              >
                <input
                  ref={usernameInputRef}
                  type="text"
                  required
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="z.B. ofj, zia, brt oder admin"
                  aria-invalid={Boolean(error) || undefined}
                  aria-describedby={error ? errorId : undefined}
                  className="field w-full px-4 py-3.5 rounded-xl bg-surface-2/80 focus:border-amber-400 focus-ring transition"
                />
              </FormField>

              <FormField
                id="password"
                label="Passwort"
                labelClassName="block text-sm font-semibold text-on-surface-muted uppercase tracking-wider mb-2"
                className=""
              >
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-invalid={Boolean(error) || undefined}
                  aria-describedby={error ? errorId : undefined}
                  className="field w-full px-4 py-3.5 rounded-xl bg-surface-2/80 focus:border-amber-400 focus-ring transition"
                />
              </FormField>

              <Button
                type="submit"
                variant="primary"
                size="lg"
                disabled={loading}
                aria-busy={loading || undefined}
                className="w-full"
              >
                {loading ? (
                  <>
                    <span
                      aria-hidden="true"
                      className="inline-block w-5 h-5 border-2 border-(--btn-primary-fg) border-t-transparent rounded-full animate-spin"
                    />
                    <span className="sr-only">Anmeldung läuft</span>
                  </>
                ) : (
                  <>
                    <LogIn className="w-5 h-5" aria-hidden="true" />
                    <span>Anmelden</span>
                  </>
                )}
              </Button>
            </form>

            {/*
              The published shared default ("smile2026" for every teacher, "admin123" for
              the administrator) has been removed. New accounts start with a shared initial
              password and must change it at first login.
            */}
            <div className="mt-8 pt-6 border-t border-hairline/80 text-center space-y-2">
              <p className="text-sm text-on-surface-muted">
                Zugangsdaten erhalten Sie von der Schulleitung. Das Startpasswort muss beim
                ersten Anmelden geändert werden.
              </p>
              {resetEnabled ? (
                <button
                  type="button"
                  onClick={() => switchView('forgot')}
                  className="inline-flex items-center justify-center text-sm font-semibold text-accent hover:text-caution underline-offset-4 hover:underline focus-ring rounded-lg px-2 py-1 transition"
                >
                  Passwort vergessen?
                </button>
              ) : (
                <p className="text-sm text-on-surface-muted">
                  Passwort vergessen? Bitte die Schulleitung kontaktieren.
                </p>
              )}
            </div>
          </>
        )}

        {view === 'forgot' && (
          <>
            <div className="text-center mb-6">
              <h1 className="text-2xl font-bold tracking-tight text-on-surface mb-2">
                Passwort zurücksetzen
              </h1>
              <p className="text-sm text-on-surface-muted">
                Geben Sie Ihren Benutzernamen oder Ihre hinterlegte Wiederherstellungs-E-Mail ein.
                Ein 30 Minuten gültiger Link wird nur versendet, wenn für Ihr Konto eine
                Wiederherstellungs-E-Mail gespeichert ist.
              </p>
            </div>

            <form onSubmit={handleForgotSubmit} className="space-y-5">
              <FormField
                id="reset-identifier"
                label="Benutzername oder E-Mail-Adresse"
                labelClassName="block text-sm font-semibold text-on-surface-muted uppercase tracking-wider mb-2"
                className=""
              >
                <input
                  ref={resetIdentifierInputRef}
                  type="text"
                  required
                  autoComplete="username"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="z.B. ofj oder vorname.nachname@schule.at"
                  aria-invalid={Boolean(error) || undefined}
                  aria-describedby={error ? errorId : undefined}
                  className="field w-full px-4 py-3.5 rounded-xl bg-surface-2/80 focus:border-amber-400 focus-ring transition"
                />
              </FormField>

              <Button
                type="submit"
                variant="primary"
                size="lg"
                disabled={loading}
                aria-busy={loading || undefined}
                className="w-full"
              >
                {loading ? (
                  <>
                    <span
                      aria-hidden="true"
                      className="inline-block w-5 h-5 border-2 border-(--btn-primary-fg) border-t-transparent rounded-full animate-spin"
                    />
                    <span className="sr-only">Anfrage wird gesendet</span>
                  </>
                ) : (
                  <>
                    <Mail className="w-5 h-5" aria-hidden="true" />
                    <span>Link zum Zurücksetzen senden</span>
                  </>
                )}
              </Button>
            </form>

            {forgotNotice && (
              <StatusBanner tone="success" className="mt-5 p-4 text-center">
                {forgotNotice}
              </StatusBanner>
            )}

            <div className="mt-6 text-center">
              <button
                type="button"
                onClick={() => switchView('login')}
                className="inline-flex items-center justify-center gap-1.5 text-sm text-on-surface-muted hover:text-on-surface focus-ring rounded-lg px-2 py-1 transition"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                <span>Zurück zur Anmeldung</span>
              </button>
            </div>

            <div className="mt-6 pt-5 border-t border-hairline/80 text-center">
              <p className="text-sm text-on-surface-muted">
                Keine E-Mail-Adresse hinterlegt? Bitte die Schulleitung kontaktieren.
              </p>
            </div>
          </>
        )}

        {view === 'reset' && (
          <>
            <div className="text-center mb-6">
              <h1 className="text-2xl font-bold tracking-tight text-on-surface mb-2">
                Neues Passwort festlegen
              </h1>
              <p className="text-sm text-on-surface-muted">
                Wählen Sie ein neues Passwort für Ihr SMILE-Konto.
              </p>
            </div>

            <form onSubmit={handleResetSubmit} className="space-y-5">
              <FormField
                id="reset-new-password"
                label="Neues Passwort"
                labelClassName="block text-sm font-semibold text-on-surface-muted uppercase tracking-wider mb-2"
                hint="Mindestens 12 Zeichen, davon Groß- und Kleinbuchstaben sowie eine Ziffer."
                className=""
              >
                <input
                  ref={resetNewPasswordInputRef}
                  type="password"
                  required
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  aria-invalid={Boolean(error) || undefined}
                  aria-describedby={error ? errorId : undefined}
                  className="field w-full px-4 py-3.5 rounded-xl bg-surface-2/80 focus:border-amber-400 focus-ring transition"
                />
              </FormField>

              <FormField
                id="reset-confirm-password"
                label="Neues Passwort bestätigen"
                labelClassName="block text-sm font-semibold text-on-surface-muted uppercase tracking-wider mb-2"
                className=""
              >
                <input
                  type="password"
                  required
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  aria-invalid={Boolean(error) || undefined}
                  aria-describedby={error ? errorId : undefined}
                  className="field w-full px-4 py-3.5 rounded-xl bg-surface-2/80 focus:border-amber-400 focus-ring transition"
                />
              </FormField>

              <Button
                type="submit"
                variant="primary"
                size="lg"
                disabled={loading}
                aria-busy={loading || undefined}
                className="w-full"
              >
                {loading ? (
                  <>
                    <span
                      aria-hidden="true"
                      className="inline-block w-5 h-5 border-2 border-(--btn-primary-fg) border-t-transparent rounded-full animate-spin"
                    />
                    <span className="sr-only">Passwort wird gespeichert</span>
                  </>
                ) : (
                  <>
                    <KeyRound className="w-5 h-5" aria-hidden="true" />
                    <span>Passwort speichern</span>
                  </>
                )}
              </Button>
            </form>

            <div className="mt-6 flex flex-col items-center gap-2 text-center">
              {resetEnabled && (
                <button
                  type="button"
                  onClick={() => switchView('forgot')}
                  className="inline-flex items-center justify-center text-sm font-semibold text-accent hover:text-caution underline-offset-4 hover:underline focus-ring rounded-lg px-2 py-1 transition"
                >
                  Neuen Link anfordern
                </button>
              )}
              <button
                type="button"
                onClick={() => switchView('login')}
                className="inline-flex items-center justify-center gap-1.5 text-sm text-on-surface-muted hover:text-on-surface focus-ring rounded-lg px-2 py-1 transition"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                <span>Zurück zur Anmeldung</span>
              </button>
            </div>
          </>
        )}
      </div>
    </main>
  );
};