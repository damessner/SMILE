import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BulkCardActionBar } from './BulkCardActionBar';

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
