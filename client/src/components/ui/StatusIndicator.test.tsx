import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AlertCircle, CheckCircle2, Clock } from 'lucide-react';
import { StatusIndicator } from './StatusIndicator';
import { ClassNavBar } from '../../app/components/ClassNavBar';
import { AllClassesBehaviorPanel } from '../AllClassesBehaviorPanel';
import { PupilSelector } from '../beobachtungsGrid/PupilSelector';
import type { PupilWithData } from '../../types';

describe('StatusIndicator primitive', () => {
  it('renders visible label with decorative icon hidden from assistive technology', () => {
    const { container } = render(
      <StatusIndicator
        tone="warning"
        icon={<Clock data-testid="clock-icon" className="w-3 h-3" />}
        count={2}
        label="Time-Out"
        labelVisibility="visible"
        title="Time-Outs"
      />,
    );

    const root = container.firstElementChild as HTMLElement;
    expect(root).toHaveClass('text-warning');
    expect(root).toHaveAttribute('title', 'Time-Outs');
    expect(root).not.toHaveAttribute('role');
    expect(root).not.toHaveAttribute('aria-live');

    const iconWrapper = screen.getByTestId('clock-icon').parentElement;
    expect(iconWrapper).toHaveAttribute('aria-hidden', 'true');

    expect(root).toHaveTextContent('2 Time-Out');
    expect(screen.getByText('Time-Out', { exact: false })).not.toHaveClass('sr-only');
  });

  it('renders sr-only label and hides decorative symbol and count in sr-only mode', () => {
    const { container } = render(
      <StatusIndicator
        tone="success"
        symbol="★"
        count={3}
        label="3 Grüne Karten"
        labelVisibility="sr-only"
      />,
    );

    const root = container.firstElementChild as HTMLElement;
    expect(root).toHaveClass('text-positive');
    expect(root).not.toHaveAttribute('role');
    expect(root).not.toHaveAttribute('aria-live');

    const symbolEl = screen.getByText('★');
    expect(symbolEl).toHaveAttribute('aria-hidden', 'true');

    const countEl = screen.getByText('3');
    expect(countEl).toHaveAttribute('aria-hidden', 'true');

    const labelEl = screen.getByText('3 Grüne Karten');
    expect(labelEl).toHaveClass('sr-only');
  });

  it('supports icon + count + sr-only label without exposing duplicate bare numbers', () => {
    render(
      <StatusIndicator
        tone="caution"
        icon={<AlertCircle data-testid="alert-icon" className="w-3 h-3" />}
        count={4}
        label="4x Lehrstoff fehlt"
        labelVisibility="sr-only"
      />,
    );

    expect(screen.getByTestId('alert-icon').parentElement).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText('4')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText('4x Lehrstoff fehlt')).toHaveClass('sr-only');
  });

  it('maps semantic tone tokens and allows explicit custom text color class overrides', () => {
    const { rerender, container } = render(
      <StatusIndicator tone="error" label="Degradiert durch Karten" />,
    );
    expect(container.firstElementChild).toHaveClass('text-critical');

    rerender(<StatusIndicator tone="info" label="Cool-Down" />);
    expect(container.firstElementChild).toHaveClass('text-info');

    rerender(<StatusIndicator tone="purple" label="KV" />);
    expect(container.firstElementChild).toHaveClass('text-purple');

    rerender(<StatusIndicator tone="muted" label="Offen" />);
    expect(container.firstElementChild).toHaveClass('text-on-surface-muted');

    rerender(
      <StatusIndicator
        tone="success"
        icon={<CheckCircle2 className="w-3 h-3" />}
        label="Aktuelle Stunde"
        className="text-on-accent"
      />,
    );
    expect(container.firstElementChild).toHaveClass('text-on-accent');
    expect(container.firstElementChild).not.toHaveClass('text-positive');
  });
});

describe('StatusIndicator view migrations (WCAG 1.1.1 & 1.4.1)', () => {
  it('ClassNavBar renders Clock cue and sr-only Aktuelle Stunde label for active lesson', () => {
    render(
      <ClassNavBar
        classes={[
          { id: 1, name: '3a', grade: 3, mySubjects: [] },
          { id: 2, name: '3b', grade: 3, mySubjects: [] },
        ]}
        selectedClassId={1}
        currentClass={{ id: 1, name: '3a', grade: 3, mySubjects: [] }}
        pupilCount={20}
        currentLessonClassName="3b"
        onSelectClass={vi.fn()}
      />,
    );

    const activeBtn = screen.getByRole('button', { name: /Aktuelle Stunde.*3b/ });
    expect(activeBtn).toBeInTheDocument();
    expect(activeBtn.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(activeBtn.querySelector('.sr-only')?.textContent).toBe('Aktuelle Stunde');
  });

  it('AllClassesBehaviorPanel renders visible Time-Out and Cool-Down labels alongside icons', () => {
    render(
      <AllClassesBehaviorPanel
        data={{
          schoolWide: true,
          classes: [{ id: 1, name: '3a', grade: 3 }],
          pupils: [
            {
              id: 10,
              fullName: 'Anna Muster',
              classId: 1,
              className: '3a',
              grade: 3,
              rank: null,
              stage: null,
              counts: { green: 2, yellow: 1, red: 0, timeout: 3, cooldown: 4 },
              activeIncident: null,
              canRecord: true,
            },
          ],
        }}
        loading={false}
        error={null}
        onRefresh={vi.fn()}
        onAction={vi.fn()}
      />,
    );

    expect(screen.getByTitle('Time-Outs')).toHaveTextContent('3 Time-Out');
    expect(screen.getByTitle('Cool-Downs')).toHaveTextContent('4 Cool-Down');
  });

  it('PupilSelector hides raw ★/▲ glyphs and exposes German status text for cards and submission', () => {
    const pupil: PupilWithData = {
      id: 1,
      classId: 1,
      fullName: 'Max Beispiel',
      isArchived: false,
      evaluations: [
        {
          id: 'eval-1',
          roundId: 'r1',
          pupilId: 1,
          classId: 1,
          subjectCode: 'D',
          teacherId: 1,
          isSubmitted: true,
          items: [],
        },
      ],
      cards: [],
      greenCardCount: 2,
      yellowCardCount: 1,
    };

    render(
      <PupilSelector
        folderTab="bewertet"
        openCount={0}
        submittedCount={1}
        currentList={[pupil]}
        selectedPupilId={1}
        isAllSubjectsMode={false}
        subjectCodes={['D']}
        activeSubjectCode="D"
        onSelectFolder={vi.fn()}
        onSelectPupil={vi.fn()}
        calculateRank={() => ({
          rank: 'Meister',
          totalPoints: 16,
          ratedCount: 18,
          color: '',
          barColor: '',
          pos: 16,
        })}
      />,
    );

    expect(screen.getByText('★')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText('▲')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText('2 Grüne Karten')).toHaveClass('sr-only');
    expect(screen.getByText('1 Gelbe Karte')).toHaveClass('sr-only');
    expect(screen.getByText('Vollständig eingereicht')).toHaveClass('sr-only');
  });
});
