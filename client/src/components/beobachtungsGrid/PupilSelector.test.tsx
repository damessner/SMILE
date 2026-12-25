import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PupilSelector } from './PupilSelector';
import type { PupilWithData } from '../../types';
import type { FolderTab } from './types';

const makePupil = (id: number, fullName: string, group?: string): PupilWithData => ({
  id,
  classId: 1,
  fullName,
  isArchived: false,
  evaluations: [],
  cards: [],
  greenCardCount: 0,
  yellowCardCount: 0,
  assignedGroups: group ? { E: group } : undefined,
});

describe('PupilSelector search and keyboard navigation', () => {
  it('filters pupils by name or group and navigates with ArrowDown/ArrowUp', () => {
    const onSelectPupil = vi.fn();
    const pupils = [
      makePupil(1, 'Anna Beispiel', 'E1'),
      makePupil(2, 'Ben Mustermann', 'E2'),
      makePupil(3, 'Clara Test', 'E1'),
    ];

    render(
      <PupilSelector
        folderTab="offen"
        openCount={3}
        submittedCount={0}
        currentList={pupils}
        selectedPupilId={1}
        isAllSubjectsMode={false}
        subjectCodes={['E']}
        activeSubjectCode="E"
        onSelectFolder={vi.fn()}
        onSelectPupil={onSelectPupil}
        calculateRank={() => ({
          rank: null,
          totalPoints: 0,
          ratedCount: 0,
          color: '',
          barColor: '',
          pos: 0,
        })}
      />,
    );

    const searchInput = screen.getByLabelText('Schüler*in filtern');
    fireEvent.change(searchInput, { target: { value: 'Mustermann' } });

    expect(screen.getByText('Ben Mustermann')).toBeInTheDocument();
    expect(screen.queryByText('Anna Beispiel')).not.toBeInTheDocument();

    const clearButton = screen.getByLabelText('Filter zurücksetzen');
    expect(clearButton).toHaveClass('min-h-6', 'min-w-6', 'focus-ring');
    expect(clearButton.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    fireEvent.click(clearButton);
    expect(screen.getByText('Anna Beispiel')).toBeInTheDocument();

    const listbox = screen.getByRole('listbox', { name: 'Schülerauswahl' });
    fireEvent.keyDown(listbox, { key: 'ArrowDown' });
    expect(onSelectPupil).toHaveBeenCalledWith(2);

    fireEvent.keyDown(listbox, { key: 'ArrowUp' });
    expect(onSelectPupil).toHaveBeenCalledWith(3);
  });

  it('exposes role="option", aria-selected, roving DOM focus, and aria-pressed on folder and group toggles', () => {
    const pupils = [
      makePupil(1, 'Anna Beispiel', 'E1'),
      makePupil(2, 'Ben Mustermann', 'E2'),
      makePupil(3, 'Clara Test', 'E1'),
    ];

    render(<PupilSelectorStatefulHarness pupils={pupils} />);

    // Folder toggles expose aria-pressed inside a named group
    expect(screen.getByRole('group', { name: 'Ordnerauswahl' })).toBeInTheDocument();
    const offenBtn = screen.getByRole('button', { name: /Offen/ });
    const bewertetBtn = screen.getByRole('button', { name: /Bewertet/ });
    expect(offenBtn).toHaveAttribute('aria-pressed', 'true');
    expect(bewertetBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(bewertetBtn);
    expect(offenBtn).toHaveAttribute('aria-pressed', 'false');
    expect(bewertetBtn).toHaveAttribute('aria-pressed', 'true');

    // Subject group filter toggles expose aria-pressed inside a named group
    expect(screen.getByRole('group', { name: 'Schülergruppe filtern' })).toBeInTheDocument();
    const myPupilsBtn = screen.getByRole('button', { name: /Meine Schüler/ });
    const allClassBtn = screen.getByRole('button', { name: /Ganze Klasse/ });
    expect(myPupilsBtn).toHaveAttribute('aria-pressed', 'true');
    expect(allClassBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(allClassBtn);
    expect(myPupilsBtn).toHaveAttribute('aria-pressed', 'false');
    expect(allClassBtn).toHaveAttribute('aria-pressed', 'true');

    // Listbox options expose role="option", aria-selected, roving tabIndex, and move DOM focus
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(3);
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(options[0]).toHaveAttribute('tabindex', '0');
    expect(options[1]).toHaveAttribute('aria-selected', 'false');
    expect(options[1]).toHaveAttribute('tabindex', '-1');

    options[0]!.focus();
    fireEvent.keyDown(options[0]!, { key: 'ArrowDown' });
    expect(options[1]).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(options[1]);

    fireEvent.keyDown(options[1]!, { key: 'End' });
    expect(options[2]).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(options[2]);

    fireEvent.keyDown(options[2]!, { key: 'Home' });
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(options[0]);

    fireEvent.keyDown(options[0]!, { key: 'ArrowUp' });
    expect(options[2]).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(options[2]);
  });

  describe('polite live-region search announcements', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('stays silent on mount and announces debounced match counts and Keine Treffer without moving focus', () => {
      vi.useFakeTimers();
      const pupils = [
        makePupil(1, 'Anna Beispiel', 'E1'),
        makePupil(2, 'Ben Mustermann', 'E2'),
        makePupil(3, 'Clara Test', 'E1'),
      ];

      render(
        <PupilSelector
          folderTab="offen"
          openCount={3}
          submittedCount={0}
          currentList={pupils}
          selectedPupilId={1}
          isAllSubjectsMode={false}
          subjectCodes={['E']}
          activeSubjectCode="E"
          onSelectFolder={vi.fn()}
          onSelectPupil={vi.fn()}
          calculateRank={() => ({
            rank: null,
            totalPoints: 0,
            ratedCount: 0,
            color: '',
            barColor: '',
            pos: 0,
          })}
        />,
      );

      const statusRegion = screen.getByRole('status');
      expect(statusRegion).toHaveAttribute('aria-atomic', 'true');
      expect(statusRegion).toHaveClass('sr-only');
      expect(statusRegion).toBeEmptyDOMElement();

      const searchInput = screen.getByLabelText('Schüler*in filtern');
      searchInput.focus();
      expect(document.activeElement).toBe(searchInput);

      // Rapid typing settles on the latest count after 200ms
      fireEvent.change(searchInput, { target: { value: 'E1' } });
      act(() => {
        vi.advanceTimersByTime(100);
      });
      expect(statusRegion).toBeEmptyDOMElement();

      fireEvent.change(searchInput, { target: { value: 'Mustermann' } });
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(statusRegion).toHaveTextContent('1 Schüler*in gefunden.');
      expect(document.activeElement).toBe(searchInput);

      // Zero matches announces Keine Treffer
      fireEvent.change(searchInput, { target: { value: 'Niemand' } });
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(statusRegion).toHaveTextContent('Keine Treffer');
      expect(document.activeElement).toBe(searchInput);
      expect(screen.getByRole('status')).toBe(statusRegion);
    });
  });

  it('returns focus to the filter input when activating Filter zurücksetzen with the keyboard', async () => {
    const user = userEvent.setup();
    const pupils = [makePupil(1, 'Anna Beispiel', 'E1'), makePupil(2, 'Ben Mustermann', 'E2')];

    render(
      <PupilSelector
        folderTab="offen"
        openCount={2}
        submittedCount={0}
        currentList={pupils}
        selectedPupilId={1}
        isAllSubjectsMode={false}
        subjectCodes={['E']}
        activeSubjectCode="E"
        onSelectFolder={vi.fn()}
        onSelectPupil={vi.fn()}
        calculateRank={() => ({
          rank: null,
          totalPoints: 0,
          ratedCount: 0,
          color: '',
          barColor: '',
          pos: 0,
        })}
      />,
    );

    const searchInput = screen.getByLabelText('Schüler*in filtern');
    await user.type(searchInput, 'Mustermann');

    const clearBtn = screen.getByRole('button', { name: 'Filter zurücksetzen' });
    clearBtn.focus();
    expect(document.activeElement).toBe(clearBtn);

    await user.keyboard('{Enter}');

    expect(searchInput).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Filter zurücksetzen' })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(searchInput);
  });
});

function PupilSelectorStatefulHarness({
  pupils,
}: {
  pupils: React.ComponentProps<typeof PupilSelector>['currentList'];
}) {
  const [selectedId, setSelectedId] = useState(1);
  const [folderTab, setFolderTab] = useState<FolderTab>('offen');
  const [groupMode, setGroupMode] = useState<'my_pupils' | 'all'>('my_pupils');

  return (
    <PupilSelector
      folderTab={folderTab}
      openCount={3}
      submittedCount={1}
      currentList={pupils}
      selectedPupilId={selectedId}
      isAllSubjectsMode={false}
      subjectCodes={['E']}
      activeSubjectCode="E"
      isSubjectGrouped
      groupFilterMode={groupMode}
      onToggleGroupFilter={setGroupMode}
      myPupilCount={2}
      totalPupilCount={3}
      onSelectFolder={setFolderTab}
      onSelectPupil={setSelectedId}
      calculateRank={() => ({
        rank: null,
        totalPoints: 0,
        ratedCount: 0,
        color: '',
        barColor: '',
        pos: 0,
      })}
    />
  );
}
