import { useCallback, useEffect, useState } from 'react';
import { getMe, logout, SESSION_EXPIRED_EVENT } from '../../services/api';
import { offlineOutbox } from '../../services/offlineOutbox';
import type { User } from '../../types';
import type { useToast } from '../../components/Toast';

export interface UseAuthSessionOptions {
  toast: ReturnType<typeof useToast>;
  loadClasses: (user: User) => Promise<void>;
  clearClassState: () => void;
  setLoadingClass: (value: boolean) => void;
  setYellowAlerts: (value: any[]) => void;
  setYellowAlertError: (value: string | null) => void;
}

/**
 * Current user, auth bootstrap, logout and session-expiry handling. The session lives
 * in an httpOnly cookie, so a single /auth/me call is the liveness probe.
 */
export function useAuthSession({
  toast,
  loadClasses,
  clearClassState,
  setLoadingClass,
  setYellowAlerts,
  setYellowAlertError,
}: UseAuthSessionOptions) {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);
  // Set when the boot probe fails for a reason OTHER than "not logged in"
  // (network error, 500, 503 during a restore). Previously every failure
  // collapsed to the plain login screen, indistinguishable from logged-out.
  const [authBootError, setAuthBootError] = useState<string | null>(null);

  /** A user who may proceed gets their class list; a forced password change waits. */
  const handleAuthenticated = (user: User) => {
    setCurrentUser(user);
    if (!user.mustChangePassword) {
      loadClasses(user);
    }
  };

  // 1. Check Auth on mount
  // biome-ignore lint/correctness/useExhaustiveDependencies: Auth boot runs once on mount; handleAuthenticated is not memoized.
  const boot = useCallback(async () => {
    setLoadingAuth(true);
    try {
      const user = await getMe();
      setAuthBootError(null);
      handleAuthenticated(user);
    } catch (error) {
      setCurrentUser(null);
      const status = (error as { status?: unknown } | null)?.status;
      setAuthBootError(
        status === 401
          ? null
          : 'Der Server konnte nicht erreicht werden. Bitte die Verbindung prüfen und es erneut versuchen.',
      );
    } finally {
      setLoadingAuth(false);
    }
  }, []);

  useEffect(() => {
    void boot();
  }, [boot]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: State setters and clearClassState are stable; re-register only when currentUser or toast changes.
  const handleSessionExpired = useCallback(() => {
    if (currentUser) toast.error('Ihre Sitzung ist abgelaufen. Bitte melden Sie sich erneut an.');
    setCurrentUser(null);
    clearClassState();
    setYellowAlerts([]);
    setYellowAlertError(null);
    setLoadingAuth(false);
    setLoadingClass(false);
  }, [currentUser, toast]);

  useEffect(() => {
    window.addEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
  }, [handleSessionExpired]);

  const handleLogout = async () => {
    try {
      await logout();
    } catch (error) {
      // A 401 from /auth/logout already dispatched SESSION_EXPIRED_EVENT in
      // apiFetch, and handleSessionExpired has signed the user out. Toasting
      // "logout not confirmed" on top would contradict that.
      if ((error as { status?: unknown } | null)?.status === 401) return;
      // The cookie is httpOnly. Clearing local state after a failed logout
      // would show the login screen while a reload signs the same user back in
      // on a shared device. Keep them logged in and tell them the truth.
      toast.error(
        error instanceof Error
          ? `Abmeldung konnte nicht bestätigt werden: ${error.message}`
          : 'Abmeldung konnte nicht bestätigt werden. Bitte erneut versuchen.',
      );
      return;
    }
    offlineOutbox.clear();
    setCurrentUser(null);
    clearClassState();
    setYellowAlerts([]);
  };

  /** Called by the forced-change-password form once the user sets a new password. */
  const handlePasswordChanged = (user: User) => {
    setCurrentUser(user);
    loadClasses(user);
  };

  const updateWebUntisAutoSyncCards = useCallback((enabled: boolean) => {
    setCurrentUser((prev) => (prev ? { ...prev, webuntisAutoSyncCards: enabled } : prev));
  }, []);

  const updateRecoveryEmail = useCallback((email: string | null) => {
    setCurrentUser((prev) => (prev ? { ...prev, email, hasRecoveryEmail: Boolean(email) } : prev));
  }, []);

  return {
    currentUser,
    loadingAuth,
    authBootError,
    retryAuthBoot: boot,
    handleLoginSuccess: handleAuthenticated,
    handleLogout,
    handlePasswordChanged,
    updateWebUntisAutoSyncCards,
    updateRecoveryEmail,
  };
}
