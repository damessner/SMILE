import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { OutboxEntry } from '../../services/offlineOutbox';
import { OfflineOutboxDrawer } from './OfflineOutboxDrawer';

function makeEntry(overrides: Partial<OutboxEntry> = {}): OutboxEntry {
  return {
    id: 'off-1',
    userId: 'u-teacher',
    kind: 'card',
    label: 'Grüne Karte für Mia Huber',
    pupilName: 'Mia Huber',
    className: '2a',
    detail: 'Hilfsbereit im Unterricht',
    path: '/cards',
    payload: { cardType: 'green' },
    createdAt: Date.parse('2026-12-11T09:30:00Z'),
    retryCount: 0,
    status: 'pending',
    ...overrides,
  };
}

describe('OfflineOutboxDrawer', () => {
  it('renders nothing when closed', () => {
    const { container } = render(
      <OfflineOutboxDrawer
        isOpen={false}
        entries={[makeEntry()]}
        isOnline={true}
        isFlushing={false}
        onClose={vi.fn()}
        onRetryEntry={vi.fn()}
        onDiscardEntry={vi.fn()}
        onSendAll={vi.fn()}
        onClearFailed={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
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
            Warteschlange öffnen
          </button>
          <OfflineOutboxDrawer
            isOpen={open}
            entries={[makeEntry()]}
            isOnline={true}
            isFlushing={false}
            onClose={() => setOpen(false)}
            onRetryEntry={vi.fn()}
            onDiscardEntry={vi.fn()}
            onSendAll={vi.fn()}
            onClearFailed={vi.fn()}
          />
        </div>
      );
    }

    try {
      render(<Harness />, { container: rootEl });
      const trigger = screen.getByRole('button', { name: 'Warteschlange öffnen' });
      expect(rootEl).not.toHaveAttribute('inert');
      expect(rootEl).not.toHaveAttribute('aria-hidden');

      await user.click(trigger);

      const dialog = screen.getByRole('dialog', { name: /Offline-Warteschlange/ });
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

  it('triggers per-item retry, per-item discard, send all, clear failed, and Escape close', () => {
    const onClose = vi.fn();
    const onRetryEntry = vi.fn();
    const onDiscardEntry = vi.fn();
    const onSendAll = vi.fn();
    const onClearFailed = vi.fn();

    render(
      <OfflineOutboxDrawer
        isOpen={true}
        entries={[
          makeEntry({
            id: 'off-pending',
            status: 'pending',
            pupilName: 'Mia Huber',
            className: '2a',
          }),
          makeEntry({
            id: 'off-failed',
            kind: 'red_card',
            status: 'failed',
            pupilName: 'Lukas Berger',
            className: '3b',
            lastError: 'Server lehnte Anfrage ab.',
          }),
        ]}
        isOnline={true}
        isFlushing={false}
        onClose={onClose}
        onRetryEntry={onRetryEntry}
        onDiscardEntry={onDiscardEntry}
        onSendAll={onSendAll}
        onClearFailed={onClearFailed}
      />,
    );

    expect(screen.getByText('Offline-Warteschlange (2)')).toBeInTheDocument();
    expect(screen.getByText('Grüne Karte')).toBeInTheDocument();
    expect(screen.getByText('Rote Karte')).toBeInTheDocument();
    expect(screen.getByText('Server lehnte Anfrage ab.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Erneut senden' }));
    expect(onRetryEntry).toHaveBeenCalledWith('off-failed');

    fireEvent.click(screen.getByRole('button', { name: 'Verwerfen' }));
    expect(onDiscardEntry).toHaveBeenCalledWith('off-failed');

    fireEvent.click(screen.getByRole('button', { name: 'Alle jetzt senden' }));
    expect(onSendAll).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Fehlgeschlagene entfernen' }));
    expect(onClearFailed).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('announces flushing, per-item sending, item discard, clear-failed, empty state, and urgent retry errors via LiveRegion without moving focus', async () => {
    const user = userEvent.setup();
    const baseProps = {
      isOpen: true,
      isOnline: true,
      isFlushing: false,
      onClose: vi.fn(),
      onRetryEntry: vi.fn(),
      onDiscardEntry: vi.fn(),
      onSendAll: vi.fn(),
      onClearFailed: vi.fn(),
    };

    const pendingEntry = makeEntry({
      id: 'off-1',
      status: 'pending',
      pupilName: 'Mia Huber',
      className: '2a',
    });
    const failedEntry = makeEntry({
      id: 'off-2',
      status: 'failed',
      retryCount: 1,
      pupilName: 'Lukas Berger',
      className: '3b',
      lastError: 'Validierungsfehler',
    });

    const { rerender } = render(
      <OfflineOutboxDrawer {...baseProps} entries={[pendingEntry, failedEntry]} />,
    );

    // Mounted and silent on initial open
    const statusRegion = screen.getByRole('status');
    const alertRegion = screen.getByRole('alert');
    expect(statusRegion).toHaveClass('sr-only');
    expect(statusRegion).toBeEmptyDOMElement();
    expect(alertRegion).toBeEmptyDOMElement();

    const closeBtn = screen.getByRole('button', { name: 'Warteschlange schließen' });
    closeBtn.focus();
    expect(closeBtn).toHaveFocus();

    // Flushing start
    rerender(
      <OfflineOutboxDrawer
        {...baseProps}
        entries={[pendingEntry, failedEntry]}
        isFlushing={true}
      />,
    );
    expect(statusRegion).toHaveTextContent('Warteschlange wird gesendet…');
    expect(closeBtn).toHaveFocus();

    // Per-item sending
    rerender(
      <OfflineOutboxDrawer
        {...baseProps}
        entries={[{ ...pendingEntry, status: 'sending' }, failedEntry]}
        isFlushing={false}
      />,
    );
    expect(statusRegion).toHaveTextContent('Eintrag wird gesendet: Mia Huber · 2a…');
    expect(closeBtn).toHaveFocus();

    // Urgent retry error (entry transitions from sending -> failed)
    rerender(
      <OfflineOutboxDrawer
        {...baseProps}
        entries={[
          { ...pendingEntry, status: 'failed', retryCount: 1, lastError: 'Zeitüberschreitung' },
          failedEntry,
        ]}
        isFlushing={false}
      />,
    );
    expect(alertRegion).toHaveTextContent(
      'Senden fehlgeschlagen (Mia Huber · 2a): Zeitüberschreitung',
    );
    expect(closeBtn).toHaveFocus();

    // Item discard click announces without moving focus
    const discardButtons = screen.getAllByRole('button', { name: 'Verwerfen' });
    await user.click(discardButtons[0]!);
    expect(statusRegion).toHaveTextContent('Eintrag verworfen: Mia Huber · 2a.');
    expect(discardButtons[0]).toHaveFocus();

    // Clear-failed click announces count without moving focus
    const clearBtn = screen.getByRole('button', { name: 'Fehlgeschlagene entfernen' });
    await user.click(clearBtn);
    expect(statusRegion).toHaveTextContent(
      '2 fehlgeschlagene Einträge entfernt. Keine ausstehenden Einträge in der lokalen Warteschlange.',
    );
    expect(clearBtn).toHaveFocus();

    // External empty transition after flush
    rerender(<OfflineOutboxDrawer {...baseProps} entries={[pendingEntry]} isFlushing={true} />);
    rerender(<OfflineOutboxDrawer {...baseProps} entries={[]} isFlushing={false} />);
    expect(statusRegion).toHaveTextContent(
      'Alle Einträge gesendet. Keine ausstehenden Einträge in der lokalen Warteschlange.',
    );
  });
});
