import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { PupilWithData, RubricCriterion } from '../../types';
import userEvent from '@testing-library/user-event';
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

const LONG_DESC =
  'Bringt alle Arbeitsmaterialien zuverlässig und vollständig in den Unterricht mit und hält den Arbeitsplatz ordentlich.';

function renderCell(overrides: Partial<Parameters<typeof CriterionItemCell>[0]> = {}) {
  return render(
    <CriterionItemCell
      itemKey="org_1"
      description={LONG_DESC}
      writeBlocked={false}
      onFocus={vi.fn()}
      onBlur={vi.fn()}
      onSelectRating={vi.fn()}
      {...overrides}
    />,
  );
}

describe('CriterionItemCell focus and touch expansion', () => {
  it('applies group and focus/focus-within unclamp classes and removes the native title attribute on <p>', () => {
    const { container } = renderCell();
    const cell = container.firstElementChild as HTMLElement;
    const desc = screen.getByText(LONG_DESC);

    expect(cell).toHaveClass('group');
    expect(desc).toHaveClass(
      'line-clamp-2',
      'hover:line-clamp-none',
      'group-focus:line-clamp-none',
      'group-focus-within:line-clamp-none',
    );
    expect(desc).not.toHaveAttribute('title');
  });

  it('expands and collapses description via the coarse-pointer touch toggle button', async () => {
    const user = userEvent.setup();
    renderCell();

    const desc = screen.getByText(LONG_DESC);
    const toggle = screen.getByRole('button', { name: 'Beschreibung vollständig anzeigen' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAttribute('aria-controls', desc.id);
    expect(toggle).toHaveClass('pointer-coarse:min-h-11', 'pointer-coarse:min-w-11');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAccessibleName('Beschreibung einklappen');
    expect(desc).toHaveClass('line-clamp-none');
    expect(desc).not.toHaveClass('line-clamp-2');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(desc).toHaveClass('line-clamp-2');
  });

  it('collapses expanded text on Escape and restores focus-within expansion after focus leaves', async () => {
    const user = userEvent.setup();
    render(
      <div>
        <CriterionItemCell
          itemKey="org_1"
          description={LONG_DESC}
          writeBlocked={false}
          onFocus={vi.fn()}
          onBlur={vi.fn()}
          onSelectRating={vi.fn()}
        />
        <button type="button">Outside</button>
      </div>,
    );

    const desc = screen.getByText(LONG_DESC);
    const toggle = screen.getByRole('button', { name: 'Beschreibung vollständig anzeigen' });
    await user.click(toggle);
    expect(desc).toHaveClass('line-clamp-none');

    // Escape collapses both touch expansion and focus-within expansion while keeping focus inside
    await user.keyboard('{Escape}');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(desc).toHaveClass('line-clamp-2');
    expect(desc).not.toHaveClass('group-focus-within:line-clamp-none');

    // Leaving the cell resets the Escape collapse override so next focus expands again
    const outsideBtn = screen.getByRole('button', { name: 'Outside' });
    await user.click(outsideBtn);
    expect(desc).toHaveClass('group-focus:line-clamp-none', 'group-focus-within:line-clamp-none');
  });
});
