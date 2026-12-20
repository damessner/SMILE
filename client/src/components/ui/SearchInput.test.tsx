import { useRef, useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SearchInput } from './SearchInput';

function ControlledSearchHarness({
  initialValue = '',
  onClearSpy,
  trailingHint,
  clearLabel,
}: {
  initialValue?: string;
  onClearSpy?: () => void;
  trailingHint?: React.ReactNode;
  clearLabel?: string;
}) {
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div>
      <SearchInput
        ref={inputRef}
        value={value}
        onChange={setValue}
        onClear={
          onClearSpy
            ? () => {
                setValue('');
                onClearSpy();
              }
            : undefined
        }
        aria-label="Suchen"
        placeholder="Suchen…"
        clearLabel={clearLabel}
        trailingHint={trailingHint}
      />
      <button type="button" onClick={() => inputRef.current?.focus()}>
        Ref fokussieren
      </button>
    </div>
  );
}

describe('SearchInput', () => {
  it('returns focus to the search input when clearing via Enter, Space, or click', async () => {
    const user = userEvent.setup();
    render(<ControlledSearchHarness initialValue="Anna" />);

    const input = screen.getByRole('textbox', { name: 'Suchen' });
    const clearButton = screen.getByRole('button', { name: 'Suche leeren' });
    expect(clearButton.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');

    // Keyboard activation with Enter
    clearButton.focus();
    expect(document.activeElement).toBe(clearButton);
    await user.keyboard('{Enter}');

    expect(input).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Suche leeren' })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(input);

    // Keyboard activation with Space
    await user.type(input, 'Ben');
    const clearButtonAgain = screen.getByRole('button', { name: 'Suche leeren' });
    clearButtonAgain.focus();
    await user.keyboard(' ');

    expect(input).toHaveValue('');
    expect(document.activeElement).toBe(input);

    // Pointer click
    await user.type(input, 'Clara');
    await user.click(screen.getByRole('button', { name: 'Suche leeren' }));

    expect(input).toHaveValue('');
    expect(document.activeElement).toBe(input);
  });

  it('invokes custom onClear and restores focus to the input', async () => {
    const user = userEvent.setup();
    const onClearSpy = vi.fn();
    render(
      <ControlledSearchHarness
        initialValue="Jonas"
        onClearSpy={onClearSpy}
        clearLabel="Filter zurücksetzen"
      />,
    );

    const input = screen.getByRole('textbox', { name: 'Suchen' });
    const clearButton = screen.getByRole('button', { name: 'Filter zurücksetzen' });

    clearButton.focus();
    await user.keyboard('{Enter}');

    expect(onClearSpy).toHaveBeenCalledTimes(1);
    expect(input).toHaveValue('');
    expect(document.activeElement).toBe(input);
  });

  it('renders trailingHint only when empty and forwards ref to the input element', async () => {
    const user = userEvent.setup();
    render(
      <ControlledSearchHarness
        trailingHint={<kbd data-testid="shortcut-hint">⌘K</kbd>}
      />,
    );

    const input = screen.getByRole('textbox', { name: 'Suchen' });
    expect(screen.getByTestId('shortcut-hint')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Ref fokussieren' }));
    expect(document.activeElement).toBe(input);

    await user.type(input, 'Test');
    expect(screen.queryByTestId('shortcut-hint')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Suche leeren' }));
    expect(screen.getByTestId('shortcut-hint')).toBeInTheDocument();
    expect(document.activeElement).toBe(input);
  });
});
