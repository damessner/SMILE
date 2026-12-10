/**
 * Per-user persistence for the first-login onboarding spotlight tour.
 *
 * Mirrors `client/src/lib/releases.ts`: missing/unknown users and unavailable
 * Web Storage (e.g. Safari private mode or disabled site data) report "seen"
 * on read and swallow exceptions on write so storage failures never crash login
 * or trap the teacher behind the overlay.
 */

const ONBOARDING_TOUR_STORAGE_PREFIX = 'smile_tour_seen';
export const LEGACY_ONBOARDING_SEEN_KEY = 'smile_onboarding_seen';

/** Storage key that remembers "this user has seen the onboarding tour". */
export function onboardingTourStorageKey(username: string): string {
  return `${ONBOARDING_TOUR_STORAGE_PREFIX}_${username.trim().toLowerCase()}`;
}

/**
 * Has this user already seen (or started) the onboarding tour?
 */
export function hasSeenOnboardingTour(username?: string | null): boolean {
  if (!username || username.trim() === '') return true;
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(onboardingTourStorageKey(username)) === 'true';
  } catch {
    return true;
  }
}

/**
 * Remember that this user has seen the onboarding tour.
 * Writes both the per-user key and the legacy global flag.
 */
export function markOnboardingTourSeen(username?: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (username && username.trim() !== '') {
      window.localStorage.setItem(onboardingTourStorageKey(username), 'true');
    }
    window.localStorage.setItem(LEGACY_ONBOARDING_SEEN_KEY, 'true');
  } catch {
    // Private mode / disabled site data: the in-session state is what matters.
  }
}
