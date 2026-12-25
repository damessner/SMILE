import { describe, expect, it } from 'vitest';
import { getRankVisuals } from './conferenceEvidence';
import type { AssessmentRank } from './pupilItems';

/**
 * One ladder of badge/bar classes for the three ranks and the undecided state.
 *
 * The same triple used to be written out by hand in BeobachtungsGrid and twice
 * more in ConferenceVotingModal, so a subject that changed rank colour in one
 * screen kept the old colour in the others.
 */
describe('getRankVisuals', () => {
  it('gives Meister its gold badge and bar', () => {
    const visuals = getRankVisuals('Meister');
    expect(visuals.badgeBg).toBe('bg-amber-400/20 text-amber-300 border-amber-400/40');
    expect(visuals.barColor).toBe('bg-amber-400');
    expect(visuals.textColor).toBe('text-amber-300');
    expect(visuals.label).toBe('Meister');
  });

  it('gives Geselle its blue badge and bar', () => {
    const visuals = getRankVisuals('Geselle');
    expect(visuals.badgeBg).toBe('bg-blue-500/20 text-blue-300 border-blue-500/40');
    expect(visuals.barColor).toBe('bg-blue-500');
    expect(visuals.textColor).toBe('text-blue-300');
    expect(visuals.label).toBe('Geselle');
  });

  it('gives Lehrling its rose badge and bar', () => {
    const visuals = getRankVisuals('Lehrling');
    expect(visuals.badgeBg).toBe('bg-rose-500/20 text-rose-300 border-rose-500/40');
    expect(visuals.barColor).toBe('bg-rose-500');
    expect(visuals.textColor).toBe('text-rose-300');
    expect(visuals.label).toBe('Lehrling');
  });

  it('stays neutral for an undecided pupil so a pending subject never borrows the lowest rank red', () => {
    const visuals = getRankVisuals(null);
    expect(visuals.badgeBg).toBe('bg-surface-2/50 text-on-surface-muted border-hairline-strong');
    expect(visuals.barColor).toBe('bg-surface-highest');
    expect(visuals.textColor).toBe('text-on-surface-muted');
    expect(visuals.label).toBe('Offen');
    expect(visuals.neutral).toBe(true);
  });

  it('treats undefined rank identically to null with neutral Offen visuals', () => {
    const visuals = getRankVisuals(undefined);
    expect(visuals.badgeBg).toBe('bg-surface-2/50 text-on-surface-muted border-hairline-strong');
    expect(visuals.barColor).toBe('bg-surface-highest');
    expect(visuals.label).toBe('Offen');
    expect(visuals.neutral).toBe(true);
  });

  it('marks every decided rank as not neutral', () => {
    const ranks: AssessmentRank[] = ['Meister', 'Geselle', 'Lehrling'];
    for (const rank of ranks) {
      expect(getRankVisuals(rank).neutral).toBe(false);
    }
  });
});

describe('getRankVisuals non-color shortLabel monograms', () => {
  it('returns distinct shortLabel values for every rank and pending state', () => {
    expect(getRankVisuals('Meister').shortLabel).toBe('M');
    expect(getRankVisuals('Geselle').shortLabel).toBe('G');
    expect(getRankVisuals('Lehrling').shortLabel).toBe('L');
    expect(getRankVisuals(null).shortLabel).toBe('–');
    expect(getRankVisuals(undefined).shortLabel).toBe('–');
  });
});
