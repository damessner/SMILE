import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TeacherClassReportModal } from './TeacherClassReportModal';
import type { Evaluation, PupilWithData, RubricCriterion, SchoolClass, User } from '../types';

const CLASS_ID = 3;
const GERMAN = { code: 'D', name: 'Deutsch', isCoreSmile: true };
const MATHS = { code: 'M', name: 'Mathematik', isCoreSmile: true };

const EIGHTEEN_CRITERIA: RubricCriterion[] = Array.from({ length: 18 }, (_, i) => ({
  id: `crit_${i + 1}`,
  name: `Merkmal ${i + 1}`,
  position: i + 1,
  items: [{ key: `item_${i + 1}` }],
}));

const SIX_CRITERIA: RubricCriterion[] = Array.from({ length: 6 }, (_, i) => ({
  id: `crit_${i + 1}`,
  name: `Merkmal ${i + 1}`,
  position: i + 1,
  items: [{ key: `item_${i + 1}` }],
}));

function evaluation(subjectCode: string, items: Evaluation['items'] = []): Evaluation {
  return {
    id: `eval-${subjectCode}`,
    roundId: 'round-1',
    pupilId: 1,
    classId: CLASS_ID,
    subjectCode,
    teacherId: 1,
    isSubmitted: true,
    submittedAt: '2026-10-02T10:00:00Z',
    items,
  };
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

describe('TeacherClassReportModal subject-scoped reports', () => {
  it('renders separate sections per subject and does not merge results into one aggregate score', () => {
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

    const currentClass: SchoolClass = {
      id: CLASS_ID,
      name: '3a',
      grade: 3,
      mySubjects: [GERMAN, MATHS],
    };
    const currentUser: User = {
      id: 'u1',
      username: 'teacher1',
      role: 'teacher',
      teacher: { id: 1, fullName: 'Max Mustermann', shortName: 'MM' },
    };

    render(
      <TeacherClassReportModal
        currentClass={currentClass}
        pupils={[anna]}
        criteria={EIGHTEEN_CRITERIA}
        currentUser={currentUser}
        onClose={vi.fn()}
      />,
    );

    // Each subject must have its own section/report
    expect(screen.getByText(/Deutsch \(D\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Mathematik \(M\)/i)).toBeInTheDocument();

    // D should show 6 / 18 Lehrling; M should show 16 / 18 Meister
    expect(screen.getByText(/\b6 \/ 18/i)).toBeInTheDocument();
    expect(screen.getByText(/\b16 \/ 18/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Lehrling/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Meister/i).length).toBeGreaterThan(0);

    // No merged 18 / 18 score
    expect(screen.queryByText(/18 \/ 18/i)).toBeNull();
  });

  it('tracks the configured rubric length in the positive-count denominator', () => {
    // 6 configured keys, all positive in German
    const dItems = Array.from({ length: 6 }, (_, i) => ({
      id: `it-d-${i}`,
      itemKey: `item_${i + 1}`,
      rating: 'smile',
      updatedAt: '2026-10-01T10:00:00Z',
    }));

    const anna = pupil(1, 'Anna Multi', [evaluation('D', dItems as any)]);

    const currentClass: SchoolClass = {
      id: CLASS_ID,
      name: '3a',
      grade: 3,
      mySubjects: [GERMAN],
    };
    const currentUser: User = {
      id: 'u1',
      username: 'teacher1',
      role: 'teacher',
      teacher: { id: 1, fullName: 'Max Mustermann', shortName: 'MM' },
    };

    render(
      <TeacherClassReportModal
        currentClass={currentClass}
        pupils={[anna]}
        criteria={SIX_CRITERIA}
        currentUser={currentUser}
        onClose={vi.fn()}
      />,
    );

    // Denominator is the configured rubric length (6), not the hardcoded 18
    expect(screen.getByText(/\b6 \/ 6/i)).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).toBeNull();
    const fills = document.querySelectorAll('.meter-fill[aria-hidden="true"]');
    expect(fills.length).toBeGreaterThan(0);
  });

  it('exposes dialog semantics, accessible close button, Tab trapping, Escape dismissal, and focus restoration', async () => {
    const user = userEvent.setup();
    const anna = pupil(1, 'Anna Multi', [evaluation('D', [])]);
    const currentClass: SchoolClass = {
      id: CLASS_ID,
      name: '3a',
      grade: 3,
      mySubjects: [GERMAN],
    };
    const currentUser: User = {
      id: 'u1',
      username: 'teacher1',
      role: 'teacher',
      teacher: { id: 1, fullName: 'Max Mustermann', shortName: 'MM' },
    };

    // biome-ignore lint/correctness/noComponentHookFactories: Single-use test harness component for focus-restoration lifecycle.
    function Harness() {
      const [open, setOpen] = React.useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Bericht öffnen
          </button>
          {open && (
            <TeacherClassReportModal
              currentClass={currentClass}
              pupils={[anna]}
              criteria={SIX_CRITERIA}
              currentUser={currentUser}
              onClose={() => setOpen(false)}
            />
          )}
        </div>
      );
    }

    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Bericht öffnen' });
    await user.click(trigger);

    const dialog = screen.getByRole('dialog', {
      name: /1-Seiten Lehrer-Export \(Druckansicht Klasse 3a\)/i,
    });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', 'teacher-class-report-title');

    const printBtn = screen.getByRole('button', { name: /Drucken \/ Als PDF speichern/i });
    const closeBtn = screen.getByRole('button', { name: 'Schließen' });
    expect(printBtn).toHaveFocus();

    await user.tab();
    expect(closeBtn).toHaveFocus();
    await user.tab();
    expect(printBtn).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('renders live roundName, submissionDeadline, and officialConferenceDate in de-AT and wraps comments for print', () => {
    const longComment =
      'Sehr zuverlässige Mitarbeit im Unterricht, hilft Mitschülerinnen und Mitschülern aktiv und zeigt konstant hohe Eigenständigkeit.';
    const anna = pupil(1, 'Anna Multi', [{ ...evaluation('D'), comment: longComment }]);
    const currentClass: SchoolClass = {
      id: CLASS_ID,
      name: '3a',
      grade: 3,
      mySubjects: [GERMAN],
    };
    const currentUser: User = {
      id: 'u1',
      username: 'teacher1',
      role: 'teacher',
      teacher: { id: 1, fullName: 'Max Mustermann', shortName: 'MM' },
    };

    const { baseElement, rerender } = render(
      <TeacherClassReportModal
        currentClass={currentClass}
        pupils={[anna]}
        criteria={SIX_CRITERIA}
        currentUser={currentUser}
        roundName="Frühjahrsrunde 2027"
        submissionDeadline="2027-03-15T18:30:00.000Z"
        officialConferenceDate="2027-03-22T14:00:00.000Z"
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText(/Frühjahrsrunde 2027/)).toBeInTheDocument();
    expect(screen.getByText(/22\.03\.2027/)).toBeInTheDocument();
    expect(screen.getByText(/15\.03\.2027/)).toBeInTheDocument();
    expect(screen.queryByText(/03\.11\.2026/)).toBeNull();
    expect(screen.queryByText(/30\.10\.2026/)).toBeNull();

    // Mounted in top-level print portal root with high-contrast SMILE brand heading
    const portalRoot = baseElement.querySelector('[data-print-modal-root="true"]');
    expect(portalRoot).not.toBeNull();
    expect(portalRoot?.parentElement).toBe(document.body);
    const brandHeading = screen.getByText('SMILE');
    expect(brandHeading.className).toContain('text-accent');
    expect(brandHeading.className).not.toContain('text-on-accent');

    // Shared print shell classes
    expect(baseElement.querySelector('.max-h-\\[92vh\\].flex.flex-col')).not.toBeNull();
    expect(
      baseElement.querySelector('.flex-1.overflow-y-auto.print\\:overflow-visible'),
    ).not.toBeNull();

    // Comment cell overrides truncation for print media
    const commentCell = screen.getByText(longComment).closest('td');
    expect(commentCell?.className).toContain('print:whitespace-normal');
    expect(commentCell?.className).toContain('print:overflow-visible');
    expect(commentCell?.className).toContain('print:max-w-none');

    // Neutral fallbacks when round/dates are null
    rerender(
      <TeacherClassReportModal
        currentClass={currentClass}
        pupils={[anna]}
        criteria={SIX_CRITERIA}
        currentUser={currentUser}
        roundName={null}
        submissionDeadline={null}
        officialConferenceDate={null}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText(/Aktuelle Runde/)).toBeInTheDocument();
    expect(screen.getAllByText(/Nicht festgelegt/).length).toBeGreaterThanOrEqual(2);
  });

  it('renders a sequential h2 -> h3 -> h4 heading outline with no h1 inside the modal', () => {
    const anna = pupil(1, 'Anna Multi', [evaluation('D', [])]);
    const currentClass: SchoolClass = {
      id: CLASS_ID,
      name: '3a',
      grade: 3,
      mySubjects: [GERMAN],
    };
    const currentUser: User = {
      id: 'u1',
      username: 'teacher1',
      role: 'teacher',
      teacher: { id: 1, fullName: 'Max Mustermann', shortName: 'MM' },
    };

    render(
      <TeacherClassReportModal
        currentClass={currentClass}
        pupils={[anna]}
        criteria={SIX_CRITERIA}
        currentUser={currentUser}
        onClose={vi.fn()}
      />,
    );

    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        level: 2,
        name: /1-Seiten Lehrer-Export \(Druckansicht Klasse 3a\)/i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        level: 3,
        name: /Lehrer-Klassenübersicht & Bewertungsprotokoll/i,
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 4, name: 'Deutsch (D)' })).toBeInTheDocument();
  });

  it('exposes accessible table caption, column scopes, and left-aligned pupil row headers', () => {
    const anna = pupil(1, 'Anna Multi', [evaluation('D', [])]);
    const currentClass: SchoolClass = {
      id: CLASS_ID,
      name: '3a',
      grade: 3,
      mySubjects: [GERMAN],
    };
    const currentUser: User = {
      id: 'u1',
      username: 'teacher1',
      role: 'teacher',
      teacher: { id: 1, fullName: 'Max Mustermann', shortName: 'MM' },
    };

    render(
      <TeacherClassReportModal
        currentClass={currentClass}
        pupils={[anna]}
        criteria={SIX_CRITERIA}
        currentUser={currentUser}
        onClose={vi.fn()}
      />,
    );

    const table = screen.getByRole('table', { name: 'Deutsch (D)' });
    const colHeaders = table.querySelectorAll('thead th[scope="col"]');
    expect(colHeaders).toHaveLength(6);

    const rowHeaders = table.querySelectorAll('tbody th[scope="row"]');
    expect(rowHeaders).toHaveLength(1);
    expect(rowHeaders[0]).toHaveTextContent('Anna Multi');
    expect(rowHeaders[0]).toHaveClass('text-left', 'font-bold');

    for (const th of table.querySelectorAll('th')) {
      expect(th).toHaveAttribute('scope');
    }
  });
});
