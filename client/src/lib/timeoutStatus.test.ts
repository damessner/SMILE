import { describe, expect, it } from 'vitest';
import { getTimeoutStatusPresentation } from './timeoutStatus';

describe('getTimeoutStatusPresentation', () => {
  it('maps active to Aktiv with warning tone and hides resolution details', () => {
    const p = getTimeoutStatusPresentation('active');
    expect(p.status).toBe('active');
    expect(p.label).toBe('Aktiv');
    expect(p.tone).toBe('warning');
    expect(p.showResolution).toBe(false);
    expect(p.actorPrefix).toBeNull();
  });

  it('maps resolved to Erledigt with positive tone and shows resolution details', () => {
    const p = getTimeoutStatusPresentation('resolved');
    expect(p.status).toBe('resolved');
    expect(p.label).toBe('Erledigt');
    expect(p.tone).toBe('positive');
    expect(p.showResolution).toBe(true);
    expect(p.actorPrefix).toBe('Erledigt von');
  });

  it('maps no_show to Nicht erschienen with critical tone and shows resolution details', () => {
    const p = getTimeoutStatusPresentation('no_show');
    expect(p.status).toBe('no_show');
    expect(p.label).toBe('Nicht erschienen');
    expect(p.tone).toBe('critical');
    expect(p.showResolution).toBe(true);
    expect(p.actorPrefix).toBe('Erfasst von');
  });

  it('falls back safely to active for unknown or missing statuses', () => {
    expect(getTimeoutStatusPresentation(undefined).status).toBe('active');
    expect(getTimeoutStatusPresentation(null).status).toBe('active');
    expect(getTimeoutStatusPresentation('unexpected').status).toBe('active');
  });
});
