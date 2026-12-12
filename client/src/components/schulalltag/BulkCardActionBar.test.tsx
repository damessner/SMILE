import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BulkCardActionBar } from './BulkCardActionBar';

describe('BulkCardActionBar live region', () => {
  it('keeps a persistent polite LiveRegion mounted at 0, announces counts, and announces cleared selection without moving focus', () => {
    const baseProps = {
      onClearSelection: vi.fn(),
      onIssueGreen: vi.fn(),
      onIssueYellow: vi.fn(),
    };

    const { rerender } = render(
      <div>
        <button type="button">Vorheriger Fokus</button>
        <BulkCardActionBar {...baseProps} selectedCount={0} />
      </div>,
    );

    const anchor = screen.getByRole('button', { name: 'Vorheriger Fokus' });
    anchor.focus();
    expect(document.activeElement).toBe(anchor);

    // Floating bar is hidden at 0, but persistent LiveRegion is already mounted and silent.
    expect(screen.queryByTestId('bulk-card-action-bar')).toBeNull();
    const liveRegion = screen.getByRole('status');
    expect(liveRegion).toHaveClass('sr-only');
    expect(liveRegion).toHaveAttribute('aria-atomic', 'true');
    expect(liveRegion).toBeEmptyDOMElement();

    // Selecting 1 pupil updates the same live-region node.
    rerender(
      <div>
        <button type="button">Vorheriger Fokus</button>
        <BulkCardActionBar {...baseProps} selectedCount={1} />
      </div>,
    );
    expect(screen.getByRole('status')).toBe(liveRegion);
    expect(liveRegion).toHaveTextContent('1 Schüler*in ausgewählt.');
    expect(screen.getByTestId('bulk-card-action-bar')).toBeInTheDocument();
    expect(document.activeElement).toBe(anchor);

    // Selecting 3 pupils updates the same live-region node.
    rerender(
      <div>
        <button type="button">Vorheriger Fokus</button>
        <BulkCardActionBar {...baseProps} selectedCount={3} />
      </div>,
    );
    expect(screen.getByRole('status')).toBe(liveRegion);
    expect(liveRegion).toHaveTextContent('3 Schüler*innen ausgewählt.');

    // Clearing selection hides the bar and announces the cleared state.
    rerender(
      <div>
        <button type="button">Vorheriger Fokus</button>
        <BulkCardActionBar {...baseProps} selectedCount={0} />
      </div>,
    );
    expect(screen.queryByTestId('bulk-card-action-bar')).toBeNull();
    expect(screen.getByRole('status')).toBe(liveRegion);
    expect(liveRegion).toHaveTextContent('Auswahl aufgehoben.');
    expect(document.activeElement).toBe(anchor);
  });
});
