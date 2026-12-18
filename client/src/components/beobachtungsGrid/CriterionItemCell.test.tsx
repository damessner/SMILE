import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CriterionItemCell } from './CriterionItemCell';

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
