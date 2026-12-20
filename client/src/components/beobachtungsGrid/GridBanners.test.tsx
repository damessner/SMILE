import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictBanner, SubmitToastBanner } from './GridBanners';
import { Dialog } from '../ui/Dialog';

function DialogAndBannerHarness({
  onDismissBanner,
}: {
  onDismissBanner: () => void;
}) {
  const [dialogOpen, setDialogOpen] = useState(true);
  return (
    <div>
      <button type="button">Trigger</button>
      <SubmitToastBanner
        notice={{ pupilName: 'Anna Muster', nextPupilName: null, allDone: true }}
        onDismiss={onDismissBanner}
      />
      {dialogOpen && (
        <Dialog onClose={() => setDialogOpen(false)} labelledBy="grid-dialog-title">
          <h2 id="grid-dialog-title">Bestätigung</h2>
          <button type="button">Schließen</button>
        </Dialog>
      )}
    </div>
  );
}

describe('GridBanners --grid-banner-offset and Escape dismissal', () => {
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
    document.documentElement.style.removeProperty('--grid-banner-offset');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('ResizeObserver', OriginalResizeObserver);
    document.documentElement.style.removeProperty('--grid-banner-offset');
  });

  it('publishes --grid-banner-offset for SubmitToastBanner, updates on resize, resets on unmount, and dismisses on Escape without moving focus', () => {
    let mockedHeight = 64;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      () =>
        ({
          height: mockedHeight,
          width: 420,
          top: 80,
          left: 0,
          bottom: 80 + mockedHeight,
          right: 420,
          x: 0,
          y: 80,
          toJSON: () => ({}),
        }) as DOMRect,
    );

    const onDismiss = vi.fn();
    const { unmount } = render(
      <div>
        <button type="button">Raster-Zelle</button>
        <SubmitToastBanner
          notice={{ pupilName: 'Lukas Berger', nextPupilName: 'Mia Huber', allDone: false }}
          onDismiss={onDismiss}
        />
      </div>,
    );

    const anchor = screen.getByRole('button', { name: 'Raster-Zelle' });
    anchor.focus();
    expect(document.activeElement).toBe(anchor);

    expect(observeSpy).toHaveBeenCalledTimes(1);
    expect(document.documentElement.style.getPropertyValue('--grid-banner-offset')).toBe('80px');

    mockedHeight = 92;
    act(() => {
      for (const cb of resizeCallbacks) cb();
    });
    expect(document.documentElement.style.getPropertyValue('--grid-banner-offset')).toBe('108px');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(anchor);

    unmount();
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
    expect(document.documentElement.style.getPropertyValue('--grid-banner-offset')).toBe('0px');
  });

  it('publishes --grid-banner-offset for ConflictBanner, resets on unmount, and calls onClear on Escape without moving focus', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      height: 58,
      width: 360,
      top: 80,
      left: 0,
      bottom: 138,
      right: 360,
      x: 0,
      y: 80,
      toJSON: () => ({}),
    } as DOMRect);

    const onClear = vi.fn();
    const { unmount } = render(
      <div>
        <button type="button">Bewertungs-Button</button>
        <ConflictBanner
          conflict={{
            pupilId: 1,
            itemKey: 'item_1',
            currentRating: '2',
            currentVersion: 3,
            message: 'Diese Bewertung wurde bereits geändert.',
            updatedBy: 'Kollegin',
          }}
          onClear={onClear}
        />
      </div>,
    );

    const anchor = screen.getByRole('button', { name: 'Bewertungs-Button' });
    anchor.focus();
    expect(document.activeElement).toBe(anchor);

    expect(document.documentElement.style.getPropertyValue('--grid-banner-offset')).toBe('74px');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(anchor);

    unmount();
    expect(document.documentElement.style.getPropertyValue('--grid-banner-offset')).toBe('0px');
  });

  it('retains the remaining banner offset when two banners overlap and one unmounts', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const isAlert = this.getAttribute('role') === 'alert';
      const height = isAlert ? 90 : 50;
      return {
        height,
        width: 360,
        top: 80,
        left: 0,
        bottom: 80 + height,
        right: 360,
        x: 0,
        y: 80,
        toJSON: () => ({}),
      } as DOMRect;
    });

    const { rerender, unmount } = render(
      <div>
        <SubmitToastBanner
          notice={{ pupilName: 'Anna Muster', nextPupilName: null, allDone: true }}
          onDismiss={vi.fn()}
        />
        <ConflictBanner
          conflict={{
            pupilId: 1,
            itemKey: 'item_1',
            currentRating: '2',
            currentVersion: 3,
            message: 'Konflikt',
            updatedBy: 'Kollegin',
          }}
          onClear={vi.fn()}
        />
      </div>,
    );

    expect(document.documentElement.style.getPropertyValue('--grid-banner-offset')).toBe('106px');

    rerender(
      <div>
        <SubmitToastBanner
          notice={{ pupilName: 'Anna Muster', nextPupilName: null, allDone: true }}
          onDismiss={vi.fn()}
        />
      </div>,
    );
    expect(document.documentElement.style.getPropertyValue('--grid-banner-offset')).toBe('66px');

    unmount();
    expect(document.documentElement.style.getPropertyValue('--grid-banner-offset')).toBe('0px');
  });

  it('yields Escape to an open modal Dialog instead of dismissing the banner', () => {
    const onDismissBanner = vi.fn();
    render(<DialogAndBannerHarness onDismissBanner={onDismissBanner} />);

    expect(screen.getByRole('dialog', { name: 'Bestätigung' })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onDismissBanner).not.toHaveBeenCalled();

    // A second Escape now dismisses the banner.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onDismissBanner).toHaveBeenCalledTimes(1);
  });
});
