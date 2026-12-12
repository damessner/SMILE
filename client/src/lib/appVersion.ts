/**
 * Lightweight app version and "Was ist neu?" seen-state helpers.
 *
 * Kept separate from `releases.ts` so `App.tsx` can check whether to open the
 * one-time release notice without pulling the full `RELEASES` changelog array
 * into the initial entry bundle.
 */

export const CURRENT_APP_VERSION = '2.0.0';

const WHATS_NEW_STORAGE_PREFIX = 'smile_whatsnew_seen';

/** Storage key that remembers "this user has seen this release". */
export function whatsNewStorageKey(
  username: string,
  version: string = CURRENT_APP_VERSION,
): string {
  return `${WHATS_NEW_STORAGE_PREFIX}_${username.trim().toLowerCase()}_${version}`;
}

/**
 * Has this user already dismissed the notice for the current release?
 *
 * Missing/unknown users and unavailable storage report "seen": the notice is a
 * courtesy, and a storage exception must never block the app.
 */
export function hasSeenLatestRelease(username?: string | null): boolean {
  if (!username || username.trim() === '') return true;
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(whatsNewStorageKey(username)) === 'true';
  } catch {
    return true;
  }
}

/**
 * Remember that the notice was shown. Called as soon as it opens, so a reload
 * while it is visible does not show it again: "once, then gone".
 */
export function markLatestReleaseSeen(username?: string | null): void {
  if (!username || username.trim() === '') return;
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(whatsNewStorageKey(username), 'true');
  } catch {
    // Private mode / disabled site data: the notice was shown, which is enough.
  }
}
