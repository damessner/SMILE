import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Dialog } from './Dialog';
import { InfoPopover } from './InfoPopover';

afterEach(() => {
  vi.useRealTimers();
});

describe('InfoPopover', () => {
  it('opens and closes on click, Enter, and Space with aria-expanded and aria-controls linked to the panel', async () => {
    const user = userEvent.setup();
    render(
      <InfoPopover label="Stufe +1 – Details anzeigen" trigger="Stufe +1">
        Lobenswert · Verhaltensnote: 1
      </InfoPopover>,
    );

    const trigger = screen.getByRole('button', { name: 'Stufe +1 – Details anzeigen' });
    expect(trigger).toHaveAttribute('type', 'button');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).not.toHaveAttribute('aria-controls');
    expect(screen.queryByText('Lobenswert · Verhaltensnote: 1')).toBeNull();

    // Click open and close
    await user.click(trigger);
    const panel = screen.getByText('Lobenswert · Verhaltensnote: 1');
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(trigger).toHaveAttribute('aria-controls', panel.id);
    expect(panel.id).toBeTruthy();

    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Lobenswert · Verhaltensnote: 1')).toBeNull();

    // Enter open and close
    trigger.focus();
    await user.keyboard('{Enter}');
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Lobenswert · Verhaltensnote: 1')).toBeInTheDocument();

    await user.keyboard('{Enter}');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Lobenswert · Verhaltensnote: 1')).toBeNull();

    // Space open and close
    trigger.focus();
    await user.keyboard(' ');
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Lobenswert · Verhaltensnote: 1')).toBeInTheDocument();

    await user.keyboard(' ');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Lobenswert · Verhaltensnote: 1')).toBeNull();
  });

  it('closes on Escape and preserves keyboard focus on the trigger without closing an enclosing Dialog', async () => {
    const user = userEvent.setup();
    const onDialogClose = vi.fn();

    render(
      <Dialog labelledBy="test-dialog-title" onClose={onDialogClose}>
        <h2 id="test-dialog-title">Konferenz</h2>
        <InfoPopover label="Rückstufung – Begründung anzeigen" trigger="Rückstufung">
          Ohne Karten wäre die Einordnung Meister
        </InfoPopover>
      </Dialog>,
    );

    const trigger = screen.getByRole('button', { name: 'Rückstufung – Begründung anzeigen' });
    trigger.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByText('Ohne Karten wäre die Einordnung Meister')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByText('Ohne Karten wäre die Einordnung Meister')).toBeNull();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(document.activeElement).toBe(trigger);
    expect(onDialogClose).not.toHaveBeenCalled();
  });

  it('closes on outside pointerdown and when tabbing away', async () => {
    const user = userEvent.setup();
    render(
      <div>
        <InfoPopover label="Trend Details" trigger="+3">
          Letzte 14 Tage: 5 Einträge · davor: 2
        </InfoPopover>
        <button type="button">Next focusable</button>
      </div>,
    );

    const trigger = screen.getByRole('button', { name: 'Trend Details' });
    const nextBtn = screen.getByRole('button', { name: 'Next focusable' });

    await user.click(trigger);
    expect(screen.getByText('Letzte 14 Tage: 5 Einträge · davor: 2')).toBeInTheDocument();

    // Outside pointerdown closes
    fireEvent.pointerDown(document.body);
    expect(screen.queryByText('Letzte 14 Tage: 5 Einträge · davor: 2')).toBeNull();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    // Open via keyboard, then Tab moves focus and closes
    trigger.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByText('Letzte 14 Tage: 5 Einträge · davor: 2')).toBeInTheDocument();

    await user.tab();
    expect(document.activeElement).toBe(nextBtn);
    expect(screen.queryByText('Letzte 14 Tage: 5 Einträge · davor: 2')).toBeNull();
  });

  it('opens on hover, stays open while pointer moves onto the panel, and closes after leaving both', () => {
    vi.useFakeTimers();
    render(
      <InfoPopover label="Abwesenheitsgrund" trigger="Abwesend">
        WebUntis Abwesenheit · Krank
      </InfoPopover>,
    );

    const trigger = screen.getByRole('button', { name: 'Abwesenheitsgrund' });
    fireEvent.mouseEnter(trigger);

    const panel = screen.getByText('WebUntis Abwesenheit · Krank');
    expect(panel).toBeInTheDocument();

    // Moving pointer from trigger to panel within the grace window keeps it open
    fireEvent.mouseLeave(trigger);
    act(() => {
      vi.advanceTimersByTime(60);
    });
    fireEvent.mouseEnter(panel);
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.getByText('WebUntis Abwesenheit · Krank')).toBeInTheDocument();

    // Leaving panel closes after the hover delay
    fireEvent.mouseLeave(panel);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.queryByText('WebUntis Abwesenheit · Krank')).toBeNull();
  });

  it('stops click propagation when stopPropagation is enabled and allows bubbling when disabled', async () => {
    const user = userEvent.setup();
    const onRowClickStopped = vi.fn();
    const onRowClickBubbled = vi.fn();

    render(
      <div>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: simulates clickable parent row */}
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: simulates clickable parent row */}
        <div onClick={onRowClickStopped}>
          <InfoPopover stopPropagation label="Stopped trigger" trigger="Stopped">
            Stopped content
          </InfoPopover>
        </div>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: simulates clickable parent row */}
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: simulates clickable parent row */}
        <div onClick={onRowClickBubbled}>
          <InfoPopover stopPropagation={false} label="Bubbled trigger" trigger="Bubbled">
            Bubbled content
          </InfoPopover>
        </div>
      </div>,
    );

    await user.click(screen.getByRole('button', { name: 'Stopped trigger' }));
    expect(screen.getByText('Stopped content')).toBeInTheDocument();
    expect(onRowClickStopped).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Bubbled trigger' }));
    expect(screen.getByText('Bubbled content')).toBeInTheDocument();
    expect(onRowClickBubbled).toHaveBeenCalledTimes(1);
  });

  it('enforces a 24x24px desktop target floor while preserving 44x44px coarse-pointer touch targets', () => {
    render(
      <InfoPopover
        label="Stufe +1 – Details anzeigen"
        triggerClassName="px-2 py-0.5 rounded-lg text-2xs font-bold"
        trigger="Stufe +1"
      >
        Lobenswert · Verhaltensnote: 1
      </InfoPopover>,
    );

    const trigger = screen.getByRole('button', { name: 'Stufe +1 – Details anzeigen' });
    expect(trigger).toHaveClass(
      'min-h-6',
      'min-w-6',
      'pointer-coarse:min-h-11',
      'pointer-coarse:min-w-11',
      'px-2',
      'py-0.5',
    );
  });
});
