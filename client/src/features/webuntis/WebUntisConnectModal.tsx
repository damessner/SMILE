import React, { useEffect, useId, useRef, useState } from 'react';
import {
  X,
  KeyRound,
  Server,
  UserCheck,
  AlertCircle,
  Check,
  CheckCircle2,
  RefreshCw,
  ShieldCheck,
  LogOut,
} from 'lucide-react';
import {
  connectWebUntisAccount,
  disconnectWebUntisAccount,
  setWebUntisAutoSyncCards,
  type WebUntisAccountStatus,
} from '../../services/api';
import { useConfirm } from '../../components/ConfirmDialog';
import { Button, Dialog, FormField, StatusBanner, ToggleGroup } from '../../components/ui';

interface WebUntisConnectModalProps {
  isOpen: boolean;
  onClose: () => void;
  accountStatus: WebUntisAccountStatus | null;
  onSuccess: (result: { teacherShort: string; teacherName?: string }) => void;
  onDisconnected: () => void;
  autoSyncCards?: boolean | null;
  onAutoSyncCardsChanged?: (enabled: boolean) => void;
}

const TELFS_SERVER = 'ms-telfs.webuntis.com';
const TELFS_SCHOOL = 'ms-telfs';
const PLAYGROUND_SERVER = 'playground.webuntis.com';
const PLAYGROUND_SCHOOL = 'PG6ef0f7d3-abdf-49b5-ab74-044ef932d877';

export const WebUntisConnectModal: React.FC<WebUntisConnectModalProps> = ({
  isOpen,
  onClose,
  accountStatus,
  onSuccess,
  onDisconnected,
  autoSyncCards,
  onAutoSyncCardsChanged,
}) => {
  const currentServer = accountStatus?.account?.server || TELFS_SERVER;
  const currentSchool = accountStatus?.account?.school || TELFS_SCHOOL;
  const currentUsername = accountStatus?.account?.username || '';
  const currentTeacherShort = accountStatus?.account?.teacherShort || '';

  const [server, setServer] = useState<string>(currentServer);
  const [school, setSchool] = useState<string>(currentSchool);
  const [username, setUsername] = useState<string>(currentUsername);
  const [secret, setSecret] = useState<string>('');

  const [loading, setLoading] = useState<boolean>(false);
  const [disconnecting, setDisconnecting] = useState<boolean>(false);
  const [savingAutoSync, setSavingAutoSync] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [usernameError, setUsernameError] = useState<string | null>(null);
  const [secretError, setSecretError] = useState<string | null>(null);
  const [successInfo, setSuccessInfo] = useState<string | null>(null);
  const usernameInputRef = useRef<HTMLInputElement>(null);
  const errorBannerId = useId();
  const autoSyncHeadingId = useId();
  const confirm = useConfirm();

  useEffect(() => {
    if (!isOpen) return;
    setServer(currentServer);
    setSchool(currentSchool);
    setUsername(currentUsername);
    setSecret('');
    setError(null);
    setUsernameError(null);
    setSecretError(null);
    setSuccessInfo(null);
  }, [isOpen, currentServer, currentSchool, currentUsername]);

  if (!isOpen) return null;

  const handleSelectPreset = (preset: 'telfs' | 'playground') => {
    if (preset === 'telfs') {
      setServer(TELFS_SERVER);
      setSchool(TELFS_SCHOOL);
    } else {
      setServer(PLAYGROUND_SERVER);
      setSchool(PLAYGROUND_SCHOOL);
    }
    setError(null);
    setUsernameError(null);
    setSecretError(null);
  };

  const handleConnect = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setUsernameError(null);
    setSecretError(null);

    const missingUsername = !username.trim();
    const missingSecret = !secret.trim();
    if (missingUsername || missingSecret) {
      if (missingUsername) {
        setUsernameError('Bitte geben Sie Ihren WebUntis-Benutzernamen ein.');
      }
      if (missingSecret) {
        setSecretError('Bitte geben Sie Ihr WebUntis-Passwort ein.');
      }
      return;
    }

    try {
      setLoading(true);
      setError(null);
      setSuccessInfo(null);

      const res = await connectWebUntisAccount({
        server: server.trim(),
        school: school.trim(),
        username: username.trim(),
        secret: secret.trim(),
      });

      setSuccessInfo(`Erfolgreich verbunden als: ${res.teacherName || res.teacherShort}`);
      onSuccess(res);
      setTimeout(() => {
        onClose();
      }, 1200);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verbindung fehlgeschlagen. Bitte Zugangsdaten prüfen.');
    } finally {
      setLoading(false);
    }
  };

  const handleDisconnect = async () => {
    const confirmed = await confirm({
      title: 'WebUntis-Konto trennen?',
      message: 'Möchten Sie Ihr persönliches WebUntis-Konto wirklich trennen?',
      confirmLabel: 'Konto trennen',
      cancelLabel: 'Abbrechen',
      tone: 'danger',
    });
    if (!confirmed) {
      return;
    }

    try {
      setDisconnecting(true);
      setError(null);
      await disconnectWebUntisAccount();
      onDisconnected();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Trennen fehlgeschlagen.');
    } finally {
      setDisconnecting(false);
    }
  };

  const activePreset: 'telfs' | 'playground' | null =
    school === TELFS_SCHOOL
      ? 'telfs'
      : school === PLAYGROUND_SCHOOL
        ? 'playground'
        : null;

  return (
    <Dialog
      onClose={onClose}
      labelledBy="connect-modal-title"
      initialFocusRef={usernameInputRef}
      backdropClassName="backdrop-blur-sm animate-fade-in"
      panelClassName="relative w-full max-w-lg rounded-2xl bg-surface-1 border border-hairline shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
    >
      {/* Header */}
        <div className="px-6 py-4 border-b border-hairline/80 flex items-center justify-between bg-surface-1/50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-500/30 text-info flex items-center justify-center">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <h2 id="connect-modal-title" className="text-base font-bold text-on-surface">
                Eigenes WebUntis-Konto verknüpfen
              </h2>
              <p className="text-sm text-on-surface-muted">
                Stundenplan, fehlender Lehrstoff & Anwesenheitskontrolle
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-on-surface-muted hover:text-on-surface hover:bg-surface-2 transition"
            aria-label="Schließen"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto space-y-5">
          {/* Active Connection Notice (if connected) */}
          {accountStatus?.connected && (
            <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between gap-3 text-sm">
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-positive shrink-0" />
                <div>
                  <p className="font-bold text-positive">
                    Aktuell verbunden als Lehrkraft: {currentTeacherShort || currentUsername}
                  </p>
                  <p className="text-positive mt-0.5 text-2xs">
                    Benutzer: <span className="font-mono">{currentUsername}</span> ({currentSchool})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleDisconnect}
                disabled={disconnecting}
                className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-critical border border-rose-500/40 font-semibold transition shrink-0 flex items-center gap-1.5"
              >
                {disconnecting ? <RefreshCw className="w-3 h-3 animate-spin" /> : <LogOut className="w-3 h-3" />}
                <span>Konto trennen</span>
              </button>
            </div>
          )}

          {/* Intro Explanation */}
          <p className="text-sm text-on-surface-variant leading-relaxed">
            Verbinden Sie Ihren persönlichen WebUntis-Zugang, damit SMILE automatisch Ihre Stunden abgleicht,
            Sie an fehlenden Lehrstoff und nicht geprüfte Anwesenheiten erinnert und Vorfälle direkt in Ihrem Namen erfasst.
          </p>

          <form onSubmit={handleConnect} className="space-y-4">
            {/* Server & School Preset Chips */}
            <div className="space-y-1.5">
              <div
                id="webuntis-server-preset-label"
                className="text-sm font-semibold text-on-surface-muted flex items-center justify-between"
              >
                <span>Schul-Server</span>
                <span className="text-2xs text-on-surface-muted">Schnellauswahl:</span>
              </div>
              <ToggleGroup<'telfs' | 'playground'>
                aria-labelledby="webuntis-server-preset-label"
                variant="custom"
                value={activePreset}
                onChange={handleSelectPreset}
                className="flex gap-2"
                itemClassName="flex-1 py-1.5 px-3 rounded-lg text-sm font-semibold border transition flex items-center justify-center gap-1.5"
                inactiveItemClassName="bg-surface-2 text-on-surface-muted border-hairline-strong hover:bg-surface-3"
                items={[
                  {
                    value: 'telfs',
                    label: 'MS-Telfs (Live)',
                    icon: <Server className="w-3 h-3 shrink-0" aria-hidden="true" />,
                    badge:
                      activePreset === 'telfs' ? (
                        <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      ) : undefined,
                    activeClassName: 'bg-sky-500/20 text-info border-sky-500/40',
                  },
                  {
                    value: 'playground',
                    label: 'Spielwiese (Test)',
                    icon: <Server className="w-3 h-3 shrink-0" aria-hidden="true" />,
                    badge:
                      activePreset === 'playground' ? (
                        <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      ) : undefined,
                    activeClassName: 'bg-amber-500/20 text-caution border-amber-500/40',
                  },
                ]}
              />
            </div>

            {/* Server Host & School Identifier */}
            <div className="grid grid-cols-2 gap-3">
              <FormField
                label="Server Host"
                labelClassName="block text-2xs font-semibold text-on-surface-muted mb-1"
                className=""
              >
                <input
                  type="text"
                  value={server}
                  onChange={(e) => setServer(e.target.value)}
                  placeholder="ms-telfs.webuntis.com"
                  className="field w-full px-3 py-2 rounded-lg text-sm focus:border-sky-500"
                  required
                />
              </FormField>
              <FormField
                label="Schulname / ID"
                labelClassName="block text-2xs font-semibold text-on-surface-muted mb-1"
                className=""
              >
                <input
                  type="text"
                  value={school}
                  onChange={(e) => setSchool(e.target.value)}
                  placeholder="ms-telfs"
                  className="field w-full px-3 py-2 rounded-lg text-sm focus:border-sky-500"
                  required
                />
              </FormField>
            </div>

            {/* Username & Secret */}
            <div className="space-y-3">
              <FormField
                label="WebUntis Benutzername"
                labelClassName="block text-sm font-semibold text-on-surface-variant mb-1"
                error={usernameError ?? undefined}
                errorClassName="mt-1 text-2xs text-critical"
                className=""
              >
                <input
                  ref={usernameInputRef}
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    if (usernameError) setUsernameError(null);
                  }}
                  placeholder="z. B. dames oder Lehrkraft-Kürzel"
                  aria-invalid={Boolean(usernameError || error) || undefined}
                  aria-describedby={error ? errorBannerId : undefined}
                  className="field w-full px-3 py-2 rounded-lg text-sm focus:border-sky-500"
                  required
                />
              </FormField>

              <FormField
                label="WebUntis Passwort"
                labelClassName="block text-sm font-semibold text-on-surface-variant mb-1"
                error={secretError ?? undefined}
                errorClassName="mt-1 text-2xs text-critical"
                className=""
              >
                <input
                  type="password"
                  autoComplete="current-password"
                  value={secret}
                  onChange={(e) => {
                    setSecret(e.target.value);
                    if (secretError) setSecretError(null);
                  }}
                  placeholder="••••••••••••"
                  aria-invalid={Boolean(secretError || error) || undefined}
                  aria-describedby={error ? errorBannerId : undefined}
                  className="field w-full px-3 py-2 rounded-lg text-sm focus:border-sky-500"
                  required
                />
              </FormField>
            </div>

            {/* Error & Success Feedback */}
            {error && (
              <StatusBanner
                id={errorBannerId}
                tone="error"
                icon={<AlertCircle className="w-4 h-4 text-critical" />}
                className="p-3 bg-rose-500/10 border-rose-500/30 text-critical"
              >
                {error}
              </StatusBanner>
            )}

            {successInfo && (
              <StatusBanner
                tone="success"
                icon={<CheckCircle2 className="w-4 h-4 text-positive" />}
                className="p-3 bg-emerald-500/10 border-emerald-500/30 text-positive"
              >
                {successInfo}
              </StatusBanner>
            )}

            {/* Automatic card -> Klassenbuch sync preference */}
            {onAutoSyncCardsChanged && (
              <div className="p-3.5 rounded-xl bg-surface-2/40 border border-hairline space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p id={autoSyncHeadingId} className="text-sm font-semibold text-on-surface">
                      Karten automatisch als Klassenbucheintrag
                    </p>
                    <p className="text-2xs text-on-surface-muted mt-0.5">
                      Grüne, gelbe und rote Karten sowie Time-Outs und Cool-Downs automatisch in WebUntis („Verhalten“) vermerken.
                    </p>
                  </div>
                </div>
                <ToggleGroup<'yes' | 'no'>
                  aria-labelledby={autoSyncHeadingId}
                  variant="custom"
                  value={autoSyncCards === true ? 'yes' : autoSyncCards === false ? 'no' : null}
                  onChange={async (nextValue) => {
                    const nextEnabled = nextValue === 'yes';
                    if (savingAutoSync || autoSyncCards === nextEnabled) return;
                    setSavingAutoSync(true);
                    setError(null);
                    try {
                      await setWebUntisAutoSyncCards(nextEnabled);
                      onAutoSyncCardsChanged(nextEnabled);
                    } catch (err) {
                      setError(
                        err instanceof Error
                          ? err.message
                          : 'Einstellung konnte nicht gespeichert werden.',
                      );
                    } finally {
                      setSavingAutoSync(false);
                    }
                  }}
                  className="flex gap-2"
                  itemClassName="pressable inline-flex items-center justify-center gap-2 font-bold transition disabled:opacity-40 disabled:cursor-not-allowed min-h-[36px] px-3 text-sm rounded-lg flex-1"
                  inactiveItemClassName="bg-(--btn-secondary-bg) hover:bg-(--btn-secondary-bg-hover) text-(--btn-secondary-fg) border border-(--btn-secondary-border)"
                  items={[
                    {
                      value: 'yes',
                      label: 'Ja (Standard)',
                      disabled: savingAutoSync,
                      activeClassName:
                        'bg-(--btn-primary-bg) hover:bg-(--btn-primary-bg-hover) text-(--btn-primary-fg) shadow-md',
                    },
                    {
                      value: 'no',
                      label: 'Nein',
                      disabled: savingAutoSync,
                      activeClassName:
                        'bg-(--btn-danger-bg) hover:bg-(--btn-danger-bg-hover) text-(--btn-danger-fg) shadow-md',
                    },
                  ]}
                />
              </div>
            )}

            {/* Privacy Note */}
            <div className="p-3 rounded-xl bg-surface-2/40 border border-hairline text-2xs text-on-surface-muted flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-info shrink-0 mt-0.5" />
              <span>
                Ihre Anmeldedaten werden sicher verschlüsselt auf dem Server gespeichert und dienen ausschließlich der
                Echtzeit-Synchronisierung Ihres Klassenbuchs.
              </span>
            </div>

            {/* Submit Button */}
            <div className="pt-2 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl text-sm font-semibold text-on-surface-muted hover:text-on-surface hover:bg-surface-2 transition"
              >
                Abbrechen
              </button>
              <Button
                type="submit"
                variant="info"
                size="sm"
                disabled={loading}
                className="px-5 py-2 rounded-xl"
              >
                {loading ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Prüfe Verbindung...</span>
                  </>
                ) : (
                  <>
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>Verbindung testen & verknüpfen</span>
                  </>
                )}
              </Button>
            </div>
          </form>
        </div>
    </Dialog>
  );
};
