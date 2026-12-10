import { describe, expect, it } from 'vitest';
import { resolveGridLockState } from './lockState';

const GERMAN = [{ code: 'D' }];

describe('resolveGridLockState', () => {
  it('returns unlocked state when all write preconditions pass', () => {
    const state = resolveGridLockState({
      canWrite: true,
      mySubjects: GERMAN,
      isLockedByConference: false,
      isPastDeadline: false,
      submissionDeadline: '2099-01-01T00:00:00.000Z',
      isSubmitted: false,
    });

    expect(state).toEqual({
      writeBlocked: false,
      reason: null,
      tone: null,
      bannerMessage: null,
      showInlineBanner: false,
    });
  });

  it('prioritizes conference lock and defers banner rendering to AppBanners', () => {
    const state = resolveGridLockState({
      canWrite: false,
      mySubjects: [],
      isLockedByConference: true,
      isPastDeadline: true,
      submissionDeadline: null,
      isSubmitted: true,
    });

    expect(state.writeBlocked).toBe(true);
    expect(state.reason).toBe('conference');
    expect(state.tone).toBe('danger');
    expect(state.showInlineBanner).toBe(false);
  });

  it('reports no_subject with inline banner when mySubjects is empty', () => {
    const state = resolveGridLockState({
      canWrite: false,
      mySubjects: [],
      isLockedByConference: false,
      isPastDeadline: false,
      submissionDeadline: '2099-01-01T00:00:00.000Z',
      isSubmitted: false,
    });

    expect(state.writeBlocked).toBe(true);
    expect(state.reason).toBe('no_subject');
    expect(state.showInlineBanner).toBe(true);
    expect(state.bannerMessage).toMatch(/kein Bewertungsfach zugewiesen/i);
  });

  it('reports read_only with inline banner when canWrite is false despite assigned subjects', () => {
    const state = resolveGridLockState({
      canWrite: false,
      mySubjects: GERMAN,
      isLockedByConference: false,
      isPastDeadline: false,
      submissionDeadline: '2099-01-01T00:00:00.000Z',
      isSubmitted: false,
    });

    expect(state.writeBlocked).toBe(true);
    expect(state.reason).toBe('read_only');
    expect(state.showInlineBanner).toBe(true);
    expect(state.bannerMessage).toMatch(/Schreibgeschützte Ansicht/i);
  });

  it('reports deadline with formatted de-AT timestamp when submissionDeadline elapsed', () => {
    const state = resolveGridLockState({
      canWrite: true,
      mySubjects: GERMAN,
      isLockedByConference: false,
      isPastDeadline: true,
      submissionDeadline: '2026-10-30T21:59:59.000Z',
      isSubmitted: false,
    });

    expect(state.writeBlocked).toBe(true);
    expect(state.reason).toBe('deadline');
    expect(state.tone).toBe('danger');
    expect(state.showInlineBanner).toBe(true);
    expect(state.bannerMessage).toMatch(/Abgabefrist abgelaufen/i);
    expect(state.bannerMessage).toMatch(/30\.10\.2026/);
  });

  it('reports missing deadline fallback when submissionDeadline is null', () => {
    const state = resolveGridLockState({
      canWrite: true,
      mySubjects: GERMAN,
      isLockedByConference: false,
      isPastDeadline: true,
      submissionDeadline: null,
      isSubmitted: false,
    });

    expect(state.writeBlocked).toBe(true);
    expect(state.reason).toBe('deadline');
    expect(state.showInlineBanner).toBe(true);
    expect(state.bannerMessage).toMatch(/Keine aktive Abgabefrist hinterlegt/i);
  });

  it('reports submitted with inline amber banner and reopen hint', () => {
    const state = resolveGridLockState({
      canWrite: true,
      mySubjects: GERMAN,
      isLockedByConference: false,
      isPastDeadline: false,
      submissionDeadline: '2099-01-01T00:00:00.000Z',
      isSubmitted: true,
    });

    expect(state.writeBlocked).toBe(true);
    expect(state.reason).toBe('submitted');
    expect(state.tone).toBe('warning');
    expect(state.showInlineBanner).toBe(true);
    expect(state.bannerMessage).toMatch(/Bewertung eingereicht.*Wieder öffnen/i);
  });
});
