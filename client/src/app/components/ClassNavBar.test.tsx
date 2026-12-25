import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { SchoolClass } from '../../types';
import { ClassNavBar } from './ClassNavBar';

const CLASS_1B: SchoolClass = {
  id: 1,
  name: '1b',
  grade: 1,
  mySubjects: [{ code: 'M', name: 'Mathematik', isCoreSmile: true }],
};
const CLASS_2B: SchoolClass = {
  id: 2,
  name: '2b',
  grade: 2,
  mySubjects: [{ code: 'E', name: 'Englisch', isCoreSmile: true }],
};
const CLASS_3A: SchoolClass = {
  id: 3,
  name: '3a',
  grade: 3,
  mySubjects: [{ code: 'D', name: 'Deutsch', isCoreSmile: true }],
};
const CLASS_4A: SchoolClass = {
  id: 4,
  name: '4a',
  grade: 4,
  mySubjects: [{ code: 'E', name: 'Englisch', isCoreSmile: true }],
};
const CLASSES: SchoolClass[] = [CLASS_1B, CLASS_2B, CLASS_3A, CLASS_4A];

describe('ClassNavBar interactive Heute timetable strip', () => {
  it('hides the timetable strip cleanly when todayLessons is empty or absent', () => {
    const { rerender } = render(
      <ClassNavBar
        classes={CLASSES}
        selectedClassId={3}
        currentClass={CLASS_3A}
        pupilCount={22}
        timetableSnapshot={null}
        onSelectClass={vi.fn()}
      />,
    );

    expect(screen.queryByRole('region', { name: 'Heutiger Stundenplan' })).toBeNull();
    expect(screen.queryByText('Heute')).toBeNull();

    rerender(
      <ClassNavBar
        classes={CLASSES}
        selectedClassId={3}
        currentClass={CLASS_3A}
        pupilCount={22}
        timetableSnapshot={{
          isTeacher: true,
          dayOfWeek: 6,
          period: 1,
          isSchoolHours: false,
          currentLesson: null,
          nextLesson: null,
          todayLessons: [],
          weekLessonsCount: 0,
        }}
        onSelectClass={vi.fn()}
      />,
    );

    expect(screen.queryByRole('region', { name: 'Heutiger Stundenplan' })).toBeNull();
  });

  it('renders lessons in period order with room, distinguishes all four states, and switches class on click', () => {
    const onSelectClass = vi.fn();
    const onSelectLw = vi.fn();

    render(
      <ClassNavBar
        classes={CLASSES}
        selectedClassId={3}
        currentClass={CLASS_3A}
        pupilCount={22}
        currentLessonClassName="3a"
        timetableSnapshot={{
          isTeacher: true,
          dayOfWeek: 2,
          period: 3,
          isSchoolHours: true,
          currentLesson: { id: 30, period: 3, classId: 3, className: '3a', subjectCode: 'D', room: 'R12' },
          nextLesson: { id: 40, period: 4, classId: 3, className: '3a', subjectCode: 'D', room: 'R12' },
          todayLessons: [
            { id: 50, period: 5, classId: 4, className: '4a', subjectCode: 'E', room: 'R08' },
            { id: 10, period: 1, classId: 1, className: '1b', subjectCode: 'M', room: 'R04' },
            { id: 30, period: 3, classId: 3, className: '3a', subjectCode: 'D', room: 'R12' },
            { id: 40, period: 4, classId: 3, className: '3a', subjectCode: 'D', room: 'R12' },
            { id: 60, period: 6, classId: 99, className: 'LW', subjectCode: 'LW', room: null },
            { id: 70, period: 7, classId: 999, className: '4c', subjectCode: 'GS', room: 'R02' },
          ],
          weekLessonsCount: 20,
        }}
        onSelectClass={onSelectClass}
        onSelectLw={onSelectLw}
      />,
    );

    const strip = screen.getByRole('region', { name: 'Heutiger Stundenplan' });
    expect(strip).not.toHaveClass('hidden');
    expect(within(strip).getByText('Heute')).toBeInTheDocument();

    const buttons = within(strip).getAllByRole('button');
    expect(buttons).toHaveLength(6);

    const [b0, b1, b2, b3, b4, b5] = buttons;
    if (!b0 || !b1 || !b2 || !b3 || !b4 || !b5) {
      throw new Error('Expected 6 lesson buttons');
    }

    // Ordered by period 1, 3, 4, 5, 6, 7
    expect(b0).toHaveTextContent('1. Std · M 1b · R04');
    expect(b0).toHaveAttribute('data-lesson-state', 'past');
    expect(b0).not.toHaveAttribute('aria-current');

    expect(b1).toHaveTextContent('3. Std · D 3a · R12');
    expect(b1).toHaveTextContent('Jetzt');
    expect(b1).toHaveAttribute('data-lesson-state', 'active');
    expect(b1).toHaveAttribute('aria-current', 'true');

    expect(b2).toHaveTextContent('4. Std · D 3a · R12');
    expect(b2).toHaveTextContent('Nächste');
    expect(b2).toHaveAttribute('data-lesson-state', 'next');
    expect(b2).toHaveAttribute('aria-current', 'true');

    expect(b3).toHaveTextContent('5. Std · E 4a · R08');
    expect(b3).toHaveAttribute('data-lesson-state', 'upcoming');

    expect(b4).toHaveTextContent('6. Std · LW');
    expect(b4).toBeEnabled();

    expect(b5).toHaveTextContent('7. Std · GS 4c · R02');
    expect(b5).toBeDisabled();

    // Every chip enforces >= 44px touch target height
    for (const btn of buttons) {
      expect(btn.className).toContain('min-h-[44px]');
    }

    // Clicking past period 1 switches to class 1b (id=1)
    fireEvent.click(b0);
    expect(onSelectClass).toHaveBeenCalledWith(1);

    // Clicking LW routes to Lernwerkstatt
    fireEvent.click(b4);
    expect(onSelectLw).toHaveBeenCalledTimes(1);
  });

  it('stays visible during breaks when currentLesson is null and auto-scrolls nextLesson into view', () => {
    const scrollIntoViewMock = vi.fn();
    const originalScrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoViewMock;

    try {
      render(
        <ClassNavBar
          classes={CLASSES}
          selectedClassId={1}
          currentClass={CLASS_1B}
          pupilCount={19}
          timetableSnapshot={{
            isTeacher: true,
            dayOfWeek: 3,
            period: 2,
            isSchoolHours: true,
            currentLesson: null,
            nextLesson: { id: 30, period: 3, classId: 3, className: '3a', subjectCode: 'D', room: 'R12' },
            todayLessons: [
              { id: 10, period: 1, classId: 1, className: '1b', subjectCode: 'M', room: 'R04' },
              { id: 30, period: 3, classId: 3, className: '3a', subjectCode: 'D', room: 'R12' },
            ],
            weekLessonsCount: 18,
          }}
          onSelectClass={vi.fn()}
        />,
      );

      const strip = screen.getByRole('region', { name: 'Heutiger Stundenplan' });
      const buttons = within(strip).getAllByRole('button');
      expect(buttons[0]).toHaveAttribute('data-lesson-state', 'past');
      expect(buttons[1]).toHaveAttribute('data-lesson-state', 'next');
      expect(buttons[1]).toHaveTextContent('Nächste');
      expect(scrollIntoViewMock).toHaveBeenCalledWith({
        behavior: 'auto',
        inline: 'center',
        block: 'nearest',
      });
    } finally {
      Element.prototype.scrollIntoView = originalScrollIntoView;
    }
  });
});
