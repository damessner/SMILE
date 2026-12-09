export type AppTab = 'schulalltag' | 'webuntis' | 'statistics' | 'bewertung';

/**
 * Modules teachers must not see/use for now ("vorerst"): hidden from every nav
 * and not reachable via ?tab= either. Delete an entry to re-enable the module.
 */
export const HIDDEN_TABS: readonly AppTab[] = ['bewertung', 'webuntis'];

/** Test seam: override visibility, e.g. to exercise a hidden module in App tests. */
let tabVisibilityOverride: ((tab: AppTab) => boolean) | null = null;
export function setTabVisibilityOverrideForTests(
  override: ((tab: AppTab) => boolean) | null,
): void {
  tabVisibilityOverride = override;
}

export function isTabVisible(tab: AppTab): boolean {
  if (tabVisibilityOverride) return tabVisibilityOverride(tab);
  return !HIDDEN_TABS.includes(tab);
}

/** The pupil whose card drawer is open. */
export interface CardDrawerTarget {
  pupilId: number;
  name: string;
}
