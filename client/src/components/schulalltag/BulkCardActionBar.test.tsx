import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BulkCardActionBar } from './BulkCardActionBar';

describe('BulkCardActionBar', () => {
  it('renders no floating bar when no pupils are selected', () => {
    render(
      <BulkCardActionBar
        selectedCount={0}
        onClearSelection={vi.fn()}
        onIssueGreen={vi.fn()}
        onIssueYellow={vi.fn()}
      />,
    );

    expect(screen.queryByTestId('bulk-card-action-bar')).toBeNull();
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

describe('BulkCardActionBar --bulk-bar-offset management', () => {
  let resizeCallbacks: Array<() => void> = [];
  let disconnectSpy: ReturnType<typeof vi.fn>;
  let observeSpy: ReturnType<typeof vi.fn>;
  const OriginalResizeObserver = globalThis.ResizeObserver;

  beforeEach(() => {
    resizeCallbacks = [];
    disconnectSpy = vi.fn();
    observeSpy = vi.fn();
    class MockResizeObserver {
      private cb: () => void;
      constructor(cb: ResizeObserverCallback) {
        this.cb = () => cb([], this as unknown as ResizeObserver);
        resizeCallbacks.push(this.cb);
      }
      observe(target: Element) {
        observeSpy(target);
      }
      unobserve() {}
      disconnect() {
        disconnectSpy();
      }
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver);
    document.documentElement.style.removeProperty('--bulk-bar-offset');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('ResizeObserver', OriginalResizeObserver);
    document.documentElement.style.removeProperty('--bulk-bar-offset');
  });

  it('sets --bulk-bar-offset to rendered height + 20px gap when mounted and updates on resize', () => {
    let mockedHeight = 64;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      () =>
        ({
          height: mockedHeight,
          width: 420,
          top: 0,
          left: 0,
          bottom: mockedHeight,
          right: 420,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect,
    );

    const { unmount } = render(
      <BulkCardActionBar
        selectedCount={2}
        onClearSelection={vi.fn()}
        onIssueGreen={vi.fn()}
        onIssueYellow={vi.fn()}
      />,
    );

    expect(screen.getByTestId('bulk-card-action-bar')).toHaveClass('bulk-action-bar');
    expect(document.documentElement.style.getPropertyValue('--bulk-bar-offset')).toBe('84px');
    expect(observeSpy).toHaveBeenCalledTimes(1);

    mockedHeight = 108;
    act(() => {
      for (const cb of resizeCallbacks) cb();
    });
    expect(document.documentElement.style.getPropertyValue('--bulk-bar-offset')).toBe('128px');

    unmount();
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
    expect(document.documentElement.style.getPropertyValue('--bulk-bar-offset')).toBe('0px');
  });

  it('resets --bulk-bar-offset to 0px when selectedCount drops to 0', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      height: 60,
      width: 400,
      top: 0,
      left: 0,
      bottom: 60,
      right: 400,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);

    const { rerender } = render(
      <BulkCardActionBar
        selectedCount={1}
        onClearSelection={vi.fn()}
        onIssueGreen={vi.fn()}
        onIssueYellow={vi.fn()}
      />,
    );

    expect(document.documentElement.style.getPropertyValue('--bulk-bar-offset')).toBe('80px');

    rerender(
      <BulkCardActionBar
        selectedCount={0}
        onClearSelection={vi.fn()}
        onIssueGreen={vi.fn()}
        onIssueYellow={vi.fn()}
      />,
    );

    expect(screen.queryByTestId('bulk-card-action-bar')).not.toBeInTheDocument();
    expect(document.documentElement.style.getPropertyValue('--bulk-bar-offset')).toBe('0px');
  });

  it('resets --bulk-bar-offset to 0px when docked in flow (position: static)', () => {
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      position: 'static',
    } as CSSStyleDeclaration);

    render(
      <BulkCardActionBar
        selectedCount={3}
        onClearSelection={vi.fn()}
        onIssueGreen={vi.fn()}
        onIssueYellow={vi.fn()}
      />,
    );

    expect(document.documentElement.style.getPropertyValue('--bulk-bar-offset')).toBe('0px');
  });
});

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
