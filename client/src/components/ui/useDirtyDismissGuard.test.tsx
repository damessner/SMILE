import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { UnsavedDraftBanner } from './UnsavedDraftBanner';
import { useDirtyDismissGuard } from './useDirtyDismissGuard';

describe('useDirtyDismissGuard', () => {
  it('closes immediately when isDirty is false', () => {
    const onClose = vi.fn();
    const { result } = renderHook(() =>
      useDirtyDismissGuard({ isDirty: false, onClose }),
    );

    act(() => {
      result.current.requestClose();
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(result.current.confirmingDiscard).toBe(false);
  });

  it('opens confirmation on first dirty dismiss and cancels confirmation on second dismiss (double Escape)', () => {
    const onClose = vi.fn();
    const { result } = renderHook(() =>
      useDirtyDismissGuard({ isDirty: true, onClose }),
    );

    act(() => {
      result.current.requestClose();
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(result.current.confirmingDiscard).toBe(true);

    act(() => {
      result.current.requestClose();
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(result.current.confirmingDiscard).toBe(false);
  });

  it('supports cancelDiscard and confirmDiscard actions', () => {
    const onClose = vi.fn();
    const { result } = renderHook(() =>
      useDirtyDismissGuard({ isDirty: true, onClose }),
    );

    act(() => {
      result.current.requestClose();
    });
    expect(result.current.confirmingDiscard).toBe(true);

    act(() => {
      result.current.cancelDiscard();
    });
    expect(result.current.confirmingDiscard).toBe(false);
    expect(onClose).not.toHaveBeenCalled();

    act(() => {
      result.current.requestClose();
    });
    expect(result.current.confirmingDiscard).toBe(true);

    act(() => {
      result.current.confirmDiscard();
    });
    expect(result.current.confirmingDiscard).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('resets confirmingDiscard when isDirty becomes false or resetKey changes', () => {
    const onClose = vi.fn();
    const { result, rerender } = renderHook(
      ({ isDirty, resetKey }) =>
        useDirtyDismissGuard({ isDirty, onClose, resetKey }),
      { initialProps: { isDirty: true, resetKey: 'target-1' } },
    );

    act(() => {
      result.current.requestClose();
    });
    expect(result.current.confirmingDiscard).toBe(true);

    rerender({ isDirty: false, resetKey: 'target-1' });
    expect(result.current.confirmingDiscard).toBe(false);

    rerender({ isDirty: true, resetKey: 'target-1' });
    act(() => {
      result.current.requestClose();
    });
    expect(result.current.confirmingDiscard).toBe(true);

    rerender({ isDirty: true, resetKey: 'target-2' });
    expect(result.current.confirmingDiscard).toBe(false);
  });

  it('blocks dismissal and resets confirmation when disabled is true', () => {
    const onClose = vi.fn();
    const { result, rerender } = renderHook(
      ({ disabled, isDirty }) =>
        useDirtyDismissGuard({ isDirty, onClose, disabled }),
      { initialProps: { disabled: true, isDirty: false } },
    );

    act(() => {
      result.current.requestClose();
      result.current.confirmDiscard();
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(result.current.confirmingDiscard).toBe(false);

    rerender({ disabled: false, isDirty: true });
    act(() => {
      result.current.requestClose();
    });
    expect(result.current.confirmingDiscard).toBe(true);

    rerender({ disabled: true, isDirty: true });
    expect(result.current.confirmingDiscard).toBe(false);
  });
});

describe('UnsavedDraftBanner', () => {
  it('renders warning live-region semantics with Weiter bearbeiten and Entwurf verwerfen actions', () => {
    const onCancel = vi.fn();
    const onDiscard = vi.fn();

    render(<UnsavedDraftBanner onCancel={onCancel} onDiscard={onDiscard} />);

    const banner = screen.getByRole('status');
    expect(banner).toHaveAttribute('aria-atomic', 'true');
    expect(banner).toHaveTextContent('Ungespeicherte Notiz verwerfen?');
    expect(banner).toHaveTextContent('Ihr Entwurf geht beim Schließen verloren.');

    fireEvent.click(screen.getByRole('button', { name: 'Weiter bearbeiten' }));
    expect(onCancel).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Entwurf verwerfen' }));
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });
});
