import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ClassNavBar } from './ClassNavBar';
import type { SchoolClass, TimetableResponse } from '../../types';

const CLASSES: SchoolClass[] = [
  { id: 1, name: '1a', grade: 1, mySubjects: [{ code: 'D', name: 'Deutsch', isCoreSmile: true }] },
  { id: 2, name: '2b', grade: 2, mySubjects: [{ code: 'E', name: 'Englisch', isCoreSmile: true }] },
  { id: 3, name: '3a', grade: 3, mySubjects: [{ code: 'D', name: 'Deutsch', isCoreSmile: true }] },
  {
    id: 4,
    name: '4b',
    grade: 4,
    mySubjects: [{ code: 'M', name: 'Mathematik', isCoreSmile: true }],
  },
];

const ACTIVE_TIMETABLE: TimetableResponse = {
  isTeacher: true,
  dayOfWeek: 2,
  period: 3,
  periodInfo: { period: 3, start: '09:45', end: '10:35', startMin: 585, endMin: 635 },
  isSchoolHours: true,
  currentLesson: {
    id: 30,
    classId: 3,
    className: '3a',
    subjectCode: 'D',
    room: '204',
    period: 3,
  },
  nextLesson: {
    id: 40,
    classId: 4,
    className: '4b',
    subjectCode: 'M',
    room: '108',
    period: 4,
  },
  todayLessons: [
    { id: 10, classId: 2, className: '2b', subjectCode: 'D', period: 1 },
    { id: 30, classId: 3, className: '3a', subjectCode: 'D', room: '204', period: 3 },
    { id: 40, classId: 4, className: '4b', subjectCode: 'M', room: '108', period: 4 },
    { id: 60, classId: 1, className: '1a', subjectCode: 'D', period: 6 },
  ],
};

describe('ClassNavBar', () => {
  it('renders the interactive Heute schedule strip with active, upcoming, and room badges', async () => {
    const user = userEvent.setup();
    const onSelectClass = vi.fn();

    render(
      <ClassNavBar
        classes={CLASSES}
        selectedClassId={3}
        currentClass={CLASSES[2]!}
        pupilCount={22}
        currentLessonClassName="3a"
        timetableSnapshot={ACTIVE_TIMETABLE}
        onSelectClass={onSelectClass}
      />,
    );

    const strip = screen.getByTestId('today-schedule-strip');
    expect(strip).toBeInTheDocument();
    // Strip must remain visible on both mobile and desktop viewports (never hidden md:flex).
    expect(strip.className).not.toContain('hidden');

    expect(within(strip).getByText('Heute')).toBeInTheDocument();
    expect(within(strip).getByText('1. Std · D 2b')).toBeInTheDocument();
    expect(within(strip).getByText('3. Std · D 3a · Jetzt')).toBeInTheDocument();
    expect(within(strip).getByText('Raum 204')).toBeInTheDocument();
    expect(within(strip).getByText('4. Std · M 4b')).toBeInTheDocument();
    expect(within(strip).getByText('Nächste')).toBeInTheDocument();
    expect(within(strip).getByText('Raum 108')).toBeInTheDocument();
    expect(within(strip).getByText('6. Std · D 1a')).toBeInTheDocument();

    const activeChip = within(strip).getByRole('button', { name: /3\. Std · D 3a · Jetzt/i });
    expect(activeChip).toHaveAttribute('aria-current', 'true');
    expect(activeChip.className).toContain('min-h-[44px]');

    const upcomingChip = within(strip).getByRole('button', { name: /4\. Std · M 4b/i });
    expect(upcomingChip).not.toHaveAttribute('aria-current');
    await user.click(upcomingChip);
    expect(onSelectClass).toHaveBeenCalledWith(4);
  });

  it('displays the upcoming lesson clearly during a free period when currentLesson is null', async () => {
    const user = userEvent.setup();
    const onSelectClass = vi.fn();

    const freePeriodTimetable: TimetableResponse = {
      isTeacher: true,
      dayOfWeek: 2,
      period: 2,
      periodInfo: { period: 2, start: '08:40', end: '09:30' },
      isSchoolHours: true,
      currentLesson: null,
      nextLesson: {
        id: 30,
        classId: 3,
        className: '3a',
        subjectCode: 'D',
        room: '204',
        period: 3,
      },
      todayLessons: [
        { id: 30, classId: 3, className: '3a', subjectCode: 'D', room: '204', period: 3 },
        { id: 40, classId: 4, className: '4b', subjectCode: 'M', period: 4 },
      ],
    };

    render(
      <ClassNavBar
        classes={CLASSES}
        selectedClassId={3}
        currentClass={CLASSES[2]!}
        pupilCount={22}
        timetableSnapshot={freePeriodTimetable}
        onSelectClass={onSelectClass}
      />,
    );

    const strip = screen.getByTestId('today-schedule-strip');
    expect(within(strip).queryByText(/Jetzt/)).not.toBeInTheDocument();
    expect(within(strip).getByText('Nächste')).toBeInTheDocument();

    const laterChip = within(strip).getByRole('button', { name: /4\. Std · M 4b/i });
    await user.click(laterChip);
    expect(onSelectClass).toHaveBeenCalledWith(4);
  });

  it('renders no schedule strip when isTeacher is false or todayLessons is empty', () => {
    const { rerender } = render(
      <ClassNavBar
        classes={CLASSES}
        selectedClassId={1}
        currentClass={CLASSES[0]!}
        pupilCount={20}
        timetableSnapshot={{
          isTeacher: false,
          dayOfWeek: 2,
          period: 3,
          isSchoolHours: true,
          currentLesson: null,
          nextLesson: null,
          todayLessons: [],
        }}
        onSelectClass={vi.fn()}
      />,
    );

    expect(screen.queryByTestId('today-schedule-strip')).not.toBeInTheDocument();

    rerender(
      <ClassNavBar
        classes={CLASSES}
        selectedClassId={1}
        currentClass={CLASSES[0]!}
        pupilCount={20}
        timetableSnapshot={{
          isTeacher: true,
          dayOfWeek: 2,
          period: 3,
          isSchoolHours: true,
          currentLesson: null,
          nextLesson: null,
          todayLessons: [],
        }}
        onSelectClass={vi.fn()}
      />,
    );

    expect(screen.queryByTestId('today-schedule-strip')).not.toBeInTheDocument();
  });
});
