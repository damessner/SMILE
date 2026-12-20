import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Checkbox } from './Checkbox';

describe('Checkbox', () => {
  it('renders role="checkbox", aria-checked, aria-label, focus-ring, and --field-border when unchecked', () => {
    render(<Checkbox checked={false} aria-label="Lena Weber auswählen" />);

    const checkbox = screen.getByRole('checkbox', { name: 'Lena Weber auswählen' });
    expect(checkbox).toHaveAttribute('type', 'button');
    expect(checkbox).toHaveAttribute('aria-checked', 'false');
    expect(checkbox).toHaveClass('min-w-6', 'min-h-6', 'w-6', 'h-6');
    expect(checkbox.className).not.toContain('w-5');
    expect(checkbox.className).not.toContain('h-5');
    expect(checkbox.className).toContain('focus-ring');
    expect(checkbox.className).toContain('border-(--field-border)');
    expect(checkbox.className).toContain('border');
    expect(checkbox.querySelector('svg')).toBeNull();
  });

  it('renders checked fill and decorative checkmark icon when checked', () => {
    render(<Checkbox checked={true} aria-label="Lena Weber auswählen" />);

    const checkbox = screen.getByRole('checkbox', { name: 'Lena Weber auswählen' });
    expect(checkbox).toHaveAttribute('aria-checked', 'true');
    expect(checkbox.className).toContain('bg-emerald-400');
    const icon = checkbox.querySelector('svg');
    expect(icon).not.toBeNull();
    expect(icon).toHaveAttribute('aria-hidden', 'true');
  });

  it('toggles via pointer click and Space key, and respects disabled state', async () => {
    const user = userEvent.setup();
    const onCheckedChange = vi.fn();

    const { rerender } = render(
      <Checkbox
        checked={false}
        onCheckedChange={onCheckedChange}
        aria-label="Jonas Klein auswählen"
      />,
    );

    const checkbox = screen.getByRole('checkbox', { name: 'Jonas Klein auswählen' });
    await user.click(checkbox);
    expect(onCheckedChange).toHaveBeenLastCalledWith(true);

    checkbox.focus();
    await user.keyboard(' ');
    expect(onCheckedChange).toHaveBeenCalledTimes(2);

    rerender(
      <Checkbox
        checked={false}
        disabled
        onCheckedChange={onCheckedChange}
        aria-label="Jonas Klein auswählen"
      />,
    );
    await user.click(checkbox);
    expect(onCheckedChange).toHaveBeenCalledTimes(2);
  });
});
