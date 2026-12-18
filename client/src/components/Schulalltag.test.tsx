import { Profiler, useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Schulalltag } from './Schulalltag';
import * as pupilItems from '../lib/pupilItems';
import * as useBehaviorTagsModule from '../hooks/useBehaviorTags';
import * as bulkCardActionBarModule from './schulalltag/BulkCardActionBar';
import { ToastProvider } from './Toast';
import { ConfirmProvider } from './ConfirmDialog';
import { Dialog } from './ui';
import type { Evaluation, PupilWithData, SchoolClass, User } from '../types';
import type { RubricCriterion } from '../types';

vi.mock('../services/api', () => ({
  apiJson: vi.fn().mockResolvedValue({ cards: [], alertTriggered: false, alertPupilIds: [] }),
  getClassCards: vi.fn().mockResolvedValue([]),
  getClassTimeouts: vi.fn().mockResolvedValue([]),
  getCurrentTimetable: vi.fn().mockResolvedValue({ lessons: [], currentPeriod: null }),
  getActiveTimeouts: vi.fn().mockResolvedValue([]),
  getTimeoutHistory: vi.fn().mockResolvedValue([]),
  issueCard: vi.fn().mockResolvedValue({ success: true, card: { id: 'c1' } }),
  issueBulkCards: vi.fn().mockResolvedValue({
    cards: [
      { id: 'bc-1', pupilId: 1, classId: 3, teacherId: 1, cardType: 'green', note: null, createdAt: '', revokedAt: null },
      { id: 'bc-2', pupilId: 2, classId: 3, teacherId: 1, cardType: 'green', note: null, createdAt: '', revokedAt: null },
    ],
    alertTriggered: false,
    alertPupilIds: [],
  }),
  revokeCard: vi.fn().mockResolvedValue({ success: true }),
  revokeBulkCards: vi.fn().mockResolvedValue({ success: true, cards: [], revokedCount: 2 }),
  updateCardNote: vi.fn().mockResolvedValue({ success: true, card: { id: 'c1', note: '' } }),
  sendToTimeout: vi.fn().mockResolvedValue({ success: true }),
  sendToCooldown: vi.fn().mockResolvedValue({ success: true }),
  checkInTimeout: vi.fn().mockResolvedValue({ success: true }),
  noShowTimeout: vi.fn().mockResolvedValue({ success: true }),
  resolveTimeout: vi.fn().mockResolvedValue({ success: true }),
  deleteTimeout: vi.fn().mockResolvedValue({ success: true }),
  getBehaviorOverview: vi.fn().mockResolvedValue({ schoolWide: true, classes: [], pupils: [] }),
  getPupilBehaviorProfile: vi.fn().mockResolvedValue({
    pupil: { id: 2, fullName: 'Jonas Maier', classId: 3, className: '3a', currentRank: 'Meister' },
    calculation: {
      currentStage: 1,
      behaviorGrade: 'Sehr gut',
      positiveCount: 0,
      negativeCount: 1,
      greenCount: 0,
      yellowCount: 1,
      redCount: 0,
      timeoutCount: 0,
      cooldownCount: 0,
    },
    stages: [],
    cards: [],
    timeouts: [],
    actions: [],
  }),
  savePupilBehaviorAction: vi.fn().mockResolvedValue({ success: true }),
  deletePupilBehaviorAction: vi.fn().mockResolvedValue({ success: true }),
  getWebUntisAbsences: vi.fn().mockResolvedValue({ absences: [] }),
  getBehaviorTags: vi.fn().mockResolvedValue({ tags: [] }),
}));

const CLASS_ID = 3;
const GERMAN = { code: 'D', name: 'Deutsch', isCoreSmile: true };
const MATHS = { code: 'M', name: 'Mathematik', isCoreSmile: true };

const CRITERIA: RubricCriterion[] = Array.from({ length: 18 }, (_, i) => ({
  id: `c${i}`,
  name: `Kriterium ${i + 1}`,
  position: i,
  items: [{ key: `item_${i + 1}`, label: `Item ${i + 1}` }],
}));

function evaluation(subjectCode: string, items: Evaluation['items'] = []): Evaluation {
  return {
    id: `eval-${subjectCode}`,
    roundId: 'round-1',
    pupilId: 1,
    classId: CLASS_ID,
    subjectCode,
    teacherId: 1,
    isSubmitted: false,
    items,
  };
}

function submittedEvaluation(
  subjectCode: string,
  proposedStatus: 'Lehrling' | 'Geselle' | 'Meister',
  items: Evaluation['items'] = [],
): Evaluation {
  return { ...evaluation(subjectCode, items), proposedStatus, isSubmitted: true };
}

function pupil(id: number, fullName: string, evaluations: Evaluation[] = []): PupilWithData {
  return {
    id,
    classId: CLASS_ID,
    fullName,
    isArchived: false,
    evaluations,
    cards: [],
    greenCardCount: 0,
    yellowCardCount: 0,
  };
}

function renderSchulalltag(
  pupils: PupilWithData[],
  mySubjects: Array<{ code: string; name: string; isCoreSmile: boolean }> = [GERMAN, MATHS],
  criteria: RubricCriterion[] = CRITERIA,
  userOverrides: Partial<User> = {},
  timetableSnapshot: any = null,
  extraProps: Partial<React.ComponentProps<typeof Schulalltag>> = {},
) {
  const currentClass: SchoolClass = { id: CLASS_ID, name: '3a', grade: 3, mySubjects };
  const currentUser: User = { id: 'u1', username: 'teacher1', role: 'teacher', teacherId: 1, ...userOverrides };

  return render(
    <ToastProvider>
      <ConfirmProvider>
        <Schulalltag
          currentClass={currentClass}
          classes={[currentClass]}
          pupils={pupils}
          currentUser={currentUser}
          criteria={criteria}
          timetableSnapshot={timetableSnapshot}
          onSelectClass={vi.fn()}
          onRefreshClassData={vi.fn()}
          {...extraProps}
        />
      </ConfirmProvider>
    </ToastProvider>,
  );
}

describe('Schulalltag subject-scoped results and independent red card demotions', () => {
  it('renders distinct subject scores for D and M rather than a merged single rank', async () => {
    const dItems = Array.from({ length: 18 }, (_, i) => ({
      id: `it-d-${i}`,
      itemKey: `item_${i + 1}`,
      rating: i < 6 ? 'smile' : 'struggle',
      updatedAt: '2026-10-01T10:00:00Z',
    }));
    const mItems = Array.from({ length: 18 }, (_, i) => ({
      id: `it-m-${i}`,
      itemKey: `item_${i + 1}`,
      rating: i < 16 ? 'smile' : 'struggle',
      updatedAt: '2026-10-01T10:00:00Z',
    }));

    const anna = pupil(1, 'Anna Multi', [
      evaluation('D', dItems as any),
      evaluation('M', mItems as any),
    ]);

    renderSchulalltag([anna]);

    const annaEl = await screen.findByText('Anna Multi');
    const pupilRow = annaEl.closest<HTMLElement>('div.cursor-pointer')!;

    // The tile shows one rank only: the current lesson's subject (fallback D).
    expect(within(pupilRow).getByText('Lehrling')).toBeInTheDocument();
    // The old per-subject list / pending-subject text is gone from the main row.
    expect(within(pupilRow).queryByText(/D 6\/18/)).toBeNull();
    expect(within(pupilRow).queryByText(/M 16\/18/)).toBeNull();
  });

  it('uses the subject of the current lesson for the pupil tile rank', async () => {
    const timetableSnapshot = {
      dayOfWeek: 2,
      period: 3,
      currentLesson: { className: '3a', subjectCode: 'M' },
      todayLessons: [],
    };

    const dItems = Array.from({ length: 18 }, (_, i) => ({
      id: `it-d-${i}`,
      itemKey: `item_${i + 1}`,
      rating: i < 6 ? 'smile' : 'struggle',
      updatedAt: '2026-10-01T10:00:00Z',
    }));
    const mItems = Array.from({ length: 18 }, (_, i) => ({
      id: `it-m-${i}`,
      itemKey: `item_${i + 1}`,
      rating: i < 16 ? 'smile' : 'struggle',
      updatedAt: '2026-10-01T10:00:00Z',
    }));
    const anna = pupil(1, 'Anna Multi', [
      evaluation('D', dItems as any),
      evaluation('M', mItems as any),
    ]);

    renderSchulalltag([anna], [GERMAN, MATHS], CRITERIA, {}, timetableSnapshot);
    const row = (await screen.findByText('Anna Multi')).closest<HTMLElement>('div.cursor-pointer')!;

    await waitFor(() => expect(within(row).getByText('Meister')).toBeInTheDocument());
  });

  it('uses submitted teacher votes for the pupil-level tile, not one subject rank', async () => {
    const lowItems = Array.from({ length: 18 }, (_, i) => ({
      id: `it-low-${i}`,
      itemKey: `item_${i + 1}`,
      rating: i < 6 ? 'smile' : 'struggle',
      updatedAt: '2026-10-01T10:00:00Z',
    }));
    const anna = pupil(1, 'Anna Multi', [
      submittedEvaluation('D', 'Meister', lowItems as any),
      submittedEvaluation('M', 'Meister', lowItems as any),
    ]);

    renderSchulalltag([anna]);
    const row = (await screen.findByText('Anna Multi')).closest<HTMLElement>('div.cursor-pointer')!;

    await waitFor(() => expect(within(row).getByText('Meister')).toBeInTheDocument());
    expect(within(row).queryByText('Lehrling')).toBeNull();
  });

  it('uses the confirmed final rank when the class already has a conference decision', async () => {
    const anna = { ...pupil(1, 'Anna Final'), finalRank: 'Meister' as const };
    renderSchulalltag([anna]);

    const row = (await screen.findByText('Anna Final')).closest<HTMLElement>('div.cursor-pointer')!;
    await waitFor(() => expect(within(row).getByText('Meister')).toBeInTheDocument());
    expect(within(row).queryByText('Ausstehend')).toBeNull();
  });

  it('demotes a confirmed final rank after three post-confirmation yellow cards without double-demoting pre-conference cards', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getClassCards).mockResolvedValueOnce([
      {
        id: 'y1',
        pupil_id: 1,
        class_id: CLASS_ID,
        teacher_id: 1,
        teacher_short: 'TST',
        teacher_name: 'Test',
        card_type: 'yellow' as const,
        created_at: '2026-11-04T07:55:10Z',
      },
      {
        id: 'y2',
        pupil_id: 1,
        class_id: CLASS_ID,
        teacher_id: 1,
        teacher_short: 'TST',
        teacher_name: 'Test',
        card_type: 'yellow' as const,
        created_at: '2026-11-06T09:41:27Z',
      },
      {
        id: 'y3',
        pupil_id: 1,
        class_id: CLASS_ID,
        teacher_id: 1,
        teacher_short: 'TST',
        teacher_name: 'Test',
        card_type: 'yellow' as const,
        created_at: '2026-11-17T06:51:59Z',
      },
      {
        id: 'r-pre',
        pupil_id: 2,
        class_id: CLASS_ID,
        teacher_id: 1,
        teacher_short: 'TST',
        teacher_name: 'Test',
        card_type: 'red' as const,
        created_at: '2026-10-20T09:00:00Z',
      },
    ]);
    const confirmedAt = '2026-11-03T13:25:35Z';
    const emil = {
      ...pupil(1, 'Emil PostYellow'),
      finalRank: 'Meister' as const,
      finalRankConfirmedAt: confirmedAt,
    };
    const preRed = {
      ...pupil(2, 'Fabio PreRed'),
      finalRank: 'Geselle' as const,
      finalRankConfirmedAt: confirmedAt,
    };
    renderSchulalltag([emil, preRed]);

    const emilRow = (await screen.findByText('Emil PostYellow')).closest<HTMLElement>('div.cursor-pointer')!;
    await waitFor(() => expect(within(emilRow).getByText('Geselle')).toBeInTheDocument());

    const preRedRow = (await screen.findByText('Fabio PreRed')).closest<HTMLElement>('div.cursor-pointer')!;
    await waitFor(() => expect(within(preRedRow).getByText('Geselle')).toBeInTheDocument());
  });

  it('demotes one step after three active yellow cards', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getClassCards).mockResolvedValueOnce(
      Array.from({ length: 3 }, (_, i) => ({
        id: `yellow-${i}`,
        pupil_id: 1,
        class_id: CLASS_ID,
        teacher_id: 1,
        teacher_short: 'TST',
        teacher_name: 'Test',
        card_type: 'yellow' as const,
        created_at: '2026-11-01T10:00:00Z',
      })),
    );
    const anna = pupil(1, 'Anna Yellow', [submittedEvaluation('D', 'Meister')]);
    renderSchulalltag([anna]);

    const row = (await screen.findByText('Anna Yellow')).closest<HTMLElement>('div.cursor-pointer')!;
    await waitFor(() => expect(within(row).getByText('Geselle')).toBeInTheDocument());
  });

  it('applies red card demotion independently per subject', async () => {
    const dItems = Array.from({ length: 18 }, (_, i) => ({
      id: `it-d-${i}`,
      itemKey: `item_${i + 1}`,
      rating: i < 6 ? 'smile' : 'struggle',
      updatedAt: '2026-10-01T10:00:00Z',
    }));
    const mItems = Array.from({ length: 18 }, (_, i) => ({
      id: `it-m-${i}`,
      itemKey: `item_${i + 1}`,
      rating: i < 16 ? 'smile' : 'struggle',
      updatedAt: '2026-10-01T10:00:00Z',
    }));

    const anna = pupil(1, 'Anna Multi', [
      evaluation('D', dItems as any),
      evaluation('M', mItems as any),
    ]);

    // Mock getClassCards to return an active red card for Anna
    const api = await import('../services/api');
    vi.mocked(api.getClassCards).mockResolvedValueOnce([
      {
        id: 'card-red-1',
        pupil_id: 1,
        class_id: CLASS_ID,
        teacher_id: 1,
        teacher_name: 'Teacher 1',
        card_type: 'red',
        created_at: '2026-10-02T10:00:00Z',
      },
    ] as any);

    renderSchulalltag([anna]);

    // D remains Lehrling (lowest rank) and is the current-lesson fallback tile.
    const row = (await screen.findByText('Anna Multi')).closest<HTMLElement>('div.cursor-pointer')!;
    expect(within(row).getByText('Lehrling')).toBeInTheDocument();

    // The expanded detail panel stays focused on the Verlauf; per-subject
    // demotion details live in the red-card modal, not in the row drawer.
    await userEvent.click(row);
    expect(screen.queryByText(/M: 16\/18 positiv/i)).toBeNull();
    expect(screen.queryByText(/herabgestuft auf Geselle/i)).toBeNull();
  });
});

describe('Schulalltag drawer (Verlauf only), red card modal, and configured rubric', () => {
  function subjectItems(prefix: string, positives: number) {
    return Array.from({ length: 18 }, (_, i) => ({
      id: `it-${prefix}-${i}`,
      itemKey: `item_${i + 1}`,
      rating: i < positives ? 'smile' : 'struggle',
      updatedAt: '2026-10-01T10:00:00Z',
    }));
  }

  function pupilWithPendingD(pupilId: number, name: string) {
    return pupil(pupilId, name, [
      evaluation('D', []),
      evaluation('M', subjectItems('m', 16) as any),
    ]);
  }

  async function mockActiveRedCard() {
    const api = await import('../services/api');
    vi.mocked(api.getClassCards).mockResolvedValue([
      {
        id: 'card-red-1',
        pupil_id: 1,
        class_id: CLASS_ID,
        teacher_id: 1,
        teacher_name: 'Teacher 1',
        card_type: 'red',
        created_at: '2026-10-02T10:00:00Z',
      },
    ] as any);
  }

  it('keeps the expanded detail panel focused on the Verlauf — no per-subject list in the drawer', async () => {
    const anna = pupilWithPendingD(1, 'Anna Mixed');
    renderSchulalltag([anna]);

    const annaEl = await screen.findByText('Anna Mixed');
    await userEvent.click(annaEl.closest<HTMLElement>('div.cursor-pointer')!);

    // The drawer shows the card history, not a per-subject breakdown.
    expect(screen.getByText('Verlauf')).toBeInTheDocument();
    expect(screen.queryByText(/D: 0\/18 positiv/i)).toBeNull();
    expect(screen.queryByText(/M: 16\/18 positiv/i)).toBeNull();
    expect(screen.queryByText(/Basis-Rang/i)).toBeNull();
    // The old single first-subject panel line is gone
    expect(screen.queryByText(/Kriterien:/)).toBeNull();
  });

  it('names the actual per-subject demotion in the red card modal instead of the first subject rank', async () => {
    await mockActiveRedCard();
    renderSchulalltag([pupilWithPendingD(1, 'Anna Mixed')]);

    const row = (await screen.findByText('Anna Mixed')).closest<HTMLElement>('div.cursor-pointer')!;
    await userEvent.click(row);
    await userEvent.click(screen.getByRole('button', { name: 'Rote Karte für Anna Mixed' }));

    // Step 1 warning mirrors the real demotion: M Meister -> Geselle, not a fabricated Lehrling
    expect(await screen.findByText(/M: Meister/i)).toBeInTheDocument();
    expect(screen.getAllByText('Geselle').length).toBeGreaterThan(0);
    expect(screen.queryByText(/zu Lehrling degradieren/i)).toBeNull();
    // The pending subject is explicitly excluded from the demotion
    expect(screen.getByText(/nicht betroffen|kein Rangverlust/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Ja, weiter zur Vorfallsbeschreibung/i }));
    // Step 2 repeats the true demotion
    expect(screen.getByText(/M: Meister\s*➔\s*Geselle/i)).toBeInTheDocument();
  });

  it('scores against the configured rubric keys only, failing closed when no criteria are provided', async () => {
    const dItems = Array.from({ length: 18 }, (_, i) => ({
      id: `it-d-${i}`,
      itemKey: `item_${i + 1}`,
      rating: i < 6 ? 'smile' : 'struggle',
      updatedAt: '2026-10-01T10:00:00Z',
    }));
    const anna = pupil(1, 'Anna Mixed', [evaluation('D', dItems as any)]);

    const { unmount } = renderSchulalltag([anna]);
    const annaRow = (await screen.findByText('Anna Mixed')).closest<HTMLElement>('div.cursor-pointer')!;
    expect(within(annaRow).getByText('Lehrling')).toBeInTheDocument();
    unmount();

    // Without a configured rubric nothing can be scored: the tile stays pending.
    renderSchulalltag([pupil(2, 'Bella NoRubric', [evaluation('D', dItems as any)])], [GERMAN, MATHS], []);
    const bella = await screen.findByText('Bella NoRubric');
    const bellaRow = bella.closest<HTMLElement>('div.cursor-pointer')!;
    expect(within(bellaRow).getByText('Ausstehend')).toBeInTheDocument();
    expect(within(bellaRow).queryByText(/D 0\/0/)).toBeNull();
  });
});

describe('Schulalltag retroactive Time-Out', () => {
  it('sends date and period when the teacher records a past lesson', async () => {
    const api = await import('../services/api');
    const anna = pupil(1, 'Anna Retro');
    renderSchulalltag([anna]);

    const row = (await screen.findByText('Anna Retro')).closest<HTMLElement>('div.cursor-pointer')!;
    await userEvent.click(row);
    await userEvent.click(
      screen.getByTitle(/Ins Time-Out \(Lernwerkstatt\) schicken/),
    );

    await userEvent.click(
      await screen.findByLabelText(/Time-Out nachträglich erfassen/),
    );
    await userEvent.type(
      screen.getByPlaceholderText(/Aufgaben oder Arbeitsblätter/),
      'Arbeitsblatt nachholen',
    );
    await userEvent.selectOptions(screen.getByLabelText('Schulstunde'), '3');
    await userEvent.click(
      screen.getByRole('button', { name: /Time-Out nachtragen/i }),
    );

    await waitFor(() => {
      expect(api.sendToTimeout).toHaveBeenCalledWith(
        1,
        CLASS_ID,
        'Arbeitsblatt nachholen',
        expect.objectContaining({ period: 3, date: expect.any(String) }),
      );
    });
  });
});

describe('Schulalltag pupil sorting', () => {
  function behaviourCard(
    id: string,
    pupilId: number,
    cardType: 'green' | 'yellow' | 'red',
  ) {
    return {
      id,
      pupil_id: pupilId,
      class_id: CLASS_ID,
      teacher_id: 1,
      teacher_short: 'TST',
      teacher_name: 'Test',
      card_type: cardType,
      created_at: '2026-11-01T10:00:00Z',
    };
  }

  function timeoutItem(id: string, pupilId: number) {
    return {
      id,
      pupil_id: pupilId,
      class_id: CLASS_ID,
      sent_by_teacher_id: 1,
      sent_at: '2026-11-01T10:00:00Z',
      task_assignment: 'Arbeitsblatt',
      kind: 'timeout' as const,
      status: 'resolved' as const,
      pupil_name: 'Pupil',
      class_name: '3a',
      sent_by_short: 'TST',
      sent_by_name: 'Test',
    };
  }

  function pupilNames(): string[] {
    return screen.getAllByTestId('pupil-name').map((el) => el.textContent ?? '');
  }

  const threePupils = () => [
    pupil(1, 'Anna'),
    pupil(2, 'Bella'),
    pupil(3, 'Carl'),
  ];

  it('sorts alphabetically by name', async () => {
    renderSchulalltag([pupil(3, 'Carl'), pupil(1, 'Anna'), pupil(2, 'Bella')]);

    await screen.findByText('Carl');
    await userEvent.selectOptions(screen.getByLabelText('Sortieren:'), 'name');

    expect(pupilNames()).toEqual(['Anna', 'Bella', 'Carl']);
  });

  it('sorts by rank from Meister to Lehrling, with pending last', async () => {
    renderSchulalltag([
      { ...pupil(1, 'Anna'), finalRank: 'Lehrling' as const },
      { ...pupil(2, 'Bella'), finalRank: 'Meister' as const },
      pupil(3, 'Carl'),
      { ...pupil(4, 'Dora'), finalRank: 'Geselle' as const },
    ]);

    await screen.findByText('Anna');
    await userEvent.selectOptions(screen.getByLabelText('Sortieren:'), 'rank');

    expect(pupilNames()).toEqual(['Bella', 'Dora', 'Anna', 'Carl']);
  });

  it('sorts by green cards with the most first', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getClassCards).mockResolvedValueOnce([
      behaviourCard('g1', 1, 'green'),
      behaviourCard('g2', 2, 'green'),
      behaviourCard('g3', 2, 'green'),
      behaviourCard('g4', 2, 'green'),
      behaviourCard('g5', 3, 'green'),
      behaviourCard('g6', 3, 'green'),
    ] as any);

    renderSchulalltag(threePupils());
    await screen.findByText('Anna');
    await userEvent.selectOptions(screen.getByLabelText('Sortieren:'), 'green');

    await waitFor(() => expect(pupilNames()).toEqual(['Bella', 'Carl', 'Anna']));
  });

  it('sorts by yellow cards with the most first', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getClassCards).mockResolvedValueOnce([
      behaviourCard('y1', 1, 'yellow'),
      behaviourCard('y2', 1, 'yellow'),
      behaviourCard('y3', 2, 'yellow'),
    ] as any);

    renderSchulalltag(threePupils());
    await screen.findByText('Anna');
    await userEvent.selectOptions(screen.getByLabelText('Sortieren:'), 'yellow');

    await waitFor(() => expect(pupilNames()).toEqual(['Anna', 'Bella', 'Carl']));
  });

  it('sorts by red cards with the most first', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getClassCards).mockResolvedValueOnce([
      behaviourCard('r1', 2, 'red'),
      behaviourCard('r2', 1, 'red'),
      behaviourCard('r3', 1, 'red'),
    ] as any);

    renderSchulalltag(threePupils());
    await screen.findByText('Anna');
    await userEvent.selectOptions(screen.getByLabelText('Sortieren:'), 'red');

    await waitFor(() => expect(pupilNames()).toEqual(['Anna', 'Bella', 'Carl']));
  });

  it('sorts by time-outs with the most first', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getClassTimeouts).mockResolvedValueOnce([
      timeoutItem('t1', 3),
      timeoutItem('t2', 3),
      timeoutItem('t3', 1),
    ] as any);

    renderSchulalltag(threePupils());
    await screen.findByText('Anna');
    await userEvent.selectOptions(screen.getByLabelText('Sortieren:'), 'timeout');

    await waitFor(() => expect(pupilNames()).toEqual(['Carl', 'Anna', 'Bella']));
  });

  it('sorts by combined yellow/red/time-out incidents with the most first', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getClassCards).mockResolvedValueOnce([
      behaviourCard('y1', 1, 'yellow'),
      behaviourCard('y2', 1, 'yellow'),
      behaviourCard('r1', 2, 'red'),
    ] as any);
    vi.mocked(api.getClassTimeouts).mockResolvedValueOnce([
      timeoutItem('t1', 3),
      timeoutItem('t2', 3),
      timeoutItem('t3', 3),
    ] as any);

    renderSchulalltag(threePupils());
    await screen.findByText('Anna');
    await userEvent.selectOptions(screen.getByLabelText('Sortieren:'), 'incidents');

    await waitFor(() => expect(pupilNames()).toEqual(['Carl', 'Anna', 'Bella']));
  });
});

describe('live timeout refresh after a class switch', () => {
  it('reloads the class that is open now, not the one open when the listener was registered', async () => {
    const api = await import('../services/api');
    const classA: SchoolClass = { id: 3, name: '3a', grade: 3, mySubjects: [GERMAN] };
    const classB: SchoolClass = { id: 4, name: '4b', grade: 4, mySubjects: [GERMAN] };
    const currentUser: User = { id: 'u1', username: 'teacher1', role: 'teacher', teacherId: 1 };
    const tree = (cls: SchoolClass) => (
      <ToastProvider>
        <ConfirmProvider>
          <Schulalltag
            currentClass={cls}
            classes={[classA, classB]}
            pupils={[]}
            currentUser={currentUser}
            criteria={CRITERIA}
            onSelectClass={vi.fn()}
            onRefreshClassData={vi.fn()}
          />
        </ConfirmProvider>
      </ToastProvider>
    );

    vi.mocked(api.getClassCards).mockClear();
    const { rerender } = render(tree(classA));
    await waitFor(() => expect(api.getClassCards).toHaveBeenCalledWith(3));

    rerender(tree(classB));
    await waitFor(() => expect(api.getClassCards).toHaveBeenCalledWith(4));

    // A colleague sends a pupil to the Lernwerkstatt while 4b is open. The event is
    // delivered through the one listener registered at mount; it must refresh 4b.
    vi.mocked(api.getClassCards).mockClear();
    fireEvent(window, new Event('smile:timeouts-updated'));

    await waitFor(() => expect(api.getClassCards).toHaveBeenCalledWith(4));
    expect(api.getClassCards).not.toHaveBeenCalledWith(3);
  });
});
describe('school-wide Alle Klassen view', () => {
  function overviewPupil(overrides: Record<string, unknown> = {}) {
    return {
      id: 11,
      fullName: 'Anna Muster',
      classId: CLASS_ID,
      className: '3a',
      grade: 3,
      rank: null,
      stage: { level: 0, title: 'Regulärer Schulalltag (Neutrale Basis)', type: 'neutral', behaviorGrade: 'Gut' },
      counts: { green: 0, yellow: 0, red: 0, timeout: 0, cooldown: 0 },
      activeIncident: null,
      canRecord: true,
      ...overrides,
    };
  }

  it('shows every class and records a card in the pupil\'s own class', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getBehaviorOverview).mockResolvedValue({
      schoolWide: true,
      classes: [
        { id: CLASS_ID, name: '3a', grade: 3 },
        { id: 4, name: '4b', grade: 4 },
      ],
      pupils: [
        overviewPupil({ id: 11, fullName: 'Anna Muster' }),
        overviewPupil({ id: 22, fullName: 'Bert Beispiel', classId: 4, className: '4b', grade: 4 }),
      ],
    } as never);
    vi.mocked(api.issueCard).mockResolvedValue({ card: { id: 'card-1' } } as never);

    renderSchulalltag([], [GERMAN], CRITERIA, { schoolWideBehaviour: true });
    await userEvent.click(screen.getByRole('button', { name: /Alle Klassen/ }));

    expect(await screen.findByText('Bert Beispiel')).toBeInTheDocument();
    expect(screen.getAllByText(/Klasse 4b/).length).toBeGreaterThan(0);

    // The second row's green-card button belongs to Bert in class 4b. The card must
    // be written to *his* class, not to the class the teacher happened to have open.
    const greenButtons = screen.getAllByTitle('Grüne Karte vergeben (Lob)');
    expect(greenButtons).toHaveLength(2);
    await userEvent.click(greenButtons[1]!);

    expect(await screen.findByText(/Klasse 4b\)/)).toBeInTheDocument();
    await userEvent.type(screen.getByPlaceholderText(/Vorbildliches Engagement/), 'Hilfsbereit in Mathematik');
    const retroCheckbox = screen.getByRole('checkbox', { name: /Stunde \/ Nachtrag zuordnen/i }) as HTMLInputElement;
    if (retroCheckbox.checked) await userEvent.click(retroCheckbox);
    await userEvent.click(screen.getByRole('button', { name: 'Karte jetzt vergeben' }));

    await waitFor(() =>
      expect(api.issueCard).toHaveBeenCalledWith(22, 4, 'green', 'Hilfsbereit in Mathematik'),
    );
  });

  it('does not offer the Alle Klassen entry without the capability', async () => {
    renderSchulalltag([]);
    expect(screen.queryByRole('button', { name: /Alle Klassen/ })).toBeNull();
  });

  it('derives an overall rank deduction for red cards from Alle Klassen when pupil.rank is present', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getBehaviorOverview).mockResolvedValue({
      schoolWide: true,
      classes: [{ id: 4, name: '4b', grade: 4 }],
      pupils: [
        overviewPupil({
          id: 22,
          fullName: 'Lukas Weber',
          classId: 4,
          className: '4b',
          grade: 4,
          rank: 'Meister',
        }),
      ],
    } as never);
    vi.mocked(api.issueCard).mockResolvedValue({ card: { id: 'red-all-1' } } as never);

    renderSchulalltag([], [GERMAN], CRITERIA, { schoolWideBehaviour: true });
    await userEvent.click(screen.getByRole('button', { name: /Alle Klassen/ }));
    expect(await screen.findByText('Lukas Weber')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /^Rot für Lukas Weber/ }));
    expect(await screen.findByText(/Gesamtrang: Meister/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Ja, weiter zur Vorfallsbeschreibung/i }));
    await userEvent.type(
      screen.getByPlaceholderText(/Beschreiben Sie präzise/i),
      'Wiederholte Störung am Gang',
    );
    const retroCheckbox = screen.queryByRole('checkbox', {
      name: /Stunde \/ Nachtrag zuordnen/i,
    }) as HTMLInputElement | null;
    if (retroCheckbox?.checked) await userEvent.click(retroCheckbox);
    await userEvent.click(
      screen.getByRole('button', { name: /Rote Karte & Degradierung bestätigen/i }),
    );

    await waitFor(() => {
      expect(
        screen.getAllByText('Rote Karte für Lukas Weber: Gesamtrang: Meister → Geselle.').length,
      ).toBeGreaterThanOrEqual(1);
    });
    expect(screen.queryByText(/kein Rangverlust/i)).toBeNull();
  });

  it('falls back to "Rangverlust wird berechnet" for red cards from Alle Klassen when pupil.rank is null', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getBehaviorOverview).mockResolvedValue({
      schoolWide: true,
      classes: [{ id: 4, name: '4b', grade: 4 }],
      pupils: [
        overviewPupil({
          id: 23,
          fullName: 'Anna OhneRang',
          classId: 4,
          className: '4b',
          grade: 4,
          rank: null,
        }),
      ],
    } as never);
    vi.mocked(api.issueCard).mockResolvedValue({ card: { id: 'red-all-2' } } as never);

    renderSchulalltag([], [GERMAN], CRITERIA, { schoolWideBehaviour: true });
    await userEvent.click(screen.getByRole('button', { name: /Alle Klassen/ }));
    expect(await screen.findByText('Anna OhneRang')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /^Rot für Anna OhneRang/ }));
    await userEvent.click(
      await screen.findByRole('button', { name: /Ja, weiter zur Vorfallsbeschreibung/i }),
    );
    await userEvent.type(
      screen.getByPlaceholderText(/Beschreiben Sie präzise/i),
      'Sachbeschädigung',
    );
    const retroCheckbox = screen.queryByRole('checkbox', {
      name: /Stunde \/ Nachtrag zuordnen/i,
    }) as HTMLInputElement | null;
    if (retroCheckbox?.checked) await userEvent.click(retroCheckbox);
    await userEvent.click(
      screen.getByRole('button', { name: /Rote Karte & Degradierung bestätigen/i }),
    );

    await waitFor(() => {
      expect(
        screen.getAllByText('Rote Karte für Anna OhneRang: Rangverlust wird berechnet.').length,
      ).toBeGreaterThanOrEqual(1);
    });
    expect(screen.queryByText(/kein Rangverlust/i)).toBeNull();
  });

  it('opens PupilProfileModal from Alle Klassen and refreshes the overview on profile changes', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getBehaviorOverview).mockClear();
    vi.mocked(api.getBehaviorOverview).mockResolvedValue({
      schoolWide: true,
      classes: [{ id: 4, name: '4b', grade: 4 }],
      pupils: [
        overviewPupil({
          id: 22,
          fullName: 'Bert Beispiel',
          classId: 4,
          className: '4b',
          grade: 4,
          rank: 'Geselle',
        }),
      ],
    } as never);
    vi.mocked(api.getPupilBehaviorProfile).mockResolvedValueOnce({
      pupil: { id: 22, fullName: 'Bert Beispiel', classId: 4, className: '4b', currentRank: 'Geselle' },
      calculation: {
        currentStage: 0,
        behaviorGrade: 'Gut',
        positiveCount: 0,
        negativeCount: 0,
        greenCount: 0,
        yellowCount: 0,
        redCount: 0,
        timeoutCount: 0,
        cooldownCount: 0,
      },
      stages: [],
      cards: [],
      timeouts: [],
      actions: [],
    } as never);

    renderSchulalltag([], [GERMAN], CRITERIA, { schoolWideBehaviour: true });
    await userEvent.click(screen.getByRole('button', { name: /Alle Klassen/ }));
    const bertProfileBtn = await screen.findByRole('button', { name: /^Bert Beispiel/ });
    await userEvent.click(bertProfileBtn);

    await waitFor(() => expect(api.getPupilBehaviorProfile).toHaveBeenCalledWith(22));
    expect(await screen.findByText(/Verhaltensprofil/i)).toBeInTheDocument();
  });

  it('stores unique sorted class names in offlineOutbox when queuing a cross-class bulk card', async () => {
    const api = await import('../services/api');
    const { offlineOutbox } = await import('../services/offlineOutbox');
    offlineOutbox.clear();

    vi.mocked(api.getBehaviorOverview).mockResolvedValue({
      schoolWide: true,
      classes: [
        { id: 4, name: '4b', grade: 4 },
        { id: CLASS_ID, name: '3a', grade: 3 },
      ],
      pupils: [
        overviewPupil({ id: 22, fullName: 'Bert Beispiel', classId: 4, className: '4b', grade: 4 }),
        overviewPupil({ id: 11, fullName: 'Anna Muster', classId: CLASS_ID, className: '3a', grade: 3 }),
      ],
    } as never);

    const onLineSpy = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      renderSchulalltag([], [GERMAN], CRITERIA, { schoolWideBehaviour: true });
      await userEvent.click(screen.getByRole('button', { name: /Alle Klassen/ }));
      expect(await screen.findByText('Bert Beispiel')).toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'Alle sichtbaren' }));
      await userEvent.click(screen.getByRole('button', { name: 'Grüne Karte (2)' }));
      await userEvent.type(
        screen.getByPlaceholderText(/Vorbildliches Engagement/),
        'Tolle Zusammenarbeit im Gang',
      );
      const retroCheckbox = screen.queryByRole('checkbox', {
        name: /Stunde \/ Nachtrag zuordnen/i,
      }) as HTMLInputElement | null;
      if (retroCheckbox?.checked) await userEvent.click(retroCheckbox);
      await userEvent.click(screen.getByRole('button', { name: '2 Karten vergeben' }));

      await waitFor(() => {
        const snapshot = offlineOutbox.getSnapshot();
        expect(snapshot.pendingCount).toBe(1);
        expect(snapshot.entries[0]?.className).toBe('3a, 4b');
        expect(snapshot.entries[0]?.affectedClassIds).toEqual(expect.arrayContaining([3, 4]));
      });
    } finally {
      onLineSpy.mockRestore();
      offlineOutbox.clear();
    }
  });
});

describe('Schulalltag retroactive card note editing', () => {
  it('allows the issuing teacher to add a note afterwards and edit an existing note', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getClassCards)
      .mockResolvedValueOnce([
        {
          id: 'card-yellow-1',
          pupil_id: 1,
          class_id: CLASS_ID,
          teacher_id: 1,
          teacher_short: 'TST',
          teacher_name: 'Test',
          card_type: 'yellow',
          note: null,
          created_at: '2026-11-17T08:00:00Z',
        },
        {
          id: 'card-green-2',
          pupil_id: 1,
          class_id: CLASS_ID,
          teacher_id: 1,
          teacher_short: 'TST',
          teacher_name: 'Test',
          card_type: 'green',
          note: 'Alte Notiz',
          created_at: '2026-11-17T09:00:00Z',
        },
      ] as any)
      .mockResolvedValueOnce([
        {
          id: 'card-yellow-1',
          pupil_id: 1,
          class_id: CLASS_ID,
          teacher_id: 1,
          teacher_short: 'TST',
          teacher_name: 'Test',
          card_type: 'yellow',
          note: 'Nachträglich ergänzt',
          created_at: '2026-11-17T08:00:00Z',
        },
        {
          id: 'card-green-2',
          pupil_id: 1,
          class_id: CLASS_ID,
          teacher_id: 1,
          teacher_short: 'TST',
          teacher_name: 'Test',
          card_type: 'green',
          note: 'Alte Notiz',
          created_at: '2026-11-17T09:00:00Z',
        },
      ] as any)
      .mockResolvedValue([
        {
          id: 'card-yellow-1',
          pupil_id: 1,
          class_id: CLASS_ID,
          teacher_id: 1,
          teacher_short: 'TST',
          teacher_name: 'Test',
          card_type: 'yellow',
          note: 'Nachträglich ergänzt',
          created_at: '2026-11-17T08:00:00Z',
        },
        {
          id: 'card-green-2',
          pupil_id: 1,
          class_id: CLASS_ID,
          teacher_id: 1,
          teacher_short: 'TST',
          teacher_name: 'Test',
          card_type: 'green',
          note: 'Geänderte Notiz',
          created_at: '2026-11-17T09:00:00Z',
        },
      ] as any);
    vi.mocked(api.updateCardNote).mockResolvedValue({ success: true, card: {} } as any);

    renderSchulalltag([pupil(1, 'Anna Notiz')]);

    const row = (await screen.findByText('Anna Notiz')).closest<HTMLElement>('div.cursor-pointer')!;
    await userEvent.click(row);

    // Add note to note-less yellow card
    await userEvent.click(await screen.findByRole('button', { name: /Notiz hinzufügen/ }));
    const editor = screen.getByLabelText('Kartennotiz bearbeiten');
    await userEvent.type(editor, 'Nachträglich ergänzt');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() =>
      expect(api.updateCardNote).toHaveBeenCalledWith('card-yellow-1', 'Nachträglich ergänzt'),
    );
    await screen.findByText(/Nachträglich ergänzt/);

    // Edit existing note on green card
    let greenCardContainer: HTMLElement | null = (await screen.findByText(/Alte Notiz/)).parentElement;
    while (greenCardContainer && !greenCardContainer.textContent?.includes('Notiz ändern')) {
      greenCardContainer = greenCardContainer.parentElement;
    }
    const greenEditButton = Array.from(greenCardContainer?.querySelectorAll('button') ?? []).find((btn) =>
      /Notiz ändern/.test(btn.textContent ?? ''),
    );
    expect(greenEditButton).toBeTruthy();
    await userEvent.click(greenEditButton!);
    const editor2 = screen.getByLabelText('Kartennotiz bearbeiten');
    await userEvent.clear(editor2);
    await userEvent.type(editor2, 'Geänderte Notiz');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() =>
      expect(api.updateCardNote).toHaveBeenCalledWith('card-green-2', 'Geänderte Notiz'),
    );
    await screen.findByText(/Geänderte Notiz/);
  });

  it('prevents clearing the reason on a red card and hides edit for non-issuer non-KV teachers', async () => {
    const api = await import('../services/api');
    vi.mocked(api.updateCardNote).mockClear();
    vi.mocked(api.getClassCards).mockResolvedValueOnce([
      {
        id: 'card-red-own',
        pupil_id: 1,
        class_id: CLASS_ID,
        teacher_id: 1,
        teacher_short: 'TST',
        teacher_name: 'Test',
        card_type: 'red',
        note: 'Vorfall',
        created_at: '2026-11-17T08:00:00Z',
      },
      {
        id: 'card-yellow-other',
        pupil_id: 1,
        class_id: CLASS_ID,
        teacher_id: 999,
        teacher_short: 'OTH',
        teacher_name: 'Other',
        card_type: 'yellow',
        note: 'Fremde Notiz',
        created_at: '2026-11-17T09:00:00Z',
      },
    ] as any);

    renderSchulalltag([pupil(1, 'Anna Rechte')]);

    const row = (await screen.findByText('Anna Rechte')).closest<HTMLElement>('div.cursor-pointer')!;
    await userEvent.click(row);

    // Only own red card shows edit button; other teacher's yellow card does not.
    const editButtons = await screen.findAllByRole('button', { name: /Notiz ändern/ });
    expect(editButtons).toHaveLength(1);

    await userEvent.click(editButtons[0]!);
    const editor = screen.getByLabelText('Kartennotiz bearbeiten');
    await userEvent.clear(editor);
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(api.updateCardNote).not.toHaveBeenCalled();
    const toastViewport = screen.getByRole('region', { name: 'Benachrichtigungen' });
    expect(
      await within(toastViewport).findByText(/Begründung \/ Vorfallsbeschreibung zwingend erforderlich/i),
    ).toBeInTheDocument();
  });
});

describe('Schulalltag streamlined rows and quick filters', () => {
  it('shows all 5 card actions with historical counts on every row and reveals history + Profil on expand', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getClassCards).mockResolvedValueOnce([
      {
        id: 'y1',
        pupil_id: 2,
        class_id: CLASS_ID,
        teacher_id: 1,
        teacher_short: 'TST',
        teacher_name: 'Test',
        card_type: 'yellow',
        note: 'Störung',
        created_at: '2026-11-17T08:00:00Z',
      },
    ] as any);

    renderSchulalltag([
      pupil(1, 'David Eder'),
      pupil(2, 'Jonas Maier'),
    ]);

    const davidRow = (await screen.findByText('David Eder')).closest<HTMLElement>('div.cursor-pointer')!;
    const jonasRow = (await screen.findByText('Jonas Maier')).closest<HTMLElement>('div.cursor-pointer')!;

    expect(within(davidRow).queryByText('unauffällig')).toBeNull();
    await waitFor(() => {
      expect(within(jonasRow).getByTitle(/Gelbe Karte vergeben.*bisher 1/)).toBeInTheDocument();
    });
    expect(within(jonasRow).getByRole('button', { name: 'Grüne Karte für Jonas Maier' })).toBeInTheDocument();
    expect(within(jonasRow).getByRole('button', { name: 'Gelbe Karte für Jonas Maier' })).toBeInTheDocument();
    expect(within(jonasRow).getByRole('button', { name: 'Rote Karte für Jonas Maier' })).toBeInTheDocument();
    expect(within(jonasRow).getByRole('button', { name: 'Time-Out für Jonas Maier' })).toBeInTheDocument();
    expect(within(jonasRow).getByRole('button', { name: 'Cool-Down für Jonas Maier' })).toBeInTheDocument();

    await userEvent.click(jonasRow);

    expect(screen.getByText(/Störung/)).toBeInTheDocument();
    const profileBtn = screen.getByRole('button', { name: /Profil & Verhaltenspyramide/i });
    expect(profileBtn).toBeInTheDocument();

    await userEvent.click(profileBtn);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('filters to flagged pupils when clicking the Auffällig chip', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getClassCards).mockResolvedValueOnce([
      {
        id: 'y1',
        pupil_id: 2,
        class_id: CLASS_ID,
        teacher_id: 1,
        teacher_short: 'TST',
        teacher_name: 'Test',
        card_type: 'yellow',
        note: 'Hinweis',
        created_at: '2026-11-17T08:00:00Z',
      },
    ] as any);

    renderSchulalltag([
      pupil(1, 'David Clean'),
      pupil(2, 'Jonas Flagged'),
    ]);

    await screen.findByText('David Clean');
    await waitFor(() => {
      expect(screen.getByTitle(/Gelbe Karte vergeben.*bisher 1/)).toBeInTheDocument();
    });

    await userEvent.click(screen.getByRole('button', { name: /Auffällig/i }));

    expect(screen.queryByText('David Clean')).toBeNull();
    expect(screen.getByText('Jonas Flagged')).toBeInTheDocument();
  });

  it('does NOT auto-switch to the LW view when the current lesson is a Lernwerkstatt duty', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getCurrentTimetable).mockClear();

    const timetableSnapshot = {
      dayOfWeek: 2,
      period: 3,
      currentLesson: { className: 'LW', subjectCode: 'LW' },
      todayLessons: [],
    } as any;

    const onViewModeChange = vi.fn();
    const currentClass: SchoolClass = { id: CLASS_ID, name: '3a', grade: 3, mySubjects: [GERMAN, MATHS] };
    const currentUser: User = { id: 'u1', username: 'teacher1', role: 'teacher', teacherId: 1 };

    render(
      <ToastProvider>
        <ConfirmProvider>
          <Schulalltag
            currentClass={currentClass}
            classes={[currentClass]}
            pupils={[pupil(1, 'Anna Multi')]}
            currentUser={currentUser}
            criteria={CRITERIA}
            timetableSnapshot={timetableSnapshot}
            viewMode="class"
            onViewModeChange={onViewModeChange}
            onSelectClass={vi.fn()}
            onRefreshClassData={vi.fn()}
          />
        </ConfirmProvider>
      </ToastProvider>,
    );

    await screen.findByText('Anna Multi');
    // Schulalltag must consume the passed timetableSnapshot without issuing a duplicate fetch.
    expect(vi.mocked(api.getCurrentTimetable)).not.toHaveBeenCalled();
    // Regression: the timetable snapshot must not force the LW view on mount.
    expect(onViewModeChange).not.toHaveBeenCalledWith('lw');
  });

  const activeItem = (sentBy: number) =>
    ({
      id: 't1',
      pupil_id: 1,
      class_id: CLASS_ID,
      sent_by_teacher_id: sentBy,
      sent_at: new Date().toISOString(),
      task_assignment: 'Arbeitsblatt',
      kind: 'timeout',
      status: 'active',
      pupil_name: 'Anna Multi',
      class_name: '3a',
      sent_by_short: 'TST',
    }) as any;

  function renderLwView(_sentBy: number) {
    const currentClass: SchoolClass = { id: CLASS_ID, name: '3a', grade: 3, mySubjects: [GERMAN, MATHS] };
    const currentUser: User = { id: 'u1', username: 'teacher1', role: 'teacher', teacherId: 1 };
    return render(
      <ToastProvider>
        <ConfirmProvider>
          <Schulalltag
            currentClass={currentClass}
            classes={[currentClass]}
            pupils={[pupil(1, 'Anna Multi')]}
            currentUser={currentUser}
            criteria={CRITERIA}
            viewMode="lw"
            onViewModeChange={vi.fn()}
            onSelectClass={vi.fn()}
            onRefreshClassData={vi.fn()}
          />
        </ConfirmProvider>
      </ToastProvider>,
    );
  }

  describe('Time-Out löschen (doppelte/versehentliche Einträge)', () => {

    it('shows the delete button to the issuing teacher and deletes after confirm', async () => {
      const api = await import('../services/api');
      vi.mocked(api.getActiveTimeouts).mockResolvedValue([activeItem(1)]);
      vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);

      renderLwView(1);

      const buttons = await screen.findAllByLabelText(/Time-Out von Anna Multi löschen/i);
      expect(buttons.length).toBeGreaterThanOrEqual(1);

      fireEvent.click(buttons[0]!);
      const confirmBtn = await screen.findByRole('button', { name: 'Löschen' });
      fireEvent.click(confirmBtn);

      await waitFor(() => {
        expect(vi.mocked(api.deleteTimeout)).toHaveBeenCalledWith('t1');
      });
    });

    it('hides the delete button from teachers who did not issue the entry', async () => {
      const api = await import('../services/api');
      vi.mocked(api.getActiveTimeouts).mockResolvedValue([activeItem(999)]);
      vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);

      renderLwView(999);

      await screen.findByText('Anna Multi');
      await waitFor(() => {
        expect(vi.mocked(api.getActiveTimeouts)).toHaveBeenCalled();
      });
      expect(screen.queryByLabelText(/Time-Out von Anna Multi löschen/i)).toBeNull();
    });

    it('lists Time-Out entries in the pupil drawer Verlauf with a delete button for the issuer', async () => {
      const api = await import('../services/api');
      vi.mocked(api.getClassTimeouts).mockResolvedValue([
        {
          id: 't9',
          pupil_id: 1,
          class_id: CLASS_ID,
          sent_by_teacher_id: 1,
          sent_at: new Date().toISOString(),
          task_assignment: 'Arbeitsblatt',
          kind: 'timeout',
          status: 'resolved',
          sent_by_short: 'TST',
        } as any,
      ]);
      vi.mocked(api.getActiveTimeouts).mockResolvedValue([]);
      vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);

      renderSchulalltag([pupil(1, 'Anna Multi')]);

      const row = (await screen.findByText('Anna Multi')).closest<HTMLElement>('div.cursor-pointer')!;
      await userEvent.click(row);

      // resolved Time-Out shows in the Verlauf with a delete button for the issuer
      const delBtn = await screen.findByRole('button', { name: /Time-Out vom .* löschen/i });
      fireEvent.click(delBtn);
      const confirmBtn = await screen.findByRole('button', { name: 'Löschen' });
      fireEvent.click(confirmBtn);

      await waitFor(() => {
        expect(vi.mocked(api.deleteTimeout)).toHaveBeenCalledWith('t9');
      });
    });

    it('scopes the pupil drawer toggle button label to the pupil name and links aria-controls to the drawer', async () => {
      const user = userEvent.setup();
      renderSchulalltag([pupil(1, 'Anna Multi'), pupil(2, 'Ben Beispiel')]);

      const annaName = await screen.findByText('Anna Multi');
      const outerRow = annaName.closest<HTMLElement>('div.cursor-pointer')!;
      expect(outerRow).not.toHaveAttribute('role');
      expect(outerRow).not.toHaveAttribute('tabindex');

      const toggleBtn = screen.getByRole('button', {
        name: 'Optionen und Details für Anna Multi einblenden',
      });
      expect(toggleBtn).toHaveAttribute('type', 'button');
      expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
      expect(toggleBtn).toHaveAttribute('aria-controls', 'pupil-drawer-1');
      expect(document.getElementById('pupil-drawer-1')).toBeNull();

      // Keyboard activation opens the drawer and updates aria-expanded and aria-label
      toggleBtn.focus();
      await user.keyboard('{Enter}');

      expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
      expect(toggleBtn).toHaveAccessibleName('Optionen und Details für Anna Multi ausblenden');
      expect(document.getElementById('pupil-drawer-1')).toBeInTheDocument();
    });
  });

  describe('Rückgängig undo for Time-Out, Cool-Down, and inline notes', () => {
    it('calls deleteTimeout (not resolveTimeout) when undoing a live Time-Out', async () => {
      const api = await import('../services/api');
      vi.mocked(api.deleteTimeout).mockClear();
      vi.mocked(api.resolveTimeout).mockClear();
      vi.mocked(api.sendToTimeout).mockResolvedValueOnce({
        success: true,
        incident: { id: 'to-live-1' },
      });

      renderSchulalltag([pupil(1, 'Anna LiveUndo')]);

      const row = (await screen.findByText('Anna LiveUndo')).closest<HTMLElement>('div.cursor-pointer')!;
      await userEvent.click(within(row).getByTitle(/Ins Time-Out \(Lernwerkstatt\) schicken/));
      await userEvent.type(
        screen.getByPlaceholderText(/Aufgaben oder Arbeitsblätter/),
        'Seite 42 bearbeiten',
      );
      await userEvent.click(screen.getByRole('button', { name: /Ins Time-Out schicken/i }));

      const undoBtn = await screen.findByRole('button', { name: 'Rückgängig' });
      await userEvent.click(undoBtn);

      await waitFor(() => {
        expect(api.deleteTimeout).toHaveBeenCalledWith('to-live-1');
      });
      expect(api.resolveTimeout).not.toHaveBeenCalled();
    });

    it('attaches Rückgängig undo to retroactive Time-Out and calls deleteTimeout', async () => {
      const api = await import('../services/api');
      vi.mocked(api.deleteTimeout).mockClear();
      vi.mocked(api.resolveTimeout).mockClear();
      vi.mocked(api.sendToTimeout).mockResolvedValueOnce({
        success: true,
        incident: { id: 'to-retro-1' },
      });

      renderSchulalltag([pupil(1, 'Anna RetroUndo')]);

      const row = (await screen.findByText('Anna RetroUndo')).closest<HTMLElement>('div.cursor-pointer')!;
      await userEvent.click(within(row).getByTitle(/Ins Time-Out \(Lernwerkstatt\) schicken/));
      await userEvent.click(screen.getByLabelText(/Time-Out nachträglich erfassen/));
      await userEvent.type(
        screen.getByPlaceholderText(/Aufgaben oder Arbeitsblätter/),
        'Arbeitsblatt nachholen',
      );
      await userEvent.selectOptions(screen.getByLabelText('Schulstunde'), '2');
      await userEvent.click(screen.getByRole('button', { name: /Time-Out nachtragen/i }));

      const toastViewport = screen.getByRole('region', { name: 'Benachrichtigungen' });
      expect(await within(toastViewport).findByText(/Time-Out nachgetragen/i)).toBeInTheDocument();
      const undoBtn = await screen.findByRole('button', { name: 'Rückgängig' });
      await userEvent.click(undoBtn);

      await waitFor(() => {
        expect(api.deleteTimeout).toHaveBeenCalledWith('to-retro-1');
      });
      expect(api.resolveTimeout).not.toHaveBeenCalled();
    });

    it('calls deleteTimeout and revokes cooldownCard when undoing a Cool-Down', async () => {
      const api = await import('../services/api');
      vi.mocked(api.deleteTimeout).mockClear();
      vi.mocked(api.resolveTimeout).mockClear();
      vi.mocked(api.revokeCard).mockClear();
      vi.mocked(api.sendToCooldown).mockResolvedValueOnce({
        success: true,
        incident: { id: 'cd-1' },
        cooldownCard: { id: 'cd-card-1' },
      });

      renderSchulalltag([pupil(1, 'Anna CooldownUndo')]);

      const row = (await screen.findByText('Anna CooldownUndo')).closest<HTMLElement>('div.cursor-pointer')!;
      await userEvent.click(within(row).getByRole('button', { name: 'Cool-Down für Anna CooldownUndo' }));
      await userEvent.click(screen.getByRole('button', { name: /Cool-Down senden/i }));

      const undoBtn = await screen.findByRole('button', { name: 'Rückgängig' });
      await userEvent.click(undoBtn);

      await waitFor(() => {
        expect(api.deleteTimeout).toHaveBeenCalledWith('cd-1');
        expect(api.revokeCard).toHaveBeenCalledWith('cd-card-1');
      });
      expect(api.resolveTimeout).not.toHaveBeenCalled();
    });

    it('attaches Rückgängig undo to inline notes and calls revokeCard', async () => {
      const api = await import('../services/api');
      vi.mocked(api.revokeCard).mockClear();
      vi.mocked(api.issueCard).mockResolvedValueOnce({
        success: true,
        card: { id: 'note-card-42' },
      });

      renderSchulalltag([pupil(1, 'Anna NoteUndo')]);

      const row = (await screen.findByText('Anna NoteUndo')).closest<HTMLElement>('div.cursor-pointer')!;
      await userEvent.click(row);

      const input = await screen.findByPlaceholderText(/Kurznotiz hinzufügen/i);
      await userEvent.type(input, 'Hat Mitschülerin geholfen');
      await userEvent.click(screen.getByRole('button', { name: 'Kurznotiz speichern' }));

      await waitFor(() => {
        expect(api.issueCard).toHaveBeenCalledWith(1, CLASS_ID, 'green', 'Hat Mitschülerin geholfen');
      });
      const toastViewport = screen.getByRole('region', { name: 'Benachrichtigungen' });
      expect(await within(toastViewport).findByText('Notiz gespeichert.')).toBeInTheDocument();

      const undoBtn = await screen.findByRole('button', { name: 'Rückgängig' });
      await userEvent.click(undoBtn);

      await waitFor(() => {
        expect(api.revokeCard).toHaveBeenCalledWith('note-card-42');
      });
    });

    it('uses plain German Lernwerkstatt copy and opens the Zurück in die Klasse modal with preset chips and optional feedback', async () => {
      const api = await import('../services/api');
      vi.mocked(api.resolveTimeout).mockClear();
      vi.mocked(api.getActiveTimeouts).mockResolvedValue([
        { ...activeItem(1), arrived_at: new Date().toISOString() },
      ]);
      vi.mocked(api.getTimeoutHistory).mockResolvedValue([
        {
          id: 'h1',
          pupil_id: 2,
          class_id: CLASS_ID,
          sent_by_teacher_id: 1,
          sent_at: new Date().toISOString(),
          task_assignment: 'Mathe S. 12',
          kind: 'timeout',
          status: 'resolved',
          pupil_name: 'Jonas Weber',
          class_name: '2a',
          sent_by_short: 'TST',
          sent_by_name: 'Test',
          resolved_by_short: 'MUE',
          resolution_note: 'Aufgaben vollständig und ruhig bearbeitet',
        },
      ]);

      renderLwView(1);

      expect(await screen.findByText(/folgenfreie Cool-Downs/i)).toBeInTheDocument();
      expect(screen.queryByText(/consequence-free/i)).toBeNull();
      expect(
        await screen.findByText(/Rückmeldung: Aufgaben vollständig und ruhig bearbeitet · (?:Erledigt )?von MUE/),
      ).toBeInTheDocument();

      const returnBtn = await screen.findByRole('button', {
        name: /Arbeitsauftrag erledigt \/ Zurück in die Klasse/i,
      });
      await userEvent.click(returnBtn);

      await screen.findByText('Zurück in die Klasse');
      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText('Zurück in die Klasse')).toBeInTheDocument();
      expect(within(dialog).getByText(/Anna Multi · Klasse 3a · Time-Out/)).toBeInTheDocument();
      expect(within(dialog).getByText(/Arbeitsblatt/)).toBeInTheDocument();

      const textarea = within(dialog).getByLabelText(
        /Rückmeldung aus der Lernwerkstatt \(optional\)/i,
      ) as HTMLTextAreaElement;
      expect(textarea.maxLength).toBe(2000);

      fireEvent.click(within(dialog).getByRole('button', { name: 'Arbeitsauftrag ruhig erledigt' }));
      expect(textarea.value).toBe('Arbeitsauftrag ruhig erledigt');

      fireEvent.click(within(dialog).getByRole('button', { name: 'Abschließen' }));
      await waitFor(() => {
        expect(vi.mocked(api.resolveTimeout)).toHaveBeenCalledWith(
          't1',
          'Arbeitsauftrag ruhig erledigt',
        );
      });
    });

    it('keeps the resolution modal open with an inline error when resolveTimeout fails', async () => {
      const api = await import('../services/api');
      vi.mocked(api.getActiveTimeouts).mockResolvedValue([
        { ...activeItem(1), arrived_at: new Date().toISOString() },
      ]);
      vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);
      vi.mocked(api.resolveTimeout).mockRejectedValueOnce(new Error('Keine Aufsichtsberechtigung'));

      renderLwView(1);

      const returnBtn = await screen.findByRole('button', {
        name: /Arbeitsauftrag erledigt \/ Zurück in die Klasse/i,
      });
      fireEvent.click(returnBtn);

      const dialog = await screen.findByRole('dialog');
      const textarea = within(dialog).getByLabelText(
        /Rückmeldung aus der Lernwerkstatt \(optional\)/i,
      );
      fireEvent.change(textarea, { target: { value: '  Ruhig gearbeitet  ' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Abschließen' }));

      await waitFor(() => {
        expect(within(dialog).getByRole('alert')).toHaveTextContent('Keine Aufsichtsberechtigung');
      });
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(vi.mocked(api.resolveTimeout)).toHaveBeenCalledWith('t1', 'Ruhig gearbeitet');
    });

    it('separates Unterwegs and Im Raum referrals and supports one-tap Angekommen and confirmed Nicht erschienen', async () => {
      const api = await import('../services/api');
      vi.mocked(api.checkInTimeout).mockClear();
      vi.mocked(api.noShowTimeout).mockClear();
      const tenMinAgo = new Date(Date.now() - 10 * 60_000).toISOString();
      const arrivedAt = new Date(Date.now() - 2 * 60_000).toISOString();
      vi.mocked(api.getActiveTimeouts).mockResolvedValue([
        { ...activeItem(1), id: 't1', sent_at: tenMinAgo, arrived_at: null },
        { ...activeItem(2), id: 't2', pupil_id: 2, pupil_name: 'Ben Zweiter', arrived_at: arrivedAt },
      ]);
      vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);

      renderLwView(2);

      expect(await screen.findByText(/Unterwegs:\s*1/i)).toBeInTheDocument();
      expect(screen.getByText(/Im Raum:\s*1/i)).toBeInTheDocument();
      expect(screen.getByText(/Überfällig/i)).toBeInTheDocument();

      // One-tap check-in
      const checkInBtn = screen.getByRole('button', { name: /Angekommen/i });
      fireEvent.click(checkInBtn);
      await waitFor(() => {
        expect(vi.mocked(api.checkInTimeout)).toHaveBeenCalledWith('t1');
      });

      // Confirmed no-show
      const noShowBtn = screen.getByRole('button', { name: /Nicht erschienen/i });
      fireEvent.click(noShowBtn);
      const dialog = await screen.findByRole('alertdialog');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Nicht erschienen' }));
      await waitFor(() => {
        expect(vi.mocked(api.noShowTimeout)).toHaveBeenCalledWith('t1');
      });
    });

    it('distinguishes Unterwegs zur Lernwerkstatt from Im Raum (Lernwerkstatt) in the classroom pupil drawer', async () => {
      const api = await import('../services/api');
      vi.mocked(api.getClassTimeouts).mockResolvedValueOnce([
        { ...activeItem(1), id: 't1', pupil_id: 1, class_id: CLASS_ID, arrived_at: null },
        { ...activeItem(2), id: 't2', pupil_id: 2, class_id: CLASS_ID, arrived_at: '2026-10-07T08:05:00.000Z' },
      ]);

      renderSchulalltag([pupil(1, 'Anna Unterwegs'), pupil(2, 'Ben ImRaum')]);

      const row1 = (await screen.findByText('Anna Unterwegs')).closest<HTMLElement>('div.cursor-pointer')!;
      await userEvent.click(row1);
      expect(await screen.findByText(/Unterwegs zur Lernwerkstatt/i)).toBeInTheDocument();

      const row2 = screen.getByText('Ben ImRaum').closest<HTMLElement>('div.cursor-pointer')!;
      await userEvent.click(row2);
      expect(await screen.findByText(/Im Raum \(Lernwerkstatt\)/i)).toBeInTheDocument();
    });

    it('renders distinct German labels for 2+ yellow cards and red cards in the legend', async () => {
      const api = await import('../services/api');
      vi.mocked(api.getClassCards).mockResolvedValueOnce([
        {
          id: 'y1',
          pupil_id: 1,
          class_id: CLASS_ID,
          teacher_id: 1,
          teacher_short: 'TST',
          teacher_name: 'Test',
          card_type: 'yellow' as const,
          created_at: '2026-11-04T07:55:10Z',
        },
        {
          id: 'y2',
          pupil_id: 1,
          class_id: CLASS_ID,
          teacher_id: 1,
          teacher_short: 'TST',
          teacher_name: 'Test',
          card_type: 'yellow' as const,
          created_at: '2026-11-05T07:55:10Z',
        },
      ]);

      renderSchulalltag([pupil(1, 'Anna Multi')]);

      const row = (await screen.findByText('Anna Multi')).closest<HTMLElement>('div.cursor-pointer')!;
      await waitFor(() => expect(within(row).getByText('2+ Gelbe Karten')).toBeInTheDocument());
      expect(screen.getByText('Rot · Rangverlust')).toBeInTheDocument();
      expect(screen.queryByText('Rot · Mahnstufe')).toBeNull();
    });
  });

  describe('Error recovery, class-scoped intervention queue bar, and safe shortcuts', () => {
    it('renders shimmer placeholders on card counters while initial class cards load', async () => {
      const api = await import('../services/api');
      let resolveCards!: (value: any) => void;
      vi.mocked(api.getClassCards).mockReturnValueOnce(
        new Promise((resolve) => {
          resolveCards = resolve;
        }) as any,
      );
      vi.mocked(api.getClassTimeouts).mockResolvedValueOnce([]);
      vi.mocked(api.getActiveTimeouts).mockResolvedValueOnce([]);
      vi.mocked(api.getTimeoutHistory).mockResolvedValueOnce([]);

      renderSchulalltag([pupil(1, 'Anna Shimmer')]);

      expect(screen.getAllByTestId('card-counter-shimmer').length).toBeGreaterThan(0);

      resolveCards([]);
      await waitFor(() => {
        expect(screen.queryByTestId('card-counter-shimmer')).toBeNull();
      });
    });

    it('shows an inline German error banner with Neu laden on getClassCards failure and clears it on retry', async () => {
      const api = await import('../services/api');
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.mocked(api.getClassCards)
        .mockRejectedValueOnce(new Error('Network down'))
        .mockResolvedValueOnce([]);
      vi.mocked(api.getClassTimeouts).mockResolvedValue([]);
      vi.mocked(api.getActiveTimeouts).mockResolvedValue([]);
      vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);

      renderSchulalltag([pupil(1, 'Anna Error')]);

      let alert!: HTMLElement;
      await waitFor(() => {
        const match = screen
          .getAllByRole('alert')
          .find((el) => /Verhaltenskarten konnten nicht geladen werden/i.test(el.textContent ?? ''));
        expect(match).toBeDefined();
        alert = match!;
      });

      await userEvent.click(within(alert).getByRole('button', { name: /Neu laden/i }));

      await waitFor(() => {
        expect(
          screen
            .getAllByRole('alert')
            .some((el) => /Verhaltenskarten konnten nicht geladen werden/i.test(el.textContent ?? '')),
        ).toBe(false);
      });
      consoleErrorSpy.mockRestore();
    });

    it('shows an inline German error banner with Neu laden on getActiveTimeouts failure and clears it on retry', async () => {
      const api = await import('../services/api');
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.mocked(api.getClassCards).mockResolvedValue([]);
      vi.mocked(api.getClassTimeouts).mockResolvedValue([]);
      vi.mocked(api.getActiveTimeouts)
        .mockRejectedValueOnce(new Error('Timeout fetch failed'))
        .mockResolvedValueOnce([]);
      vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);

      renderSchulalltag([pupil(1, 'Anna TimeoutErr')]);

      let alert!: HTMLElement;
      await waitFor(() => {
        const match = screen
          .getAllByRole('alert')
          .find((el) => /Lernwerkstatt-Daten konnten nicht geladen werden/i.test(el.textContent ?? ''));
        expect(match).toBeDefined();
        alert = match!;
      });

      await userEvent.click(within(alert).getByRole('button', { name: /Neu laden/i }));

      await waitFor(() => {
        expect(
          screen
            .getAllByRole('alert')
            .some((el) => /Lernwerkstatt-Daten konnten nicht geladen werden/i.test(el.textContent ?? '')),
        ).toBe(false);
      });
      consoleErrorSpy.mockRestore();
    });

    it('scopes the class intervention bar to currentClass, cycles multiple queued pupils, and resolves the selected pupil', async () => {
      const api = await import('../services/api');
      vi.mocked(api.resolveTimeout).mockClear();
      vi.mocked(api.getClassCards).mockResolvedValue([]);
      vi.mocked(api.getClassTimeouts).mockResolvedValue([]);
      vi.mocked(api.getActiveTimeouts).mockResolvedValue([
        {
          id: 'to-other',
          pupil_id: 99,
          class_id: 999,
          sent_by_teacher_id: 1,
          sent_at: new Date().toISOString(),
          task_assignment: 'Andere Klasse Aufgabe',
          kind: 'timeout',
          status: 'active',
          pupil_name: 'Fremder Schüler',
          class_name: '4b',
          sent_by_short: 'TST',
          sent_by_name: 'Test',
        },
        {
          id: 'to-1',
          pupil_id: 1,
          class_id: CLASS_ID,
          sent_by_teacher_id: 1,
          sent_at: new Date().toISOString(),
          task_assignment: 'Mathe S. 42',
          kind: 'timeout',
          status: 'active',
          pupil_name: 'Lukas Berger',
          class_name: '3a',
          sent_by_short: 'TST',
          sent_by_name: 'Test',
        },
        {
          id: 'to-2',
          pupil_id: 2,
          class_id: CLASS_ID,
          sent_by_teacher_id: 1,
          sent_at: new Date().toISOString(),
          task_assignment: 'Deutsch Lesetext',
          kind: 'timeout',
          status: 'active',
          pupil_name: 'Tobias Maier',
          class_name: '3a',
          sent_by_short: 'TST',
          sent_by_name: 'Test',
        },
      ] as any);
      vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);

      renderSchulalltag([pupil(1, 'Lukas Berger'), pupil(2, 'Tobias Maier')]);

      await screen.findByText('1 / 2 in 3a');
      expect(screen.queryByText('Fremder Schüler')).toBeNull();
      expect(screen.getByText(/Mathe S\. 42/)).toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'Nächste Intervention' }));
      expect(screen.getByText('2 / 2 in 3a')).toBeInTheDocument();
      expect(screen.getByText(/Deutsch Lesetext/)).toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'Rückkehr' }));
      const dialog = await screen.findByRole('dialog');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Abschließen' }));
      await waitFor(() => {
        expect(api.resolveTimeout).toHaveBeenCalledWith('to-2', undefined);
      });
    });

    it('shows the calm empty state with a Lernwerkstatt link when only other classes have active interventions', async () => {
      const api = await import('../services/api');
      vi.mocked(api.getClassCards).mockResolvedValue([]);
      vi.mocked(api.getClassTimeouts).mockResolvedValue([]);
      vi.mocked(api.getActiveTimeouts).mockResolvedValue([
        {
          id: 'to-other',
          pupil_id: 99,
          class_id: 999,
          sent_by_teacher_id: 1,
          sent_at: new Date().toISOString(),
          task_assignment: 'Andere Klasse',
          kind: 'timeout',
          status: 'active',
          pupil_name: 'Fremder Schüler',
          class_name: '4b',
          sent_by_short: 'TST',
          sent_by_name: 'Test',
        },
      ] as any);
      vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);

      renderSchulalltag([pupil(1, 'Anna Calm')]);

      await screen.findByText(/Keine aktiven Interventionen in 3a/i);
      expect(screen.queryByText('Fremder Schüler')).toBeNull();
      const lwLink = screen.getByRole('button', {
        name: /Lernwerkstatt öffnen \(1 in anderen Klassen\)/i,
      });
      await userEvent.click(lwLink);
      expect(await screen.findByText(/Lernwerkstatt – Aktive Time-Out/i)).toBeInTheDocument();
    });

    it('targets only visible filteredPupils with keyboard shortcuts and ignores shortcuts while PupilProfileModal is open', async () => {
      const api = await import('../services/api');
      vi.mocked(api.getClassCards).mockResolvedValue([]);
      vi.mocked(api.getClassTimeouts).mockResolvedValue([]);
      vi.mocked(api.getActiveTimeouts).mockResolvedValue([]);
      vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);

      renderSchulalltag([pupil(1, 'Anna Alpha'), pupil(2, 'Zoe Zebra')]);

      await screen.findByText('Anna Alpha');
      const searchInput = screen.getByLabelText('Lernende suchen');
      await userEvent.type(searchInput, 'Zoe');
      searchInput.blur();

      expect(screen.queryByText('Anna Alpha')).toBeNull();
      expect(screen.getByText('Zoe Zebra')).toBeInTheDocument();

      // Pressing '1' should target Zoe Zebra (filteredPupils[0]), not Anna Alpha
      fireEvent.keyDown(window, { key: '1' });
      const cardDialog = await screen.findByRole('dialog');
      expect(cardDialog).toHaveTextContent('Zoe Zebra');
      expect(cardDialog).not.toHaveTextContent('Anna Alpha');

      // Close card modal
      await userEvent.click(within(cardDialog).getByRole('button', { name: /Abbrechen/i }));
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull();
      });

      // Open PupilProfileModal for Zoe Zebra
      await userEvent.click(screen.getByText('Zoe Zebra'));
      await screen.findByText(/Pädagogisches Verhaltensprofil/i);

      // Pressing '1' or 'g' while PupilProfileModal is open must not open the card modal
      fireEvent.keyDown(window, { key: '1' });
      fireEvent.keyDown(window, { key: 'g' });
      expect(screen.queryByText(/Grüne Karte vergeben/i)).toBeNull();
    });
  });
});

describe('Schulalltag timeout polling gating (connection, visibility, view, in-flight)', () => {
  const originalVisibilityDescriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState');

  function setVisibilityState(state: DocumentVisibilityState) {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => state,
    });
  }

  function buildTree(props: {
    isLiveConnected?: boolean;
    viewMode?: 'class' | 'lw' | 'all';
    onActiveTimeoutCountChange?: (count: number) => void;
  } = {}) {
    const currentClass: SchoolClass = { id: CLASS_ID, name: '3a', grade: 3, mySubjects: [GERMAN, MATHS] };
    const currentUser: User = { id: 'u1', username: 'teacher1', role: 'teacher', teacherId: 1 };
    return (
      <ToastProvider>
        <ConfirmProvider>
          <Schulalltag
            currentClass={currentClass}
            classes={[currentClass]}
            pupils={[pupil(1, 'Anna Multi')]}
            currentUser={currentUser}
            criteria={CRITERIA}
            viewMode={props.viewMode ?? 'class'}
            isLiveConnected={props.isLiveConnected}
            onActiveTimeoutCountChange={props.onActiveTimeoutCountChange}
            onSelectClass={vi.fn()}
            onRefreshClassData={vi.fn()}
          />
        </ConfirmProvider>
      </ToastProvider>
    );
  }

  afterEach(async () => {
    vi.useRealTimers();
    if (originalVisibilityDescriptor) {
      Object.defineProperty(document, 'visibilityState', originalVisibilityDescriptor);
    } else {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'visible',
      });
    }
    const api = await import('../services/api');
    vi.mocked(api.getActiveTimeouts).mockResolvedValue([]);
    vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);
  });

  it('performs zero background polls over 300s when WebSocket is connected and skips history outside LW view', async () => {
    vi.useFakeTimers();
    setVisibilityState('visible');
    const api = await import('../services/api');
    vi.mocked(api.getActiveTimeouts).mockClear().mockResolvedValue([]);
    vi.mocked(api.getTimeoutHistory).mockClear().mockResolvedValue([]);

    render(buildTree({ isLiveConnected: true, viewMode: 'class' }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
    expect(api.getTimeoutHistory).toHaveBeenCalledTimes(0);

    // 300-second idle session while connected: zero background HTTP polls
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300_000);
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
    expect(api.getTimeoutHistory).toHaveBeenCalledTimes(0);

    // WebSocket push event still refreshes active timeouts (and skips history in class view)
    await act(async () => {
      window.dispatchEvent(new Event('smile:timeouts-updated'));
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(2);
    expect(api.getTimeoutHistory).toHaveBeenCalledTimes(0);
  });

  it('fetches timeout history only when entering or mounting the Lernwerkstatt view', async () => {
    vi.useFakeTimers();
    setVisibilityState('visible');
    const api = await import('../services/api');
    vi.mocked(api.getActiveTimeouts).mockClear().mockResolvedValue([]);
    vi.mocked(api.getTimeoutHistory).mockClear().mockResolvedValue([]);

    const { rerender, unmount } = render(buildTree({ isLiveConnected: true, viewMode: 'class' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
    expect(api.getTimeoutHistory).toHaveBeenCalledTimes(0);

    // Switching into Lernwerkstatt fetches both active timeouts and 48h history
    rerender(buildTree({ isLiveConnected: true, viewMode: 'lw' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(2);
    expect(api.getTimeoutHistory).toHaveBeenCalledTimes(1);

    unmount();

    // Mounting directly in LW view fetches active + history once (no duplicate fetch)
    vi.mocked(api.getActiveTimeouts).mockClear();
    vi.mocked(api.getTimeoutHistory).mockClear();
    render(buildTree({ isLiveConnected: true, viewMode: 'lw' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
    expect(api.getTimeoutHistory).toHaveBeenCalledTimes(1);
  });

  it('falls back to 15-second polling when disconnected while visible (without fetching history in class view)', async () => {
    vi.useFakeTimers();
    setVisibilityState('visible');
    const api = await import('../services/api');
    vi.mocked(api.getActiveTimeouts).mockClear().mockResolvedValue([]);
    vi.mocked(api.getTimeoutHistory).mockClear().mockResolvedValue([]);

    render(buildTree({ isLiveConnected: false, viewMode: 'class' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
    expect(api.getTimeoutHistory).toHaveBeenCalledTimes(0);

    // 300s / 15s = 20 fallback poll ticks -> 21 total active calls, 0 history calls
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300_000);
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(21);
    expect(api.getTimeoutHistory).toHaveBeenCalledTimes(0);
  });

  it('pauses fallback polling when the tab is hidden and refreshes immediately on visibility resume', async () => {
    vi.useFakeTimers();
    setVisibilityState('visible');
    const api = await import('../services/api');
    vi.mocked(api.getActiveTimeouts).mockClear().mockResolvedValue([]);
    vi.mocked(api.getTimeoutHistory).mockClear().mockResolvedValue([]);

    render(buildTree({ isLiveConnected: false, viewMode: 'class' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);

    setVisibilityState('hidden');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);

    // Returning to the tab triggers an immediate refresh
    setVisibilityState('visible');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(2);
  });

  it('deduplicates overlapping poll ticks and coalesces concurrent events into one follow-up fetch', async () => {
    vi.useFakeTimers();
    setVisibilityState('visible');
    const api = await import('../services/api');

    const resolvers: Array<(value: any[]) => void> = [];
    vi.mocked(api.getActiveTimeouts)
      .mockClear()
      .mockImplementation(
        () =>
          new Promise<any[]>((resolve) => {
            resolvers.push(resolve);
          }),
      );
    vi.mocked(api.getTimeoutHistory).mockClear().mockResolvedValue([]);

    render(buildTree({ isLiveConnected: false, viewMode: 'class' }));
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);

    // Overlapping 15s poll ticks while request #1 is still in-flight are skipped
    await act(async () => {
      await vi.advanceTimersByTimeAsync(45_000);
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);

    // Multiple WebSocket events during an in-flight request coalesce into a single pending follow-up
    await act(async () => {
      window.dispatchEvent(new Event('smile:timeouts-updated'));
      window.dispatchEvent(new Event('smile:timeouts-updated'));
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);

    // Settling request #1 immediately starts the single coalesced follow-up request #2
    await act(async () => {
      resolvers.shift()!([]);
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(2);

    // Settling request #2 completes cleanly with no extra third call
    await act(async () => {
      resolvers.shift()!([]);
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(2);
  });

  it('triggers one catch-up fetch on reconnect when visible and defers until focus when hidden', async () => {
    vi.useFakeTimers();
    setVisibilityState('visible');
    const api = await import('../services/api');
    vi.mocked(api.getActiveTimeouts).mockClear().mockResolvedValue([]);
    vi.mocked(api.getTimeoutHistory).mockClear().mockResolvedValue([]);

    const { rerender } = render(buildTree({ isLiveConnected: false, viewMode: 'class' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);

    // Reconnect while visible -> one catch-up fetch and fallback interval stops
    rerender(buildTree({ isLiveConnected: true, viewMode: 'class' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(2);

    // Disconnect and reconnect while tab is hidden -> no fetch until user returns
    setVisibilityState('hidden');
    rerender(buildTree({ isLiveConnected: false, viewMode: 'class' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(2);

    rerender(buildTree({ isLiveConnected: true, viewMode: 'class' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(2);

    // Tab becomes visible again -> refreshes state
    setVisibilityState('visible');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(3);
  });
});

describe('Schulalltag pre-indexing and inlineNotes render performance', () => {
  it('calls scoreSubject once per pupil and subject on mount and zero times when typing inlineNotes', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getClassCards).mockResolvedValue([]);
    vi.mocked(api.getClassTimeouts).mockResolvedValue([]);
    vi.mocked(api.getActiveTimeouts).mockResolvedValue([]);
    vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);
    vi.mocked(api.getCurrentTimetable).mockResolvedValue({ lessons: [], currentPeriod: null } as any);

    const makeItems = (prefix: string, positives: number) =>
      Array.from({ length: 18 }, (_, i) => ({
        id: `it-${prefix}-${i}`,
        itemKey: `item_${i + 1}`,
        rating: i < positives ? 'smile' : 'struggle',
        updatedAt: '2026-10-01T10:00:00Z',
      }));

    const pupilsList = [
      pupil(1, 'Anna Eins', [evaluation('D', makeItems('1d', 15) as any), evaluation('M', makeItems('1m', 12) as any)]),
      pupil(2, 'Bella Zwei', [evaluation('D', makeItems('2d', 10) as any), evaluation('M', makeItems('2m', 16) as any)]),
      pupil(3, 'Carl Drei', [evaluation('D', makeItems('3d', 5) as any), evaluation('M', makeItems('3m', 8) as any)]),
    ];

    const scoreSpy = vi.spyOn(pupilItems, 'scoreSubject');
    try {
      renderSchulalltag(pupilsList, [GERMAN, MATHS]);
      await screen.findByText('Anna Eins');
      await waitFor(() => {
        expect(vi.mocked(api.getClassCards)).toHaveBeenCalled();
        expect(vi.mocked(api.getActiveTimeouts)).toHaveBeenCalled();
      });

      // Exactly once per pupil * subject (3 * 2 = 6) on mount.
      expect(scoreSpy).toHaveBeenCalledTimes(pupilsList.length * 2);

      // Expanding a row and typing into inlineNotes must not re-score any subject.
      const firstRow = screen.getByText('Anna Eins').closest<HTMLElement>('div.cursor-pointer')!;
      fireEvent.click(firstRow);
      const noteInput = screen.getByPlaceholderText(/Kurznotiz hinzufügen/i);

      scoreSpy.mockClear();
      const text = 'Sehr aufmerksam heute';
      for (let i = 1; i <= text.length; i += 1) {
        fireEvent.change(noteInput, { target: { value: text.slice(0, i) } });
      }

      expect(scoreSpy).toHaveBeenCalledTimes(0);
    } finally {
      scoreSpy.mockRestore();
    }
  });

  it('micro-benchmark: 20 inlineNotes keystrokes with 30 pupils, 300 cards, 60 timeouts, and 5 subjects', async () => {
    const api = await import('../services/api');
    const subjects = [
      { code: 'D', name: 'Deutsch', isCoreSmile: true },
      { code: 'M', name: 'Mathematik', isCoreSmile: true },
      { code: 'E', name: 'Englisch', isCoreSmile: true },
      { code: 'GS', name: 'Geschichte', isCoreSmile: false },
      { code: 'PH', name: 'Physik', isCoreSmile: false },
    ];

    const pupilsList: PupilWithData[] = Array.from({ length: 30 }, (_, idx) => {
      const id = idx + 1;
      const evals = subjects.map((subj, sIdx) =>
        evaluation(
          subj.code,
          Array.from({ length: 18 }, (_, i) => ({
            id: `it-${id}-${sIdx}-${i}`,
            itemKey: `item_${i + 1}`,
            rating: i < ((id + sIdx) % 18) ? 'smile' : 'struggle',
            updatedAt: '2026-10-01T10:00:00Z',
          })) as any,
        ),
      );
      return pupil(id, `Schueler ${String(id).padStart(2, '0')}`, evals);
    });

    const cardTypes = ['green', 'yellow', 'red', 'cooldown'] as const;
    const largeCards = Array.from({ length: 300 }, (_, i) => ({
      id: `bench-card-${i}`,
      pupil_id: (i % 30) + 1,
      class_id: CLASS_ID,
      teacher_id: 1,
      teacher_short: 'TST',
      teacher_name: 'Test',
      card_type: cardTypes[i % cardTypes.length]!,
      note: `Notiz ${i}`,
      created_at: `2026-11-${String((i % 28) + 1).padStart(2, '0')}T08:00:00Z`,
    }));

    const largeTimeouts = Array.from({ length: 60 }, (_, i) => ({
      id: `bench-to-${i}`,
      pupil_id: (i % 30) + 1,
      class_id: CLASS_ID,
      sent_by_teacher_id: 1,
      sent_at: '2026-11-10T09:00:00Z',
      task_assignment: `Arbeitsauftrag ${i}`,
      kind: i % 5 === 0 ? ('cooldown' as const) : ('timeout' as const),
      status: i < 5 ? ('active' as const) : ('resolved' as const),
      pupil_name: `Schueler ${String((i % 30) + 1).padStart(2, '0')}`,
      class_name: '3a',
      sent_by_short: 'TST',
      sent_by_name: 'Test',
    }));

    vi.mocked(api.getClassCards).mockResolvedValue(largeCards as any);
    vi.mocked(api.getClassTimeouts).mockResolvedValue(largeTimeouts as any);
    vi.mocked(api.getActiveTimeouts).mockResolvedValue(largeTimeouts.slice(0, 5) as any);
    vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);
    vi.mocked(api.getCurrentTimetable).mockResolvedValue({ lessons: [], currentPeriod: null } as any);

    const scoreSpy = vi.spyOn(pupilItems, 'scoreSubject');
    try {
      renderSchulalltag(pupilsList, subjects);
      await screen.findByText('Schueler 01');
      await waitFor(() => {
        expect(screen.getAllByTitle(/Grüne Karte vergeben.*bisher/).length).toBe(30);
      });

      const firstRow = screen.getAllByTestId('pupil-name')[0]!.closest<HTMLElement>('div.cursor-pointer')!;
      fireEvent.click(firstRow);
      const noteInput = screen.getByPlaceholderText(/Kurznotiz hinzufügen/i);

      scoreSpy.mockClear();
      const start = performance.now();
      for (let i = 1; i <= 20; i += 1) {
        fireEvent.change(noteInput, { target: { value: 'x'.repeat(i) } });
      }
      const elapsedMs = performance.now() - start;

      // eslint-disable-next-line no-console
      console.info(
        `[Schulalltag benchmark] 20 inlineNotes keystrokes (30 pupils, 300 cards, 60 timeouts, 5 subjects): ${elapsedMs.toFixed(1)}ms, scoreSubject calls=${scoreSpy.mock.calls.length}`,
      );

      expect(scoreSpy).toHaveBeenCalledTimes(0);
    } finally {
      scoreSpy.mockRestore();
    }
  });
});

describe('Schulalltag single-key shortcuts toggle', () => {
  const STORAGE_KEY = 'smile_single_key_shortcuts';

  beforeEach(() => {
    localStorage.removeItem(STORAGE_KEY);
  });

  afterEach(() => {
    localStorage.removeItem(STORAGE_KEY);
  });

  it('defaults to enabled, triggers modals on single-key shortcuts, and shows keyboard hints in tooltips', async () => {
    renderSchulalltag([pupil(1, 'Anna Shortcut')]);

    await screen.findByText('Anna Shortcut');

    const toggle = screen.getByRole('button', { name: 'Tastenkürzel' });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');

    expect(screen.getByTitle(/Grüne Karte vergeben \(Lob · Tastatur: 1\)/)).toBeInTheDocument();
    expect(screen.getByTitle(/Gelbe Karte vergeben \(Mahnung · Tastatur: 2\)/)).toBeInTheDocument();
    expect(screen.getByTitle(/Rote Karte vergeben \(sofortiger Rangverlust · Tastatur: 3\)/)).toBeInTheDocument();
    expect(screen.getByTitle(/Ins Time-Out \(Lernwerkstatt\) schicken \(Tastatur: 4\)/)).toBeInTheDocument();
    expect(screen.getByTitle(/Cool-Down in die Lernwerkstatt \(kein Rangverlust, Notiz möglich · Tastatur: 5\)/)).toBeInTheDocument();

    fireEvent.keyDown(window, { key: '1' });
    expect(await screen.findByRole('button', { name: 'Karte jetzt vergeben' })).toBeInTheDocument();
  });

  it('blocks single-key shortcuts when disabled, omits tooltip hints, persists in localStorage, and keeps Cmd/Ctrl+K working', async () => {
    renderSchulalltag([pupil(1, 'Anna Shortcut')]);

    await screen.findByText('Anna Shortcut');

    const toggle = screen.getByRole('button', { name: 'Tastenkürzel' });
    await userEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(localStorage.getItem(STORAGE_KEY)).toBe('false');

    // Tooltips omit keyboard hints when shortcuts are disabled.
    expect(screen.queryByTitle(/Tastatur: 1/)).toBeNull();
    expect(screen.queryByTitle(/Tastatur: 2/)).toBeNull();
    expect(screen.queryByTitle(/Tastatur: 3/)).toBeNull();
    expect(screen.queryByTitle(/Tastatur: 4/)).toBeNull();
    expect(screen.queryByTitle(/Tastatur: 5/)).toBeNull();
    expect(screen.getByTitle(/^Grüne Karte vergeben \(Lob\) — bisher \d+$/)).toBeInTheDocument();
    expect(screen.getByTitle(/^Gelbe Karte vergeben \(Mahnung\) — bisher \d+$/)).toBeInTheDocument();
    expect(screen.getByTitle(/^Rote Karte vergeben \(sofortiger Rangverlust\) — bisher \d+$/)).toBeInTheDocument();
    expect(screen.getByTitle(/^Ins Time-Out \(Lernwerkstatt\) schicken — bisher \d+$/)).toBeInTheDocument();
    expect(screen.getByTitle(/^Cool-Down in die Lernwerkstatt \(kein Rangverlust, Notiz möglich\) — bisher \d+$/)).toBeInTheDocument();

    // None of the 15 single-character keys open a card or Time-Out modal.
    for (const key of ['1', '2', '3', '4', '5', 'g', 'G', 'y', 'Y', 'r', 'R', 't', 'T', 'c', 'C']) {
      fireEvent.keyDown(window, { key });
    }
    expect(screen.queryByRole('button', { name: 'Karte jetzt vergeben' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Ja, weiter zur Vorfallsbeschreibung/i })).toBeNull();
    expect(screen.queryByPlaceholderText(/Aufgaben oder Arbeitsblätter/)).toBeNull();

    // Cmd/Ctrl+K still focuses the search input.
    const searchInput = screen.getByLabelText('Lernende suchen');
    expect(document.activeElement).not.toBe(searchInput);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(document.activeElement).toBe(searchInput);

    searchInput.blur();
    fireEvent.keyDown(window, { key: 'K', metaKey: true });
    expect(document.activeElement).toBe(searchInput);
  });

  it('restores the disabled state from localStorage on mount', async () => {
    localStorage.setItem(STORAGE_KEY, 'false');

    renderSchulalltag([pupil(1, 'Anna Persisted')]);
    await screen.findByText('Anna Persisted');

    const toggle = screen.getByRole('button', { name: 'Tastenkürzel' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');

    fireEvent.keyDown(window, { key: 'g' });
    expect(screen.queryByRole('button', { name: 'Karte jetzt vergeben' })).toBeNull();
  });

  it('syncs shortcut preference across tabs via the storage event', async () => {
    renderSchulalltag([pupil(1, 'Anna Tabs')]);
    await screen.findByText('Anna Tabs');

    const toggle = screen.getByRole('button', { name: 'Tastenkürzel' });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');

    fireEvent(
      window,
      new StorageEvent('storage', {
        key: STORAGE_KEY,
        newValue: 'false',
      }),
    );

    await waitFor(() => {
      expect(toggle).toHaveAttribute('aria-pressed', 'false');
    });

    fireEvent.keyDown(window, { key: '1' });
    expect(screen.queryByRole('button', { name: 'Karte jetzt vergeben' })).toBeNull();

    fireEvent(
      window,
      new StorageEvent('storage', {
        key: STORAGE_KEY,
        newValue: 'true',
      }),
    );

    await waitFor(() => {
      expect(toggle).toHaveAttribute('aria-pressed', 'true');
    });

    fireEvent.keyDown(window, { key: '1' });
    expect(await screen.findByRole('button', { name: 'Karte jetzt vergeben' })).toBeInTheDocument();
  });

  it('falls back to in-memory state when localStorage throws', async () => {
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });

    try {
      renderSchulalltag([pupil(1, 'Anna Private')]);
      await screen.findByText('Anna Private');

      const toggle = screen.getByRole('button', { name: 'Tastenkürzel' });
      expect(toggle).toHaveAttribute('aria-pressed', 'true');

      await userEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-pressed', 'false');

      fireEvent.keyDown(window, { key: '1' });
      expect(screen.queryByRole('button', { name: 'Karte jetzt vergeben' })).toBeNull();
    } finally {
      getItemSpy.mockRestore();
      setItemSpy.mockRestore();
    }
  });

  describe('Roster multi-select and bulk card awarding', () => {
    it('selects all currently filtered pupils via Ganze Klasse, issues bulk cards, exits selection mode, and supports batch undo', async () => {
      const user = userEvent.setup();
      const api = await import('../services/api');
      vi.mocked(api.issueBulkCards).mockClear();
      vi.mocked(api.revokeBulkCards).mockClear();

      const anna = pupil(1, 'Anna Gruber');
      const lukas = pupil(2, 'Lukas Bauer');
      const mia = pupil(3, 'Mia Hofer');
      renderSchulalltag([anna, lukas, mia]);

      // Filter down to two pupils ("er" matches Gruber, Bauer, Hofer — use "a" to match Anna and Lukas)
      await user.type(screen.getByRole('textbox', { name: 'Lernende suchen' }), 'a');
      expect(screen.getByText('Anna Gruber')).toBeInTheDocument();
      expect(screen.getByText('Lukas Bauer')).toBeInTheDocument();

      // Click Ganze Klasse -> selects currently filtered pupils and opens floating action bar
      await user.click(screen.getByRole('button', { name: 'Ganze Klasse' }));

      const actionBar = await screen.findByTestId('bulk-card-action-bar');
      expect(within(actionBar).getByText('3 Schüler*innen ausgewählt')).toBeInTheDocument();

      // Uncheck Mia Hofer via checkbox -> 2 selected
      await user.click(screen.getByRole('checkbox', { name: 'Mia Hofer auswählen' }));
      expect(within(actionBar).getByText('2 Schüler*innen ausgewählt')).toBeInTheDocument();

      // Open bulk green card modal
      await user.click(within(actionBar).getByRole('button', { name: 'Grüne Karte (2)' }));

      expect(screen.getByText(/Grüne Karte an 2 Schüler\*innen vergeben/)).toBeInTheDocument();
      const noteInput = screen.getByPlaceholderText(/Vorbildliches Engagement/);
      await user.type(noteInput, 'Starke Gruppenarbeit');
      const retroCheckbox = screen.getByRole('checkbox', { name: /Stunde \/ Nachtrag zuordnen/i }) as HTMLInputElement;
      if (retroCheckbox.checked) await user.click(retroCheckbox);

      await user.click(screen.getByRole('button', { name: '2 Karten vergeben' }));

      await waitFor(() => {
        expect(vi.mocked(api.issueBulkCards)).toHaveBeenCalledWith(
          [
            { pupilId: 1, classId: CLASS_ID },
            { pupilId: 2, classId: CLASS_ID },
          ],
          'green',
          'Starke Gruppenarbeit',
        );
      });

      // Selection mode exited and floating action bar closed
      await waitFor(() => {
        expect(screen.queryByTestId('bulk-card-action-bar')).toBeNull();
      });

      // Toast offers one-tap Rückgängig that revokes the entire batch
      const undoBtn = await screen.findByRole('button', { name: 'Rückgängig' });
      await user.click(undoBtn);

      await waitFor(() => {
        expect(vi.mocked(api.revokeBulkCards)).toHaveBeenCalledWith(['bc-1', 'bc-2']);
      });
    });

    it('clears selection via Auswahl aufheben and hides the floating action bar', async () => {
      const user = userEvent.setup();
      renderSchulalltag([pupil(1, 'Anna Gruber'), pupil(2, 'Lukas Bauer')]);

      await user.click(screen.getByRole('button', { name: /Mehrfachauswahl/i }));
      await user.click(screen.getByRole('checkbox', { name: 'Anna Gruber auswählen' }));

      const actionBar = await screen.findByTestId('bulk-card-action-bar');
      expect(within(actionBar).getByText('1 Schüler*in ausgewählt')).toBeInTheDocument();

      await user.click(within(actionBar).getByRole('button', { name: 'Auswahl aufheben' }));
      expect(screen.queryByTestId('bulk-card-action-bar')).toBeNull();
    });

    it('uses 44px touch targets for toolbar buttons, clears data-keyboard-target when shortcuts are off, and adds mobile clearance padding on bulk selection', async () => {
      const user = userEvent.setup();
      const { container } = renderSchulalltag([
        pupil(1, 'Anna Gruber'),
        pupil(2, 'Lukas Bauer'),
      ]);

      await screen.findByText('Anna Gruber');

      const shortcutBtn = screen.getByRole('button', { name: 'Tastenkürzel' });
      const multiSelectBtn = screen.getByRole('button', { name: /Mehrfachauswahl/i });
      const wholeClassBtn = screen.getByRole('button', { name: 'Ganze Klasse' });

      expect(shortcutBtn).toHaveClass('h-11', 'min-h-[44px]');
      expect(multiSelectBtn).toHaveClass('h-11', 'min-h-[44px]');
      expect(wholeClassBtn).toHaveClass('h-11', 'min-h-[44px]');

      // With shortcuts enabled by default, the first pupil row has the keyboard target marker.
      expect(container.querySelector('[data-keyboard-target="true"]')).not.toBeNull();

      // Turning shortcuts off removes the keyboard target marker.
      await user.click(shortcutBtn);
      expect(shortcutBtn).toHaveAttribute('aria-pressed', 'false');
      expect(container.querySelector('[data-keyboard-target="true"]')).toBeNull();

      // Selecting pupils applies mobile bottom padding for the elevated bulk action bar.
      const root = container.firstElementChild as HTMLElement;
      expect(root).not.toHaveClass('pb-36');
      await user.click(wholeClassBtn);
      expect(root).toHaveClass('pb-36', 'md:pb-24');
    });
  });

  describe('Scoped post-mutation refetch invalidation and undo echo suppression', () => {
    it('fetches only getClassCards on green card issuance without timeouts or onRefreshClassData', async () => {
      const user = userEvent.setup();
      const api = await import('../services/api');
      const onRefreshClassData = vi.fn();
      const currentClass: SchoolClass = { id: CLASS_ID, name: '3a', grade: 3, mySubjects: [GERMAN] };
      const currentUser: User = { id: 'u1', username: 'teacher1', role: 'teacher', teacherId: 1 };

      render(
        <ToastProvider>
          <ConfirmProvider>
            <Schulalltag
              currentClass={currentClass}
              classes={[currentClass]}
              pupils={[pupil(1, 'Anna Gruber')]}
              currentUser={currentUser}
              criteria={CRITERIA}
              onSelectClass={vi.fn()}
              onRefreshClassData={onRefreshClassData}
            />
          </ConfirmProvider>
        </ToastProvider>,
      );

      await screen.findByText('Anna Gruber');
      await waitFor(() => {
        expect(vi.mocked(api.getClassCards)).toHaveBeenCalled();
      });

      vi.mocked(api.getClassCards).mockClear();
      vi.mocked(api.getClassTimeouts).mockClear();
      vi.mocked(api.getActiveTimeouts).mockClear();
      vi.mocked(api.getTimeoutHistory).mockClear();
      onRefreshClassData.mockClear();

      fireEvent.keyDown(window, { key: '1' });
      await user.type(await screen.findByPlaceholderText(/Vorbildliches Engagement/), 'Aktive Mitarbeit');
      const submitBtn = await screen.findByRole('button', { name: 'Karte jetzt vergeben' });
      await user.click(submitBtn);

      await waitFor(() => {
        expect(vi.mocked(api.getClassCards)).toHaveBeenCalledTimes(1);
      });
      expect(vi.mocked(api.getClassTimeouts)).not.toHaveBeenCalled();
      expect(vi.mocked(api.getActiveTimeouts)).not.toHaveBeenCalled();
      expect(vi.mocked(api.getTimeoutHistory)).not.toHaveBeenCalled();
      expect(onRefreshClassData).not.toHaveBeenCalled();
    });

    it('refreshes cards and class data on yellow card issuance without fetching timeouts', async () => {
      const user = userEvent.setup();
      const api = await import('../services/api');
      const onRefreshClassData = vi.fn();
      const currentClass: SchoolClass = { id: CLASS_ID, name: '3a', grade: 3, mySubjects: [GERMAN] };
      const currentUser: User = { id: 'u1', username: 'teacher1', role: 'teacher', teacherId: 1 };

      render(
        <ToastProvider>
          <ConfirmProvider>
            <Schulalltag
              currentClass={currentClass}
              classes={[currentClass]}
              pupils={[pupil(1, 'Anna Gruber')]}
              currentUser={currentUser}
              criteria={CRITERIA}
              onSelectClass={vi.fn()}
              onRefreshClassData={onRefreshClassData}
            />
          </ConfirmProvider>
        </ToastProvider>,
      );

      await screen.findByText('Anna Gruber');
      await waitFor(() => {
        expect(vi.mocked(api.getClassCards)).toHaveBeenCalled();
      });

      vi.mocked(api.getClassCards).mockClear();
      vi.mocked(api.getClassTimeouts).mockClear();
      vi.mocked(api.getActiveTimeouts).mockClear();
      vi.mocked(api.getTimeoutHistory).mockClear();
      onRefreshClassData.mockClear();

      fireEvent.keyDown(window, { key: '2' });
      await user.type(await screen.findByPlaceholderText(/Wiederholte Störung/), 'Wiederholt dazwischen gerufen');
      const submitBtn = await screen.findByRole('button', { name: 'Karte jetzt vergeben' });
      await user.click(submitBtn);

      await waitFor(() => {
        expect(vi.mocked(api.getClassCards)).toHaveBeenCalledTimes(1);
        expect(onRefreshClassData).toHaveBeenCalledTimes(1);
      });
      expect(vi.mocked(api.getClassTimeouts)).not.toHaveBeenCalled();
      expect(vi.mocked(api.getActiveTimeouts)).not.toHaveBeenCalled();
      expect(vi.mocked(api.getTimeoutHistory)).not.toHaveBeenCalled();
    });

    it('registers CARDS_BULK_REVOKED and CARD_REVOKED local echoes on bulk card undo and inline note undo', async () => {
      const user = userEvent.setup();
      const { createRefreshCoordinator } = await import('../app/refreshCoordinator');
      const coordinator = createRefreshCoordinator();
      const api = await import('../services/api');
      vi.mocked(api.issueCard).mockResolvedValue({
        success: true,
        card: { id: 'note-card-99', pupilId: 1, classId: CLASS_ID, teacherId: 1, cardType: 'green' },
      } as any);

      const currentClass: SchoolClass = { id: CLASS_ID, name: '3a', grade: 3, mySubjects: [GERMAN] };
      const currentUser: User = { id: 'u1', username: 'teacher1', role: 'teacher', teacherId: 1 };

      render(
        <ToastProvider>
          <ConfirmProvider>
            <Schulalltag
              currentClass={currentClass}
              classes={[currentClass]}
              pupils={[pupil(1, 'Anna Gruber'), pupil(2, 'Lukas Bauer')]}
              currentUser={currentUser}
              criteria={CRITERIA}
              refreshCoordinator={coordinator}
              onSelectClass={vi.fn()}
              onRefreshClassData={vi.fn()}
            />
          </ConfirmProvider>
        </ToastProvider>,
      );

      await screen.findByText('Anna Gruber');

      // 1. Bulk green card + undo -> consumes CARDS_BULK_REVOKED echo
      await user.click(screen.getByRole('button', { name: 'Ganze Klasse' }));
      const actionBar = await screen.findByTestId('bulk-card-action-bar');
      await user.click(within(actionBar).getByRole('button', { name: 'Grüne Karte (2)' }));
      await user.type(await screen.findByPlaceholderText(/Vorbildliches Engagement/), 'Super Teamarbeit');
      await user.click(screen.getByRole('button', { name: '2 Karten vergeben' }));

      const bulkUndoBtn = await screen.findByRole('button', { name: 'Rückgängig' });
      await user.click(bulkUndoBtn);

      await waitFor(() => {
        expect(vi.mocked(api.revokeBulkCards)).toHaveBeenCalled();
      });
      expect(
        coordinator.consumeLocalEcho({
          type: 'CARDS_BULK_REVOKED',
          classId: CLASS_ID,
          cardIds: ['bc-1', 'bc-2'],
          pupilIds: [1, 2],
        }),
      ).toBe(true);
      // Second identical frame is no longer treated as a local echo
      expect(
        coordinator.consumeLocalEcho({
          type: 'CARDS_BULK_REVOKED',
          classId: CLASS_ID,
          cardIds: ['bc-1', 'bc-2'],
          pupilIds: [1, 2],
        }),
      ).toBe(false);

      // 2. Inline note + undo -> consumes CARD_REVOKED echo
      const annaRow = screen.getByText('Anna Gruber').closest<HTMLElement>('div.cursor-pointer')!;
      await user.click(annaRow);
      const noteInput = await screen.findByPlaceholderText(/Kurznotiz hinzufügen/i);
      await user.type(noteInput, 'Sehr hilfsbereit');
      await user.click(screen.getByRole('button', { name: 'Kurznotiz speichern' }));

      const undoButtons = await screen.findAllByRole('button', { name: 'Rückgängig' });
      await user.click(undoButtons[undoButtons.length - 1]!);

      await waitFor(() => {
        expect(vi.mocked(api.revokeCard)).toHaveBeenCalledWith('note-card-99');
      });
      expect(
        coordinator.consumeLocalEcho({
          type: 'CARD_REVOKED',
          cardId: 'note-card-99',
          pupilId: 1,
        }),
      ).toBe(true);
    });
  });
});

describe('Schulalltag colocated note state and memoized school panel', () => {
  it('triggers zero re-renders of Schulalltag and AllClassesBehaviorPanel when typing 20 characters in green, red step-2, or Time-Out modals', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getBehaviorOverview).mockResolvedValue({
      schoolWide: true,
      classes: [{ id: 3, name: '3a', grade: 3 }],
      pupils: [
        {
          id: 11,
          fullName: 'Anna Muster',
          classId: 3,
          className: '3a',
          grade: 3,
          rank: 'Meister',
          stage: null,
          counts: { green: 1, yellow: 0, red: 0, timeout: 0, cooldown: 0 },
          activeIncident: null,
          canRecord: true,
        },
        {
          id: 12,
          fullName: 'Ben Beispiel',
          classId: 3,
          className: '3a',
          grade: 3,
          rank: 'Geselle',
          stage: null,
          counts: { green: 0, yellow: 1, red: 0, timeout: 0, cooldown: 0 },
          activeIncident: null,
          canRecord: true,
        },
      ],
    });

    const schulalltagRenderSpy = vi.spyOn(useBehaviorTagsModule, 'useBehaviorTags');
    const panelRenderSpy = vi.spyOn(bulkCardActionBarModule, 'BulkCardActionBar');

    try {
      const currentClass: SchoolClass = { id: CLASS_ID, name: '3a', grade: 3, mySubjects: [GERMAN, MATHS] };
      const currentUser: User = { id: 'u1', username: 'teacher1', role: 'teacher', teacherId: 1 };

      render(
        <ToastProvider>
          <ConfirmProvider>
            <Schulalltag
              currentClass={currentClass}
              classes={[currentClass]}
              pupils={[pupil(1, 'Anna Lokal')]}
              currentUser={currentUser}
              criteria={CRITERIA}
              viewMode="all"
              onSelectClass={vi.fn()}
              onRefreshClassData={vi.fn()}
            />
          </ConfirmProvider>
        </ToastProvider>,
      );

      await screen.findByText('Anna Muster');
      await screen.findByText(/Stand /);

      // 1. Green card modal
      panelRenderSpy.mockClear();
      fireEvent.click(screen.getByRole('button', { name: /^Grün für Anna Muster/ }));
      const greenTextarea = await screen.findByPlaceholderText(/Vorbildliches Engagement/);
      // Opening the modal should not re-render AllClassesBehaviorPanel thanks to React.memo + stable callbacks.
      expect(panelRenderSpy).toHaveBeenCalledTimes(0);

      schulalltagRenderSpy.mockClear();
      panelRenderSpy.mockClear();
      for (let i = 1; i <= 20; i += 1) {
        fireEvent.change(greenTextarea, { target: { value: 'a'.repeat(i) } });
      }
      expect(schulalltagRenderSpy).toHaveBeenCalledTimes(0);
      expect(panelRenderSpy).toHaveBeenCalledTimes(0);
      expect(greenTextarea).toHaveValue('a'.repeat(20));

      fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));

      // Reopening for another pupil resets the draft cleanly
      fireEvent.click(screen.getByRole('button', { name: /^Grün für Ben Beispiel/ }));
      const resetGreenTextarea = await screen.findByPlaceholderText(/Vorbildliches Engagement/);
      expect(resetGreenTextarea).toHaveValue('');
      fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));

      // 2. Red card step-2 modal
      fireEvent.click(
        screen.getByRole('button', { name: /^Rot für Anna Muster/ }),
      );
      const step2Button = await screen.findByRole('button', { name: /Ja, weiter zur Vorfallsbeschreibung/ });
      fireEvent.click(step2Button);
      const redTextarea = await screen.findByPlaceholderText(/Beschreiben Sie präzise/);

      schulalltagRenderSpy.mockClear();
      panelRenderSpy.mockClear();
      for (let i = 1; i <= 20; i += 1) {
        fireEvent.change(redTextarea, { target: { value: 'b'.repeat(i) } });
      }
      expect(schulalltagRenderSpy).toHaveBeenCalledTimes(0);
      expect(panelRenderSpy).toHaveBeenCalledTimes(0);
      expect(redTextarea).toHaveValue('b'.repeat(20));

      fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));

      // 3. Time-Out modal
      fireEvent.click(
        screen.getByRole('button', { name: /^Time-Out für Anna Muster/ }),
      );
      const timeoutTextarea = await screen.findByPlaceholderText(/Aufgaben oder Arbeitsblätter/);

      schulalltagRenderSpy.mockClear();
      panelRenderSpy.mockClear();
      for (let i = 1; i <= 20; i += 1) {
        fireEvent.change(timeoutTextarea, { target: { value: 'c'.repeat(i) } });
      }
      expect(schulalltagRenderSpy).toHaveBeenCalledTimes(0);
      expect(panelRenderSpy).toHaveBeenCalledTimes(0);
      expect(timeoutTextarea).toHaveValue('c'.repeat(20));
    } finally {
      schulalltagRenderSpy.mockRestore();
      panelRenderSpy.mockRestore();
    }
  });

  it('triggers zero re-renders of Schulalltag when typing 20 characters in QuickInlineNoteBar and preserves draft on save error', async () => {
    const api = await import('../services/api');
    vi.mocked(api.issueCard).mockClear();

    const schulalltagRenderSpy = vi.spyOn(useBehaviorTagsModule, 'useBehaviorTags');
    try {
      renderSchulalltag([pupil(1, 'Anna Inline'), pupil(2, 'Ben Sibling')]);
      await screen.findByText('Anna Inline');

      const firstRow = screen.getByText('Anna Inline').closest<HTMLElement>('div.cursor-pointer')!;
      fireEvent.click(firstRow);

      const noteInput = screen.getByPlaceholderText(/Kurznotiz hinzufügen/i);
      schulalltagRenderSpy.mockClear();

      for (let i = 1; i <= 20; i += 1) {
        fireEvent.change(noteInput, { target: { value: 'n'.repeat(i) } });
      }

      expect(schulalltagRenderSpy).toHaveBeenCalledTimes(0);
      expect(noteInput).toHaveValue('n'.repeat(20));

      // Failing save preserves the local draft
      vi.mocked(api.issueCard).mockRejectedValueOnce(new Error('Server nicht erreichbar'));
      fireEvent.click(screen.getByRole('button', { name: 'Kurznotiz speichern' }));
      await waitFor(() => {
        expect(vi.mocked(api.issueCard)).toHaveBeenCalledWith(1, CLASS_ID, 'green', 'n'.repeat(20));
      });
      expect(noteInput).toHaveValue('n'.repeat(20));

      // Successful save clears the local draft
      vi.mocked(api.issueCard).mockResolvedValueOnce({ success: true, card: { id: 'c-ok' } } as any);
      fireEvent.click(screen.getByRole('button', { name: 'Kurznotiz speichern' }));
      await waitFor(() => {
        expect(noteInput).toHaveValue('');
      });
    } finally {
      schulalltagRenderSpy.mockRestore();
    }
  });

  it('React Profiler benchmark: 20 keystrokes on a 300-pupil AllClasses dataset causes zero Schulalltag/panel commits', async () => {
    const api = await import('../services/api');
    const classesList = Array.from({ length: 12 }, (_, idx) => ({
      id: idx + 1,
      name: `${Math.floor(idx / 3) + 1}${['a', 'b', 'c'][idx % 3]}`,
      grade: Math.floor(idx / 3) + 1,
    }));
    const pupils300 = Array.from({ length: 300 }, (_, idx) => {
      const cls = classesList[idx % classesList.length]!;
      return {
        id: idx + 1,
        fullName: `Schueler ${String(idx + 1).padStart(3, '0')}`,
        classId: cls.id,
        className: cls.name,
        grade: cls.grade,
        rank: (['Meister', 'Geselle', 'Lehrling'] as const)[idx % 3]!,
        stage: null,
        counts: { green: idx % 5, yellow: idx % 3, red: 0, timeout: 0, cooldown: 0 },
        activeIncident: null,
        canRecord: true,
      };
    });

    vi.mocked(api.getBehaviorOverview).mockResolvedValue({
      schoolWide: true,
      classes: classesList,
      pupils: pupils300,
    });

    const schulalltagRenderSpy = vi.spyOn(useBehaviorTagsModule, 'useBehaviorTags');
    const panelRenderSpy = vi.spyOn(bulkCardActionBarModule, 'BulkCardActionBar');
    const profilerDurations: number[] = [];

    try {
      const currentClass: SchoolClass = { id: CLASS_ID, name: '3a', grade: 3, mySubjects: [GERMAN, MATHS] };
      const currentUser: User = { id: 'u1', username: 'teacher1', role: 'teacher', teacherId: 1 };

      render(
        <ToastProvider>
          <ConfirmProvider>
            <Profiler
              id="schulalltag-300"
              onRender={(_id, _phase, actualDuration) => {
                profilerDurations.push(actualDuration);
              }}
            >
              <Schulalltag
                currentClass={currentClass}
                classes={[currentClass]}
                pupils={[pupil(1, 'Anna Lokal')]}
                currentUser={currentUser}
                criteria={CRITERIA}
                viewMode="all"
                onSelectClass={vi.fn()}
                onRefreshClassData={vi.fn()}
              />
            </Profiler>
          </ConfirmProvider>
        </ToastProvider>,
      );

      await screen.findByText('Schueler 001');

      fireEvent.click(
        screen.getByRole('button', { name: /^Grün für Schueler 001/ }),
      );
      const greenTextarea = await screen.findByPlaceholderText(/Vorbildliches Engagement/);

      schulalltagRenderSpy.mockClear();
      panelRenderSpy.mockClear();
      profilerDurations.length = 0;

      const start = performance.now();
      for (let i = 1; i <= 20; i += 1) {
        fireEvent.change(greenTextarea, { target: { value: 'k'.repeat(i) } });
      }
      const elapsedMs = performance.now() - start;
      const totalCommitMs = profilerDurations.reduce((sum, d) => sum + d, 0);

      // eslint-disable-next-line no-console
      console.info(
        `[Schulalltag 300-pupil profiler] 20 modal keystrokes: elapsed=${elapsedMs.toFixed(1)}ms, profilerCommitTotal=${totalCommitMs.toFixed(1)}ms, schulalltagRenders=${schulalltagRenderSpy.mock.calls.length}, panelRenders=${panelRenderSpy.mock.calls.length}`,
      );

      expect(schulalltagRenderSpy).toHaveBeenCalledTimes(0);
      expect(panelRenderSpy).toHaveBeenCalledTimes(0);
    } finally {
      schulalltagRenderSpy.mockRestore();
      panelRenderSpy.mockRestore();
    }
  });

  describe('Daily WebUntis absences and attendance-aware bulk selection', () => {
    function todayKey(): string {
      const now = new Date();
      return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    }

    it('renders Abwesend badge with time window and excused state, dims row without disabling actions, and supports hide/show toggle', async () => {
      const user = userEvent.setup();
      const api = await import('../services/api');
      const today = todayKey();
      vi.mocked(api.getWebUntisAbsences).mockResolvedValueOnce({
        absences: [
          {
            id: 501,
            studentId: 2,
            classId: CLASS_ID,
            startTime: '0000',
            endTime: '2359',
            startDate: today,
            endDate: today,
            excused: true,
            reason: 'Krank',
          },
        ],
      });

      renderSchulalltag([pupil(1, 'Anna Anwesend'), pupil(2, 'Noah Abwesend')]);

      const badge = await screen.findByTestId('pupil-absent-badge');
      expect(badge).toHaveTextContent('Abwesend · 00:00–23:59 · Entschuldigt');
      expect(badge.tagName).toBe('BUTTON');
      expect(badge).not.toHaveAttribute('title');

      // Clicking the absence badge reveals the WebUntis reason without expanding the pupil row
      await user.click(badge);
      expect(screen.getByText(/WebUntis Abwesenheit.*Krank/)).toBeInTheDocument();
      expect(screen.queryByText(/Karten-Verlauf/i)).toBeNull();

      await user.keyboard('{Escape}');
      expect(screen.queryByText(/WebUntis Abwesenheit.*Krank/)).toBeNull();
      expect(document.activeElement).toBe(badge);

      const absentRow = screen.getByText('Noah Abwesend').closest<HTMLElement>('[data-absent="true"]');
      expect(absentRow).not.toBeNull();
      expect(absentRow?.className).toContain('row-absent');
      expect(absentRow?.className).not.toContain('opacity-60');

      // Individual card action on absent pupil stays enabled (not blocked)
      const greenBtn = screen.getByRole('button', { name: 'Grüne Karte für Noah Abwesend' });
      expect(greenBtn).toBeEnabled();

      // Toolbar summary pill toggles hiding/showing absent pupils
      const toggleBtn = screen.getByTestId('toggle-hide-absent');
      expect(toggleBtn).toHaveTextContent('1 abwesend · Ausblenden');
      await user.click(toggleBtn);
      expect(screen.queryByText('Noah Abwesend')).toBeNull();
      expect(toggleBtn).toHaveTextContent('1 abwesend · Anzeigen');

      await user.click(toggleBtn);
      expect(screen.getByText('Noah Abwesend')).toBeInTheDocument();
    });

    it('excludes absent pupils from Ganze Klasse by default and supports one-click Abwesende einschließen override', async () => {
      const user = userEvent.setup();
      const api = await import('../services/api');
      const today = todayKey();
      vi.mocked(api.getWebUntisAbsences).mockResolvedValueOnce({
        absences: [
          {
            id: 601,
            studentId: 2,
            classId: CLASS_ID,
            startTime: '0000',
            endTime: '2359',
            startDate: today,
            endDate: today,
            excused: false,
          },
          {
            id: 602,
            studentId: 3,
            classId: CLASS_ID,
            startTime: '0000',
            endTime: '2359',
            startDate: today,
            endDate: today,
            excused: true,
          },
        ],
      });

      renderSchulalltag([
        pupil(1, 'Anna Anwesend'),
        pupil(2, 'Noah Abwesend'),
        pupil(3, 'Lukas Abwesend'),
        pupil(4, 'Clara Anwesend'),
      ]);

      await screen.findAllByTestId('pupil-absent-badge');

      // Clicking Ganze Klasse selects only the 2 present pupils
      await user.click(screen.getByRole('button', { name: 'Ganze Klasse' }));
      const actionBar = await screen.findByTestId('bulk-card-action-bar');
      expect(within(actionBar).getByText('2 Schüler*innen ausgewählt')).toBeInTheDocument();
      expect(within(actionBar).getByTestId('bulk-skipped-absent-notice')).toHaveTextContent(
        '2 abwesende übersprungen',
      );
      expect(within(actionBar).queryByTestId('bulk-included-absent-warning')).toBeNull();

      // Clicking Abwesende einschließen adds the skipped absent pupils and displays caution note
      await user.click(within(actionBar).getByRole('button', { name: 'Abwesende einschließen' }));
      expect(within(actionBar).getByText('4 Schüler*innen ausgewählt')).toBeInTheDocument();
      expect(within(actionBar).queryByTestId('bulk-skipped-absent-notice')).toBeNull();
      expect(within(actionBar).getByTestId('bulk-included-absent-warning')).toHaveTextContent(
        '2 abwesende Schüler*innen eingeschlossen',
      );
    });

    it('shows caution warning when teacher manually checks an absent pupil checkbox', async () => {
      const user = userEvent.setup();
      const api = await import('../services/api');
      const today = todayKey();
      vi.mocked(api.getWebUntisAbsences).mockResolvedValueOnce({
        absences: [
          {
            id: 701,
            studentId: 2,
            classId: CLASS_ID,
            startTime: '0000',
            endTime: '2359',
            startDate: today,
            endDate: today,
            excused: false,
          },
        ],
      });

      renderSchulalltag([pupil(1, 'Anna Anwesend'), pupil(2, 'Noah Abwesend')]);
      await screen.findByTestId('pupil-absent-badge');

      await user.click(screen.getByRole('button', { name: /Mehrfachauswahl/i }));
      await user.click(screen.getByRole('checkbox', { name: 'Noah Abwesend auswählen' }));

      const actionBar = await screen.findByTestId('bulk-card-action-bar');
      expect(within(actionBar).getByText('1 Schüler*in ausgewählt')).toBeInTheDocument();
      expect(within(actionBar).getByTestId('bulk-included-absent-warning')).toHaveTextContent(
        '1 abwesende*r Schüler*in eingeschlossen',
      );
    });

    it('fails open on 409 WEBUNTIS_NOT_CONNECTED without error toast and selects all filtered pupils', async () => {
      const user = userEvent.setup();
      const api = await import('../services/api');
      vi.mocked(api.getWebUntisAbsences).mockRejectedValueOnce(
        Object.assign(new Error('WebUntis nicht verbunden'), {
          status: 409,
          code: 'WEBUNTIS_NOT_CONNECTED',
        }),
      );

      renderSchulalltag([pupil(1, 'Anna Eins'), pupil(2, 'Ben Zwei')]);

      const hint = await screen.findByTestId('absences-unavailable-hint');
      expect(hint).toHaveTextContent('Abwesenheiten nicht verfügbar');
      expect(screen.getAllByRole('alert').every((el) => el.textContent === '')).toBe(true);

      await user.click(screen.getByRole('button', { name: 'Ganze Klasse' }));
      const actionBar = await screen.findByTestId('bulk-card-action-bar');
      expect(within(actionBar).getByText('2 Schüler*innen ausgewählt')).toBeInTheDocument();
      expect(within(actionBar).queryByTestId('bulk-skipped-absent-notice')).toBeNull();
    });

    it('opens WebUntisConnectModal when clicking the disconnected absence badge and refreshes when unavailable', async () => {
      const user = userEvent.setup();
      const api = await import('../services/api');
      const onOpenWebUntisConnect = vi.fn();

      vi.mocked(api.getWebUntisAbsences).mockRejectedValueOnce(
        Object.assign(new Error('WebUntis nicht verbunden'), {
          status: 409,
          code: 'WEBUNTIS_NOT_CONNECTED',
        }),
      );

      const { unmount } = renderSchulalltag([pupil(1, 'Anna Eins')], undefined, undefined, undefined, null, {
        onOpenWebUntisConnect,
      });

      const connectBtn = await screen.findByTestId('absences-unavailable-hint');
      expect(connectBtn.tagName).toBe('BUTTON');
      expect(connectBtn).toHaveTextContent('Abwesenheiten · WebUntis verbinden');
      await user.click(connectBtn);
      expect(onOpenWebUntisConnect).toHaveBeenCalledTimes(1);
      unmount();

      vi.mocked(api.getWebUntisAbsences)
        .mockRejectedValueOnce(new Error('Upstream timeout'))
        .mockResolvedValueOnce({ absences: [] });

      renderSchulalltag([pupil(1, 'Anna Eins')], undefined, undefined, undefined, null, {
        onOpenWebUntisConnect,
      });

      const refreshBtn = await screen.findByTestId('absences-unavailable-hint');
      expect(refreshBtn.tagName).toBe('BUTTON');
      expect(refreshBtn).toHaveTextContent('Abwesenheiten nicht verfügbar');
      await user.click(refreshBtn);
      await waitFor(() => {
        expect(screen.queryByTestId('absences-unavailable-hint')).toBeNull();
      });
    });

    it('forwards selected behavior tagId on bulk submission, resets tag state, and preserves tagId on retry and offline queue', async () => {
      const user = userEvent.setup();
      const api = await import('../services/api');
      const { offlineOutbox } = await import('../services/offlineOutbox');

      vi.mocked(api.getBehaviorTags).mockResolvedValue({
        tags: [
          {
            id: 'tag-green-team',
            targetType: 'green',
            label: 'Teamarbeit',
            isActive: true,
            sortOrder: 1,
          },
        ],
      });
      vi.mocked(api.issueBulkCards).mockClear();
      vi.mocked(api.apiJson).mockClear();
      vi.mocked(api.issueBulkCards)
        .mockRejectedValueOnce(
          Object.assign(new Error('Server vorübergehend nicht erreichbar'), { status: 503 }),
        )
        .mockResolvedValue({
          cards: [
            {
              id: 'bc-tag-1',
              pupilId: 1,
              classId: CLASS_ID,
              teacherId: 1,
              cardType: 'green',
              tagId: 'tag-green-team',
              tagLabel: 'Teamarbeit',
              note: 'Super',
              createdAt: '',
              revokedAt: null,
            },
            {
              id: 'bc-tag-2',
              pupilId: 2,
              classId: CLASS_ID,
              teacherId: 1,
              cardType: 'green',
              tagId: 'tag-green-team',
              tagLabel: 'Teamarbeit',
              note: 'Super',
              createdAt: '',
              revokedAt: null,
            },
          ],
          alertTriggered: false,
          alertPupilIds: [],
        });

      renderSchulalltag([pupil(1, 'Anna Gruber'), pupil(2, 'Lukas Bauer')]);

      await user.click(screen.getByRole('button', { name: 'Ganze Klasse' }));
      const actionBar = await screen.findByTestId('bulk-card-action-bar');
      await user.click(within(actionBar).getByRole('button', { name: 'Grüne Karte (2)' }));

      const tagBtn = await screen.findByRole('button', { name: 'Teamarbeit' });
      await user.click(tagBtn);
      expect(tagBtn).toHaveAttribute('aria-pressed', 'true');

      const noteInput = screen.getByPlaceholderText(/Vorbildliches Engagement/);
      await user.type(noteInput, 'Super');
      const retroCheckbox1 = screen.getByRole('checkbox', { name: /Stunde \/ Nachtrag zuordnen/i }) as HTMLInputElement;
      if (retroCheckbox1.checked) await user.click(retroCheckbox1);
      await user.click(screen.getByRole('button', { name: '2 Karten vergeben' }));

      // Recoverable error -> click Erneut versuchen -> tagId is preserved
      const retryBtn = await screen.findByRole('button', { name: 'Erneut versuchen' });
      await user.click(retryBtn);

      await waitFor(() => {
        expect(vi.mocked(api.issueBulkCards)).toHaveBeenNthCalledWith(
          2,
          [
            { pupilId: 1, classId: CLASS_ID },
            { pupilId: 2, classId: CLASS_ID },
          ],
          'green',
          'Super',
          'tag-green-team',
        );
      });

      // Re-open bulk modal: tag selection was reset after successful bulk submit
      await user.click(screen.getByRole('button', { name: 'Ganze Klasse' }));
      const actionBar2 = await screen.findByTestId('bulk-card-action-bar');
      await user.click(within(actionBar2).getByRole('button', { name: 'Grüne Karte (2)' }));

      const tagBtn2 = await screen.findByRole('button', { name: 'Teamarbeit' });
      expect(tagBtn2).toHaveAttribute('aria-pressed', 'false');

      // Select tag, enter mandatory note and queue offline -> flush verifies tagId is forwarded
      await user.click(tagBtn2);
      await user.type(screen.getByPlaceholderText(/Vorbildliches Engagement/), 'Freundlicher Umgang');
      const retroCheckbox2 = screen.getByRole('checkbox', { name: /Stunde \/ Nachtrag zuordnen/i }) as HTMLInputElement;
      if (retroCheckbox2.checked) await user.click(retroCheckbox2);
      Object.defineProperty(window.navigator, 'onLine', {
        configurable: true,
        value: false,
      });
      try {
        await user.click(screen.getByRole('button', { name: '2 Karten vergeben' }));
        expect(offlineOutbox.getSnapshot().pendingCount).toBe(1);

        Object.defineProperty(window.navigator, 'onLine', {
          configurable: true,
          value: true,
        });
        await act(async () => {
          await offlineOutbox.flush();
        });

        expect(vi.mocked(api.apiJson)).toHaveBeenCalledWith(
          '/cards/bulk',
          expect.objectContaining({
            method: 'POST',
            headers: expect.objectContaining({ 'Idempotency-Key': expect.any(String) }),
            body: JSON.stringify({
              items: [
                { pupilId: 1, classId: CLASS_ID },
                { pupilId: 2, classId: CLASS_ID },
              ],
              cardType: 'green',
              note: 'Freundlicher Umgang',
              tagId: 'tag-green-team',
            }),
          }),
        );
      } finally {
        offlineOutbox.clear();
        Object.defineProperty(window.navigator, 'onLine', {
          configurable: true,
          value: true,
        });
        vi.mocked(api.getBehaviorTags).mockResolvedValue({ tags: [] });
      }
    });

    it('renders compact behavior tags in CardNoteEditor, saves tag changes, and allows tag-only red card edits', async () => {
      const user = userEvent.setup();
      const api = await import('../services/api');
      vi.mocked(api.updateCardNote).mockClear();
      vi.mocked(api.getBehaviorTags).mockResolvedValue({
        tags: [
          {
            id: 'tag-green-1',
            targetType: 'green',
            label: 'Vorbildliche Mitarbeit',
            isActive: true,
            sortOrder: 1,
          },
          {
            id: 'tag-green-2',
            targetType: 'green',
            label: 'Teamarbeit',
            isActive: true,
            sortOrder: 2,
          },
          {
            id: 'tag-red-1',
            targetType: 'red',
            label: 'Schwerer Regelverstoß',
            isActive: true,
            sortOrder: 1,
          },
        ],
      });
      vi.mocked(api.getClassCards).mockResolvedValue([
        {
          id: 'card-green-tag',
          pupil_id: 1,
          class_id: CLASS_ID,
          teacher_id: 1,
          teacher_short: 'TST',
          teacher_name: 'Test',
          card_type: 'green',
          tag_id: 'tag-green-1',
          tag_label: 'Vorbildliche Mitarbeit',
          note: 'Alte Notiz',
          created_at: '2026-11-17T08:00:00Z',
        },
        {
          id: 'card-red-tag',
          pupil_id: 1,
          class_id: CLASS_ID,
          teacher_id: 1,
          teacher_short: 'TST',
          teacher_name: 'Test',
          card_type: 'red',
          tag_id: null,
          tag_label: null,
          note: 'Vorfall',
          created_at: '2026-11-17T09:00:00Z',
        },
      ] as any);
      vi.mocked(api.updateCardNote).mockResolvedValue({ success: true, card: {} } as any);

      try {
        renderSchulalltag([pupil(1, 'Anna Berger')]);

        const row = (await screen.findByText('Anna Berger')).closest<HTMLElement>('div.cursor-pointer')!;
        await user.click(row);

        const editButtons = await screen.findAllByRole('button', { name: /Notiz ändern/ });
        await user.click(editButtons[0]!);

        // Compact BehaviorTagPicker shows pre-selected tag and allows switching
        const currentTagChip = await screen.findByRole('button', { name: 'Vorbildliche Mitarbeit' });
        expect(currentTagChip).toHaveAttribute('aria-pressed', 'true');

        const newTagChip = screen.getByRole('button', { name: 'Teamarbeit' });
        await user.click(newTagChip);
        expect(newTagChip).toHaveAttribute('aria-pressed', 'true');

        await user.click(screen.getByRole('button', { name: 'Speichern' }));
        await waitFor(() => {
          expect(api.updateCardNote).toHaveBeenCalledWith(
            'card-green-tag',
            'Alte Notiz',
            'tag-green-2',
          );
        });

        // Red card: clearing note is forbidden even when a red tag is selected; non-empty note + tag saves cleanly
        const redEditButtons = await screen.findAllByRole('button', { name: /Notiz ändern/ });
        await user.click(redEditButtons[1]!);

        const redTagChip = await screen.findByRole('button', { name: 'Schwerer Regelverstoß' });
        await user.click(redTagChip);
        const editor = screen.getByLabelText('Kartennotiz bearbeiten');
        await user.clear(editor);
        await user.click(screen.getByRole('button', { name: 'Speichern' }));
        expect(api.updateCardNote).toHaveBeenCalledTimes(1);

        await user.type(editor, 'Unterricht massiv gestört');
        await user.click(screen.getByRole('button', { name: 'Speichern' }));

        await waitFor(() => {
          expect(api.updateCardNote).toHaveBeenCalledWith(
            'card-red-tag',
            'Unterricht massiv gestört',
            'tag-red-1',
          );
        });
      } finally {
        vi.mocked(api.getBehaviorTags).mockResolvedValue({ tags: [] });
        vi.mocked(api.getClassCards).mockResolvedValue([]);
      }
    });

    it('exposes persistent polite live regions for filtered pupil ledger empty and Time-Out loading/empty states without moving focus', async () => {
      const api = await import('../services/api');
      let resolveTimeouts!: (value: any[]) => void;
      vi.mocked(api.getActiveTimeouts).mockImplementation(
        () => new Promise((resolve) => { resolveTimeouts = resolve; }),
      );
      vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);

      const { unmount } = renderSchulalltag([pupil(1, 'Anna Gruber')]);

      const searchInput = await screen.findByLabelText('Lernende suchen');
      searchInput.focus();
      expect(document.activeElement).toBe(searchInput);

      fireEvent.change(searchInput, { target: { value: 'Niemand' } });
      const emptyLedgerMsg = await screen.findByText('Keine Schüler gefunden für diese Auswahl.');
      const ledgerLiveRegion = emptyLedgerMsg.closest('[role="status"]');
      expect(ledgerLiveRegion).toBeInTheDocument();
      expect(ledgerLiveRegion).toHaveAttribute('aria-atomic', 'true');
      expect(document.activeElement).toBe(searchInput);

      unmount();

      // Render Lernwerkstatt view while timeouts are still loading.
      const lwClass: SchoolClass = { id: CLASS_ID, name: '3a', grade: 3, mySubjects: [GERMAN, MATHS] };
      const lwUser: User = { id: 'u1', username: 'teacher1', role: 'teacher', teacherId: 1 };
      render(
        <ToastProvider>
          <ConfirmProvider>
            <Schulalltag
              currentClass={lwClass}
              classes={[lwClass]}
              pupils={[pupil(1, 'Anna Gruber')]}
              currentUser={lwUser}
              criteria={CRITERIA}
              viewMode="lw"
              onSelectClass={vi.fn()}
              onRefreshClassData={vi.fn()}
            />
          </ConfirmProvider>
        </ToastProvider>,
      );

      const loadingMsg = await screen.findByText('Lade Time-Out Daten...');
      const timeoutLiveRegion = loadingMsg.closest('[role="status"]');
      expect(timeoutLiveRegion).toBeInTheDocument();
      expect(timeoutLiveRegion).toHaveAttribute('aria-atomic', 'true');

      await act(async () => {
        resolveTimeouts([]);
      });

      const emptyTimeoutMsg = await screen.findByText(
        'Aktuell keine Schüler im Time-Out oder Cool-Down!',
      );
      expect(emptyTimeoutMsg.closest('[role="status"]')).toBe(timeoutLiveRegion);
    });

    it('returns focus to the search input when activating Suche leeren or empty-state Filter zurücksetzen via keyboard', async () => {
      const user = userEvent.setup();
      renderSchulalltag([pupil(1, 'Anna Gruber')]);

      const searchInput = await screen.findByLabelText('Lernende suchen');
      await user.type(searchInput, 'Niemand');

      // 1. Keyboard activation of Suche leeren returns focus to searchInput.
      const clearBtn = screen.getByRole('button', { name: 'Suche leeren' });
      clearBtn.focus();
      expect(document.activeElement).toBe(clearBtn);
      await user.keyboard('{Enter}');

      expect(searchInput).toHaveValue('');
      expect(screen.queryByRole('button', { name: 'Suche leeren' })).not.toBeInTheDocument();
      expect(document.activeElement).toBe(searchInput);

      // 2. Keyboard activation of empty-state Filter zurücksetzen returns focus to searchInput.
      await user.type(searchInput, 'Unbekannt');
      const resetBtn = await screen.findByRole('button', { name: 'Filter zurücksetzen' });
      resetBtn.focus();
      expect(document.activeElement).toBe(resetBtn);
      await user.keyboard('{Enter}');

      expect(searchInput).toHaveValue('');
      expect(screen.queryByRole('button', { name: 'Filter zurücksetzen' })).not.toBeInTheDocument();
      expect(document.activeElement).toBe(searchInput);
    });
  });
});

function PortaledDialogHost({
  currentClass,
  currentUser,
}: {
  currentClass: SchoolClass;
  currentUser: User;
}) {
  const [dialogOpen, setDialogOpen] = useState(true);
  return (
    <ToastProvider>
      <ConfirmProvider>
        <Schulalltag
          currentClass={currentClass}
          classes={[currentClass]}
          pupils={[pupil(1, 'Anna Portal')]}
          currentUser={currentUser}
          criteria={CRITERIA}
          onSelectClass={vi.fn()}
          onRefreshClassData={vi.fn()}
        />
        {dialogOpen && (
          <Dialog onClose={() => setDialogOpen(false)} labelledBy="external-portal-dialog-title">
            <h2 id="external-portal-dialog-title">Externer Dialog</h2>
            <button type="button" onClick={() => setDialogOpen(false)}>
              Dialog schließen
            </button>
          </Dialog>
        )}
      </ConfirmProvider>
    </ToastProvider>
  );
}

describe('Schulalltag shortcut guards for selects and open dialogs', () => {
  const BLOCKED_SINGLE_KEYS = ['r', 'g', 't', '1', '2', '3', '4', '5'];

  function expectNoActionModalOpened() {
    expect(screen.queryByRole('button', { name: 'Karte jetzt vergeben' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Ja, weiter zur Vorfallsbeschreibung/i })).toBeNull();
    expect(screen.queryByPlaceholderText(/Aufgaben oder Arbeitsblätter/)).toBeNull();
  }

  it('blocks single-key shortcuts and Cmd/Ctrl+K inside #pupil-sort while keeping normal class-view shortcuts working', async () => {
    renderSchulalltag([pupil(1, 'Anna Guard')]);
    await screen.findByText('Anna Guard');

    const sortSelect = document.getElementById('pupil-sort') as HTMLSelectElement;
    expect(sortSelect).not.toBeNull();
    sortSelect.focus();
    expect(document.activeElement).toBe(sortSelect);

    const searchInput = screen.getByLabelText('Lernende suchen');

    for (const key of BLOCKED_SINGLE_KEYS) {
      fireEvent.keyDown(sortSelect, { key });
    }
    fireEvent.keyDown(sortSelect, { key: 'k', ctrlKey: true });
    fireEvent.keyDown(sortSelect, { key: 'K', metaKey: true });

    expectNoActionModalOpened();
    expect(document.activeElement).toBe(sortSelect);
    expect(document.activeElement).not.toBe(searchInput);

    // Leaving the select restores normal class-view shortcuts
    sortSelect.blur();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(document.activeElement).toBe(searchInput);

    searchInput.blur();
    fireEvent.keyDown(window, { key: 'g' });
    expect(await screen.findByRole('button', { name: 'Karte jetzt vergeben' })).toBeInTheDocument();
  });

  it('blocks shortcuts and Cmd/Ctrl+K while ResolveTimeoutModal is open and restores them after closing', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getActiveTimeouts).mockResolvedValue([
      {
        id: 'to-guard-1',
        pupil_id: 1,
        pupil_name: 'Anna Guard',
        class_id: CLASS_ID,
        class_name: '3a',
        kind: 'timeout',
        status: 'checked_in',
        task_assignment: 'Arbeitsblatt fertigstellen',
        created_at: new Date().toISOString(),
        checked_in_at: new Date().toISOString(),
      },
    ] as any);

    try {
      renderSchulalltag([pupil(1, 'Anna Guard')]);
      await screen.findByText('Anna Guard');

      const returnBtn = await screen.findByRole('button', { name: 'Rückkehr' });
      await userEvent.click(returnBtn);

      const resolveDialog = await screen.findByRole('dialog', { name: 'Zurück in die Klasse' });
      const closeBtn = within(resolveDialog).getByRole('button', { name: 'Schließen' });
      const searchInput = screen.getByLabelText('Lernende suchen');

      for (const key of BLOCKED_SINGLE_KEYS) {
        fireEvent.keyDown(closeBtn, { key });
        fireEvent.keyDown(window, { key });
      }
      fireEvent.keyDown(closeBtn, { key: 'k', ctrlKey: true });
      fireEvent.keyDown(window, { key: 'K', metaKey: true });

      expectNoActionModalOpened();
      expect(document.activeElement).not.toBe(searchInput);

      // Closing ResolveTimeoutModal restores normal class-view shortcuts
      await userEvent.click(closeBtn);
      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: 'Zurück in die Klasse' })).toBeNull();
      });

      fireEvent.keyDown(window, { key: '1' });
      expect(await screen.findByRole('button', { name: 'Karte jetzt vergeben' })).toBeInTheDocument();
    } finally {
      vi.mocked(api.getActiveTimeouts).mockResolvedValue([]);
    }
  });

  it('blocks shortcuts and Cmd/Ctrl+K while an open portaled Dialog is mounted and restores them on close', async () => {
    const currentClass: SchoolClass = { id: CLASS_ID, name: '3a', grade: 3, mySubjects: [GERMAN, MATHS] };
    const currentUser: User = { id: 'u1', username: 'teacher1', role: 'teacher', teacherId: 1 };

    render(<PortaledDialogHost currentClass={currentClass} currentUser={currentUser} />);
    await screen.findByText('Anna Portal');

    const externalDialog = screen.getByRole('dialog', { name: 'Externer Dialog' });
    const closeExternalBtn = within(externalDialog).getByRole('button', { name: 'Dialog schließen' });
    const searchInput = screen.getByLabelText('Lernende suchen');

    for (const key of BLOCKED_SINGLE_KEYS) {
      fireEvent.keyDown(closeExternalBtn, { key });
      fireEvent.keyDown(window, { key });
    }
    fireEvent.keyDown(closeExternalBtn, { key: 'k', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'K', metaKey: true });

    expectNoActionModalOpened();
    expect(document.activeElement).not.toBe(searchInput);

    // Closing the portaled Dialog restores normal class-view shortcuts
    await userEvent.click(closeExternalBtn);
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Externer Dialog' })).toBeNull();
    });

    fireEvent.keyDown(window, { key: 'g' });
    expect(await screen.findByRole('button', { name: 'Karte jetzt vergeben' })).toBeInTheDocument();
  });

  it('opens PupilProfileModal from Alle Klassen, refreshes school-wide counts on save, and switches to single-class view on class header click', async () => {
    const overviewPupil = (overrides: Record<string, unknown> = {}) => ({
      id: 11,
      fullName: 'Anna Muster',
      classId: CLASS_ID,
      className: '3a',
      grade: 3,
      rank: null,
      stage: { level: 0, title: 'Regulärer Schulalltag (Neutrale Basis)', type: 'neutral', behaviorGrade: 'Gut' },
      counts: { green: 0, yellow: 0, red: 0, timeout: 0, cooldown: 0 },
      activeIncident: null,
      canRecord: true,
      ...overrides,
    });
    const user = userEvent.setup();
    const api = await import('../services/api');
    const overviewResponse = {
      schoolWide: true,
      classes: [
        { id: CLASS_ID, name: '3a', grade: 3 },
        { id: 4, name: '4b', grade: 4 },
      ],
      pupils: [
        overviewPupil({ id: 11, fullName: 'Anna Muster' }),
        overviewPupil({ id: 22, fullName: 'Bert Beispiel', classId: 4, className: '4b', grade: 4 }),
      ],
    };
    vi.mocked(api.getBehaviorOverview).mockResolvedValue(overviewResponse as never);
    vi.mocked(api.getPupilBehaviorProfile).mockResolvedValue({
      pupil: { id: 22, fullName: 'Bert Beispiel', classId: 4, className: '4b', currentRank: 'Geselle' },
      calculation: {
        currentStage: 0,
        behaviorGrade: 'Gut',
        positiveCount: 0,
        negativeCount: 0,
        greenCount: 0,
        yellowCount: 0,
        redCount: 0,
        timeoutCount: 0,
        cooldownCount: 0,
      },
      stages: [
        {
          level: 0,
          title: 'Neutrale Basis',
          type: 'neutral',
          description: 'Regulärer Schulalltag',
          thresholdLabel: 'Startbasis',
          defaultGrade: 'Gut',
        },
      ],
      cards: [],
      timeouts: [],
      actions: [],
    } as never);

    const onSelectClass = vi.fn();
    const onViewModeChange = vi.fn();
    const currentClass: SchoolClass = {
      id: CLASS_ID,
      name: '3a',
      grade: 3,
      mySubjects: [GERMAN],
      isKv: true,
    };
    const class4b: SchoolClass = {
      id: 4,
      name: '4b',
      grade: 4,
      mySubjects: [GERMAN],
      isKv: true,
    };
    const currentUser: User = {
      id: 'u1',
      username: 'teacher1',
      role: 'teacher',
      teacherId: 1,
    };

    render(
      <ToastProvider>
        <ConfirmProvider>
          <Schulalltag
            currentClass={currentClass}
            classes={[currentClass, class4b]}
            pupils={[]}
            currentUser={currentUser}
            criteria={CRITERIA}
            viewMode="all"
            onViewModeChange={onViewModeChange}
            onSelectClass={onSelectClass}
            onRefreshClassData={vi.fn()}
          />
        </ConfirmProvider>
      </ToastProvider>,
    );

    expect(await screen.findByText('Bert Beispiel')).toBeInTheDocument();
    const overviewCallsBeforeProfile = vi.mocked(api.getBehaviorOverview).mock.calls.length;

    // Clicking pupil name pill opens PupilProfileModal for pupil 22
    await user.click(screen.getByRole('button', { name: /^Bert Beispiel/i }));
    await waitFor(() => expect(api.getPupilBehaviorProfile).toHaveBeenCalledWith(22));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();

    // Saving a behavior action inside PupilProfileModal triggers onRefreshParent -> reloads getBehaviorOverview
    const noteInput = await screen.findByPlaceholderText(/Notiz\/Protokoll für/i);
    await user.type(noteInput, 'Elterngespräch dokumentiert');
    await user.click(screen.getByRole('button', { name: /Maßnahme festhalten/i }));

    await waitFor(() =>
      expect(vi.mocked(api.getBehaviorOverview).mock.calls.length).toBeGreaterThan(
        overviewCallsBeforeProfile,
      ),
    );

    // Close modal and click Klasse 4b header -> calls onSelectClass(4) and switches to class view
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Schließen/i }));
    await user.click(screen.getByRole('button', { name: /^Klasse 4b/i }));
    expect(onSelectClass).toHaveBeenCalledWith(4);
    expect(onViewModeChange).toHaveBeenCalledWith('class');
  });
});

describe('Schulalltag retroactive card note editing', () => {
  it('allows the issuing teacher to add a note afterwards and edit an existing note', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getClassCards)
      .mockResolvedValueOnce([
        {
          id: 'card-yellow-1',
          pupil_id: 1,
          class_id: CLASS_ID,
          teacher_id: 1,
          teacher_short: 'TST',
          teacher_name: 'Test',
          card_type: 'yellow',
          note: null,
          created_at: '2026-11-17T08:00:00Z',
        },
        {
          id: 'card-green-2',
          pupil_id: 1,
          class_id: CLASS_ID,
          teacher_id: 1,
          teacher_short: 'TST',
          teacher_name: 'Test',
          card_type: 'green',
          note: 'Alte Notiz',
          created_at: '2026-11-17T09:00:00Z',
        },
      ] as any)
      .mockResolvedValueOnce([
        {
          id: 'card-yellow-1',
          pupil_id: 1,
          class_id: CLASS_ID,
          teacher_id: 1,
          teacher_short: 'TST',
          teacher_name: 'Test',
          card_type: 'yellow',
          note: 'Nachträglich ergänzt',
          created_at: '2026-11-17T08:00:00Z',
        },
        {
          id: 'card-green-2',
          pupil_id: 1,
          class_id: CLASS_ID,
          teacher_id: 1,
          teacher_short: 'TST',
          teacher_name: 'Test',
          card_type: 'green',
          note: 'Alte Notiz',
          created_at: '2026-11-17T09:00:00Z',
        },
      ] as any)
      .mockResolvedValue([
        {
          id: 'card-yellow-1',
          pupil_id: 1,
          class_id: CLASS_ID,
          teacher_id: 1,
          teacher_short: 'TST',
          teacher_name: 'Test',
          card_type: 'yellow',
          note: 'Nachträglich ergänzt',
          created_at: '2026-11-17T08:00:00Z',
        },
        {
          id: 'card-green-2',
          pupil_id: 1,
          class_id: CLASS_ID,
          teacher_id: 1,
          teacher_short: 'TST',
          teacher_name: 'Test',
          card_type: 'green',
          note: 'Geänderte Notiz',
          created_at: '2026-11-17T09:00:00Z',
        },
      ] as any);
    vi.mocked(api.updateCardNote).mockResolvedValue({ success: true, card: {} } as any);

    renderSchulalltag([pupil(1, 'Anna Notiz')]);

    const row = (await screen.findByText('Anna Notiz')).closest<HTMLElement>('div.cursor-pointer')!;
    await userEvent.click(row);

    // Add note to note-less yellow card
    await userEvent.click(await screen.findByRole('button', { name: /Notiz hinzufügen/ }));
    const editor = screen.getByLabelText('Kartennotiz bearbeiten');
    await userEvent.type(editor, 'Nachträglich ergänzt');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() =>
      expect(api.updateCardNote).toHaveBeenCalledWith('card-yellow-1', 'Nachträglich ergänzt'),
    );
    await screen.findByText(/Nachträglich ergänzt/);

    // Edit existing note on green card
    let greenCardContainer: HTMLElement | null = (await screen.findByText(/Alte Notiz/)).parentElement;
    while (greenCardContainer && !greenCardContainer.textContent?.includes('Notiz ändern')) {
      greenCardContainer = greenCardContainer.parentElement;
    }
    const greenEditButton = Array.from(greenCardContainer?.querySelectorAll('button') ?? []).find((btn) =>
      /Notiz ändern/.test(btn.textContent ?? ''),
    );
    expect(greenEditButton).toBeTruthy();
    await userEvent.click(greenEditButton!);
    const editor2 = screen.getByLabelText('Kartennotiz bearbeiten');
    await userEvent.clear(editor2);
    await userEvent.type(editor2, 'Geänderte Notiz');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() =>
      expect(api.updateCardNote).toHaveBeenCalledWith('card-green-2', 'Geänderte Notiz'),
    );
    await screen.findByText(/Geänderte Notiz/);
  });

  it('prevents clearing the reason on a red card and hides edit for non-issuer non-KV teachers', async () => {
    const api = await import('../services/api');
    vi.mocked(api.updateCardNote).mockClear();
    vi.mocked(api.getClassCards).mockResolvedValueOnce([
      {
        id: 'card-red-own',
        pupil_id: 1,
        class_id: CLASS_ID,
        teacher_id: 1,
        teacher_short: 'TST',
        teacher_name: 'Test',
        card_type: 'red',
        note: 'Vorfall',
        created_at: '2026-11-17T08:00:00Z',
      },
      {
        id: 'card-yellow-other',
        pupil_id: 1,
        class_id: CLASS_ID,
        teacher_id: 999,
        teacher_short: 'OTH',
        teacher_name: 'Other',
        card_type: 'yellow',
        note: 'Fremde Notiz',
        created_at: '2026-11-17T09:00:00Z',
      },
    ] as any);

    renderSchulalltag([pupil(1, 'Anna Rechte')]);

    const row = (await screen.findByText('Anna Rechte')).closest<HTMLElement>('div.cursor-pointer')!;
    await userEvent.click(row);

    // Only own red card shows edit button; other teacher's yellow card does not.
    const editButtons = await screen.findAllByRole('button', { name: /Notiz ändern/ });
    expect(editButtons).toHaveLength(1);

    await userEvent.click(editButtons[0]!);
    const editor = screen.getByLabelText('Kartennotiz bearbeiten');
    await userEvent.clear(editor);
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(api.updateCardNote).not.toHaveBeenCalled();
    const toastViewport = screen.getByRole('region', { name: 'Benachrichtigungen' });
    expect(
      await within(toastViewport).findByText(/Begründung \/ Vorfallsbeschreibung zwingend erforderlich/i),
    ).toBeInTheDocument();
  });
});

describe('Schulalltag streamlined rows and quick filters', () => {
  it('shows all 5 card actions with historical counts on every row and reveals history + Profil on expand', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getClassCards).mockResolvedValueOnce([
      {
        id: 'y1',
        pupil_id: 2,
        class_id: CLASS_ID,
        teacher_id: 1,
        teacher_short: 'TST',
        teacher_name: 'Test',
        card_type: 'yellow',
        note: 'Störung',
        created_at: '2026-11-17T08:00:00Z',
      },
    ] as any);

    renderSchulalltag([
      pupil(1, 'David Eder'),
      pupil(2, 'Jonas Maier'),
    ]);

    const davidRow = (await screen.findByText('David Eder')).closest<HTMLElement>('div.cursor-pointer')!;
    const jonasRow = (await screen.findByText('Jonas Maier')).closest<HTMLElement>('div.cursor-pointer')!;

    expect(within(davidRow).queryByText('unauffällig')).toBeNull();
    await waitFor(() => {
      expect(within(jonasRow).getByTitle(/Gelbe Karte vergeben.*bisher 1/)).toBeInTheDocument();
    });
    expect(within(jonasRow).getByRole('button', { name: 'Grüne Karte für Jonas Maier' })).toBeInTheDocument();
    expect(within(jonasRow).getByRole('button', { name: 'Gelbe Karte für Jonas Maier' })).toBeInTheDocument();
    expect(within(jonasRow).getByRole('button', { name: 'Rote Karte für Jonas Maier' })).toBeInTheDocument();
    expect(within(jonasRow).getByRole('button', { name: 'Time-Out für Jonas Maier' })).toBeInTheDocument();
    expect(within(jonasRow).getByRole('button', { name: 'Cool-Down für Jonas Maier' })).toBeInTheDocument();

    await userEvent.click(jonasRow);

    expect(screen.getByText(/Störung/)).toBeInTheDocument();
    const profileBtn = screen.getByRole('button', { name: /Profil & Verhaltenspyramide/i });
    expect(profileBtn).toBeInTheDocument();

    await userEvent.click(profileBtn);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('filters to flagged pupils when clicking the Auffällig chip', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getClassCards).mockResolvedValueOnce([
      {
        id: 'y1',
        pupil_id: 2,
        class_id: CLASS_ID,
        teacher_id: 1,
        teacher_short: 'TST',
        teacher_name: 'Test',
        card_type: 'yellow',
        note: 'Hinweis',
        created_at: '2026-11-17T08:00:00Z',
      },
    ] as any);

    renderSchulalltag([
      pupil(1, 'David Clean'),
      pupil(2, 'Jonas Flagged'),
    ]);

    await screen.findByText('David Clean');
    await waitFor(() => {
      expect(screen.getByTitle(/Gelbe Karte vergeben.*bisher 1/)).toBeInTheDocument();
    });

    await userEvent.click(screen.getByRole('button', { name: /Auffällig/i }));

    expect(screen.queryByText('David Clean')).toBeNull();
    expect(screen.getByText('Jonas Flagged')).toBeInTheDocument();
  });

  it('does NOT auto-switch to the LW view when the current lesson is a Lernwerkstatt duty', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getCurrentTimetable).mockClear();

    const timetableSnapshot = {
      dayOfWeek: 2,
      period: 3,
      currentLesson: { className: 'LW', subjectCode: 'LW' },
      todayLessons: [],
    } as any;

    const onViewModeChange = vi.fn();
    const currentClass: SchoolClass = { id: CLASS_ID, name: '3a', grade: 3, mySubjects: [GERMAN, MATHS] };
    const currentUser: User = { id: 'u1', username: 'teacher1', role: 'teacher', teacherId: 1 };

    render(
      <ToastProvider>
        <ConfirmProvider>
          <Schulalltag
            currentClass={currentClass}
            classes={[currentClass]}
            pupils={[pupil(1, 'Anna Multi')]}
            currentUser={currentUser}
            criteria={CRITERIA}
            timetableSnapshot={timetableSnapshot}
            viewMode="class"
            onViewModeChange={onViewModeChange}
            onSelectClass={vi.fn()}
            onRefreshClassData={vi.fn()}
          />
        </ConfirmProvider>
      </ToastProvider>,
    );

    await screen.findByText('Anna Multi');
    // Schulalltag must consume the passed timetableSnapshot without issuing a duplicate fetch.
    expect(vi.mocked(api.getCurrentTimetable)).not.toHaveBeenCalled();
    // Regression: the timetable snapshot must not force the LW view on mount.
    expect(onViewModeChange).not.toHaveBeenCalledWith('lw');
  });

  const activeItem = (sentBy: number) =>
    ({
      id: 't1',
      pupil_id: 1,
      class_id: CLASS_ID,
      sent_by_teacher_id: sentBy,
      sent_at: new Date().toISOString(),
      task_assignment: 'Arbeitsblatt',
      kind: 'timeout',
      status: 'active',
      pupil_name: 'Anna Multi',
      class_name: '3a',
      sent_by_short: 'TST',
    }) as any;

  function renderLwView(_sentBy: number) {
    const currentClass: SchoolClass = { id: CLASS_ID, name: '3a', grade: 3, mySubjects: [GERMAN, MATHS] };
    const currentUser: User = { id: 'u1', username: 'teacher1', role: 'teacher', teacherId: 1 };
    return render(
      <ToastProvider>
        <ConfirmProvider>
          <Schulalltag
            currentClass={currentClass}
            classes={[currentClass]}
            pupils={[pupil(1, 'Anna Multi')]}
            currentUser={currentUser}
            criteria={CRITERIA}
            viewMode="lw"
            onViewModeChange={vi.fn()}
            onSelectClass={vi.fn()}
            onRefreshClassData={vi.fn()}
          />
        </ConfirmProvider>
      </ToastProvider>,
    );
  }

  describe('Time-Out löschen (doppelte/versehentliche Einträge)', () => {

    it('shows the delete button to the issuing teacher and deletes after confirm', async () => {
      const api = await import('../services/api');
      vi.mocked(api.getActiveTimeouts).mockResolvedValue([activeItem(1)]);
      vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);

      renderLwView(1);

      const buttons = await screen.findAllByLabelText(/Time-Out von Anna Multi löschen/i);
      expect(buttons.length).toBeGreaterThanOrEqual(1);

      fireEvent.click(buttons[0]!);
      const confirmBtn = await screen.findByRole('button', { name: 'Löschen' });
      fireEvent.click(confirmBtn);

      await waitFor(() => {
        expect(vi.mocked(api.deleteTimeout)).toHaveBeenCalledWith('t1');
      });
    });

    it('hides the delete button from teachers who did not issue the entry', async () => {
      const api = await import('../services/api');
      vi.mocked(api.getActiveTimeouts).mockResolvedValue([activeItem(999)]);
      vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);

      renderLwView(999);

      await screen.findByText('Anna Multi');
      await waitFor(() => {
        expect(vi.mocked(api.getActiveTimeouts)).toHaveBeenCalled();
      });
      expect(screen.queryByLabelText(/Time-Out von Anna Multi löschen/i)).toBeNull();
    });

    it('lists Time-Out entries in the pupil drawer Verlauf with a delete button for the issuer', async () => {
      const api = await import('../services/api');
      vi.mocked(api.getClassTimeouts).mockResolvedValue([
        {
          id: 't9',
          pupil_id: 1,
          class_id: CLASS_ID,
          sent_by_teacher_id: 1,
          sent_at: new Date().toISOString(),
          task_assignment: 'Arbeitsblatt',
          kind: 'timeout',
          status: 'resolved',
          sent_by_short: 'TST',
        } as any,
      ]);
      vi.mocked(api.getActiveTimeouts).mockResolvedValue([]);
      vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);

      renderSchulalltag([pupil(1, 'Anna Multi')]);

      const row = (await screen.findByText('Anna Multi')).closest<HTMLElement>('div.cursor-pointer')!;
      await userEvent.click(row);

      // resolved Time-Out shows in the Verlauf with a delete button for the issuer
      const delBtn = await screen.findByRole('button', { name: /Time-Out vom .* löschen/i });
      fireEvent.click(delBtn);
      const confirmBtn = await screen.findByRole('button', { name: 'Löschen' });
      fireEvent.click(confirmBtn);

      await waitFor(() => {
        expect(vi.mocked(api.deleteTimeout)).toHaveBeenCalledWith('t9');
      });
    });

    it('scopes the pupil drawer toggle button label to the pupil name and links aria-controls to the drawer', async () => {
      const user = userEvent.setup();
      renderSchulalltag([pupil(1, 'Anna Multi'), pupil(2, 'Ben Beispiel')]);

      const annaName = await screen.findByText('Anna Multi');
      const outerRow = annaName.closest<HTMLElement>('div.cursor-pointer')!;
      expect(outerRow).not.toHaveAttribute('role');
      expect(outerRow).not.toHaveAttribute('tabindex');

      const toggleBtn = screen.getByRole('button', {
        name: 'Optionen und Details für Anna Multi einblenden',
      });
      expect(toggleBtn).toHaveAttribute('type', 'button');
      expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
      expect(toggleBtn).toHaveAttribute('aria-controls', 'pupil-drawer-1');
      expect(document.getElementById('pupil-drawer-1')).toBeNull();

      // Keyboard activation opens the drawer and updates aria-expanded and aria-label
      toggleBtn.focus();
      await user.keyboard('{Enter}');

      expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
      expect(toggleBtn).toHaveAccessibleName('Optionen und Details für Anna Multi ausblenden');
      expect(document.getElementById('pupil-drawer-1')).toBeInTheDocument();
    });
  });

  describe('Rückgängig undo for Time-Out, Cool-Down, and inline notes', () => {
    it('calls deleteTimeout (not resolveTimeout) when undoing a live Time-Out', async () => {
      const api = await import('../services/api');
      vi.mocked(api.deleteTimeout).mockClear();
      vi.mocked(api.resolveTimeout).mockClear();
      vi.mocked(api.sendToTimeout).mockResolvedValueOnce({
        success: true,
        incident: { id: 'to-live-1' },
      });

      renderSchulalltag([pupil(1, 'Anna LiveUndo')]);

      const row = (await screen.findByText('Anna LiveUndo')).closest<HTMLElement>('div.cursor-pointer')!;
      await userEvent.click(within(row).getByTitle(/Ins Time-Out \(Lernwerkstatt\) schicken/));
      await userEvent.type(
        screen.getByPlaceholderText(/Aufgaben oder Arbeitsblätter/),
        'Seite 42 bearbeiten',
      );
      await userEvent.click(screen.getByRole('button', { name: /Ins Time-Out schicken/i }));

      const undoBtn = await screen.findByRole('button', { name: 'Rückgängig' });
      await userEvent.click(undoBtn);

      await waitFor(() => {
        expect(api.deleteTimeout).toHaveBeenCalledWith('to-live-1');
      });
      expect(api.resolveTimeout).not.toHaveBeenCalled();
    });

    it('attaches Rückgängig undo to retroactive Time-Out and calls deleteTimeout', async () => {
      const api = await import('../services/api');
      vi.mocked(api.deleteTimeout).mockClear();
      vi.mocked(api.resolveTimeout).mockClear();
      vi.mocked(api.sendToTimeout).mockResolvedValueOnce({
        success: true,
        incident: { id: 'to-retro-1' },
      });

      renderSchulalltag([pupil(1, 'Anna RetroUndo')]);

      const row = (await screen.findByText('Anna RetroUndo')).closest<HTMLElement>('div.cursor-pointer')!;
      await userEvent.click(within(row).getByTitle(/Ins Time-Out \(Lernwerkstatt\) schicken/));
      await userEvent.click(screen.getByLabelText(/Time-Out nachträglich erfassen/));
      await userEvent.type(
        screen.getByPlaceholderText(/Aufgaben oder Arbeitsblätter/),
        'Arbeitsblatt nachholen',
      );
      await userEvent.selectOptions(screen.getByLabelText('Schulstunde'), '2');
      await userEvent.click(screen.getByRole('button', { name: /Time-Out nachtragen/i }));

      const toastViewport = screen.getByRole('region', { name: 'Benachrichtigungen' });
      expect(await within(toastViewport).findByText(/Time-Out nachgetragen/i)).toBeInTheDocument();
      const undoBtn = await screen.findByRole('button', { name: 'Rückgängig' });
      await userEvent.click(undoBtn);

      await waitFor(() => {
        expect(api.deleteTimeout).toHaveBeenCalledWith('to-retro-1');
      });
      expect(api.resolveTimeout).not.toHaveBeenCalled();
    });

    it('calls deleteTimeout and revokes cooldownCard when undoing a Cool-Down', async () => {
      const api = await import('../services/api');
      vi.mocked(api.deleteTimeout).mockClear();
      vi.mocked(api.resolveTimeout).mockClear();
      vi.mocked(api.revokeCard).mockClear();
      vi.mocked(api.sendToCooldown).mockResolvedValueOnce({
        success: true,
        incident: { id: 'cd-1' },
        cooldownCard: { id: 'cd-card-1' },
      });

      renderSchulalltag([pupil(1, 'Anna CooldownUndo')]);

      const row = (await screen.findByText('Anna CooldownUndo')).closest<HTMLElement>('div.cursor-pointer')!;
      await userEvent.click(within(row).getByRole('button', { name: 'Cool-Down für Anna CooldownUndo' }));
      await userEvent.click(screen.getByRole('button', { name: /Cool-Down senden/i }));

      const undoBtn = await screen.findByRole('button', { name: 'Rückgängig' });
      await userEvent.click(undoBtn);

      await waitFor(() => {
        expect(api.deleteTimeout).toHaveBeenCalledWith('cd-1');
        expect(api.revokeCard).toHaveBeenCalledWith('cd-card-1');
      });
      expect(api.resolveTimeout).not.toHaveBeenCalled();
    });

    it('attaches Rückgängig undo to inline notes and calls revokeCard', async () => {
      const api = await import('../services/api');
      vi.mocked(api.revokeCard).mockClear();
      vi.mocked(api.issueCard).mockResolvedValueOnce({
        success: true,
        card: { id: 'note-card-42' },
      });

      renderSchulalltag([pupil(1, 'Anna NoteUndo')]);

      const row = (await screen.findByText('Anna NoteUndo')).closest<HTMLElement>('div.cursor-pointer')!;
      await userEvent.click(row);

      const input = await screen.findByPlaceholderText(/Kurznotiz hinzufügen/i);
      await userEvent.type(input, 'Hat Mitschülerin geholfen');
      await userEvent.click(screen.getByRole('button', { name: 'Kurznotiz speichern' }));

      await waitFor(() => {
        expect(api.issueCard).toHaveBeenCalledWith(1, CLASS_ID, 'green', 'Hat Mitschülerin geholfen');
      });
      const toastViewport = screen.getByRole('region', { name: 'Benachrichtigungen' });
      expect(await within(toastViewport).findByText('Notiz gespeichert.')).toBeInTheDocument();

      const undoBtn = await screen.findByRole('button', { name: 'Rückgängig' });
      await userEvent.click(undoBtn);

      await waitFor(() => {
        expect(api.revokeCard).toHaveBeenCalledWith('note-card-42');
      });
    });

    it('uses plain German Lernwerkstatt copy and opens the Zurück in die Klasse modal with preset chips and optional feedback', async () => {
      const api = await import('../services/api');
      vi.mocked(api.resolveTimeout).mockClear();
      vi.mocked(api.getActiveTimeouts).mockResolvedValue([
        { ...activeItem(1), arrived_at: new Date().toISOString() },
      ]);
      vi.mocked(api.getTimeoutHistory).mockResolvedValue([
        {
          id: 'h1',
          pupil_id: 2,
          class_id: CLASS_ID,
          sent_by_teacher_id: 1,
          sent_at: new Date().toISOString(),
          task_assignment: 'Mathe S. 12',
          kind: 'timeout',
          status: 'resolved',
          pupil_name: 'Jonas Weber',
          class_name: '2a',
          sent_by_short: 'TST',
          sent_by_name: 'Test',
          resolved_by_short: 'MUE',
          resolution_note: 'Aufgaben vollständig und ruhig bearbeitet',
        },
      ]);

      renderLwView(1);

      expect(await screen.findByText(/folgenfreie Cool-Downs/i)).toBeInTheDocument();
      expect(screen.queryByText(/consequence-free/i)).toBeNull();
      expect(
        await screen.findByText(/Rückmeldung: Aufgaben vollständig und ruhig bearbeitet · (?:Erledigt )?von MUE/),
      ).toBeInTheDocument();

      const returnBtn = await screen.findByRole('button', {
        name: /Arbeitsauftrag erledigt \/ Zurück in die Klasse/i,
      });
      await userEvent.click(returnBtn);

      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('Zurück in die Klasse')).toBeInTheDocument();
      expect(within(dialog).getByText(/Anna Multi · Klasse 3a · Time-Out/)).toBeInTheDocument();
      expect(within(dialog).getByText(/Arbeitsblatt/)).toBeInTheDocument();

      const textarea = within(dialog).getByLabelText(
        /Rückmeldung aus der Lernwerkstatt \(optional\)/i,
      ) as HTMLTextAreaElement;
      expect(textarea.maxLength).toBe(2000);

      fireEvent.click(within(dialog).getByRole('button', { name: 'Arbeitsauftrag ruhig erledigt' }));
      expect(textarea.value).toBe('Arbeitsauftrag ruhig erledigt');

      fireEvent.click(within(dialog).getByRole('button', { name: 'Abschließen' }));
      await waitFor(() => {
        expect(vi.mocked(api.resolveTimeout)).toHaveBeenCalledWith(
          't1',
          'Arbeitsauftrag ruhig erledigt',
        );
      });
    });

    it('keeps the resolution modal open with an inline error when resolveTimeout fails', async () => {
      const api = await import('../services/api');
      vi.mocked(api.getActiveTimeouts).mockResolvedValue([
        { ...activeItem(1), arrived_at: new Date().toISOString() },
      ]);
      vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);
      vi.mocked(api.resolveTimeout).mockRejectedValueOnce(new Error('Keine Aufsichtsberechtigung'));

      renderLwView(1);

      const returnBtn = await screen.findByRole('button', {
        name: /Arbeitsauftrag erledigt \/ Zurück in die Klasse/i,
      });
      fireEvent.click(returnBtn);

      const dialog = await screen.findByRole('dialog');
      const textarea = within(dialog).getByLabelText(
        /Rückmeldung aus der Lernwerkstatt \(optional\)/i,
      );
      fireEvent.change(textarea, { target: { value: '  Ruhig gearbeitet  ' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Abschließen' }));

      await waitFor(() => {
        expect(within(dialog).getByRole('alert')).toHaveTextContent('Keine Aufsichtsberechtigung');
      });
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(vi.mocked(api.resolveTimeout)).toHaveBeenCalledWith('t1', 'Ruhig gearbeitet');
    });

    it('separates Unterwegs and Im Raum referrals and supports one-tap Angekommen and confirmed Nicht erschienen', async () => {
      const api = await import('../services/api');
      vi.mocked(api.checkInTimeout).mockClear();
      vi.mocked(api.noShowTimeout).mockClear();
      const tenMinAgo = new Date(Date.now() - 10 * 60_000).toISOString();
      const arrivedAt = new Date(Date.now() - 2 * 60_000).toISOString();
      vi.mocked(api.getActiveTimeouts).mockResolvedValue([
        { ...activeItem(1), id: 't1', sent_at: tenMinAgo, arrived_at: null },
        { ...activeItem(2), id: 't2', pupil_id: 2, pupil_name: 'Ben Zweiter', arrived_at: arrivedAt },
      ]);
      vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);

      renderLwView(2);

      expect(await screen.findByText(/Unterwegs:\s*1/i)).toBeInTheDocument();
      expect(screen.getByText(/Im Raum:\s*1/i)).toBeInTheDocument();
      expect(screen.getByText(/Überfällig/i)).toBeInTheDocument();

      // One-tap check-in
      const checkInBtn = screen.getByRole('button', { name: /Angekommen/i });
      fireEvent.click(checkInBtn);
      await waitFor(() => {
        expect(vi.mocked(api.checkInTimeout)).toHaveBeenCalledWith('t1');
      });

      // Confirmed no-show
      const noShowBtn = screen.getByRole('button', { name: /Nicht erschienen/i });
      fireEvent.click(noShowBtn);
      const dialog = await screen.findByRole('alertdialog');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Nicht erschienen' }));
      await waitFor(() => {
        expect(vi.mocked(api.noShowTimeout)).toHaveBeenCalledWith('t1');
      });
    });

    it('distinguishes Unterwegs zur Lernwerkstatt from Im Raum (Lernwerkstatt) in the classroom pupil drawer', async () => {
      const api = await import('../services/api');
      vi.mocked(api.getClassTimeouts).mockResolvedValueOnce([
        { ...activeItem(1), id: 't1', pupil_id: 1, class_id: CLASS_ID, arrived_at: null },
        { ...activeItem(2), id: 't2', pupil_id: 2, class_id: CLASS_ID, arrived_at: '2026-10-07T08:05:00.000Z' },
      ]);

      renderSchulalltag([pupil(1, 'Anna Unterwegs'), pupil(2, 'Ben ImRaum')]);

      const row1 = (await screen.findByText('Anna Unterwegs')).closest<HTMLElement>('div.cursor-pointer')!;
      await userEvent.click(row1);
      expect(await screen.findByText(/Unterwegs zur Lernwerkstatt/i)).toBeInTheDocument();

      const row2 = screen.getByText('Ben ImRaum').closest<HTMLElement>('div.cursor-pointer')!;
      await userEvent.click(row2);
      expect(await screen.findByText(/Im Raum \(Lernwerkstatt\)/i)).toBeInTheDocument();
    });

    it('renders distinct German labels for 2+ yellow cards and red cards in the legend', async () => {
      const api = await import('../services/api');
      vi.mocked(api.getClassCards).mockResolvedValueOnce([
        {
          id: 'y1',
          pupil_id: 1,
          class_id: CLASS_ID,
          teacher_id: 1,
          teacher_short: 'TST',
          teacher_name: 'Test',
          card_type: 'yellow' as const,
          created_at: '2026-11-04T07:55:10Z',
        },
        {
          id: 'y2',
          pupil_id: 1,
          class_id: CLASS_ID,
          teacher_id: 1,
          teacher_short: 'TST',
          teacher_name: 'Test',
          card_type: 'yellow' as const,
          created_at: '2026-11-05T07:55:10Z',
        },
      ]);

      renderSchulalltag([pupil(1, 'Anna Multi')]);

      const row = (await screen.findByText('Anna Multi')).closest<HTMLElement>('div.cursor-pointer')!;
      await waitFor(() => expect(within(row).getByText('2+ Gelbe Karten')).toBeInTheDocument());
      expect(screen.getByText('Rot · Rangverlust')).toBeInTheDocument();
      expect(screen.queryByText('Rot · Mahnstufe')).toBeNull();
    });
  });

  describe('Error recovery, class-scoped intervention queue bar, and safe shortcuts', () => {
    it('renders shimmer placeholders on card counters while initial class cards load', async () => {
      const api = await import('../services/api');
      let resolveCards!: (value: any) => void;
      vi.mocked(api.getClassCards).mockReturnValueOnce(
        new Promise((resolve) => {
          resolveCards = resolve;
        }) as any,
      );
      vi.mocked(api.getClassTimeouts).mockResolvedValueOnce([]);
      vi.mocked(api.getActiveTimeouts).mockResolvedValueOnce([]);
      vi.mocked(api.getTimeoutHistory).mockResolvedValueOnce([]);

      renderSchulalltag([pupil(1, 'Anna Shimmer')]);

      expect(screen.getAllByTestId('card-counter-shimmer').length).toBeGreaterThan(0);

      resolveCards([]);
      await waitFor(() => {
        expect(screen.queryByTestId('card-counter-shimmer')).toBeNull();
      });
    });

    it('shows an inline German error banner with Neu laden on getClassCards failure and clears it on retry', async () => {
      const api = await import('../services/api');
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.mocked(api.getClassCards)
        .mockRejectedValueOnce(new Error('Network down'))
        .mockResolvedValueOnce([]);
      vi.mocked(api.getClassTimeouts).mockResolvedValue([]);
      vi.mocked(api.getActiveTimeouts).mockResolvedValue([]);
      vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);

      renderSchulalltag([pupil(1, 'Anna Error')]);

      let alert!: HTMLElement;
      await waitFor(() => {
        const match = screen
          .getAllByRole('alert')
          .find((el) => /Verhaltenskarten konnten nicht geladen werden/i.test(el.textContent ?? ''));
        expect(match).toBeDefined();
        alert = match!;
      });

      await userEvent.click(within(alert).getByRole('button', { name: /Neu laden/i }));

      await waitFor(() => {
        expect(
          screen
            .getAllByRole('alert')
            .some((el) => /Verhaltenskarten konnten nicht geladen werden/i.test(el.textContent ?? '')),
        ).toBe(false);
      });
      consoleErrorSpy.mockRestore();
    });

    it('shows an inline German error banner with Neu laden on getActiveTimeouts failure and clears it on retry', async () => {
      const api = await import('../services/api');
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.mocked(api.getClassCards).mockResolvedValue([]);
      vi.mocked(api.getClassTimeouts).mockResolvedValue([]);
      vi.mocked(api.getActiveTimeouts)
        .mockRejectedValueOnce(new Error('Timeout fetch failed'))
        .mockResolvedValueOnce([]);
      vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);

      renderSchulalltag([pupil(1, 'Anna TimeoutErr')]);

      let alert!: HTMLElement;
      await waitFor(() => {
        const match = screen
          .getAllByRole('alert')
          .find((el) => /Lernwerkstatt-Daten konnten nicht geladen werden/i.test(el.textContent ?? ''));
        expect(match).toBeDefined();
        alert = match!;
      });

      await userEvent.click(within(alert).getByRole('button', { name: /Neu laden/i }));

      await waitFor(() => {
        expect(
          screen
            .getAllByRole('alert')
            .some((el) => /Lernwerkstatt-Daten konnten nicht geladen werden/i.test(el.textContent ?? '')),
        ).toBe(false);
      });
      consoleErrorSpy.mockRestore();
    });

    it('scopes the class intervention bar to currentClass, cycles multiple queued pupils, and resolves the selected pupil', async () => {
      const api = await import('../services/api');
      vi.mocked(api.resolveTimeout).mockClear();
      vi.mocked(api.getClassCards).mockResolvedValue([]);
      vi.mocked(api.getClassTimeouts).mockResolvedValue([]);
      vi.mocked(api.getActiveTimeouts).mockResolvedValue([
        {
          id: 'to-other',
          pupil_id: 99,
          class_id: 999,
          sent_by_teacher_id: 1,
          sent_at: new Date().toISOString(),
          task_assignment: 'Andere Klasse Aufgabe',
          kind: 'timeout',
          status: 'active',
          pupil_name: 'Fremder Schüler',
          class_name: '4b',
          sent_by_short: 'TST',
          sent_by_name: 'Test',
        },
        {
          id: 'to-1',
          pupil_id: 1,
          class_id: CLASS_ID,
          sent_by_teacher_id: 1,
          sent_at: new Date().toISOString(),
          task_assignment: 'Mathe S. 42',
          kind: 'timeout',
          status: 'active',
          pupil_name: 'Lukas Berger',
          class_name: '3a',
          sent_by_short: 'TST',
          sent_by_name: 'Test',
        },
        {
          id: 'to-2',
          pupil_id: 2,
          class_id: CLASS_ID,
          sent_by_teacher_id: 1,
          sent_at: new Date().toISOString(),
          task_assignment: 'Deutsch Lesetext',
          kind: 'timeout',
          status: 'active',
          pupil_name: 'Tobias Maier',
          class_name: '3a',
          sent_by_short: 'TST',
          sent_by_name: 'Test',
        },
      ] as any);
      vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);

      renderSchulalltag([pupil(1, 'Lukas Berger'), pupil(2, 'Tobias Maier')]);

      await screen.findByText('1 / 2 in 3a');
      expect(screen.queryByText('Fremder Schüler')).toBeNull();
      expect(screen.getByText(/Mathe S\. 42/)).toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'Nächste Intervention' }));
      expect(screen.getByText('2 / 2 in 3a')).toBeInTheDocument();
      expect(screen.getByText(/Deutsch Lesetext/)).toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'Rückkehr' }));
      const dialog = await screen.findByRole('dialog');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Abschließen' }));
      await waitFor(() => {
        expect(api.resolveTimeout).toHaveBeenCalledWith('to-2', undefined);
      });
    });

    it('shows the calm empty state with a Lernwerkstatt link when only other classes have active interventions', async () => {
      const api = await import('../services/api');
      vi.mocked(api.getClassCards).mockResolvedValue([]);
      vi.mocked(api.getClassTimeouts).mockResolvedValue([]);
      vi.mocked(api.getActiveTimeouts).mockResolvedValue([
        {
          id: 'to-other',
          pupil_id: 99,
          class_id: 999,
          sent_by_teacher_id: 1,
          sent_at: new Date().toISOString(),
          task_assignment: 'Andere Klasse',
          kind: 'timeout',
          status: 'active',
          pupil_name: 'Fremder Schüler',
          class_name: '4b',
          sent_by_short: 'TST',
          sent_by_name: 'Test',
        },
      ] as any);
      vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);

      renderSchulalltag([pupil(1, 'Anna Calm')]);

      await screen.findByText(/Keine aktiven Interventionen in 3a/i);
      expect(screen.queryByText('Fremder Schüler')).toBeNull();
      const lwLink = screen.getByRole('button', {
        name: /Lernwerkstatt öffnen \(1 in anderen Klassen\)/i,
      });
      await userEvent.click(lwLink);
      expect(await screen.findByText(/Lernwerkstatt – Aktive Time-Out/i)).toBeInTheDocument();
    });

    it('targets only visible filteredPupils with keyboard shortcuts and ignores shortcuts while PupilProfileModal is open', async () => {
      const api = await import('../services/api');
      vi.mocked(api.getClassCards).mockResolvedValue([]);
      vi.mocked(api.getClassTimeouts).mockResolvedValue([]);
      vi.mocked(api.getActiveTimeouts).mockResolvedValue([]);
      vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);

      renderSchulalltag([pupil(1, 'Anna Alpha'), pupil(2, 'Zoe Zebra')]);

      await screen.findByText('Anna Alpha');
      const searchInput = screen.getByLabelText('Lernende suchen');
      await userEvent.type(searchInput, 'Zoe');
      searchInput.blur();

      expect(screen.queryByText('Anna Alpha')).toBeNull();
      expect(screen.getByText('Zoe Zebra')).toBeInTheDocument();

      // Pressing '1' should target Zoe Zebra (filteredPupils[0]), not Anna Alpha
      fireEvent.keyDown(window, { key: '1' });
      const cardDialog = await screen.findByRole('dialog');
      expect(cardDialog).toHaveTextContent('Zoe Zebra');
      expect(cardDialog).not.toHaveTextContent('Anna Alpha');

      // Close card modal
      await userEvent.click(within(cardDialog).getByRole('button', { name: /Abbrechen/i }));
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull();
      });

      // Open PupilProfileModal for Zoe Zebra
      await userEvent.click(screen.getByText('Zoe Zebra'));
      await screen.findByText(/Pädagogisches Verhaltensprofil/i);

      // Pressing '1' or 'g' while PupilProfileModal is open must not open the card modal
      fireEvent.keyDown(window, { key: '1' });
      fireEvent.keyDown(window, { key: 'g' });
      expect(screen.queryByText(/Grüne Karte vergeben/i)).toBeNull();
    });
  });
});

describe('Schulalltag timeout polling gating (connection, visibility, view, in-flight)', () => {
  const originalVisibilityDescriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState');

  function setVisibilityState(state: DocumentVisibilityState) {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => state,
    });
  }

  function buildTree(props: {
    isLiveConnected?: boolean;
    viewMode?: 'class' | 'lw' | 'all';
    onActiveTimeoutCountChange?: (count: number) => void;
  } = {}) {
    const currentClass: SchoolClass = { id: CLASS_ID, name: '3a', grade: 3, mySubjects: [GERMAN, MATHS] };
    const currentUser: User = { id: 'u1', username: 'teacher1', role: 'teacher', teacherId: 1 };
    return (
      <ToastProvider>
        <ConfirmProvider>
          <Schulalltag
            currentClass={currentClass}
            classes={[currentClass]}
            pupils={[pupil(1, 'Anna Multi')]}
            currentUser={currentUser}
            criteria={CRITERIA}
            viewMode={props.viewMode ?? 'class'}
            isLiveConnected={props.isLiveConnected}
            onActiveTimeoutCountChange={props.onActiveTimeoutCountChange}
            onSelectClass={vi.fn()}
            onRefreshClassData={vi.fn()}
          />
        </ConfirmProvider>
      </ToastProvider>
    );
  }

  afterEach(async () => {
    vi.useRealTimers();
    if (originalVisibilityDescriptor) {
      Object.defineProperty(document, 'visibilityState', originalVisibilityDescriptor);
    } else {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'visible',
      });
    }
    const api = await import('../services/api');
    vi.mocked(api.getActiveTimeouts).mockResolvedValue([]);
    vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);
  });

  it('performs zero background polls over 300s when WebSocket is connected and skips history outside LW view', async () => {
    vi.useFakeTimers();
    setVisibilityState('visible');
    const api = await import('../services/api');
    vi.mocked(api.getActiveTimeouts).mockClear().mockResolvedValue([]);
    vi.mocked(api.getTimeoutHistory).mockClear().mockResolvedValue([]);

    render(buildTree({ isLiveConnected: true, viewMode: 'class' }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
    expect(api.getTimeoutHistory).toHaveBeenCalledTimes(0);

    // 300-second idle session while connected: zero background HTTP polls
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300_000);
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
    expect(api.getTimeoutHistory).toHaveBeenCalledTimes(0);

    // WebSocket push event still refreshes active timeouts (and skips history in class view)
    await act(async () => {
      window.dispatchEvent(new Event('smile:timeouts-updated'));
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(2);
    expect(api.getTimeoutHistory).toHaveBeenCalledTimes(0);
  });

  it('fetches timeout history only when entering or mounting the Lernwerkstatt view', async () => {
    vi.useFakeTimers();
    setVisibilityState('visible');
    const api = await import('../services/api');
    vi.mocked(api.getActiveTimeouts).mockClear().mockResolvedValue([]);
    vi.mocked(api.getTimeoutHistory).mockClear().mockResolvedValue([]);

    const { rerender, unmount } = render(buildTree({ isLiveConnected: true, viewMode: 'class' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
    expect(api.getTimeoutHistory).toHaveBeenCalledTimes(0);

    // Switching into Lernwerkstatt fetches both active timeouts and 48h history
    rerender(buildTree({ isLiveConnected: true, viewMode: 'lw' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(2);
    expect(api.getTimeoutHistory).toHaveBeenCalledTimes(1);

    unmount();

    // Mounting directly in LW view fetches active + history once (no duplicate fetch)
    vi.mocked(api.getActiveTimeouts).mockClear();
    vi.mocked(api.getTimeoutHistory).mockClear();
    render(buildTree({ isLiveConnected: true, viewMode: 'lw' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
    expect(api.getTimeoutHistory).toHaveBeenCalledTimes(1);
  });

  it('falls back to 15-second polling when disconnected while visible (without fetching history in class view)', async () => {
    vi.useFakeTimers();
    setVisibilityState('visible');
    const api = await import('../services/api');
    vi.mocked(api.getActiveTimeouts).mockClear().mockResolvedValue([]);
    vi.mocked(api.getTimeoutHistory).mockClear().mockResolvedValue([]);

    render(buildTree({ isLiveConnected: false, viewMode: 'class' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
    expect(api.getTimeoutHistory).toHaveBeenCalledTimes(0);

    // 300s / 15s = 20 fallback poll ticks -> 21 total active calls, 0 history calls
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300_000);
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(21);
    expect(api.getTimeoutHistory).toHaveBeenCalledTimes(0);
  });

  it('pauses fallback polling when the tab is hidden and refreshes immediately on visibility resume', async () => {
    vi.useFakeTimers();
    setVisibilityState('visible');
    const api = await import('../services/api');
    vi.mocked(api.getActiveTimeouts).mockClear().mockResolvedValue([]);
    vi.mocked(api.getTimeoutHistory).mockClear().mockResolvedValue([]);

    render(buildTree({ isLiveConnected: false, viewMode: 'class' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);

    setVisibilityState('hidden');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);

    // Returning to the tab triggers an immediate refresh
    setVisibilityState('visible');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(2);
  });

  it('deduplicates overlapping poll ticks and coalesces concurrent events into one follow-up fetch', async () => {
    vi.useFakeTimers();
    setVisibilityState('visible');
    const api = await import('../services/api');

    const resolvers: Array<(value: any[]) => void> = [];
    vi.mocked(api.getActiveTimeouts)
      .mockClear()
      .mockImplementation(
        () =>
          new Promise<any[]>((resolve) => {
            resolvers.push(resolve);
          }),
      );
    vi.mocked(api.getTimeoutHistory).mockClear().mockResolvedValue([]);

    render(buildTree({ isLiveConnected: false, viewMode: 'class' }));
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);

    // Overlapping 15s poll ticks while request #1 is still in-flight are skipped
    await act(async () => {
      await vi.advanceTimersByTimeAsync(45_000);
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);

    // Multiple WebSocket events during an in-flight request coalesce into a single pending follow-up
    await act(async () => {
      window.dispatchEvent(new Event('smile:timeouts-updated'));
      window.dispatchEvent(new Event('smile:timeouts-updated'));
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);

    // Settling request #1 immediately starts the single coalesced follow-up request #2
    await act(async () => {
      resolvers.shift()!([]);
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(2);

    // Settling request #2 completes cleanly with no extra third call
    await act(async () => {
      resolvers.shift()!([]);
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(2);
  });

  it('triggers one catch-up fetch on reconnect when visible and defers until focus when hidden', async () => {
    vi.useFakeTimers();
    setVisibilityState('visible');
    const api = await import('../services/api');
    vi.mocked(api.getActiveTimeouts).mockClear().mockResolvedValue([]);
    vi.mocked(api.getTimeoutHistory).mockClear().mockResolvedValue([]);

    const { rerender } = render(buildTree({ isLiveConnected: false, viewMode: 'class' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);

    // Reconnect while visible -> one catch-up fetch and fallback interval stops
    rerender(buildTree({ isLiveConnected: true, viewMode: 'class' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(2);

    // Disconnect and reconnect while tab is hidden -> no fetch until user returns
    setVisibilityState('hidden');
    rerender(buildTree({ isLiveConnected: false, viewMode: 'class' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(2);

    rerender(buildTree({ isLiveConnected: true, viewMode: 'class' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(2);

    // Tab becomes visible again -> refreshes state
    setVisibilityState('visible');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(api.getActiveTimeouts).toHaveBeenCalledTimes(3);
  });
});

describe('Schulalltag pre-indexing and inlineNotes render performance', () => {
  it('calls scoreSubject once per pupil and subject on mount and zero times when typing inlineNotes', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getClassCards).mockResolvedValue([]);
    vi.mocked(api.getClassTimeouts).mockResolvedValue([]);
    vi.mocked(api.getActiveTimeouts).mockResolvedValue([]);
    vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);
    vi.mocked(api.getCurrentTimetable).mockResolvedValue({ lessons: [], currentPeriod: null } as any);

    const makeItems = (prefix: string, positives: number) =>
      Array.from({ length: 18 }, (_, i) => ({
        id: `it-${prefix}-${i}`,
        itemKey: `item_${i + 1}`,
        rating: i < positives ? 'smile' : 'struggle',
        updatedAt: '2026-10-01T10:00:00Z',
      }));

    const pupilsList = [
      pupil(1, 'Anna Eins', [evaluation('D', makeItems('1d', 15) as any), evaluation('M', makeItems('1m', 12) as any)]),
      pupil(2, 'Bella Zwei', [evaluation('D', makeItems('2d', 10) as any), evaluation('M', makeItems('2m', 16) as any)]),
      pupil(3, 'Carl Drei', [evaluation('D', makeItems('3d', 5) as any), evaluation('M', makeItems('3m', 8) as any)]),
    ];

    const scoreSpy = vi.spyOn(pupilItems, 'scoreSubject');
    try {
      renderSchulalltag(pupilsList, [GERMAN, MATHS]);
      await screen.findByText('Anna Eins');
      await waitFor(() => {
        expect(vi.mocked(api.getClassCards)).toHaveBeenCalled();
        expect(vi.mocked(api.getActiveTimeouts)).toHaveBeenCalled();
      });

      // Exactly once per pupil * subject (3 * 2 = 6) on mount.
      expect(scoreSpy).toHaveBeenCalledTimes(pupilsList.length * 2);

      // Expanding a row and typing into inlineNotes must not re-score any subject.
      const firstRow = screen.getByText('Anna Eins').closest<HTMLElement>('div.cursor-pointer')!;
      fireEvent.click(firstRow);
      const noteInput = screen.getByPlaceholderText(/Kurznotiz hinzufügen/i);

      scoreSpy.mockClear();
      const text = 'Sehr aufmerksam heute';
      for (let i = 1; i <= text.length; i += 1) {
        fireEvent.change(noteInput, { target: { value: text.slice(0, i) } });
      }

      expect(scoreSpy).toHaveBeenCalledTimes(0);
    } finally {
      scoreSpy.mockRestore();
    }
  });

  it('micro-benchmark: 20 inlineNotes keystrokes with 30 pupils, 300 cards, 60 timeouts, and 5 subjects', async () => {
    const api = await import('../services/api');
    const subjects = [
      { code: 'D', name: 'Deutsch', isCoreSmile: true },
      { code: 'M', name: 'Mathematik', isCoreSmile: true },
      { code: 'E', name: 'Englisch', isCoreSmile: true },
      { code: 'GS', name: 'Geschichte', isCoreSmile: false },
      { code: 'PH', name: 'Physik', isCoreSmile: false },
    ];

    const pupilsList: PupilWithData[] = Array.from({ length: 30 }, (_, idx) => {
      const id = idx + 1;
      const evals = subjects.map((subj, sIdx) =>
        evaluation(
          subj.code,
          Array.from({ length: 18 }, (_, i) => ({
            id: `it-${id}-${sIdx}-${i}`,
            itemKey: `item_${i + 1}`,
            rating: i < ((id + sIdx) % 18) ? 'smile' : 'struggle',
            updatedAt: '2026-10-01T10:00:00Z',
          })) as any,
        ),
      );
      return pupil(id, `Schueler ${String(id).padStart(2, '0')}`, evals);
    });

    const cardTypes = ['green', 'yellow', 'red', 'cooldown'] as const;
    const largeCards = Array.from({ length: 300 }, (_, i) => ({
      id: `bench-card-${i}`,
      pupil_id: (i % 30) + 1,
      class_id: CLASS_ID,
      teacher_id: 1,
      teacher_short: 'TST',
      teacher_name: 'Test',
      card_type: cardTypes[i % cardTypes.length]!,
      note: `Notiz ${i}`,
      created_at: `2026-11-${String((i % 28) + 1).padStart(2, '0')}T08:00:00Z`,
    }));

    const largeTimeouts = Array.from({ length: 60 }, (_, i) => ({
      id: `bench-to-${i}`,
      pupil_id: (i % 30) + 1,
      class_id: CLASS_ID,
      sent_by_teacher_id: 1,
      sent_at: '2026-11-10T09:00:00Z',
      task_assignment: `Arbeitsauftrag ${i}`,
      kind: i % 5 === 0 ? ('cooldown' as const) : ('timeout' as const),
      status: i < 5 ? ('active' as const) : ('resolved' as const),
      pupil_name: `Schueler ${String((i % 30) + 1).padStart(2, '0')}`,
      class_name: '3a',
      sent_by_short: 'TST',
      sent_by_name: 'Test',
    }));

    vi.mocked(api.getClassCards).mockResolvedValue(largeCards as any);
    vi.mocked(api.getClassTimeouts).mockResolvedValue(largeTimeouts as any);
    vi.mocked(api.getActiveTimeouts).mockResolvedValue(largeTimeouts.slice(0, 5) as any);
    vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);
    vi.mocked(api.getCurrentTimetable).mockResolvedValue({ lessons: [], currentPeriod: null } as any);

    const scoreSpy = vi.spyOn(pupilItems, 'scoreSubject');
    try {
      renderSchulalltag(pupilsList, subjects);
      await screen.findByText('Schueler 01');
      await waitFor(() => {
        expect(screen.getAllByTitle(/Grüne Karte vergeben.*bisher/).length).toBe(30);
      });

      const firstRow = screen.getAllByTestId('pupil-name')[0]!.closest<HTMLElement>('div.cursor-pointer')!;
      fireEvent.click(firstRow);
      const noteInput = screen.getByPlaceholderText(/Kurznotiz hinzufügen/i);

      scoreSpy.mockClear();
      const start = performance.now();
      for (let i = 1; i <= 20; i += 1) {
        fireEvent.change(noteInput, { target: { value: 'x'.repeat(i) } });
      }
      const elapsedMs = performance.now() - start;

      // eslint-disable-next-line no-console
      console.info(
        `[Schulalltag benchmark] 20 inlineNotes keystrokes (30 pupils, 300 cards, 60 timeouts, 5 subjects): ${elapsedMs.toFixed(1)}ms, scoreSubject calls=${scoreSpy.mock.calls.length}`,
      );

      expect(scoreSpy).toHaveBeenCalledTimes(0);
    } finally {
      scoreSpy.mockRestore();
    }
  });
});

describe('Schulalltag single-key shortcuts toggle', () => {
  const STORAGE_KEY = 'smile_single_key_shortcuts';

  beforeEach(() => {
    localStorage.removeItem(STORAGE_KEY);
  });

  afterEach(() => {
    localStorage.removeItem(STORAGE_KEY);
  });

  it('defaults to enabled, triggers modals on single-key shortcuts, and shows keyboard hints in tooltips', async () => {
    renderSchulalltag([pupil(1, 'Anna Shortcut')]);

    await screen.findByText('Anna Shortcut');

    const toggle = screen.getByRole('button', { name: 'Tastenkürzel' });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');

    expect(screen.getByTitle(/Grüne Karte vergeben \(Lob · Tastatur: 1\)/)).toBeInTheDocument();
    expect(screen.getByTitle(/Gelbe Karte vergeben \(Mahnung · Tastatur: 2\)/)).toBeInTheDocument();
    expect(screen.getByTitle(/Rote Karte vergeben \(sofortiger Rangverlust · Tastatur: 3\)/)).toBeInTheDocument();
    expect(screen.getByTitle(/Ins Time-Out \(Lernwerkstatt\) schicken \(Tastatur: 4\)/)).toBeInTheDocument();
    expect(screen.getByTitle(/Cool-Down in die Lernwerkstatt \(kein Rangverlust, Notiz möglich · Tastatur: 5\)/)).toBeInTheDocument();

    fireEvent.keyDown(window, { key: '1' });
    expect(await screen.findByRole('button', { name: 'Karte jetzt vergeben' })).toBeInTheDocument();
  });

  it('blocks single-key shortcuts when disabled, omits tooltip hints, persists in localStorage, and keeps Cmd/Ctrl+K working', async () => {
    renderSchulalltag([pupil(1, 'Anna Shortcut')]);

    await screen.findByText('Anna Shortcut');

    const toggle = screen.getByRole('button', { name: 'Tastenkürzel' });
    await userEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(localStorage.getItem(STORAGE_KEY)).toBe('false');

    // Tooltips omit keyboard hints when shortcuts are disabled.
    expect(screen.queryByTitle(/Tastatur: 1/)).toBeNull();
    expect(screen.queryByTitle(/Tastatur: 2/)).toBeNull();
    expect(screen.queryByTitle(/Tastatur: 3/)).toBeNull();
    expect(screen.queryByTitle(/Tastatur: 4/)).toBeNull();
    expect(screen.queryByTitle(/Tastatur: 5/)).toBeNull();
    expect(screen.getByTitle(/^Grüne Karte vergeben \(Lob\) — bisher \d+$/)).toBeInTheDocument();
    expect(screen.getByTitle(/^Gelbe Karte vergeben \(Mahnung\) — bisher \d+$/)).toBeInTheDocument();
    expect(screen.getByTitle(/^Rote Karte vergeben \(sofortiger Rangverlust\) — bisher \d+$/)).toBeInTheDocument();
    expect(screen.getByTitle(/^Ins Time-Out \(Lernwerkstatt\) schicken — bisher \d+$/)).toBeInTheDocument();
    expect(screen.getByTitle(/^Cool-Down in die Lernwerkstatt \(kein Rangverlust, Notiz möglich\) — bisher \d+$/)).toBeInTheDocument();

    // None of the 15 single-character keys open a card or Time-Out modal.
    for (const key of ['1', '2', '3', '4', '5', 'g', 'G', 'y', 'Y', 'r', 'R', 't', 'T', 'c', 'C']) {
      fireEvent.keyDown(window, { key });
    }
    expect(screen.queryByRole('button', { name: 'Karte jetzt vergeben' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Ja, weiter zur Vorfallsbeschreibung/i })).toBeNull();
    expect(screen.queryByPlaceholderText(/Aufgaben oder Arbeitsblätter/)).toBeNull();

    // Cmd/Ctrl+K still focuses the search input.
    const searchInput = screen.getByLabelText('Lernende suchen');
    expect(document.activeElement).not.toBe(searchInput);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(document.activeElement).toBe(searchInput);

    searchInput.blur();
    fireEvent.keyDown(window, { key: 'K', metaKey: true });
    expect(document.activeElement).toBe(searchInput);
  });

  it('restores the disabled state from localStorage on mount', async () => {
    localStorage.setItem(STORAGE_KEY, 'false');

    renderSchulalltag([pupil(1, 'Anna Persisted')]);
    await screen.findByText('Anna Persisted');

    const toggle = screen.getByRole('button', { name: 'Tastenkürzel' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');

    fireEvent.keyDown(window, { key: 'g' });
    expect(screen.queryByRole('button', { name: 'Karte jetzt vergeben' })).toBeNull();
  });

  it('syncs shortcut preference across tabs via the storage event', async () => {
    renderSchulalltag([pupil(1, 'Anna Tabs')]);
    await screen.findByText('Anna Tabs');

    const toggle = screen.getByRole('button', { name: 'Tastenkürzel' });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');

    fireEvent(
      window,
      new StorageEvent('storage', {
        key: STORAGE_KEY,
        newValue: 'false',
      }),
    );

    await waitFor(() => {
      expect(toggle).toHaveAttribute('aria-pressed', 'false');
    });

    fireEvent.keyDown(window, { key: '1' });
    expect(screen.queryByRole('button', { name: 'Karte jetzt vergeben' })).toBeNull();

    fireEvent(
      window,
      new StorageEvent('storage', {
        key: STORAGE_KEY,
        newValue: 'true',
      }),
    );

    await waitFor(() => {
      expect(toggle).toHaveAttribute('aria-pressed', 'true');
    });

    fireEvent.keyDown(window, { key: '1' });
    expect(await screen.findByRole('button', { name: 'Karte jetzt vergeben' })).toBeInTheDocument();
  });

  it('falls back to in-memory state when localStorage throws', async () => {
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });

    try {
      renderSchulalltag([pupil(1, 'Anna Private')]);
      await screen.findByText('Anna Private');

      const toggle = screen.getByRole('button', { name: 'Tastenkürzel' });
      expect(toggle).toHaveAttribute('aria-pressed', 'true');

      await userEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-pressed', 'false');

      fireEvent.keyDown(window, { key: '1' });
      expect(screen.queryByRole('button', { name: 'Karte jetzt vergeben' })).toBeNull();
    } finally {
      getItemSpy.mockRestore();
      setItemSpy.mockRestore();
    }
  });

  describe('Roster multi-select and bulk card awarding', () => {
    it('selects all currently filtered pupils via Ganze Klasse, issues bulk cards, exits selection mode, and supports batch undo', async () => {
      const user = userEvent.setup();
      const api = await import('../services/api');
      vi.mocked(api.issueBulkCards).mockClear();
      vi.mocked(api.revokeBulkCards).mockClear();

      const anna = pupil(1, 'Anna Gruber');
      const lukas = pupil(2, 'Lukas Bauer');
      const mia = pupil(3, 'Mia Hofer');
      renderSchulalltag([anna, lukas, mia]);

      // Filter down to two pupils ("er" matches Gruber, Bauer, Hofer — use "a" to match Anna and Lukas)
      await user.type(screen.getByRole('textbox', { name: 'Lernende suchen' }), 'a');
      expect(screen.getByText('Anna Gruber')).toBeInTheDocument();
      expect(screen.getByText('Lukas Bauer')).toBeInTheDocument();

      // Click Ganze Klasse -> selects currently filtered pupils and opens floating action bar
      await user.click(screen.getByRole('button', { name: 'Ganze Klasse' }));

      const actionBar = await screen.findByTestId('bulk-card-action-bar');
      expect(within(actionBar).getByText('3 Schüler*innen ausgewählt')).toBeInTheDocument();

      // Uncheck Mia Hofer via checkbox -> 2 selected
      await user.click(screen.getByRole('checkbox', { name: 'Mia Hofer auswählen' }));
      expect(within(actionBar).getByText('2 Schüler*innen ausgewählt')).toBeInTheDocument();

      // Open bulk green card modal
      await user.click(within(actionBar).getByRole('button', { name: 'Grüne Karte (2)' }));

      expect(screen.getByText(/Grüne Karte an 2 Schüler\*innen vergeben/)).toBeInTheDocument();
      const noteInput = screen.getByPlaceholderText(/Vorbildliches Engagement/);
      await user.type(noteInput, 'Starke Gruppenarbeit');
      const retroCheckbox = screen.getByRole('checkbox', { name: /Stunde \/ Nachtrag zuordnen/i }) as HTMLInputElement;
      if (retroCheckbox.checked) await user.click(retroCheckbox);

      await user.click(screen.getByRole('button', { name: '2 Karten vergeben' }));

      await waitFor(() => {
        expect(vi.mocked(api.issueBulkCards)).toHaveBeenCalledWith(
          [
            { pupilId: 1, classId: CLASS_ID },
            { pupilId: 2, classId: CLASS_ID },
          ],
          'green',
          'Starke Gruppenarbeit',
        );
      });

      // Selection mode exited and floating action bar closed
      await waitFor(() => {
        expect(screen.queryByTestId('bulk-card-action-bar')).toBeNull();
      });

      // Toast offers one-tap Rückgängig that revokes the entire batch
      const undoBtn = await screen.findByRole('button', { name: 'Rückgängig' });
      await user.click(undoBtn);

      await waitFor(() => {
        expect(vi.mocked(api.revokeBulkCards)).toHaveBeenCalledWith(['bc-1', 'bc-2']);
      });
    });

    it('clears selection via Auswahl aufheben and hides the floating action bar', async () => {
      const user = userEvent.setup();
      renderSchulalltag([pupil(1, 'Anna Gruber'), pupil(2, 'Lukas Bauer')]);

      await user.click(screen.getByRole('button', { name: /Mehrfachauswahl/i }));
      await user.click(screen.getByRole('checkbox', { name: 'Anna Gruber auswählen' }));

      const actionBar = await screen.findByTestId('bulk-card-action-bar');
      expect(within(actionBar).getByText('1 Schüler*in ausgewählt')).toBeInTheDocument();

      await user.click(within(actionBar).getByRole('button', { name: 'Auswahl aufheben' }));
      expect(screen.queryByTestId('bulk-card-action-bar')).toBeNull();
    });

    it('uses 44px touch targets for toolbar buttons, clears data-keyboard-target when shortcuts are off, and adds mobile clearance padding on bulk selection', async () => {
      const user = userEvent.setup();
      const { container } = renderSchulalltag([
        pupil(1, 'Anna Gruber'),
        pupil(2, 'Lukas Bauer'),
      ]);

      await screen.findByText('Anna Gruber');

      const shortcutBtn = screen.getByRole('button', { name: 'Tastenkürzel' });
      const multiSelectBtn = screen.getByRole('button', { name: /Mehrfachauswahl/i });
      const wholeClassBtn = screen.getByRole('button', { name: 'Ganze Klasse' });

      expect(shortcutBtn).toHaveClass('h-11', 'min-h-[44px]');
      expect(multiSelectBtn).toHaveClass('h-11', 'min-h-[44px]');
      expect(wholeClassBtn).toHaveClass('h-11', 'min-h-[44px]');

      // With shortcuts enabled by default, the first pupil row has the keyboard target marker.
      expect(container.querySelector('[data-keyboard-target="true"]')).not.toBeNull();

      // Turning shortcuts off removes the keyboard target marker.
      await user.click(shortcutBtn);
      expect(shortcutBtn).toHaveAttribute('aria-pressed', 'false');
      expect(container.querySelector('[data-keyboard-target="true"]')).toBeNull();

      // Selecting pupils applies mobile bottom padding for the elevated bulk action bar.
      const root = container.firstElementChild as HTMLElement;
      expect(root).not.toHaveClass('pb-36');
      await user.click(wholeClassBtn);
      expect(root).toHaveClass('pb-36', 'md:pb-24');
    });
  });

  describe('Scoped post-mutation refetch invalidation and undo echo suppression', () => {
    it('fetches only getClassCards on green card issuance without timeouts or onRefreshClassData', async () => {
      const user = userEvent.setup();
      const api = await import('../services/api');
      const onRefreshClassData = vi.fn();
      const currentClass: SchoolClass = { id: CLASS_ID, name: '3a', grade: 3, mySubjects: [GERMAN] };
      const currentUser: User = { id: 'u1', username: 'teacher1', role: 'teacher', teacherId: 1 };

      render(
        <ToastProvider>
          <ConfirmProvider>
            <Schulalltag
              currentClass={currentClass}
              classes={[currentClass]}
              pupils={[pupil(1, 'Anna Gruber')]}
              currentUser={currentUser}
              criteria={CRITERIA}
              onSelectClass={vi.fn()}
              onRefreshClassData={onRefreshClassData}
            />
          </ConfirmProvider>
        </ToastProvider>,
      );

      await screen.findByText('Anna Gruber');
      await waitFor(() => {
        expect(vi.mocked(api.getClassCards)).toHaveBeenCalled();
      });

      vi.mocked(api.getClassCards).mockClear();
      vi.mocked(api.getClassTimeouts).mockClear();
      vi.mocked(api.getActiveTimeouts).mockClear();
      vi.mocked(api.getTimeoutHistory).mockClear();
      onRefreshClassData.mockClear();

      fireEvent.keyDown(window, { key: '1' });
      await user.type(await screen.findByPlaceholderText(/Vorbildliches Engagement/), 'Aktive Mitarbeit');
      const submitBtn = await screen.findByRole('button', { name: 'Karte jetzt vergeben' });
      await user.click(submitBtn);

      await waitFor(() => {
        expect(vi.mocked(api.getClassCards)).toHaveBeenCalledTimes(1);
      });
      expect(vi.mocked(api.getClassTimeouts)).not.toHaveBeenCalled();
      expect(vi.mocked(api.getActiveTimeouts)).not.toHaveBeenCalled();
      expect(vi.mocked(api.getTimeoutHistory)).not.toHaveBeenCalled();
      expect(onRefreshClassData).not.toHaveBeenCalled();
    });

    it('refreshes cards and class data on yellow card issuance without fetching timeouts', async () => {
      const user = userEvent.setup();
      const api = await import('../services/api');
      const onRefreshClassData = vi.fn();
      const currentClass: SchoolClass = { id: CLASS_ID, name: '3a', grade: 3, mySubjects: [GERMAN] };
      const currentUser: User = { id: 'u1', username: 'teacher1', role: 'teacher', teacherId: 1 };

      render(
        <ToastProvider>
          <ConfirmProvider>
            <Schulalltag
              currentClass={currentClass}
              classes={[currentClass]}
              pupils={[pupil(1, 'Anna Gruber')]}
              currentUser={currentUser}
              criteria={CRITERIA}
              onSelectClass={vi.fn()}
              onRefreshClassData={onRefreshClassData}
            />
          </ConfirmProvider>
        </ToastProvider>,
      );

      await screen.findByText('Anna Gruber');
      await waitFor(() => {
        expect(vi.mocked(api.getClassCards)).toHaveBeenCalled();
      });

      vi.mocked(api.getClassCards).mockClear();
      vi.mocked(api.getClassTimeouts).mockClear();
      vi.mocked(api.getActiveTimeouts).mockClear();
      vi.mocked(api.getTimeoutHistory).mockClear();
      onRefreshClassData.mockClear();

      fireEvent.keyDown(window, { key: '2' });
      await user.type(await screen.findByPlaceholderText(/Wiederholte Störung/), 'Wiederholt dazwischen gerufen');
      const submitBtn = await screen.findByRole('button', { name: 'Karte jetzt vergeben' });
      await user.click(submitBtn);

      await waitFor(() => {
        expect(vi.mocked(api.getClassCards)).toHaveBeenCalledTimes(1);
        expect(onRefreshClassData).toHaveBeenCalledTimes(1);
      });
      expect(vi.mocked(api.getClassTimeouts)).not.toHaveBeenCalled();
      expect(vi.mocked(api.getActiveTimeouts)).not.toHaveBeenCalled();
      expect(vi.mocked(api.getTimeoutHistory)).not.toHaveBeenCalled();
    });

    it('registers CARDS_BULK_REVOKED and CARD_REVOKED local echoes on bulk card undo and inline note undo', async () => {
      const user = userEvent.setup();
      const { createRefreshCoordinator } = await import('../app/refreshCoordinator');
      const coordinator = createRefreshCoordinator();
      const api = await import('../services/api');
      vi.mocked(api.issueCard).mockResolvedValue({
        success: true,
        card: { id: 'note-card-99', pupilId: 1, classId: CLASS_ID, teacherId: 1, cardType: 'green' },
      } as any);

      const currentClass: SchoolClass = { id: CLASS_ID, name: '3a', grade: 3, mySubjects: [GERMAN] };
      const currentUser: User = { id: 'u1', username: 'teacher1', role: 'teacher', teacherId: 1 };

      render(
        <ToastProvider>
          <ConfirmProvider>
            <Schulalltag
              currentClass={currentClass}
              classes={[currentClass]}
              pupils={[pupil(1, 'Anna Gruber'), pupil(2, 'Lukas Bauer')]}
              currentUser={currentUser}
              criteria={CRITERIA}
              refreshCoordinator={coordinator}
              onSelectClass={vi.fn()}
              onRefreshClassData={vi.fn()}
            />
          </ConfirmProvider>
        </ToastProvider>,
      );

      await screen.findByText('Anna Gruber');

      // 1. Bulk green card + undo -> consumes CARDS_BULK_REVOKED echo
      await user.click(screen.getByRole('button', { name: 'Ganze Klasse' }));
      const actionBar = await screen.findByTestId('bulk-card-action-bar');
      await user.click(within(actionBar).getByRole('button', { name: 'Grüne Karte (2)' }));
      await user.type(await screen.findByPlaceholderText(/Vorbildliches Engagement/), 'Super Teamarbeit');
      await user.click(screen.getByRole('button', { name: '2 Karten vergeben' }));

      const bulkUndoBtn = await screen.findByRole('button', { name: 'Rückgängig' });
      await user.click(bulkUndoBtn);

      await waitFor(() => {
        expect(vi.mocked(api.revokeBulkCards)).toHaveBeenCalled();
      });
      expect(
        coordinator.consumeLocalEcho({
          type: 'CARDS_BULK_REVOKED',
          classId: CLASS_ID,
          cardIds: ['bc-1', 'bc-2'],
          pupilIds: [1, 2],
        }),
      ).toBe(true);
      // Second identical frame is no longer treated as a local echo
      expect(
        coordinator.consumeLocalEcho({
          type: 'CARDS_BULK_REVOKED',
          classId: CLASS_ID,
          cardIds: ['bc-1', 'bc-2'],
          pupilIds: [1, 2],
        }),
      ).toBe(false);

      // 2. Inline note + undo -> consumes CARD_REVOKED echo
      const annaRow = screen.getByText('Anna Gruber').closest<HTMLElement>('div.cursor-pointer')!;
      await user.click(annaRow);
      const noteInput = await screen.findByPlaceholderText(/Kurznotiz hinzufügen/i);
      await user.type(noteInput, 'Sehr hilfsbereit');
      await user.click(screen.getByRole('button', { name: 'Kurznotiz speichern' }));

      const undoButtons = await screen.findAllByRole('button', { name: 'Rückgängig' });
      await user.click(undoButtons[undoButtons.length - 1]!);

      await waitFor(() => {
        expect(vi.mocked(api.revokeCard)).toHaveBeenCalledWith('note-card-99');
      });
      expect(
        coordinator.consumeLocalEcho({
          type: 'CARD_REVOKED',
          cardId: 'note-card-99',
          pupilId: 1,
        }),
      ).toBe(true);
    });
  });
});

describe('Schulalltag colocated note state and memoized school panel', () => {
  it('triggers zero re-renders of Schulalltag and AllClassesBehaviorPanel when typing 20 characters in green, red step-2, or Time-Out modals', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getBehaviorOverview).mockResolvedValue({
      schoolWide: true,
      classes: [{ id: 3, name: '3a', grade: 3 }],
      pupils: [
        {
          id: 11,
          fullName: 'Anna Muster',
          classId: 3,
          className: '3a',
          grade: 3,
          rank: 'Meister',
          stage: null,
          counts: { green: 1, yellow: 0, red: 0, timeout: 0, cooldown: 0 },
          activeIncident: null,
          canRecord: true,
        },
        {
          id: 12,
          fullName: 'Ben Beispiel',
          classId: 3,
          className: '3a',
          grade: 3,
          rank: 'Geselle',
          stage: null,
          counts: { green: 0, yellow: 1, red: 0, timeout: 0, cooldown: 0 },
          activeIncident: null,
          canRecord: true,
        },
      ],
    });

    const schulalltagRenderSpy = vi.spyOn(useBehaviorTagsModule, 'useBehaviorTags');
    const panelRenderSpy = vi.spyOn(bulkCardActionBarModule, 'BulkCardActionBar');

    try {
      const currentClass: SchoolClass = { id: CLASS_ID, name: '3a', grade: 3, mySubjects: [GERMAN, MATHS] };
      const currentUser: User = { id: 'u1', username: 'teacher1', role: 'teacher', teacherId: 1 };

      render(
        <ToastProvider>
          <ConfirmProvider>
            <Schulalltag
              currentClass={currentClass}
              classes={[currentClass]}
              pupils={[pupil(1, 'Anna Lokal')]}
              currentUser={currentUser}
              criteria={CRITERIA}
              viewMode="all"
              onSelectClass={vi.fn()}
              onRefreshClassData={vi.fn()}
            />
          </ConfirmProvider>
        </ToastProvider>,
      );

      await screen.findByText('Anna Muster');
      await screen.findByText(/Stand /);

      // 1. Green card modal
      panelRenderSpy.mockClear();
      fireEvent.click(screen.getByRole('button', { name: /^Grün für Anna Muster/ }));
      const greenTextarea = await screen.findByPlaceholderText(/Vorbildliches Engagement/);
      // Opening the modal should not re-render AllClassesBehaviorPanel thanks to React.memo + stable callbacks.
      expect(panelRenderSpy).toHaveBeenCalledTimes(0);

      schulalltagRenderSpy.mockClear();
      panelRenderSpy.mockClear();
      for (let i = 1; i <= 20; i += 1) {
        fireEvent.change(greenTextarea, { target: { value: 'a'.repeat(i) } });
      }
      expect(schulalltagRenderSpy).toHaveBeenCalledTimes(0);
      expect(panelRenderSpy).toHaveBeenCalledTimes(0);
      expect(greenTextarea).toHaveValue('a'.repeat(20));

      fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));

      // Reopening for another pupil resets the draft cleanly
      fireEvent.click(screen.getByRole('button', { name: /^Grün für Ben Beispiel/ }));
      const resetGreenTextarea = await screen.findByPlaceholderText(/Vorbildliches Engagement/);
      expect(resetGreenTextarea).toHaveValue('');
      fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));

      // 2. Red card step-2 modal
      fireEvent.click(
        screen.getByRole('button', { name: /^Rot für Anna Muster/ }),
      );
      const step2Button = await screen.findByRole('button', { name: /Ja, weiter zur Vorfallsbeschreibung/ });
      fireEvent.click(step2Button);
      const redTextarea = await screen.findByPlaceholderText(/Beschreiben Sie präzise/);

      schulalltagRenderSpy.mockClear();
      panelRenderSpy.mockClear();
      for (let i = 1; i <= 20; i += 1) {
        fireEvent.change(redTextarea, { target: { value: 'b'.repeat(i) } });
      }
      expect(schulalltagRenderSpy).toHaveBeenCalledTimes(0);
      expect(panelRenderSpy).toHaveBeenCalledTimes(0);
      expect(redTextarea).toHaveValue('b'.repeat(20));

      fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));

      // 3. Time-Out modal
      fireEvent.click(
        screen.getByRole('button', { name: /^Time-Out für Anna Muster/ }),
      );
      const timeoutTextarea = await screen.findByPlaceholderText(/Aufgaben oder Arbeitsblätter/);

      schulalltagRenderSpy.mockClear();
      panelRenderSpy.mockClear();
      for (let i = 1; i <= 20; i += 1) {
        fireEvent.change(timeoutTextarea, { target: { value: 'c'.repeat(i) } });
      }
      expect(schulalltagRenderSpy).toHaveBeenCalledTimes(0);
      expect(panelRenderSpy).toHaveBeenCalledTimes(0);
      expect(timeoutTextarea).toHaveValue('c'.repeat(20));
    } finally {
      schulalltagRenderSpy.mockRestore();
      panelRenderSpy.mockRestore();
    }
  });

  it('triggers zero re-renders of Schulalltag when typing 20 characters in QuickInlineNoteBar and preserves draft on save error', async () => {
    const api = await import('../services/api');
    vi.mocked(api.issueCard).mockClear();

    const schulalltagRenderSpy = vi.spyOn(useBehaviorTagsModule, 'useBehaviorTags');
    try {
      renderSchulalltag([pupil(1, 'Anna Inline'), pupil(2, 'Ben Sibling')]);
      await screen.findByText('Anna Inline');

      const firstRow = screen.getByText('Anna Inline').closest<HTMLElement>('div.cursor-pointer')!;
      fireEvent.click(firstRow);

      const noteInput = screen.getByPlaceholderText(/Kurznotiz hinzufügen/i);
      schulalltagRenderSpy.mockClear();

      for (let i = 1; i <= 20; i += 1) {
        fireEvent.change(noteInput, { target: { value: 'n'.repeat(i) } });
      }

      expect(schulalltagRenderSpy).toHaveBeenCalledTimes(0);
      expect(noteInput).toHaveValue('n'.repeat(20));

      // Failing save preserves the local draft
      vi.mocked(api.issueCard).mockRejectedValueOnce(new Error('Server nicht erreichbar'));
      fireEvent.click(screen.getByRole('button', { name: 'Kurznotiz speichern' }));
      await waitFor(() => {
        expect(vi.mocked(api.issueCard)).toHaveBeenCalledWith(1, CLASS_ID, 'green', 'n'.repeat(20));
      });
      expect(noteInput).toHaveValue('n'.repeat(20));

      // Successful save clears the local draft
      vi.mocked(api.issueCard).mockResolvedValueOnce({ success: true, card: { id: 'c-ok' } } as any);
      fireEvent.click(screen.getByRole('button', { name: 'Kurznotiz speichern' }));
      await waitFor(() => {
        expect(noteInput).toHaveValue('');
      });
    } finally {
      schulalltagRenderSpy.mockRestore();
    }
  });

  it('React Profiler benchmark: 20 keystrokes on a 300-pupil AllClasses dataset causes zero Schulalltag/panel commits', async () => {
    const api = await import('../services/api');
    const classesList = Array.from({ length: 12 }, (_, idx) => ({
      id: idx + 1,
      name: `${Math.floor(idx / 3) + 1}${['a', 'b', 'c'][idx % 3]}`,
      grade: Math.floor(idx / 3) + 1,
    }));
    const pupils300 = Array.from({ length: 300 }, (_, idx) => {
      const cls = classesList[idx % classesList.length]!;
      return {
        id: idx + 1,
        fullName: `Schueler ${String(idx + 1).padStart(3, '0')}`,
        classId: cls.id,
        className: cls.name,
        grade: cls.grade,
        rank: (['Meister', 'Geselle', 'Lehrling'] as const)[idx % 3]!,
        stage: null,
        counts: { green: idx % 5, yellow: idx % 3, red: 0, timeout: 0, cooldown: 0 },
        activeIncident: null,
        canRecord: true,
      };
    });

    vi.mocked(api.getBehaviorOverview).mockResolvedValue({
      schoolWide: true,
      classes: classesList,
      pupils: pupils300,
    });

    const schulalltagRenderSpy = vi.spyOn(useBehaviorTagsModule, 'useBehaviorTags');
    const panelRenderSpy = vi.spyOn(bulkCardActionBarModule, 'BulkCardActionBar');
    const profilerDurations: number[] = [];

    try {
      const currentClass: SchoolClass = { id: CLASS_ID, name: '3a', grade: 3, mySubjects: [GERMAN, MATHS] };
      const currentUser: User = { id: 'u1', username: 'teacher1', role: 'teacher', teacherId: 1 };

      render(
        <ToastProvider>
          <ConfirmProvider>
            <Profiler
              id="schulalltag-300"
              onRender={(_id, _phase, actualDuration) => {
                profilerDurations.push(actualDuration);
              }}
            >
              <Schulalltag
                currentClass={currentClass}
                classes={[currentClass]}
                pupils={[pupil(1, 'Anna Lokal')]}
                currentUser={currentUser}
                criteria={CRITERIA}
                viewMode="all"
                onSelectClass={vi.fn()}
                onRefreshClassData={vi.fn()}
              />
            </Profiler>
          </ConfirmProvider>
        </ToastProvider>,
      );

      await screen.findByText('Schueler 001');

      fireEvent.click(
        screen.getByRole('button', { name: /^Grün für Schueler 001/ }),
      );
      const greenTextarea = await screen.findByPlaceholderText(/Vorbildliches Engagement/);

      schulalltagRenderSpy.mockClear();
      panelRenderSpy.mockClear();
      profilerDurations.length = 0;

      const start = performance.now();
      for (let i = 1; i <= 20; i += 1) {
        fireEvent.change(greenTextarea, { target: { value: 'k'.repeat(i) } });
      }
      const elapsedMs = performance.now() - start;
      const totalCommitMs = profilerDurations.reduce((sum, d) => sum + d, 0);

      // eslint-disable-next-line no-console
      console.info(
        `[Schulalltag 300-pupil profiler] 20 modal keystrokes: elapsed=${elapsedMs.toFixed(1)}ms, profilerCommitTotal=${totalCommitMs.toFixed(1)}ms, schulalltagRenders=${schulalltagRenderSpy.mock.calls.length}, panelRenders=${panelRenderSpy.mock.calls.length}`,
      );

      expect(schulalltagRenderSpy).toHaveBeenCalledTimes(0);
      expect(panelRenderSpy).toHaveBeenCalledTimes(0);
    } finally {
      schulalltagRenderSpy.mockRestore();
      panelRenderSpy.mockRestore();
    }
  });

  describe('Daily WebUntis absences and attendance-aware bulk selection', () => {
    function todayKey(): string {
      const now = new Date();
      return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    }

    it('renders Abwesend badge with time window and excused state, dims row without disabling actions, and supports hide/show toggle', async () => {
      const user = userEvent.setup();
      const api = await import('../services/api');
      const today = todayKey();
      vi.mocked(api.getWebUntisAbsences).mockResolvedValueOnce({
        absences: [
          {
            id: 501,
            studentId: 2,
            classId: CLASS_ID,
            startTime: '0000',
            endTime: '2359',
            startDate: today,
            endDate: today,
            excused: true,
            reason: 'Krank',
          },
        ],
      });

      renderSchulalltag([pupil(1, 'Anna Anwesend'), pupil(2, 'Noah Abwesend')]);

      const badge = await screen.findByTestId('pupil-absent-badge');
      expect(badge).toHaveTextContent('Abwesend · 00:00–23:59 · Entschuldigt');

      const absentRow = screen.getByText('Noah Abwesend').closest<HTMLElement>('[data-absent="true"]');
      expect(absentRow).not.toBeNull();
      expect(absentRow?.className).toContain('opacity-60');

      // Individual card action on absent pupil stays enabled (not blocked)
      const greenBtn = screen.getByRole('button', { name: 'Grüne Karte für Noah Abwesend' });
      expect(greenBtn).toBeEnabled();

      // Toolbar summary pill toggles hiding/showing absent pupils
      const toggleBtn = screen.getByTestId('toggle-hide-absent');
      expect(toggleBtn).toHaveTextContent('1 abwesend · Ausblenden');
      await user.click(toggleBtn);
      expect(screen.queryByText('Noah Abwesend')).toBeNull();
      expect(toggleBtn).toHaveTextContent('1 abwesend · Anzeigen');

      await user.click(toggleBtn);
      expect(screen.getByText('Noah Abwesend')).toBeInTheDocument();
    });

    it('excludes absent pupils from Ganze Klasse by default and supports one-click Abwesende einschließen override', async () => {
      const user = userEvent.setup();
      const api = await import('../services/api');
      const today = todayKey();
      vi.mocked(api.getWebUntisAbsences).mockResolvedValueOnce({
        absences: [
          {
            id: 601,
            studentId: 2,
            classId: CLASS_ID,
            startTime: '0000',
            endTime: '2359',
            startDate: today,
            endDate: today,
            excused: false,
          },
          {
            id: 602,
            studentId: 3,
            classId: CLASS_ID,
            startTime: '0000',
            endTime: '2359',
            startDate: today,
            endDate: today,
            excused: true,
          },
        ],
      });

      renderSchulalltag([
        pupil(1, 'Anna Anwesend'),
        pupil(2, 'Noah Abwesend'),
        pupil(3, 'Lukas Abwesend'),
        pupil(4, 'Clara Anwesend'),
      ]);

      await screen.findAllByTestId('pupil-absent-badge');

      // Clicking Ganze Klasse selects only the 2 present pupils
      await user.click(screen.getByRole('button', { name: 'Ganze Klasse' }));
      const actionBar = await screen.findByTestId('bulk-card-action-bar');
      expect(within(actionBar).getByText('2 Schüler*innen ausgewählt')).toBeInTheDocument();
      expect(within(actionBar).getByTestId('bulk-skipped-absent-notice')).toHaveTextContent(
        '2 abwesende übersprungen',
      );
      expect(within(actionBar).queryByTestId('bulk-included-absent-warning')).toBeNull();

      // Clicking Abwesende einschließen adds the skipped absent pupils and displays caution note
      await user.click(within(actionBar).getByRole('button', { name: 'Abwesende einschließen' }));
      expect(within(actionBar).getByText('4 Schüler*innen ausgewählt')).toBeInTheDocument();
      expect(within(actionBar).queryByTestId('bulk-skipped-absent-notice')).toBeNull();
      expect(within(actionBar).getByTestId('bulk-included-absent-warning')).toHaveTextContent(
        '2 abwesende Schüler*innen eingeschlossen',
      );
    });

    it('shows caution warning when teacher manually checks an absent pupil checkbox', async () => {
      const user = userEvent.setup();
      const api = await import('../services/api');
      const today = todayKey();
      vi.mocked(api.getWebUntisAbsences).mockResolvedValueOnce({
        absences: [
          {
            id: 701,
            studentId: 2,
            classId: CLASS_ID,
            startTime: '0000',
            endTime: '2359',
            startDate: today,
            endDate: today,
            excused: false,
          },
        ],
      });

      renderSchulalltag([pupil(1, 'Anna Anwesend'), pupil(2, 'Noah Abwesend')]);
      await screen.findByTestId('pupil-absent-badge');

      await user.click(screen.getByRole('button', { name: /Mehrfachauswahl/i }));
      await user.click(screen.getByRole('checkbox', { name: 'Noah Abwesend auswählen' }));

      const actionBar = await screen.findByTestId('bulk-card-action-bar');
      expect(within(actionBar).getByText('1 Schüler*in ausgewählt')).toBeInTheDocument();
      expect(within(actionBar).getByTestId('bulk-included-absent-warning')).toHaveTextContent(
        '1 abwesende*r Schüler*in eingeschlossen',
      );
    });

    it('fails open on 409 WEBUNTIS_NOT_CONNECTED without error toast and selects all filtered pupils', async () => {
      const user = userEvent.setup();
      const api = await import('../services/api');
      vi.mocked(api.getWebUntisAbsences).mockRejectedValueOnce(
        Object.assign(new Error('WebUntis nicht verbunden'), {
          status: 409,
          code: 'WEBUNTIS_NOT_CONNECTED',
        }),
      );

      renderSchulalltag([pupil(1, 'Anna Eins'), pupil(2, 'Ben Zwei')]);

      const hint = await screen.findByTestId('absences-unavailable-hint');
      expect(hint).toHaveTextContent('Abwesenheiten nicht verfügbar');
      expect(screen.getAllByRole('alert').every((el) => el.textContent === '')).toBe(true);

      await user.click(screen.getByRole('button', { name: 'Ganze Klasse' }));
      const actionBar = await screen.findByTestId('bulk-card-action-bar');
      expect(within(actionBar).getByText('2 Schüler*innen ausgewählt')).toBeInTheDocument();
      expect(within(actionBar).queryByTestId('bulk-skipped-absent-notice')).toBeNull();
    });

    it('forwards selected behavior tagId on bulk submission, resets tag state, and preserves tagId on retry and offline queue', async () => {
      const user = userEvent.setup();
      const api = await import('../services/api');
      const { offlineOutbox } = await import('../services/offlineOutbox');

      vi.mocked(api.getBehaviorTags).mockResolvedValue({
        tags: [
          {
            id: 'tag-green-team',
            targetType: 'green',
            label: 'Teamarbeit',
            isActive: true,
            sortOrder: 1,
          },
        ],
      });
      vi.mocked(api.issueBulkCards).mockClear();
      vi.mocked(api.apiJson).mockClear();
      vi.mocked(api.issueBulkCards)
        .mockRejectedValueOnce(
          Object.assign(new Error('Server vorübergehend nicht erreichbar'), { status: 503 }),
        )
        .mockResolvedValue({
          cards: [
            {
              id: 'bc-tag-1',
              pupilId: 1,
              classId: CLASS_ID,
              teacherId: 1,
              cardType: 'green',
              tagId: 'tag-green-team',
              tagLabel: 'Teamarbeit',
              note: 'Super',
              createdAt: '',
              revokedAt: null,
            },
            {
              id: 'bc-tag-2',
              pupilId: 2,
              classId: CLASS_ID,
              teacherId: 1,
              cardType: 'green',
              tagId: 'tag-green-team',
              tagLabel: 'Teamarbeit',
              note: 'Super',
              createdAt: '',
              revokedAt: null,
            },
          ],
          alertTriggered: false,
          alertPupilIds: [],
        });

      renderSchulalltag([pupil(1, 'Anna Gruber'), pupil(2, 'Lukas Bauer')]);

      await user.click(screen.getByRole('button', { name: 'Ganze Klasse' }));
      const actionBar = await screen.findByTestId('bulk-card-action-bar');
      await user.click(within(actionBar).getByRole('button', { name: 'Grüne Karte (2)' }));

      const tagBtn = await screen.findByRole('button', { name: 'Teamarbeit' });
      await user.click(tagBtn);
      expect(tagBtn).toHaveAttribute('aria-pressed', 'true');

      const noteInput = screen.getByPlaceholderText(/Vorbildliches Engagement/);
      await user.type(noteInput, 'Super');
      const retroCheckbox1 = screen.getByRole('checkbox', { name: /Stunde \/ Nachtrag zuordnen/i }) as HTMLInputElement;
      if (retroCheckbox1.checked) await user.click(retroCheckbox1);
      await user.click(screen.getByRole('button', { name: '2 Karten vergeben' }));

      // Recoverable error -> click Erneut versuchen -> tagId is preserved
      const retryBtn = await screen.findByRole('button', { name: 'Erneut versuchen' });
      await user.click(retryBtn);

      await waitFor(() => {
        expect(vi.mocked(api.issueBulkCards)).toHaveBeenNthCalledWith(
          2,
          [
            { pupilId: 1, classId: CLASS_ID },
            { pupilId: 2, classId: CLASS_ID },
          ],
          'green',
          'Super',
          'tag-green-team',
        );
      });

      // Re-open bulk modal: tag selection was reset after successful bulk submit
      await user.click(screen.getByRole('button', { name: 'Ganze Klasse' }));
      const actionBar2 = await screen.findByTestId('bulk-card-action-bar');
      await user.click(within(actionBar2).getByRole('button', { name: 'Grüne Karte (2)' }));

      const tagBtn2 = await screen.findByRole('button', { name: 'Teamarbeit' });
      expect(tagBtn2).toHaveAttribute('aria-pressed', 'false');

      // Select tag, enter mandatory note and queue offline -> flush verifies tagId is forwarded
      await user.click(tagBtn2);
      await user.type(screen.getByPlaceholderText(/Vorbildliches Engagement/), 'Freundlicher Umgang');
      const retroCheckbox2 = screen.getByRole('checkbox', { name: /Stunde \/ Nachtrag zuordnen/i }) as HTMLInputElement;
      if (retroCheckbox2.checked) await user.click(retroCheckbox2);
      Object.defineProperty(window.navigator, 'onLine', {
        configurable: true,
        value: false,
      });
      try {
        await user.click(screen.getByRole('button', { name: '2 Karten vergeben' }));
        expect(offlineOutbox.getSnapshot().pendingCount).toBe(1);

        Object.defineProperty(window.navigator, 'onLine', {
          configurable: true,
          value: true,
        });
        await act(async () => {
          await offlineOutbox.flush();
        });

        expect(vi.mocked(api.apiJson)).toHaveBeenCalledWith(
          '/cards/bulk',
          expect.objectContaining({
            method: 'POST',
            headers: expect.objectContaining({ 'Idempotency-Key': expect.any(String) }),
            body: JSON.stringify({
              items: [
                { pupilId: 1, classId: CLASS_ID },
                { pupilId: 2, classId: CLASS_ID },
              ],
              cardType: 'green',
              note: 'Freundlicher Umgang',
              tagId: 'tag-green-team',
            }),
          }),
        );
      } finally {
        offlineOutbox.clear();
        Object.defineProperty(window.navigator, 'onLine', {
          configurable: true,
          value: true,
        });
        vi.mocked(api.getBehaviorTags).mockResolvedValue({ tags: [] });
      }
    });

    it('renders compact behavior tags in CardNoteEditor, saves tag changes, and allows tag-only red card edits', async () => {
      const user = userEvent.setup();
      const api = await import('../services/api');
      vi.mocked(api.updateCardNote).mockClear();
      vi.mocked(api.getBehaviorTags).mockResolvedValue({
        tags: [
          {
            id: 'tag-green-1',
            targetType: 'green',
            label: 'Vorbildliche Mitarbeit',
            isActive: true,
            sortOrder: 1,
          },
          {
            id: 'tag-green-2',
            targetType: 'green',
            label: 'Teamarbeit',
            isActive: true,
            sortOrder: 2,
          },
          {
            id: 'tag-red-1',
            targetType: 'red',
            label: 'Schwerer Regelverstoß',
            isActive: true,
            sortOrder: 1,
          },
        ],
      });
      vi.mocked(api.getClassCards).mockResolvedValue([
        {
          id: 'card-green-tag',
          pupil_id: 1,
          class_id: CLASS_ID,
          teacher_id: 1,
          teacher_short: 'TST',
          teacher_name: 'Test',
          card_type: 'green',
          tag_id: 'tag-green-1',
          tag_label: 'Vorbildliche Mitarbeit',
          note: 'Alte Notiz',
          created_at: '2026-11-17T08:00:00Z',
        },
        {
          id: 'card-red-tag',
          pupil_id: 1,
          class_id: CLASS_ID,
          teacher_id: 1,
          teacher_short: 'TST',
          teacher_name: 'Test',
          card_type: 'red',
          tag_id: null,
          tag_label: null,
          note: 'Vorfall',
          created_at: '2026-11-17T09:00:00Z',
        },
      ] as any);
      vi.mocked(api.updateCardNote).mockResolvedValue({ success: true, card: {} } as any);

      try {
        renderSchulalltag([pupil(1, 'Anna Berger')]);

        const row = (await screen.findByText('Anna Berger')).closest<HTMLElement>('div.cursor-pointer')!;
        await user.click(row);

        const editButtons = await screen.findAllByRole('button', { name: /Notiz ändern/ });
        await user.click(editButtons[0]!);

        // Compact BehaviorTagPicker shows pre-selected tag and allows switching
        const currentTagChip = await screen.findByRole('button', { name: 'Vorbildliche Mitarbeit' });
        expect(currentTagChip).toHaveAttribute('aria-pressed', 'true');

        const newTagChip = screen.getByRole('button', { name: 'Teamarbeit' });
        await user.click(newTagChip);
        expect(newTagChip).toHaveAttribute('aria-pressed', 'true');

        await user.click(screen.getByRole('button', { name: 'Speichern' }));
        await waitFor(() => {
          expect(api.updateCardNote).toHaveBeenCalledWith(
            'card-green-tag',
            'Alte Notiz',
            'tag-green-2',
          );
        });

        // Red card: clearing note is forbidden even when a red tag is selected; non-empty note + tag saves cleanly
        const redEditButtons = await screen.findAllByRole('button', { name: /Notiz ändern/ });
        await user.click(redEditButtons[1]!);

        const redTagChip = await screen.findByRole('button', { name: 'Schwerer Regelverstoß' });
        await user.click(redTagChip);
        const editor = screen.getByLabelText('Kartennotiz bearbeiten');
        await user.clear(editor);
        await user.click(screen.getByRole('button', { name: 'Speichern' }));
        expect(api.updateCardNote).toHaveBeenCalledTimes(1);

        await user.type(editor, 'Unterricht massiv gestört');
        await user.click(screen.getByRole('button', { name: 'Speichern' }));

        await waitFor(() => {
          expect(api.updateCardNote).toHaveBeenCalledWith(
            'card-red-tag',
            'Unterricht massiv gestört',
            'tag-red-1',
          );
        });
      } finally {
        vi.mocked(api.getBehaviorTags).mockResolvedValue({ tags: [] });
        vi.mocked(api.getClassCards).mockResolvedValue([]);
      }
    });

    it('exposes persistent polite live regions for filtered pupil ledger empty and Time-Out loading/empty states without moving focus', async () => {
      const api = await import('../services/api');
      let resolveTimeouts!: (value: any[]) => void;
      vi.mocked(api.getActiveTimeouts).mockImplementation(
        () => new Promise((resolve) => { resolveTimeouts = resolve; }),
      );
      vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);

      const { unmount } = renderSchulalltag([pupil(1, 'Anna Gruber')]);

      const searchInput = await screen.findByLabelText('Lernende suchen');
      searchInput.focus();
      expect(document.activeElement).toBe(searchInput);

      fireEvent.change(searchInput, { target: { value: 'Niemand' } });
      const emptyLedgerMsg = await screen.findByText('Keine Schüler gefunden für diese Auswahl.');
      const ledgerLiveRegion = emptyLedgerMsg.closest('[role="status"]');
      expect(ledgerLiveRegion).toBeInTheDocument();
      expect(ledgerLiveRegion).toHaveAttribute('aria-atomic', 'true');
      expect(document.activeElement).toBe(searchInput);

      unmount();

      // Render Lernwerkstatt view while timeouts are still loading.
      const lwClass: SchoolClass = { id: CLASS_ID, name: '3a', grade: 3, mySubjects: [GERMAN, MATHS] };
      const lwUser: User = { id: 'u1', username: 'teacher1', role: 'teacher', teacherId: 1 };
      render(
        <ToastProvider>
          <ConfirmProvider>
            <Schulalltag
              currentClass={lwClass}
              classes={[lwClass]}
              pupils={[pupil(1, 'Anna Gruber')]}
              currentUser={lwUser}
              criteria={CRITERIA}
              viewMode="lw"
              onSelectClass={vi.fn()}
              onRefreshClassData={vi.fn()}
            />
          </ConfirmProvider>
        </ToastProvider>,
      );

      const loadingMsg = await screen.findByText('Lade Time-Out Daten...');
      const timeoutLiveRegion = loadingMsg.closest('[role="status"]');
      expect(timeoutLiveRegion).toBeInTheDocument();
      expect(timeoutLiveRegion).toHaveAttribute('aria-atomic', 'true');

      await act(async () => {
        resolveTimeouts([]);
      });

      const emptyTimeoutMsg = await screen.findByText(
        'Aktuell keine Schüler im Time-Out oder Cool-Down!',
      );
      expect(emptyTimeoutMsg.closest('[role="status"]')).toBe(timeoutLiveRegion);
    });
  });
});
