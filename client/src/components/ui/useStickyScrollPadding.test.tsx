import { useRef } from 'react';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_STICKY_SCROLL_PADDING_BUFFER_PX,
  useStickyScrollPadding,
} from './useStickyScrollPadding';

function StickyHarness({
  enabled = true,
  bufferPx,
}: {
  enabled?: boolean;
  bufferPx?: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  useStickyScrollPadding(containerRef, headerRef, { enabled, bufferPx });

  return (
    <div ref={containerRef} data-testid="scroll-container">
      <div ref={headerRef} data-testid="sticky-header">
        Sticky Header
      </div>
      <button type="button">Row Control</button>
    </div>
  );
}

describe('useStickyScrollPadding', () => {
  let resizeCallbacks: Array<() => void> = [];
  let observeSpy: ReturnType<typeof vi.fn>;
  let disconnectSpy: ReturnType<typeof vi.fn>;
  const OriginalResizeObserver = globalThis.ResizeObserver;

  beforeEach(() => {
    resizeCallbacks = [];
    observeSpy = vi.fn();
    disconnectSpy = vi.fn();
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
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('ResizeObserver', OriginalResizeObserver);
  });

  it('sets scroll-padding-top to sticky header height plus buffer and updates on ResizeObserver changes', () => {
    let mockedHeight = 56;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      () =>
        ({
          height: mockedHeight,
          width: 400,
          top: 0,
          left: 0,
          bottom: mockedHeight,
          right: 400,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect,
    );

    const { unmount } = render(<StickyHarness />);
    const container = screen.getByTestId('scroll-container');
    const header = screen.getByTestId('sticky-header');

    expect(observeSpy).toHaveBeenCalledWith(header);
    expect(container.style.scrollPaddingTop).toBe(
      `${56 + DEFAULT_STICKY_SCROLL_PADDING_BUFFER_PX}px`,
    );

    mockedHeight = 84;
    act(() => {
      for (const cb of resizeCallbacks) cb();
    });
    expect(container.style.scrollPaddingTop).toBe(
      `${84 + DEFAULT_STICKY_SCROLL_PADDING_BUFFER_PX}px`,
    );

    unmount();
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
    expect(container.style.scrollPaddingTop).toBe('');
  });

  it('resets scroll-padding-top to 0px when header position is static', () => {
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      position: 'static',
    } as CSSStyleDeclaration);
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

    render(<StickyHarness />);
    expect(screen.getByTestId('scroll-container').style.scrollPaddingTop).toBe('0px');
  });

  it('clears scroll-padding-top when disabled and reapplies when re-enabled', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      height: 48,
      width: 400,
      top: 0,
      left: 0,
      bottom: 48,
      right: 400,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);

    const { rerender } = render(<StickyHarness enabled={false} bufferPx={12} />);
    const container = screen.getByTestId('scroll-container');
    expect(container.style.scrollPaddingTop).toBe('');

    rerender(<StickyHarness enabled bufferPx={12} />);
    expect(container.style.scrollPaddingTop).toBe('60px');

    rerender(<StickyHarness enabled={false} bufferPx={12} />);
    expect(container.style.scrollPaddingTop).toBe('');
  });
});
