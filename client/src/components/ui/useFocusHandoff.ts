import type React from 'react';
import { useCallback, useEffect, useRef } from 'react';

type InertCapableElement = HTMLElement & { inert?: boolean; disabled?: boolean };

/**
 * Moves focus to `element` only if it is still connected to the DOM and not
 * disabled, hidden, or inside an `[inert]` subtree (such as content behind an
 * open modal managed by `dialogStack.ts`).
 *
 * Returns `true` if focus was safely moved, or `false` if skipped.
 */
export function focusSafeTarget(element: HTMLElement | null | undefined): boolean {
  if (!element || !element.isConnected) return false;
  const candidate = element as InertCapableElement;
  if (candidate.inert || element.closest('[inert]') !== null) return false;
  if (element.closest('[hidden]') !== null) return false;
  if (candidate.disabled || element.matches(':disabled')) return false;
  element.focus();
  return true;
}

/**
 * Moves focus to `targetRef.current` whenever `value` changes after the initial
 * mount (skipping initial mount and React 19 StrictMode double-mount).
 */
export function useFocusOnChange<T>(
  value: T,
  targetRef: React.RefObject<HTMLElement | null>,
): void {
  const previousValueRef = useRef<T>(value);
  const latestTargetRef = useRef(targetRef);
  latestTargetRef.current = targetRef;

  useEffect(() => {
    if (Object.is(previousValueRef.current, value)) return;
    previousValueRef.current = value;
    focusSafeTarget(latestTargetRef.current.current);
  }, [value]);
}

/**
 * Returns a stable callback that hands off focus to `targetRef.current` using
 * `focusSafeTarget`.
 */
export function useFocusHandoff(
  targetRef: React.RefObject<HTMLElement | null>,
): () => boolean {
  const latestTargetRef = useRef(targetRef);
  latestTargetRef.current = targetRef;

  return useCallback(() => focusSafeTarget(latestTargetRef.current.current), []);
}
