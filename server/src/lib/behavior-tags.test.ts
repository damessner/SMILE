import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
}));

vi.mock('../db/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db/index.js')>();
  return {
    ...actual,
    db: {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => (state.row ? [state.row] : []),
          }),
        }),
      }),
    },
  };
});

import { combineTagAndNote, validateBehaviorTag } from './behavior-tags.js';

describe('combineTagAndNote', () => {
  it('combines tag label and custom note with a colon separator', () => {
    expect(combineTagAndNote('Vorbildliches Engagement', 'Hat Mitschülern geholfen')).toBe(
      'Vorbildliches Engagement: Hat Mitschülern geholfen',
    );
  });

  it('returns only tag label when note is empty or omitted', () => {
    expect(combineTagAndNote('Hausübung nicht gemacht', '')).toBe('Hausübung nicht gemacht');
    expect(combineTagAndNote('Hausübung nicht gemacht', null)).toBe('Hausübung nicht gemacht');
    expect(combineTagAndNote('Hausübung nicht gemacht', undefined)).toBe('Hausübung nicht gemacht');
  });

  it('returns only note when tag label is omitted', () => {
    expect(combineTagAndNote(null, 'Eigene Notiz')).toBe('Eigene Notiz');
    expect(combineTagAndNote(undefined, '  Eigene Notiz  ')).toBe('Eigene Notiz');
  });

  it('returns null when neither tag nor note is provided', () => {
    expect(combineTagAndNote(null, null)).toBeNull();
    expect(combineTagAndNote('', '   ')).toBeNull();
  });
});

describe('validateBehaviorTag', () => {
  beforeEach(() => {
    state.row = null;
  });

  it('returns the tag when it exists, is active, and matches targetType', async () => {
    state.row = {
      id: '11111111-1111-4111-8111-111111111111',
      targetType: 'green',
      label: 'Vorbildliches Engagement',
      isActive: true,
      sortOrder: 10,
    };
    const res = await validateBehaviorTag('11111111-1111-4111-8111-111111111111', 'green');
    expect(res).toEqual({ ok: true, tag: state.row });
  });

  it('returns German error for invalid UUID', async () => {
    const res = await validateBehaviorTag('not-a-uuid', 'green');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain('Ungültige');
    }
  });

  it('returns German error when tag does not exist', async () => {
    const res = await validateBehaviorTag('11111111-1111-4111-8111-111111111111', 'green');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain('nicht gefunden');
    }
  });

  it('returns German error when tag is archived (inactive)', async () => {
    state.row = {
      id: '22222222-2222-4222-8222-222222222222',
      targetType: 'yellow',
      label: 'Archivierter Tag',
      isActive: false,
      sortOrder: 10,
    };
    const res = await validateBehaviorTag('22222222-2222-4222-8222-222222222222', 'yellow');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain('archiviert');
    }
  });

  it('returns German error when tag targetType does not match action type', async () => {
    state.row = {
      id: '33333333-3333-4333-8333-333333333333',
      targetType: 'green',
      label: 'Vorbildliches Engagement',
      isActive: true,
      sortOrder: 10,
    };
    const res = await validateBehaviorTag('33333333-3333-4333-8333-333333333333', 'red');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain('passt nicht');
    }
  });
});
