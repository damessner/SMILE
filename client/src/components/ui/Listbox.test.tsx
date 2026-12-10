import React, { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Listbox, ListboxOption } from './Listbox';

const ITEMS = [
  { id: 10, label: 'Anna' },
  { id: 20, label: 'Ben' },
  { id: 30, label: 'Clara' },
];

function Harness({ initialId = 10 }: { initialId?: number }) {
  const [selected, setSelected] = useState<number>(initialId);
  return (
    <Listbox
      aria-label="Testliste"
      value={selected}
      options={ITEMS.map((i) => i.id)}
      onSelect={setSelected}
    >
      {ITEMS.map((item) => (
        <ListboxOption key={item.id} value={item.id}>
          {item.label}
        </ListboxOption>
      ))}
    </Listbox>
  );
}

describe('Listbox and ListboxOption', () => {
  it('renders role="listbox", role="option", aria-selected, and roving tabIndex', () => {
    render(<Harness initialId={20} />);

    const listbox = screen.getByRole('listbox', { name: 'Testliste' });
    expect(listbox).toBeInTheDocument();

    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(3);

    expect(options[0]).toHaveAttribute('aria-selected', 'false');
    expect(options[0]).toHaveAttribute('tabindex', '-1');

    expect(options[1]).toHaveAttribute('aria-selected', 'true');
    expect(options[1]).toHaveAttribute('tabindex', '0');

    expect(options[2]).toHaveAttribute('aria-selected', 'false');
    expect(options[2]).toHaveAttribute('tabindex', '-1');
  });

  it('falls back roving tabIndex=0 to the first option when value is not in options', () => {
    render(<Harness initialId={999} />);

    const options = screen.getAllByRole('option');
    expect(options[0]).toHaveAttribute('tabindex', '0');
    expect(options[1]).toHaveAttribute('tabindex', '-1');
    expect(options[2]).toHaveAttribute('tabindex', '-1');
  });

  it('moves selection and DOM focus on ArrowDown, ArrowUp, Home, and End', () => {
    render(<Harness initialId={10} />);

    const options = screen.getAllByRole('option');
    options[0]!.focus();
    expect(document.activeElement).toBe(options[0]);

    // ArrowDown -> Ben
    fireEvent.keyDown(options[0]!, { key: 'ArrowDown' });
    expect(options[1]).toHaveAttribute('aria-selected', 'true');
    expect(options[1]).toHaveAttribute('tabindex', '0');
    expect(document.activeElement).toBe(options[1]);

    // End -> Clara
    fireEvent.keyDown(options[1]!, { key: 'End' });
    expect(options[2]).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(options[2]);

    // ArrowDown wraps -> Anna
    fireEvent.keyDown(options[2]!, { key: 'ArrowDown' });
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(options[0]);

    // ArrowUp wraps -> Clara
    fireEvent.keyDown(options[0]!, { key: 'ArrowUp' });
    expect(options[2]).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(options[2]);

    // Home -> Anna
    fireEvent.keyDown(options[2]!, { key: 'Home' });
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(options[0]);
  });

  it('updates selection on click', () => {
    render(<Harness initialId={10} />);

    const options = screen.getAllByRole('option');
    fireEvent.click(options[2]!);

    expect(options[2]).toHaveAttribute('aria-selected', 'true');
    expect(options[0]).toHaveAttribute('aria-selected', 'false');
  });
});
