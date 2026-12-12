import { createRef } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { X } from 'lucide-react';
import { IconButton } from './IconButton';

describe('IconButton', () => {
  it('exposes the required label as aria-label and hides the decorative icon', () => {
    render(
      <IconButton label="Schließen">
        <X data-testid="close-icon" className="w-4 h-4" />
      </IconButton>,
    );

    const button = screen.getByRole('button', { name: 'Schließen' });
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveAttribute('aria-label', 'Schließen');
    expect(button).not.toHaveAttribute('title');

    const icon = screen.getByTestId('close-icon');
    expect(icon).toHaveAttribute('aria-hidden', 'true');
  });

  it('mirrors label into title when tooltip is true', () => {
    render(
      <IconButton label="Vorherige Schulwoche" tooltip>
        <X className="w-4 h-4" />
      </IconButton>,
    );

    const button = screen.getByRole('button', { name: 'Vorherige Schulwoche' });
    expect(button).toHaveAttribute('title', 'Vorherige Schulwoche');
  });

  it('invokes onClick when enabled and ignores clicks when disabled', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();

    const { rerender } = render(
      <IconButton label="Speichern" onClick={onClick}>
        <X className="w-4 h-4" />
      </IconButton>,
    );

    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(
      <IconButton label="Speichern" onClick={onClick} disabled>
        <X className="w-4 h-4" />
      </IconButton>,
    );

    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('forwards object and callback refs to the underlying button element', () => {
    const objectRef = createRef<HTMLButtonElement>();
    const { unmount } = render(
      <IconButton ref={objectRef} label="Ref-Test">
        <X className="w-4 h-4" />
      </IconButton>,
    );

    const button = screen.getByRole('button', { name: 'Ref-Test' });
    expect(objectRef.current).toBe(button);
    expect(objectRef.current).toBeInstanceOf(HTMLButtonElement);
    unmount();

    const callbackRef = vi.fn();
    render(
      <IconButton ref={callbackRef} label="Callback-Ref-Test">
        <X className="w-4 h-4" />
      </IconButton>,
    );

    expect(callbackRef).toHaveBeenCalledWith(
      screen.getByRole('button', { name: 'Callback-Ref-Test' }),
    );
  });

  it('supports compact xs size with 24x24px minimum target bounds', () => {
    render(
      <IconButton size="xs" variant="ghost" label="Filter zurücksetzen">
        <X data-testid="xs-icon" className="w-3.5 h-3.5" />
      </IconButton>,
    );

    const button = screen.getByRole('button', { name: 'Filter zurücksetzen' });
    expect(button).toHaveClass('min-h-6', 'min-w-6', 'p-1', 'rounded-md', 'focus-ring');
    expect(screen.getByTestId('xs-icon')).toHaveAttribute('aria-hidden', 'true');
  });
});
