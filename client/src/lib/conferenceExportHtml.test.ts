import { describe, expect, it } from 'vitest';
import {
  buildConferenceExportClass,
  buildConferenceExportClasses,
  buildConferenceExportHtml,
  escapeHtml,
  formatParticipation,
  type ConferenceExportClass,
  type ConferenceExportPupil,
} from './conferenceExportHtml';
import type { ConferencePupilSummary } from '../types';

function pupil(overrides: Partial<ConferenceExportPupil> = {}): ConferenceExportPupil {
  return {
    index: 1,
    name: 'Anna Muster',
    participation: '3/7 (43 %)',
    lehrlingVotes: 1,
    geselleVotes: 0,
    meisterVotes: 1,
    pctLehrling: 33,
    pctGeselle: 0,
    pctMeister: 67,
    suggestedRank: 'Meister',
    hasRedCardDemotion: false,
    confirmedRank: null,
    redCards: 0,
    yellowCards: 0,
    note: '—',
    ...overrides,
  };
}

function klass(overrides: Partial<ConferenceExportClass> = {}): ConferenceExportClass {
  return {
    className: '1A',
    kvInfo: 'MUE & SCH',
    totalPupils: 1,
    totalClassTeachers: 2,
    confirmedCount: 0,
    openDecisionCount: 1,
    lehrlingCount: 0,
    geselleCount: 0,
    meisterCount: 1,
    pctLehrling: 0,
    pctGeselle: 0,
    pctMeister: 100,
    pupils: [pupil()],
    ...overrides,
  };
}

describe('escapeHtml', () => {
  it('escapes the five HTML control characters', () => {
    expect(escapeHtml(`<>&"'`)).toBe('&lt;&gt;&amp;&quot;&#39;');
  });

  it('renders nullish values as empty strings', () => {
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
  });
});

describe('formatParticipation', () => {
  it('renders submitted over eligible teachers with the rounded percentage', () => {
    expect(formatParticipation(3, 7)).toBe('3/7 (43 %)');
    expect(formatParticipation(2, 3)).toBe('2/3 (67 %)');
  });

  it('renders zero submitted votes', () => {
    expect(formatParticipation(0, 7)).toBe('0/7 (0 %)');
  });

  it('renders a dash when no teachers are eligible', () => {
    expect(formatParticipation(0, 0)).toBe('—');
  });
});

describe('buildConferenceExportHtml', () => {
  it('escapes pupil names and notes instead of emitting raw markup', () => {
    const html = buildConferenceExportHtml({
      classes: [
        klass({
          pupils: [pupil({ name: '<script>alert(1)</script>', note: 'a & b <i>' })],
        }),
      ],
      filterLabel: 'Konferenzprotokoll & Votenübersicht',
      generatedAt: '12.10.2026, 18:00 Uhr',
    });

    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('a &amp; b &lt;i&gt;');
  });

  it('renders one page per class with print page breaks', () => {
    const html = buildConferenceExportHtml({
      classes: [klass(), klass({ className: '1B' })],
      filterLabel: 'Konferenzprotokoll & Votenübersicht',
      generatedAt: '12.10.2026, 18:00 Uhr',
    });

    expect(html.match(/class="page"/g)).toHaveLength(2);
    expect(html).toContain('page-break-after: always');
    expect(html).toContain('Klasse 1A');
    expect(html).toContain('Klasse 1B');
    expect(html).toContain('@page { size: A4 portrait; margin: 6mm 8mm; }');
  });

  it('renders vote percentages, ranks and the demotion marker', () => {
    const html = buildConferenceExportHtml({
      classes: [
        klass({
          pupils: [
            pupil({ hasRedCardDemotion: true, confirmedRank: 'Geselle', suggestedRank: 'Meister' }),
          ],
        }),
      ],
      filterLabel: 'Vorkonferenz-Übersicht (Voten)',
      generatedAt: '12.10.2026, 18:00 Uhr',
    });

    expect(html).toContain('1 L (33%)');
    expect(html).toContain('1 M (67%)');
    expect(html).toContain('(Rangabzug Karten)');
    expect(html).toContain('✓ Geselle');
  });

  it('renders the participation column instead of the subject raster', () => {
    const html = buildConferenceExportHtml({
      classes: [klass()],
      filterLabel: 'Konferenzprotokoll & Votenübersicht',
      generatedAt: '12.10.2026, 18:00 Uhr',
    });

    expect(html).toContain('<th>Beteiligung</th>');
    expect(html).toContain('3/7 (43 %)');
    expect(html).not.toContain('Raster');
  });

  it('falls back to the empty-class notice when a class has no pupils', () => {
    const html = buildConferenceExportHtml({
      classes: [klass({ pupils: [], totalPupils: 0, openDecisionCount: 0 })],
      filterLabel: 'Konferenzprotokoll & Votenübersicht',
      generatedAt: '12.10.2026, 18:00 Uhr',
    });

    expect(html).toContain('Keine Schüler*innen in dieser Klasse eingetragen.');
  });
});

function summaryPupil(overrides: Partial<ConferencePupilSummary> = {}): ConferencePupilSummary {
  return {
    id: 1,
    fullName: 'Anna Muster',
    subjectEvidence: [],
    finalRank: null,
    suggestedRank: 'Geselle',
    hasRedCardDemotion: false,
    isConfirmed: false,
    confirmedAt: null,
    overrideReason: null,
    evaluationsCount: 2,
    teacherVotes: [],
    voteStats: {
      Lehrling: 1,
      Geselle: 2,
      Meister: 1,
      pctLehrling: 20,
      pctGeselle: 50,
      pctMeister: 30,
    },
    cards: { green: [], yellow: [], red: [] },
    ...overrides,
  };
}

describe('buildConferenceExportClass', () => {
  it('computes class totals, rank percentages, kvInfo, and pupil metrics from loaded summaries', () => {
    const result = buildConferenceExportClass({
      classInfo: { id: 10, name: '2A', headTeacher1: 'MUE', headTeacher2: 'SCH' },
      totalClassTeachers: 5,
      summary: [
        summaryPupil({
          id: 101,
          fullName: 'Anna Muster',
          isConfirmed: true,
          finalRank: 'Meister',
          suggestedRank: 'Geselle',
          overrideReason: 'Konferenzbeschluss',
          participation: { submittedTeachers: 4, eligibleTeachers: 5, teachersMissing: 1 },
          cards: {
            green: [],
            yellow: [
              { id: 'y1', teacherShort: 'MUE', teacherName: 'Müller', createdAt: '2026-10-01' },
            ],
            red: [],
          },
        }),
        summaryPupil({
          id: 102,
          fullName: 'Ben Beispiel',
          isConfirmed: false,
          finalRank: null,
          suggestedRank: 'Lehrling',
          hasRedCardDemotion: true,
          participation: undefined,
          teacherVotes: [
            {
              teacherId: 1,
              teacherShort: 'MUE',
              teacherName: 'Müller',
              subjectCode: 'D',
              isSubmitted: true,
              positiveCount: 4,
              totalRated: 18,
              comment: 'Braucht Unterstützung',
            },
            {
              teacherId: 1,
              teacherShort: 'MUE',
              teacherName: 'Müller',
              subjectCode: 'M',
              isSubmitted: true,
              positiveCount: 5,
              totalRated: 18,
              comment: 'Zweiter Kommentar',
            },
            {
              teacherId: 2,
              teacherShort: 'SCH',
              teacherName: 'Schmidt',
              subjectCode: 'E',
              isSubmitted: false,
              positiveCount: 0,
              totalRated: 0,
            },
          ],
          cards: {
            green: [],
            yellow: [],
            red: [
              { id: 'r1', teacherShort: 'SCH', teacherName: 'Schmidt', createdAt: '2026-10-02' },
              { id: 'r2', teacherShort: 'MUE', teacherName: 'Müller', createdAt: '2026-10-03' },
            ],
          },
        }),
      ],
    });

    expect(result).toMatchObject({
      classId: 10,
      className: '2A',
      kvInfo: 'MUE & SCH',
      totalPupils: 2,
      totalClassTeachers: 5,
      confirmedCount: 1,
      openDecisionCount: 1,
      lehrlingCount: 1,
      geselleCount: 0,
      meisterCount: 1,
      pctLehrling: 50,
      pctGeselle: 0,
      pctMeister: 50,
    });

    expect(result.pupils[0]).toMatchObject({
      id: 101,
      index: 1,
      name: 'Anna Muster',
      participation: '4/5 (80 %)',
      pctLehrling: 20,
      pctGeselle: 50,
      pctMeister: 30,
      suggestedRank: 'Geselle',
      confirmedRank: 'Meister',
      redCards: 0,
      yellowCards: 1,
      note: 'Konferenzbeschluss',
    });

    expect(result.pupils[1]).toMatchObject({
      id: 102,
      index: 2,
      name: 'Ben Beispiel',
      // Distinct submitted teachers fallback: teacher 1 submitted twice, teacher 2 did not submit.
      participation: '1/5 (20 %)',
      suggestedRank: 'Lehrling',
      hasRedCardDemotion: true,
      confirmedRank: null,
      redCards: 2,
      yellowCards: 0,
      note: 'Braucht Unterstützung',
    });
  });

  it('handles missing cards, missing head teachers, and computes vote percentage fallbacks', () => {
    const [result] = buildConferenceExportClasses([
      {
        classInfo: { id: 20, name: '3B', headTeacher1: null, headTeacher2: null },
        totalClassTeachers: 0,
        summary: [
          summaryPupil({
            id: 201,
            fullName: 'Clara OhneKarten',
            cards: undefined,
            voteStats: { Lehrling: 1, Geselle: 2, Meister: 0 },
          }),
          summaryPupil({
            id: 202,
            fullName: 'David OhneVoten',
            cards: { green: [] },
            voteStats: { Lehrling: 0, Geselle: 0, Meister: 0 },
            suggestedRank: null,
          }),
        ],
      },
    ]);

    expect(result.kvInfo).toBe('Klassenvorstand');
    expect(result.pupils[0]).toMatchObject({
      participation: '—',
      pctLehrling: 33,
      pctGeselle: 67,
      pctMeister: 0,
      redCards: 0,
      yellowCards: 0,
      note: '—',
    });
    expect(result.pupils[1]).toMatchObject({
      pctLehrling: 0,
      pctGeselle: 0,
      pctMeister: 0,
      redCards: 0,
      yellowCards: 0,
      suggestedRank: null,
    });
  });

  it('returns zero percentages for an empty class', () => {
    const result = buildConferenceExportClass({
      classInfo: { id: 30, name: '4A', headTeacher1: 'WEB' },
      totalClassTeachers: 4,
      summary: [],
    });

    expect(result).toMatchObject({
      kvInfo: 'WEB',
      totalPupils: 0,
      confirmedCount: 0,
      openDecisionCount: 0,
      pctLehrling: 0,
      pctGeselle: 0,
      pctMeister: 0,
      pupils: [],
    });
  });
});
