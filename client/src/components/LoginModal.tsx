import React, { useId, useState } from 'react';
import { LogIn } from 'lucide-react';
import { login } from '../services/api';
import { User } from '../types';
import { SCHOOL_NAME } from '../lib/school';
import { FormField } from './ui';

interface LoginModalProps {
  onSuccess: (user: User) => void;
}

export const LoginModal: React.FC<LoginModalProps> = ({ onSuccess }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const errorId = useId();

  const handleSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!username || !password) return;
    setLoading(true);
    setError('');

    try {
      // The session token is set as an httpOnly cookie by the server. Nothing is
      // stored in localStorage, so an XSS bug cannot read the session.
      const data = await login(username, password);
      onSuccess(data.user);
    } catch (err: any) {
      setError(err.message || 'Anmeldung fehlgeschlagen');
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
          <h1 className="sr-only">SMILE Plattform</h1>
          <p className="text-sm text-on-surface-muted">
            {SCHOOL_NAME} · Beobachtung &amp; Konferenz
          </p>
        </div>

        {error && (
          <div
            id={errorId}
            role="alert"
            className="mb-6 p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm text-center"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5">
          <FormField
            id="username"
            label="Benutzername / Lehrerkürzel"
            labelClassName="block text-sm font-semibold text-on-surface-muted uppercase tracking-wider mb-2"
            className=""
          >
            <input
              type="text"
              required
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="z.B. ofj, zia, brt oder admin"
              aria-invalid={Boolean(error) || undefined}
              aria-describedby={error ? errorId : undefined}
              className="w-full px-4 py-3.5 rounded-xl bg-surface-2/80 border border-hairline-strong text-on-surface placeholder:text-on-surface-muted focus:border-amber-400 focus-ring transition"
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
              className="w-full px-4 py-3.5 rounded-xl bg-surface-2/80 border border-hairline-strong text-on-surface placeholder:text-on-surface-muted focus:border-amber-400 focus-ring transition"
            />
          </FormField>

          <button
            type="submit"
            disabled={loading}
            aria-busy={loading || undefined}
            className="w-full py-4 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 active:scale-[0.99] text-on-accent font-bold flex items-center justify-center gap-2 shadow-lg shadow-sm transition disabled:opacity-50"
          >
            {loading ? (
              <>
                <span
                  aria-hidden="true"
                  className="inline-block w-5 h-5 border-2 border-hairline border-t-transparent rounded-full animate-spin"
                />
                <span className="sr-only">Anmeldung läuft</span>
              </>
            ) : (
              <>
                <LogIn className="w-5 h-5" aria-hidden="true" />
                <span>Anmelden</span>
              </>
            )}
          </button>
        </form>

        {/*
          The published shared default ("smile2026" for every teacher, "admin123" for
          the administrator) has been removed. New accounts start with a shared initial
          password and must change it at first login.
        */}
        <div className="mt-8 pt-6 border-t border-hairline/80 text-center space-y-1">
          <p className="text-sm text-on-surface-muted">
            Zugangsdaten erhalten Sie von der Schulleitung. Das Startpasswort muss beim
            ersten Anmelden geändert werden.
          </p>
          <p className="text-sm text-on-surface-muted">
            Passwort vergessen? Bitte die Schulleitung kontaktieren.
          </p>
        </div>
      </div>
    </main>
  );
};