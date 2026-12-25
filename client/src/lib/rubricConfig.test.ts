import { beforeEach, describe, expect, it } from 'vitest';

import {
  resetActiveRubricConfig,
  setActiveRubricConfig,
  activeRankThresholds,
} from './rubricConfig';

describe('active rubric config', () => {
  beforeEach(() => {
    resetActiveRubricConfig();
  });

  it('falls back to the shipped thresholds and 18 items before any response', () => {
    // The very first render, and every test that renders without a roster
    // payload, still has to produce the same numbers as before this wiring.
    expect(activeRankThresholds()).toEqual({ meister: 14, geselle: 8 });
  });

  it('adopts the thresholds the server delivered', () => {
    setActiveRubricConfig({ meister: 20, geselle: 12, itemCount: 24, aggregation: 'total' });

    expect(activeRankThresholds()).toEqual({ meister: 20, geselle: 12 });
  });

  it('ignores a payload missing a threshold rather than scoring against undefined', () => {
    // A deployment that answers with a partial config must not turn every
    // comparison into `positiveCount >= undefined`, which is always false and
    // would silently demote the whole class to Lehrling.
    setActiveRubricConfig({ meister: 20, itemCount: 24 });

    expect(activeRankThresholds()).toEqual({ meister: 14, geselle: 8 });
  });

  it('ignores a threshold that cannot order the ranks', () => {
    // The server validates meister > geselle (server/src/config.ts:350-357).
    // A response that violates it is unusable, so the last good config stands.
    setActiveRubricConfig({ meister: 8, geselle: 14, itemCount: 18, aggregation: 'total' });

    expect(activeRankThresholds()).toEqual({ meister: 14, geselle: 8 });
  });

  it('keeps the previous config when a later response carries none', () => {
    setActiveRubricConfig({ meister: 20, geselle: 12, itemCount: 24, aggregation: 'total' });
    setActiveRubricConfig(null);

    expect(activeRankThresholds()).toEqual({ meister: 20, geselle: 12 });
  });

  it('accepts a lowered configuration as readily as a raised one', () => {
    // Both directions are real deployments: a school may soften the bar as
    // easily as raise it, and only one of the two directions regresses.
    setActiveRubricConfig({ meister: 10, geselle: 5, itemCount: 18, aggregation: 'normalized' });

    expect(activeRankThresholds()).toEqual({ meister: 10, geselle: 5 });
  });

  it('tolerates a fully empty payload', () => {
    setActiveRubricConfig({});

    expect(activeRankThresholds()).toEqual({ meister: 14, geselle: 8 });
  });
});
