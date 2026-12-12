import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from './ErrorBoundary';

function ExplodingChild(): never {
  throw new Error('Unerwarteter Render-Fehler im Test');
}

describe('ErrorBoundary', () => {
  it('renders a main landmark with a keyboard-focusable error details pre block', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(
      <ErrorBoundary>
        <ExplodingChild />
      </ErrorBoundary>,
    );

    expect(screen.getByRole('main')).toBeInTheDocument();
    const details = screen.getByLabelText('Fehlerdetails');
    expect(details.tagName).toBe('PRE');
    expect(details).toHaveAttribute('tabindex', '0');
    expect(details).toHaveTextContent('Unerwarteter Render-Fehler im Test');

    consoleSpy.mockRestore();
  });
});
