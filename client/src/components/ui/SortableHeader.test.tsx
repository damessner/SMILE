import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SortableHeader, type SortDirection } from './SortableHeader';

type ColKey = 'name' | 'yellow';

function Harness() {
  const [sortKey, setSortKey] = useState<ColKey>('name');
  const [dir, setDir] = useState<SortDirection>('asc');

  const handleSort = (key: ColKey) => {
    if (sortKey === key) {
      setDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setDir('desc');
    }
  };

  return (
    <table>
      <thead>
        <tr>
          <SortableHeader
            label="Schüler"
            sortLabel="Nach Schüler sortieren"
            sortKey="name"
            currentKey={sortKey}
            dir={dir}
            onSort={handleSort}
          />
          <SortableHeader
            label="🟡 Gelb"
            sortLabel="Nach Gelb sortieren"
            sortKey="yellow"
            currentKey={sortKey}
            dir={dir}
            onSort={handleSort}
          />
        </tr>
      </thead>
    </table>
  );
}

describe('SortableHeader', () => {
  it('renders native <th aria-sort> with a focusable <button type="button"> and explicit sortLabel', () => {
    const onSort = vi.fn();
    render(
      <table>
        <thead>
          <tr>
            <SortableHeader
              label="🟡 Gelb"
              sortLabel="Nach Gelb sortieren"
              sortKey="yellow"
              currentKey="name"
              dir="desc"
              onSort={onSort}
            />
          </tr>
        </thead>
      </table>,
    );

    const th = screen.getByRole('columnheader');
    expect(th).toHaveAttribute('aria-sort', 'none');
    expect(th).toHaveAttribute('scope', 'col');

    const btn = screen.getByRole('button', { name: 'Nach Gelb sortieren' });
    expect(btn).toHaveAttribute('type', 'button');
    expect(btn.className).toContain('focus-ring');
    expect(btn).toHaveClass('min-h-6', 'min-w-6', 'py-1', '-my-1');
    expect(th).toContainElement(btn);

    // Decorative emoji and sort icon are hidden from assistive technology
    const svg = btn.querySelector('svg');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    // Accessible name does not contain the emoji
    expect(screen.queryByRole('button', { name: /🟡 Gelb/i })).toBeNull();
  });

  it('toggles sort state with Tab, Enter, and Space keyboard interactions', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const [nameTh, yellowTh] = screen.getAllByRole('columnheader');
    const nameBtn = screen.getByRole('button', { name: 'Nach Schüler sortieren' });
    const yellowBtn = screen.getByRole('button', { name: 'Nach Gelb sortieren' });

    expect(nameTh).toHaveAttribute('aria-sort', 'ascending');
    expect(yellowTh).toHaveAttribute('aria-sort', 'none');

    // Focus first header button with Tab and press Enter
    await user.tab();
    expect(document.activeElement).toBe(nameBtn);
    await user.keyboard('{Enter}');
    expect(nameTh).toHaveAttribute('aria-sort', 'descending');

    // Tab to second header button and press Space
    await user.tab();
    expect(document.activeElement).toBe(yellowBtn);
    await user.keyboard(' ');
    expect(yellowTh).toHaveAttribute('aria-sort', 'descending');
    expect(nameTh).toHaveAttribute('aria-sort', 'none');

    // Press Space again to toggle to ascending
    await user.keyboard(' ');
    expect(yellowTh).toHaveAttribute('aria-sort', 'ascending');
  });
});
