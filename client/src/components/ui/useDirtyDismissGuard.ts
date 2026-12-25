import { useCallback, useEffect, useState } from 'react';

export interface DirtyDismissGuardOptions {
  /** Whether the modal currently contains unsaved user input. */
  isDirty: boolean;
  /** Callback invoked when dismissal is allowed (clean close or confirmed discard). */
  onClose: () => void;
  /** Blocks dismissal and discard confirmation while a submission is in flight. */
  disabled?: boolean;
  /**
   * Optional identity token (for example, the active target object or entity id).
   * Whenever this value changes, any open discard confirmation state is reset.
   */
  resetKey?: unknown;
}

export interface DirtyDismissGuardResult {
  /**
   * Call from `Dialog`'s `onClose` (including `Escape`) and Close/Cancel buttons.
   * - Clean modal: closes immediately.
   * - Dirty modal (first request): opens inline discard confirmation.
   * - Dirty modal (second request while confirming, e.g. double `Escape`):
   *   cancels confirmation without wiping the draft.
   */
  requestClose: () => void;
  /** True while the inline discard confirmation banner should be displayed. */
  confirmingDiscard: boolean;
  /** Dismisses the inline confirmation banner and keeps the user editing. */
  cancelDiscard: () => void;
  /** Confirms discarding the draft and invokes `onClose`. */
  confirmDiscard: () => void;
}

/**
 * Reusable inline dirty-dismiss guard for modals holding unsaved text drafts.
 */
export function useDirtyDismissGuard({
  isDirty,
  onClose,
  disabled = false,
  resetKey,
}: DirtyDismissGuardOptions): DirtyDismissGuardResult {
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);

  useEffect(() => {
    if (!isDirty || disabled) {
      setConfirmingDiscard(false);
    }
  }, [isDirty, disabled]);

  useEffect(() => {
    setConfirmingDiscard(false);
  }, [resetKey]);

  const requestClose = useCallback(() => {
    if (disabled) return;
    if (!isDirty) {
      setConfirmingDiscard(false);
      onClose();
      return;
    }
    setConfirmingDiscard((prev) => !prev);
  }, [disabled, isDirty, onClose]);

  const cancelDiscard = useCallback(() => {
    setConfirmingDiscard(false);
  }, []);

  const confirmDiscard = useCallback(() => {
    if (disabled) return;
    setConfirmingDiscard(false);
    onClose();
  }, [disabled, onClose]);

  return {
    requestClose,
    confirmingDiscard,
    cancelDiscard,
    confirmDiscard,
  };
}
