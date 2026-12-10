import React from 'react';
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
});
