import { createRef } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button } from './Button';

describe('Button', () => {
  it('renders a button with type="button" by default and handles clicks', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();

    render(<Button onClick={onClick}>Speichern</Button>);

    const button = screen.getByRole('button', { name: 'Speichern' });
    expect(button).toHaveAttribute('type', 'button');

    await user.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('forwards object and callback refs to the underlying button element', () => {
    const objectRef = createRef<HTMLButtonElement>();
    const { unmount } = render(<Button ref={objectRef}>Weiter</Button>);

    const button = screen.getByRole('button', { name: 'Weiter' });
    expect(objectRef.current).toBe(button);
    expect(objectRef.current).toBeInstanceOf(HTMLButtonElement);
    unmount();

    const callbackRef = vi.fn();
    render(<Button ref={callbackRef}>Abbrechen</Button>);

    expect(callbackRef).toHaveBeenCalledWith(screen.getByRole('button', { name: 'Abbrechen' }));
  });

  it('supports compact xs size with 24px minimum height, type="button", and focus-ring', () => {
    render(
      <Button size="xs" variant="ghost">
        Heute
      </Button>,
    );

    const button = screen.getByRole('button', { name: 'Heute' });
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveClass('min-h-6', 'px-2', 'py-0.5', 'text-2xs', 'rounded-md', 'focus-ring');
  });
});
