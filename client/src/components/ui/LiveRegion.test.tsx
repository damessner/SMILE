import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EmptyState, LiveRegion } from './index';

describe('LiveRegion primitive', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps the same polite role="status" node persistently mounted across empty and populated states', () => {
    const { rerender } = render(<LiveRegion>{null}</LiveRegion>);

    const region = screen.getByRole('status');
    expect(region).toHaveAttribute('aria-atomic', 'true');
    expect(region).toBeEmptyDOMElement();

    rerender(<LiveRegion>Lade Daten...</LiveRegion>);
    expect(screen.getByRole('status')).toBe(region);
    expect(region).toHaveTextContent('Lade Daten...');

    rerender(<LiveRegion>{null}</LiveRegion>);
    expect(screen.getByRole('status')).toBe(region);
    expect(region).toBeEmptyDOMElement();
  });

  it('maps politeness="assertive" to role="alert" with aria-atomic="true"', () => {
    render(<LiveRegion politeness="assertive">Verbindung unterbrochen</LiveRegion>);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveAttribute('aria-atomic', 'true');
    expect(alert).toHaveTextContent('Verbindung unterbrochen');
  });

  it('applies sr-only when visuallyHidden is true and never moves focus', () => {
    render(
      <div>
        <button type="button">Fokus-Anker</button>
        <LiveRegion visuallyHidden>3 Ergebnisse gefunden</LiveRegion>
      </div>,
    );

    const anchor = screen.getByRole('button', { name: 'Fokus-Anker' });
    anchor.focus();
    expect(document.activeElement).toBe(anchor);

    const region = screen.getByRole('status');
    expect(region).toHaveClass('sr-only');
    expect(region).toHaveTextContent('3 Ergebnisse gefunden');
    expect(document.activeElement).toBe(anchor);
  });

  it('debounces rapid updates when debounceMs is provided and flushes the latest value', () => {
    const { rerender } = render(
      <LiveRegion debounceMs={200}>10 Schüler*innen</LiveRegion>,
    );

    const region = screen.getByRole('status');
    expect(region).toHaveTextContent('10 Schüler*innen');

    rerender(<LiveRegion debounceMs={200}>5 Schüler*innen</LiveRegion>);
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(region).toHaveTextContent('10 Schüler*innen');

    rerender(<LiveRegion debounceMs={200}>2 Schüler*innen</LiveRegion>);
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(region).toHaveTextContent('10 Schüler*innen');

    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(region).toHaveTextContent('2 Schüler*innen');
  });
});

describe('EmptyState announce prop', () => {
  it('omits live-region attributes by default and applies role="status" + aria-atomic="true" when announce is true', () => {
    const { rerender } = render(<EmptyState title="Keine Einträge" />);
    expect(screen.queryByRole('status')).toBeNull();

    rerender(<EmptyState announce title="Keine Einträge" description="Filter anpassen." />);
    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-atomic', 'true');
    expect(status).toHaveTextContent('Keine Einträge');
    expect(status).toHaveTextContent('Filter anpassen.');
  });
});
