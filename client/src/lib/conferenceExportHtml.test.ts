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

  it('hides the Konferenz-Beschluss column under before filter', () => {
    const html = buildConferenceExportHtml({
      classes: [klass({ pupils: [pupil({ confirmedRank: 'Meister' })] })],
      filterLabel: 'Vorkonferenz-Übersicht (Voten)',
      generatedAt: '12.10.2026, 18:00 Uhr',
      exportFilter: 'before',
    });

    expect(html).not.toContain('<th>Konferenz-Beschluss</th>');
    expect(html).toContain('<th>Vorschlag</th>');
    expect(html).toContain('<th>Voten je Kategorie (Lehrkräfte)</th>');
    expect(html).not.toContain('✓ Meister');
  });

  it('renders confirmed-only columns and empty-state notice under after filter', () => {
    const emptyConfirmedHtml = buildConferenceExportHtml({
      classes: [klass({ pupils: [], totalPupils: 3, confirmedCount: 0, openDecisionCount: 3 })],
      filterLabel: 'Konferenz-Abschlussprotokoll',
      generatedAt: '19.06.2026, 14:30 Uhr',
      exportFilter: 'after',
    });

    expect(emptyConfirmedHtml).toContain(
      'Noch keine bestätigten Konferenz-Beschlüsse für diese Klasse vorhanden.',
    );
    expect(emptyConfirmedHtml).toContain('Klassenstatistik (0 bestätigte Beschlüsse · 3 offen)');
    expect(emptyConfirmedHtml).not.toContain('<th>Vorschlag</th>');
    expect(emptyConfirmedHtml).not.toContain('<th>Voten je Kategorie (Lehrkräfte)</th>');
    expect(emptyConfirmedHtml).toContain('<th>Konferenz-Beschluss</th>');
  });

  it('renders live round metadata formatted in de-AT without hardcoded 2026/27 dates', () => {
    const html = buildConferenceExportHtml({
      classes: [klass()],
      filterLabel: 'Konferenz-Abschlussprotokoll',
      generatedAt: '19.06.2026, 14:30 Uhr',
      exportFilter: 'after',
      roundName: '2. Semester 2025/26',
      submissionDeadline: '2026-06-15T12:00:00.000Z',
      officialConferenceDate: '2026-06-19T12:00:00.000Z',
    });

    expect(html).toContain('2. Semester 2025/26');
    expect(html).toContain('15.06.2026');
    expect(html).toContain('19.06.2026');
    expect(html).not.toContain('2026/27');
    expect(html).not.toContain('30.10.2026');
    expect(html).not.toContain('03.11.2026');
  });

  it('uses natural multi-page print pagination CSS instead of 275mm fixed height', () => {
    const html = buildConferenceExportHtml({
      classes: [klass()],
      filterLabel: 'Konferenzprotokoll & Votenübersicht',
      generatedAt: '19.06.2026, 14:30 Uhr',
    });

    expect(html).not.toContain('275mm');
    expect(html).toContain('thead { display: table-header-group; }');
    expect(html).toContain('tr { page-break-inside: avoid; break-inside: avoid; }');
    expect(html).toContain('Klassenvorstand: ____________________');
    expect(html).toContain('Konferenzleitung: ____________________');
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

  it('computes rank totals strictly from suggestedRank under before filter', () => {
    const result = buildConferenceExportClass(
      {
        classInfo: { id: 40, name: '4A', headTeacher1: 'HUB' },
        totalClassTeachers: 6,
        summary: [
          summaryPupil({
            id: 1,
            fullName: 'Lena Gruber',
            isConfirmed: true,
            suggestedRank: 'Geselle',
            finalRank: 'Meister',
          }),
          summaryPupil({
            id: 2,
            fullName: 'Lukas Hofer',
            isConfirmed: false,
            suggestedRank: 'Lehrling',
            finalRank: null,
          }),
        ],
      },
      'before',
    );

    expect(result).toMatchObject({
      totalPupils: 2,
      confirmedCount: 1,
      openDecisionCount: 1,
      lehrlingCount: 1,
      geselleCount: 1,
      meisterCount: 0,
      pctLehrling: 50,
      pctGeselle: 50,
      pctMeister: 0,
    });
    expect(result.pupils).toHaveLength(2);
  });

  it('filters to confirmed pupils and counts strictly from finalRank under after filter', () => {
    const result = buildConferenceExportClass(
      {
        classInfo: { id: 41, name: '4A', headTeacher1: 'HUB' },
        totalClassTeachers: 6,
        summary: [
          summaryPupil({
            id: 1,
            fullName: 'Unconfirmed Pupil',
            isConfirmed: false,
            suggestedRank: 'Lehrling',
            finalRank: null,
          }),
          summaryPupil({
            id: 2,
            fullName: 'Lena Gruber',
            isConfirmed: true,
            suggestedRank: 'Geselle',
            finalRank: 'Meister',
          }),
          summaryPupil({
            id: 3,
            fullName: 'Tobias Mayer',
            isConfirmed: true,
            suggestedRank: 'Lehrling',
            finalRank: 'Geselle',
          }),
        ],
      },
      'after',
    );

    expect(result).toMatchObject({
      totalPupils: 3,
      confirmedCount: 2,
      openDecisionCount: 1,
      lehrlingCount: 0,
      geselleCount: 1,
      meisterCount: 1,
      pctLehrling: 0,
      pctGeselle: 50,
      pctMeister: 50,
    });
    expect(result.pupils.map((p) => ({ index: p.index, name: p.name }))).toEqual([
      { index: 1, name: 'Lena Gruber' },
      { index: 2, name: 'Tobias Mayer' },
    ]);
  });

  it('returns zero counts and empty pupils under after filter when no decisions are confirmed', () => {
    const result = buildConferenceExportClass(
      {
        classInfo: { id: 42, name: '4B', headTeacher1: 'HUB' },
        totalClassTeachers: 4,
        summary: [
          summaryPupil({
            id: 1,
            fullName: 'Open Pupil',
            isConfirmed: false,
            suggestedRank: 'Meister',
            finalRank: null,
          }),
        ],
      },
      'after',
    );

    expect(result).toMatchObject({
      totalPupils: 1,
      confirmedCount: 0,
      openDecisionCount: 1,
      lehrlingCount: 0,
      geselleCount: 0,
      meisterCount: 0,
      pctLehrling: 0,
      pctGeselle: 0,
      pctMeister: 0,
      pupils: [],
    });
  });
});
