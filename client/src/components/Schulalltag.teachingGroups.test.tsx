import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Schulalltag } from './Schulalltag';
import { ToastProvider } from './Toast';
import { ConfirmProvider } from './ConfirmDialog';
import type { PupilWithData, RubricCriterion, SchoolClass, User } from '../types';

vi.mock('../services/api', () => ({
  apiJson: vi.fn().mockResolvedValue({ cards: [], alertTriggered: false, alertPupilIds: [] }),
  getClassCards: vi.fn().mockResolvedValue([]),
  getClassTimeouts: vi.fn().mockResolvedValue([]),
  getCurrentTimetable: vi.fn().mockResolvedValue({ lessons: [], currentPeriod: null }),
  getActiveTimeouts: vi.fn().mockResolvedValue([]),
  getTimeoutHistory: vi.fn().mockResolvedValue([]),
  issueCard: vi.fn().mockResolvedValue({ success: true, card: { id: 'c1' } }),
  issueBulkCards: vi.fn().mockResolvedValue({
    cards: [{ id: 'bc-1', pupilId: 1, classId: 3, teacherId: 1, cardType: 'green', note: null, createdAt: '', revokedAt: null }],
    alertTriggered: false,
    alertPupilIds: [],
  }),
  revokeCard: vi.fn().mockResolvedValue({ success: true }),
  revokeBulkCards: vi.fn().mockResolvedValue({ success: true, cards: [], revokedCount: 1 }),
  updateCardNote: vi.fn().mockResolvedValue({ success: true, card: { id: 'c1', note: '' } }),
  sendToTimeout: vi.fn().mockResolvedValue({ success: true }),
  sendToCooldown: vi.fn().mockResolvedValue({ success: true }),
  checkInTimeout: vi.fn().mockResolvedValue({ success: true }),
  noShowTimeout: vi.fn().mockResolvedValue({ success: true }),
  resolveTimeout: vi.fn().mockResolvedValue({ success: true }),
  deleteTimeout: vi.fn().mockResolvedValue({ success: true }),
  getBehaviorOverview: vi.fn().mockResolvedValue({ schoolWide: true, classes: [], pupils: [] }),
  getPupilBehaviorProfile: vi.fn().mockResolvedValue(null),
  savePupilBehaviorAction: vi.fn().mockResolvedValue({ success: true }),
  deletePupilBehaviorAction: vi.fn().mockResolvedValue({ success: true }),
  getWebUntisAbsences: vi.fn().mockResolvedValue({ absences: [] }),
  getBehaviorTags: vi.fn().mockResolvedValue({ tags: [] }),
}));

const CLASS_ID = 3;
const ENGLISH = { code: 'E', name: 'Englisch', isCoreSmile: true };
const GERMAN = { code: 'D', name: 'Deutsch', isCoreSmile: true };

const CRITERIA: RubricCriterion[] = [
  {
    id: 'c0',
    name: 'Kriterium 1',
    position: 0,
    items: [{ key: 'item_1', label: 'Item 1' }],
  },
];

function makePupil(
  id: number,
  fullName: string,
  assignedTeachers?: Record<string, number[]>,
  assignedGroups?: Record<string, string>,
): PupilWithData {
  return {
    id,
    classId: CLASS_ID,
    fullName,
    isArchived: false,
    evaluations: [],
    cards: [],
    greenCardCount: 0,
    yellowCardCount: 0,
    assignedTeachers,
    assignedGroups,
  };
}

function splitRoster(): PupilWithData[] {
  return [
    makePupil(1, 'Lena Gruber', { E: [1] }, { E: 'E-G1' }),
    makePupil(2, 'Jonas Hofer', { E: [1] }, { E: 'E-G1' }),
    makePupil(3, 'Lukas Moser', { E: [2] }, { E: 'E-G2' }),
    makePupil(4, 'Mia Leitner', { E: [2] }, { E: 'E-G2' }),
  ];
}

const activeEnglishTimetable = {
  period: 3,
  currentLesson: {
    classId: CLASS_ID,
    className: '3a',
    subjectCode: 'E',
  },
};

function renderWithClass(
  pupils: PupilWithData[],
  mySubjects = [ENGLISH, GERMAN],
  timetableSnapshot: any = activeEnglishTimetable,
  userOverrides: Partial<User> = {},
  classOverrides: Partial<SchoolClass> = {},
) {
  const currentClass: SchoolClass = {
    id: CLASS_ID,
    name: '3a',
    grade: 3,
    mySubjects,
    ...classOverrides,
  };
  const currentUser: User = {
    id: 'u1',
    username: 'teacher1',
    role: 'teacher',
    teacherId: 1,
    ...userOverrides,
  };

  return render(
    <ToastProvider>
      <ConfirmProvider>
        <Schulalltag
          currentClass={currentClass}
          classes={[currentClass]}
          pupils={pupils}
          currentUser={currentUser}
          criteria={CRITERIA}
          timetableSnapshot={timetableSnapshot}
          onSelectClass={vi.fn()}
          onRefreshClassData={vi.fn()}
        />
      </ConfirmProvider>
    </ToastProvider>,
  );
}

describe('Schulalltag teaching-group filter and group-scoped bulk awards', () => {
  afterEach(async () => {
    const api = await import('../services/api');
    vi.mocked(api.getWebUntisAbsences).mockResolvedValue({ absences: [] } as any);
  });

  it('defaults to Meine Gruppe for split subjects, displays group badges, and allows switching to Ganze Klasse with group search', async () => {
    renderWithClass(splitRoster());

    const groupToggle = await screen.findByRole('group', { name: 'Unterrichtsgruppe filtern' });
    const myGroupBtn = within(groupToggle).getByRole('button', { name: /Meine Gruppe/i });
    const wholeClassBtn = within(groupToggle).getByRole('button', { name: /Ganze Klasse/i });

    expect(myGroupBtn).toHaveAttribute('aria-pressed', 'true');
    expect(myGroupBtn).toHaveTextContent('2');
    expect(wholeClassBtn).toHaveAttribute('aria-pressed', 'false');
    expect(wholeClassBtn).toHaveTextContent('4');

    // Only teacher 1's E-G1 pupils are shown by default
    expect(screen.getAllByTestId('pupil-name').map((el) => el.textContent)).toEqual([
      'Jonas Hofer',
      'Lena Gruber',
    ]);
    expect(screen.getAllByTestId('pupil-group-badge').map((el) => el.textContent)).toEqual([
      'E-G1',
      'E-G1',
    ]);
    expect(screen.getByTestId('bulk-select-scope-button')).toHaveTextContent('Meine Gruppe (2)');

    // Switch to Ganze Klasse to see all 4 pupils
    fireEvent.click(wholeClassBtn);
    expect(wholeClassBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByTestId('pupil-name')).toHaveLength(4);
    expect(screen.getByTestId('bulk-select-scope-button')).toHaveTextContent('Ganze Klasse');

    // Search by group name finds E-G2 pupils
    const searchInput = screen.getByRole('textbox', { name: 'Lernende suchen' });
    fireEvent.change(searchInput, { target: { value: 'e-g2' } });
    expect(screen.getAllByTestId('pupil-name').map((el) => el.textContent)).toEqual([
      'Lukas Moser',
      'Mia Leitner',
    ]);
  });

  it('scopes bulk selection to present pupils in Meine Gruppe and skips absent pupils in that group', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getWebUntisAbsences).mockResolvedValue({
      absences: [
        {
          id: 10,
          studentId: 2, // Jonas Hofer (in E-G1) is absent
          startTime: '00:00',
          endTime: '23:59',
          excused: true,
        },
      ],
    } as any);

    renderWithClass(splitRoster(), [ENGLISH]);

    await waitFor(() => {
      expect(screen.getByTestId('bulk-select-scope-button')).toHaveTextContent('Meine Gruppe (1)');
    });

    fireEvent.click(screen.getByTestId('bulk-select-scope-button'));

    const lenaCheckbox = screen.getByRole('checkbox', { name: 'Lena Gruber auswählen' });
    const jonasCheckbox = screen.getByRole('checkbox', { name: 'Jonas Hofer auswählen' });
    expect(lenaCheckbox).toBeChecked();
    expect(jonasCheckbox).not.toBeChecked();
    expect(screen.queryByRole('checkbox', { name: 'Lukas Moser auswählen' })).not.toBeInTheDocument();
  });

  it('hides the teaching-group toggle for non-split subjects and preserves Ganze Klasse bulk button', async () => {
    const germanTimetable = {
      period: 2,
      currentLesson: {
        classId: CLASS_ID,
        className: '3a',
        subjectCode: 'D',
      },
    };

    renderWithClass(splitRoster(), [GERMAN, ENGLISH], germanTimetable);

    await screen.findByText('Lena Gruber');
    expect(screen.queryByRole('group', { name: 'Unterrichtsgruppe filtern' })).not.toBeInTheDocument();
    expect(screen.getAllByTestId('pupil-name')).toHaveLength(4);
    expect(screen.getByTestId('bulk-select-scope-button')).toHaveTextContent('Ganze Klasse');
  });

  it('falls back to full class when covering teacher has zero assigned pupils in a split subject', async () => {
    renderWithClass(splitRoster(), [ENGLISH], activeEnglishTimetable, { teacherId: 99 });

    await screen.findByText('Lena Gruber');
    expect(screen.queryByRole('group', { name: 'Unterrichtsgruppe filtern' })).not.toBeInTheDocument();
    expect(screen.getAllByTestId('pupil-name')).toHaveLength(4);
    expect(screen.getAllByTestId('pupil-group-badge')).toHaveLength(4);
    expect(screen.getByTestId('bulk-select-scope-button')).toHaveTextContent('Ganze Klasse');
  });

  it('resets group filter mode back to Meine Gruppe when switching subjects', async () => {
    const currentClass: SchoolClass = { id: CLASS_ID, name: '3a', grade: 3, mySubjects: [ENGLISH, GERMAN] };
    const currentUser: User = { id: 'u1', username: 'teacher1', role: 'teacher', teacherId: 1 };
    const roster = splitRoster();

    const { rerender } = render(
      <ToastProvider>
        <ConfirmProvider>
          <Schulalltag
            currentClass={currentClass}
            classes={[currentClass]}
            pupils={roster}
            currentUser={currentUser}
            criteria={CRITERIA}
            timetableSnapshot={activeEnglishTimetable}
            onSelectClass={vi.fn()}
            onRefreshClassData={vi.fn()}
          />
        </ConfirmProvider>
      </ToastProvider>,
    );

    const groupToggle = await screen.findByRole('group', { name: 'Unterrichtsgruppe filtern' });
    fireEvent.click(within(groupToggle).getByRole('button', { name: /Ganze Klasse/i }));
    expect(screen.getAllByTestId('pupil-name')).toHaveLength(4);

    // Switch to non-split German lesson
    rerender(
      <ToastProvider>
        <ConfirmProvider>
          <Schulalltag
            currentClass={currentClass}
            classes={[currentClass]}
            pupils={roster}
            currentUser={currentUser}
            criteria={CRITERIA}
            timetableSnapshot={{
              period: 4,
              currentLesson: { classId: CLASS_ID, className: '3a', subjectCode: 'D' },
            }}
            onSelectClass={vi.fn()}
            onRefreshClassData={vi.fn()}
          />
        </ConfirmProvider>
      </ToastProvider>,
    );
    expect(screen.queryByRole('group', { name: 'Unterrichtsgruppe filtern' })).not.toBeInTheDocument();

    // Switch back to split English lesson -> should default cleanly back to Meine Gruppe
    rerender(
      <ToastProvider>
        <ConfirmProvider>
          <Schulalltag
            currentClass={currentClass}
            classes={[currentClass]}
            pupils={roster}
            currentUser={currentUser}
            criteria={CRITERIA}
            timetableSnapshot={activeEnglishTimetable}
            onSelectClass={vi.fn()}
            onRefreshClassData={vi.fn()}
          />
        </ConfirmProvider>
      </ToastProvider>,
    );

    const reopenedToggle = await screen.findByRole('group', { name: 'Unterrichtsgruppe filtern' });
    expect(within(reopenedToggle).getByRole('button', { name: /Meine Gruppe/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getAllByTestId('pupil-name')).toHaveLength(2);
  });
});
