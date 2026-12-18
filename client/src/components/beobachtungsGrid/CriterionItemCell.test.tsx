import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { PupilWithData, RubricCriterion } from '../../types';
import { CriterionItemCell } from './CriterionItemCell';
import { CriterionRaster } from './CriterionRaster';

describe('CriterionItemCell accessibility and shortcuts', () => {
  it('exposes role="group" named by the criterion description via aria-labelledby', () => {
    const onSelectRating = vi.fn();
    render(
      <CriterionItemCell
        itemKey="org_1"
        description="Bringt alle Unterrichtsmaterialien verlässlich mit"
        writeBlocked={false}
        onFocus={vi.fn()}
        onBlur={vi.fn()}
        onSelectRating={onSelectRating}
      />,
    );

    const group = screen.getByRole('group', {
      name: 'Bringt alle Unterrichtsmaterialien verlässlich mit',
    });
    expect(group).toHaveAttribute('tabindex', '0');
    const labelledBy = group.getAttribute('aria-labelledby');
    expect(labelledBy).toBeTruthy();
    expect(document.getElementById(labelledBy!)).toHaveTextContent(
      'Bringt alle Unterrichtsmaterialien verlässlich mit',
    );
    expect(group).not.toHaveAttribute('aria-label');

    // Keyboard rating shortcuts continue to work on the focused group
    fireEvent.keyDown(group, { key: '1' });
    fireEvent.keyDown(group, { key: '2' });
    fireEvent.keyDown(group, { key: '3' });
    fireEvent.keyDown(group, { key: '4' });
    fireEvent.keyDown(group, { key: '5' });
    fireEvent.keyDown(group, { key: '0' });
    fireEvent.keyDown(group, { key: 'Backspace' });
    fireEvent.keyDown(group, { key: 'Delete' });

    expect(onSelectRating.mock.calls.map(([r]) => r)).toEqual([
      'crown',
      'smile',
      'struggle',
      'sad',
      'newstart',
      '',
      '',
      '',
    ]);
  });

  it('falls back to itemKey via aria-label when description is blank or omitted', () => {
    render(
      <>
        <CriterionItemCell
          itemKey="org_blank"
          description="   "
          writeBlocked={false}
          onFocus={vi.fn()}
          onBlur={vi.fn()}
          onSelectRating={vi.fn()}
        />
        <CriterionItemCell
          itemKey="org_missing"
          writeBlocked={false}
          onFocus={vi.fn()}
          onBlur={vi.fn()}
          onSelectRating={vi.fn()}
        />
      </>,
    );

    const blankGroup = screen.getByRole('group', { name: 'org_blank' });
    expect(blankGroup).toHaveAttribute('aria-label', 'org_blank');
    expect(blankGroup).not.toHaveAttribute('aria-labelledby');

    const missingGroup = screen.getByRole('group', { name: 'org_missing' });
    expect(missingGroup).toHaveAttribute('aria-label', 'org_missing');
    expect(missingGroup).not.toHaveAttribute('aria-labelledby');
  });

  it('renders 18 named role="group" cells across 6 rubric categories in CriterionRaster', () => {
    const criteria: RubricCriterion[] = Array.from({ length: 6 }, (_, cIdx) => ({
      id: `cat-${cIdx + 1}`,
      name: `Kategorie ${cIdx + 1}`,
      position: cIdx + 1,
      items: Array.from({ length: 3 }, (_, iIdx) => ({
        key: `k_${cIdx + 1}_${iIdx + 1}`,
        desc:
          cIdx === 5 && iIdx === 2
            ? ''
            : `Merkmal ${cIdx + 1}.${iIdx + 1} Beschreibung`,
      })),
    }));

    const pupil: PupilWithData = {
      id: 1,
      classId: 10,
      fullName: 'Anna Muster',
      isArchived: false,
      evaluations: [],
      cards: [],
      greenCardCount: 0,
      yellowCardCount: 0,
    };

    render(
      <CriterionRaster
        criteria={criteria}
        pupil={pupil}
        subjectCodes={['D']}
        softLocks={new Map()}
        writeBlocked={false}
        onQuickFill={vi.fn()}
        onItemFocus={vi.fn()}
        onItemBlur={vi.fn()}
        onRateItem={vi.fn()}
      />,
    );

    const groups = screen.getAllByRole('group');
    expect(groups).toHaveLength(18);
    expect(
      screen.getByRole('group', { name: 'Merkmal 1.1 Beschreibung' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'k_6_3' })).toBeInTheDocument();
  });
});
