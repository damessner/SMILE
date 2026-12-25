import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Dialog } from '../../components/ui';
import type { WebUntisOutboxItem } from '../../services/api';
import { WebUntisOutboxDrawer } from './WebUntisOutboxDrawer';

function makeItem(overrides: Partial<WebUntisOutboxItem> = {}): WebUntisOutboxItem {
  return {
    id: 'ob-1',
    kind: 'classreg_upsert',
    status: 'failed',
    attempts: 3,
    maxAttempts: 8,
    lastError: 'Zeitfenster in WebUntis dauerhaft geschlossen.',
    nextAttemptAt: '2026-12-11T10:00:00Z',
    createdAt: '2026-12-11T09:40:00Z',
    date: '2026-12-11',
    time: '09:40',
    eventKind: 'yellow',
    text: 'Unterrichtsstörung im Deutschunterricht',
    pupilName: 'Emma Pichler',
    className: '3a',
    canRetry: true,
    deliveryMode: 'service',
    ...overrides,
  };
}

describe('WebUntisOutboxDrawer', () => {
  it('renders nothing when closed', () => {
    const { container } = render(
      <WebUntisOutboxDrawer
        isOpen={false}
        items={[makeItem()]}
        canRetryAny={true}
        accountConnected={false}
        retryingAll={false}
        clearingFailed={false}
        busyItemIds={new Set()}
        onClose={vi.fn()}
        onRetryItem={vi.fn()}
        onDiscardItem={vi.fn()}
        onRetryAll={vi.fn()}
        onClearFailed={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders badges for all five event kinds, student/class, attempts, delivery mode, and error details', () => {
    const items: WebUntisOutboxItem[] = [
      makeItem({
        id: 'ob-green',
        eventKind: 'green',
        pupilName: 'Mia Huber',
        className: '1a',
        deliveryMode: 'service',
        attempts: 1,
        maxAttempts: 8,
      }),
      makeItem({
        id: 'ob-yellow',
        eventKind: 'yellow',
        pupilName: 'Emma Pichler',
        className: '3a',
        deliveryMode: 'personal',
        attempts: 8,
        maxAttempts: 8,
      }),
      makeItem({
        id: 'ob-red',
        eventKind: 'red',
        status: 'pending',
        pupilName: 'Felix Steiner',
        className: '3a',
        lastError: null,
        attempts: 0,
      }),
      makeItem({
        id: 'ob-timeout',
        eventKind: 'timeout',
        pupilName: 'Anna Hofer',
        className: '3a',
        lastError: 'WebUntis-Sitzung abgelaufen.',
      }),
      makeItem({
        id: 'ob-cooldown',
        eventKind: 'cooldown',
        status: 'processing',
        pupilName: 'Lukas Mayr',
        className: '2b',
        lastError: null,
        attempts: 2,
      }),
    ];

    render(
      <WebUntisOutboxDrawer
        isOpen={true}
        items={items}
        canRetryAny={true}
        accountConnected={false}
        retryingAll={false}
        clearingFailed={false}
        busyItemIds={new Set()}
        onClose={vi.fn()}
        onRetryItem={vi.fn()}
        onDiscardItem={vi.fn()}
        onRetryAll={vi.fn()}
        onClearFailed={vi.fn()}
        onOpenConnect={vi.fn()}
      />,
    );

    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByText('WebUntis-Synchronisation (5)')).toBeInTheDocument();
    expect(screen.getByText('Grüne Karte')).toBeInTheDocument();
    expect(screen.getByText('Gelbe Karte')).toBeInTheDocument();
    expect(screen.getByText('Rote Karte')).toBeInTheDocument();
    expect(screen.getByText('Time-Out')).toBeInTheDocument();
    expect(screen.getByText('Cool-Down')).toBeInTheDocument();

    expect(screen.getByText('Emma Pichler · 3a')).toBeInTheDocument();
    expect(screen.getByText('Fehlgeschlagen · 8/8')).toBeInTheDocument();
    expect(screen.getAllByText('Dienstkonto').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Persönliches Konto').length).toBeGreaterThan(0);
    expect(screen.getByText('WebUntis-Sitzung abgelaufen.')).toBeInTheDocument();
    expect(screen.getByText('Wartet auf nächsten Versuch')).toBeInTheDocument();
    expect(screen.getByText('Wird gesendet… (2/8)')).toBeInTheDocument();
  });

  it('triggers per-item retry, per-item discard, bulk retry, clear failed, connect, and Escape close', () => {
    const onClose = vi.fn();
    const onRetryItem = vi.fn();
    const onDiscardItem = vi.fn();
    const onRetryAll = vi.fn();
    const onClearFailed = vi.fn();
    const onOpenConnect = vi.fn();

    render(
      <WebUntisOutboxDrawer
        isOpen={true}
        items={[
          makeItem({ id: 'ob-1', canRetry: true }),
          makeItem({ id: 'ob-2', canRetry: false, pupilName: 'Lukas Berger' }),
        ]}
        canRetryAny={true}
        accountConnected={false}
        retryingAll={false}
        clearingFailed={false}
        busyItemIds={new Set()}
        onClose={onClose}
        onRetryItem={onRetryItem}
        onDiscardItem={onDiscardItem}
        onRetryAll={onRetryAll}
        onClearFailed={onClearFailed}
        onOpenConnect={onOpenConnect}
      />,
    );

    const retryButtons = screen.getAllByRole('button', { name: 'Erneut senden' });
    expect(retryButtons[0]).not.toBeDisabled();
    expect(retryButtons[1]).toBeDisabled();

    fireEvent.click(retryButtons[0]!);
    expect(onRetryItem).toHaveBeenCalledWith('ob-1');

    const discardButtons = screen.getAllByRole('button', { name: 'Verwerfen' });
    fireEvent.click(discardButtons[1]!);
    expect(onDiscardItem).toHaveBeenCalledWith('ob-2');

    fireEvent.click(screen.getByRole('button', { name: 'Alle erneut senden' }));
    expect(onRetryAll).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Fehlgeschlagene entfernen' }));
    expect(onClearFailed).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'WebUntis verknüpfen' }));
    expect(onOpenConnect).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('portals to document.body, sets inert and aria-hidden on #root, and restores both + focus on close', async () => {
    const user = userEvent.setup();
    const rootEl = document.createElement('div');
    rootEl.id = 'root';
    document.body.appendChild(rootEl);

    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            WebUntis öffnen
          </button>
          <WebUntisOutboxDrawer
            isOpen={open}
            items={[makeItem()]}
            canRetryAny={true}
            accountConnected={true}
            retryingAll={false}
            clearingFailed={false}
            busyItemIds={new Set()}
            onClose={() => setOpen(false)}
            onRetryItem={vi.fn()}
            onDiscardItem={vi.fn()}
            onRetryAll={vi.fn()}
            onClearFailed={vi.fn()}
          />
        </div>
      );
    }

    try {
      render(<Harness />, { container: rootEl });
      const trigger = screen.getByRole('button', { name: 'WebUntis öffnen' });
      expect(rootEl).not.toHaveAttribute('inert');
      expect(rootEl).not.toHaveAttribute('aria-hidden');

      await user.click(trigger);

      const dialog = screen.getByRole('dialog', { name: /WebUntis-Synchronisation/ });
      expect(rootEl.contains(dialog)).toBe(false);
      expect(dialog.parentElement?.parentElement).toBe(document.body);
      expect(rootEl).toHaveAttribute('inert');
      expect(rootEl).toHaveAttribute('aria-hidden', 'true');

      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(rootEl).not.toHaveAttribute('inert');
      expect(rootEl).not.toHaveAttribute('aria-hidden');
      expect(trigger).toHaveFocus();
    } finally {
      rootEl.remove();
    }
  });

  it('keeps #root inertness consistent when transitioning from WebUntisOutboxDrawer to a stacked connect modal', async () => {
    const user = userEvent.setup();
    const rootEl = document.createElement('div');
    rootEl.id = 'root';
    document.body.appendChild(rootEl);

    function StackedHarness() {
      const [drawerOpen, setDrawerOpen] = useState(false);
      const [connectOpen, setConnectOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setDrawerOpen(true)}>
            WebUntis öffnen
          </button>
          <WebUntisOutboxDrawer
            isOpen={drawerOpen}
            items={[makeItem({ lastError: 'WebUntis-Sitzung abgelaufen.' })]}
            canRetryAny={false}
            accountConnected={false}
            retryingAll={false}
            clearingFailed={false}
            busyItemIds={new Set()}
            onClose={() => setDrawerOpen(false)}
            onRetryItem={vi.fn()}
            onDiscardItem={vi.fn()}
            onRetryAll={vi.fn()}
            onClearFailed={vi.fn()}
            onOpenConnect={() => {
              setDrawerOpen(false);
              setConnectOpen(true);
            }}
          />
          {connectOpen && (
            <Dialog onClose={() => setConnectOpen(false)} labelledBy="connect-modal-title">
              <h2 id="connect-modal-title">WebUntis verbinden</h2>
              <button type="button" onClick={() => setConnectOpen(false)}>
                Fertig
              </button>
            </Dialog>
          )}
        </div>
      );
    }

    try {
      render(<StackedHarness />, { container: rootEl });
      await user.click(screen.getByRole('button', { name: 'WebUntis öffnen' }));
      expect(rootEl).toHaveAttribute('inert');
      expect(rootEl).toHaveAttribute('aria-hidden', 'true');

      await user.click(screen.getByRole('button', { name: 'WebUntis verknüpfen' }));
      expect(screen.getByRole('dialog', { name: 'WebUntis verbinden' })).toBeInTheDocument();
      expect(rootEl).toHaveAttribute('inert');
      expect(rootEl).toHaveAttribute('aria-hidden', 'true');

      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(rootEl).not.toHaveAttribute('inert');
      expect(rootEl).not.toHaveAttribute('aria-hidden');
    } finally {
      rootEl.remove();
    }
  });

  it('announces retrying, per-item sending, discard, clear-failed, settled background polls, empty state, and urgent errors via LiveRegion without moving focus', async () => {
    const user = userEvent.setup();
    const baseProps = {
      isOpen: true,
      canRetryAny: true,
      accountConnected: true,
      retryingAll: false,
      clearingFailed: false,
      busyItemIds: new Set<string>(),
      onClose: vi.fn(),
      onRetryItem: vi.fn(),
      onDiscardItem: vi.fn(),
      onRetryAll: vi.fn(),
      onClearFailed: vi.fn(),
    };

    const failedItem = makeItem({ id: 'ob-1', status: 'failed', attempts: 2 });
    const { rerender } = render(<WebUntisOutboxDrawer {...baseProps} items={[failedItem]} />);

    // Live regions are mounted and silent on initial open
    const statusRegion = screen.getByRole('status');
    const alertRegion = screen.getByRole('alert');
    expect(statusRegion).toHaveClass('sr-only');
    expect(statusRegion).toBeEmptyDOMElement();
    expect(alertRegion).toBeEmptyDOMElement();

    // Focus close button and verify live-region updates do not steal focus
    const closeBtn = screen.getByRole('button', { name: 'WebUntis-Synchronisation schließen' });
    closeBtn.focus();
    expect(closeBtn).toHaveFocus();

    // Bulk retry start
    rerender(<WebUntisOutboxDrawer {...baseProps} items={[failedItem]} retryingAll={true} />);
    expect(statusRegion).toHaveTextContent(
      'Alle fehlgeschlagenen WebUntis-Einträge werden erneut gesendet…',
    );
    expect(closeBtn).toHaveFocus();

    // Per-item busy sending
    rerender(
      <WebUntisOutboxDrawer {...baseProps} items={[failedItem]} busyItemIds={new Set(['ob-1'])} />,
    );
    expect(statusRegion).toHaveTextContent('WebUntis-Eintrag wird gesendet: Emma Pichler · 3a…');
    expect(closeBtn).toHaveFocus();

    // Urgent retry error (attempts increased while failed)
    rerender(
      <WebUntisOutboxDrawer
        {...baseProps}
        items={[
          makeItem({ id: 'ob-1', status: 'failed', attempts: 3, lastError: 'Serverfehler 502' }),
        ]}
      />,
    );
    expect(alertRegion).toHaveTextContent(
      'WebUntis-Eintrag fehlgeschlagen (Emma Pichler · 3a): Serverfehler 502',
    );
    expect(closeBtn).toHaveFocus();

    // Item discard click announces
    const discardBtn = screen.getByRole('button', { name: 'Verwerfen' });
    await user.click(discardBtn);
    expect(statusRegion).toHaveTextContent('WebUntis-Eintrag wird verworfen: Emma Pichler · 3a…');
    expect(discardBtn).toHaveFocus();

    // Clear-failed click announces
    const clearBtn = screen.getByRole('button', { name: 'Fehlgeschlagene entfernen' });
    await user.click(clearBtn);
    expect(statusRegion).toHaveTextContent('1 fehlgeschlagener WebUntis-Eintrag wird entfernt…');
    expect(clearBtn).toHaveFocus();

    // Background poll settles from processing -> empty
    rerender(
      <WebUntisOutboxDrawer
        {...baseProps}
        items={[makeItem({ id: 'ob-2', status: 'processing', attempts: 1 })]}
      />,
    );
    expect(statusRegion).toHaveTextContent('WebUntis-Eintrag wird gesendet: Emma Pichler · 3a…');

    rerender(<WebUntisOutboxDrawer {...baseProps} items={[]} />);
    expect(statusRegion).toHaveTextContent(
      'WebUntis-Synchronisation abgeschlossen. Keine ausstehenden oder fehlgeschlagenen WebUntis-Einträge.',
    );
  });
});
