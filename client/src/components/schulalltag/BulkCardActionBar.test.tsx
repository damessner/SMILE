import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { BulkCardActionBar } from './BulkCardActionBar';

describe('BulkCardActionBar', () => {
  it('renders nothing when no pupils are selected', () => {
    const { container } = render(
      <BulkCardActionBar
        selectedCount={0}
        onClearSelection={vi.fn()}
        onIssueGreen={vi.fn()}
        onIssueYellow={vi.fn()}
      />,
    );

    expect(container.firstChild).toBeNull();
  });

  it('offsets above MobileBottomNav on mobile viewports and restores md:bottom-5 on desktop', () => {
    render(
      <BulkCardActionBar
        selectedCount={2}
        onClearSelection={vi.fn()}
        onIssueGreen={vi.fn()}
        onIssueYellow={vi.fn()}
      />,
    );

    const bar = screen.getByTestId('bulk-card-action-bar');
    expect(bar).toHaveClass('bottom-[calc(5rem+env(safe-area-inset-bottom,0px))]');
    expect(bar).toHaveClass('md:bottom-5');
    expect(bar).not.toHaveClass('bottom-5');
    expect(screen.getByText('2 Schüler*innen ausgewählt')).toBeInTheDocument();
  });

  it('renders singular count and dispatches action callbacks', async () => {
    const user = userEvent.setup();
    const onClearSelection = vi.fn();
    const onIssueGreen = vi.fn();
    const onIssueYellow = vi.fn();

    render(
      <BulkCardActionBar
        selectedCount={1}
        onClearSelection={onClearSelection}
        onIssueGreen={onIssueGreen}
        onIssueYellow={onIssueYellow}
      />,
    );

    expect(screen.getByText('1 Schüler*in ausgewählt')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Grüne Karte (1)' }));
    await user.click(screen.getByRole('button', { name: 'Gelbe Karte (1)' }));
    await user.click(screen.getByRole('button', { name: 'Auswahl aufheben' }));

    expect(onIssueGreen).toHaveBeenCalledTimes(1);
    expect(onIssueYellow).toHaveBeenCalledTimes(1);
    expect(onClearSelection).toHaveBeenCalledTimes(1);
  });
});
