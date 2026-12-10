import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LEGACY_ONBOARDING_SEEN_KEY,
  hasSeenOnboardingTour,
  markOnboardingTourSeen,
  onboardingTourStorageKey,
} from './onboarding';

describe('onboarding storage helpers', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('normalizes usernames when building the storage key', () => {
    expect(onboardingTourStorageKey('  Lehrer.A  ')).toBe('smile_tour_seen_lehrer.a');
  });

  it('tracks seen state per username and writes the legacy key', () => {
    expect(hasSeenOnboardingTour('Lehrer')).toBe(false);

    markOnboardingTourSeen('Lehrer');

    expect(hasSeenOnboardingTour('Lehrer')).toBe(true);
    expect(hasSeenOnboardingTour('lehrer')).toBe(true);
    expect(hasSeenOnboardingTour('anderer')).toBe(false);
    expect(window.localStorage.getItem(LEGACY_ONBOARDING_SEEN_KEY)).toBe('true');
  });

  it('treats missing or empty usernames as already seen', () => {
    expect(hasSeenOnboardingTour(undefined)).toBe(true);
    expect(hasSeenOnboardingTour(null)).toBe(true);
    expect(hasSeenOnboardingTour('   ')).toBe(true);
  });

  it('swallows Web Storage exceptions on read and write', () => {
    vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => {
      throw new DOMException('SecurityError', 'SecurityError');
    });
    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError', 'QuotaExceededError');
    });

    expect(hasSeenOnboardingTour('lehrer')).toBe(true);
    expect(() => markOnboardingTourSeen('lehrer')).not.toThrow();
  });
});
