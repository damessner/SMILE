import { describe, expect, it } from 'vitest';
import type { PupilBehaviorProfile } from '../types';
import {
  buildPupilProfileCsv,
  buildPupilProfileCsvFilename,
  describePupilHistoryFilter,
  hasActivePupilHistoryFilter,
  sanitizeFilenameSegment,
  type PupilProfileFilterState,
} from './pupilProfileExport';

const EMPTY_FILTER: PupilProfileFilterState = {
  types: [],
  startDate: '',
  endDate: '',
  tagId: '',
  query: '',
};

const SAMPLE_PROFILE: PupilBehaviorProfile = {
  pupil: {
    id: 12,
    fullName: 'Anna Hofer-Müller',
    classId: 3,
    className: '3a',
    currentRank: 'Geselle',
  },
  stages: [
    {
      level: -1,
      title: 'Ermahnung / Verwarnung (§ 49 SchUG)',
      type: 'red',
      description: 'Mündliche Ermahnung.',
      thresholdLabel: '3 Gelbe Karten',
      defaultGrade: 'Zufriedenstellend',
    },
  ],
  calculation: {
    currentStage: -1,
    positiveStage: 1,
    consequenceStage: -1,
    stageInfo: {
      level: -1,
      title: 'Ermahnung / Verwarnung (§ 49 SchUG)',
      type: 'red',
      description: 'Mündliche Ermahnung.',
      thresholdLabel: '3 Gelbe Karten',
      defaultGrade: 'Zufriedenstellend',
    },
    behaviorGrade: 'Zufriedenstellend',
    stats: {
      greenCount: 1,
      yellowCount: 1,
      redCount: 0,
      timeoutCount: 1,
    },
  },
  cards: [
    {
      id: 'c-1',
      card_type: 'yellow',
      note: '=HYPERLINK("https://evil.test","klick")',
      tag_id: 't-1',
      tag_label: 'Störung',
      created_at: '2026-12-10T09:15:00.000Z',
      teacher_short: 'M.K.',
    },
    {
      id: 'c-2',
      card_type: 'green',
      note: 'Großartige Unterstützung bei der Gruppenarbeit',
      tag_id: 't-2',
      tag_label: 'Hilfsbereitschaft',
      created_at: '2026-10-14T08:00:00.000Z',
      teacher_short: 'L.B.',
    },
  ],
  timeouts: [
    {
      id: 'to-1',
      sent_at: '2026-12-02T10:30:00.000Z',
      task_assignment: '+SUM(A1:A5) Übungsblatt',
      kind: 'timeout',
      status: 'resolved',
      resolved_at: '2026-12-02T11:15:00.000Z',
      resolution_note: 'Sauber gelöst',
      tag_id: 't-1',
      tag_label: 'Störung',
      sent_by_short: 'S.W.',
      resolved_by_short: 'M.K.',
    },
    {
      id: 'cd-1',
      sent_at: '2026-11-18T11:00:00.000Z',
      task_assignment: 'Kurze Beruhigungsphase',
      kind: 'cooldown',
      status: 'resolved',
      resolved_at: '2026-11-18T11:15:00.000Z',
      resolution_note: null,
      sent_by_short: 'K.H.',
      resolved_by_short: null,
    },
  ],
  actions: [
    {
      id: 'act-1',
      pupil_id: 12,
      stage_level: -1,
      stage_title: 'Elterngespräch',
      status: 'completed',
      action_date: '2026-12-04T14:00:00.000Z',
      teacher_id: 1,
      teacher_short: 'M.K.',
      notes: '@mention Vereinbarung getroffen',
      created_at: '2026-12-04T14:00:00.000Z',
    },
  ],
};

describe('pupilProfileExport', () => {
  it('sanitizes German umlauts and special characters for filenames', () => {
    expect(sanitizeFilenameSegment('Anna Hofer-Müller')).toBe('anna_hofer_mueller');
    expect(sanitizeFilenameSegment('Groß Österreicher')).toBe('gross_oesterreicher');
    expect(sanitizeFilenameSegment('   ')).toBe('unbekannt');
  });

  it('builds descriptive CSV filenames for full range, single-sided range, and default export date', () => {
    const fixedDate = new Date(2026, 11, 17, 10, 0, 0);

    expect(
      buildPupilProfileCsvFilename(
        SAMPLE_PROFILE.pupil,
        { startDate: '2026-10-01', endDate: '2026-12-12' },
        fixedDate,
      ),
    ).toBe('verhaltensprofil_anna_hofer_mueller_3a_2026-10-01_bis_2026-12-12.csv');

    expect(
      buildPupilProfileCsvFilename(
        SAMPLE_PROFILE.pupil,
        { startDate: '2026-10-01', endDate: '' },
        fixedDate,
      ),
    ).toBe('verhaltensprofil_anna_hofer_mueller_3a_ab_2026-10-01.csv');

    expect(
      buildPupilProfileCsvFilename(
        SAMPLE_PROFILE.pupil,
        { startDate: '', endDate: '2026-12-12' },
        fixedDate,
      ),
    ).toBe('verhaltensprofil_anna_hofer_mueller_3a_bis_2026-12-12.csv');

    expect(
      buildPupilProfileCsvFilename(
        SAMPLE_PROFILE.pupil,
        { startDate: '', endDate: '' },
        fixedDate,
      ),
    ).toBe('verhaltensprofil_anna_hofer_mueller_3a_2026-12-17.csv');
  });

  it('describes active history filters accurately', () => {
    expect(hasActivePupilHistoryFilter(EMPTY_FILTER)).toBe(false);
    expect(describePupilHistoryFilter(EMPTY_FILTER)).toBe('Alle Einträge');

    const activeFilter: PupilProfileFilterState = {
      types: ['red', 'timeout'],
      startDate: '2026-10-01',
      endDate: '2026-12-12',
      tagId: 't-1',
      tagLabel: 'Störung',
      query: 'Mathe',
    };
    expect(hasActivePupilHistoryFilter(activeFilter)).toBe(true);
    expect(describePupilHistoryFilter(activeFilter)).toBe(
      'Typ: Rot, Time-Out · 01.10.2026 – 12.12.2026 · Tag: Störung · Stichwort: „Mathe“',
    );
  });

  it('builds a semicolon-delimited chronological CSV with formula-injection escaping and umlauts', () => {
    const csv = buildPupilProfileCsv({
      profile: SAMPLE_PROFILE,
      filteredCards: SAMPLE_PROFILE.cards,
      filteredTimeouts: SAMPLE_PROFILE.timeouts,
      filter: EMPTY_FILTER,
    });

    const lines = csv.split('\r\n');
    expect(lines).toHaveLength(6); // 1 header + 2 cards + 2 timeouts + 1 action

    expect(lines[0]).toBe(
      '"Datum";"Kategorie";"Typ / Stufe";"Tag";"Beschreibung / Notiz";"Rückmeldung / Status";"Lehrkraft";"Schüler*in";"Klasse";"Filterumfang"',
    );

    // Row 1: newest entry (2026-12-10 yellow card with formula prefix '=')
    expect(lines[1]).toContain('"Verhaltenskarte";"Gelbe Karte";"Störung"');
    expect(lines[1]).toContain('"\'=HYPERLINK(""https://evil.test"",""klick"")"');

    // Row 2: 2026-12-04 stage action with formula prefix '@'
    expect(lines[2]).toContain('"Maßnahme";"Stufe -1 · Elterngespräch"');
    expect(lines[2]).toContain('"\'@mention Vereinbarung getroffen"');

    // Row 3: 2026-12-02 timeout with formula prefix '+'
    expect(lines[3]).toContain('"Lernwerkstatt";"Time-Out · Lernwerkstatt"');
    expect(lines[3]).toContain('"\'+SUM(A1:A5) Übungsblatt"');
    expect(lines[3]).toContain('"Erledigt · Rückmeldung (M.K.): Sauber gelöst"');

    // Row 4: 2026-11-18 cool-down
    expect(lines[4]).toContain('"Lernwerkstatt";"Cool-Down"');

    // Row 5: oldest entry (2026-10-14 green card with umlauts)
    expect(lines[5]).toContain('"Großartige Unterstützung bei der Gruppenarbeit"');
    expect(lines[5]).toContain('"Anna Hofer-Müller"');
    expect(lines[5]).toContain('"Alle Einträge"');
  });

  it('respects filtered cards and timeouts and records the active filter scope in exported rows', () => {
    const filter: PupilProfileFilterState = {
      types: ['yellow'],
      startDate: '2026-12-01',
      endDate: '2026-12-15',
      tagId: '',
      query: '',
    };

    const csv = buildPupilProfileCsv({
      profile: SAMPLE_PROFILE,
      filteredCards: [SAMPLE_PROFILE.cards[0]!],
      filteredTimeouts: [],
      filter,
    });

    const lines = csv.split('\r\n');
    expect(lines).toHaveLength(3); // header + 1 filtered card + 1 stage action
    expect(csv).not.toContain('Großartige Unterstützung');
    expect(csv).not.toContain('Kurze Beruhigungsphase');
    expect(csv).toContain('Gefiltert (Typ: Gelb · 01.12.2026 – 15.12.2026)');
  });
});
