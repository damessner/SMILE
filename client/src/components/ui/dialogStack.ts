/**
 * Shared LIFO dialog stack manager for portaled modals.
 *
 * Responsibilities:
 * 1. Reference-counted background inertness: when one or more dialogs are open,
 *    marks `#root` and all non-exempt `document.body` siblings (including lower
 *    stacked dialogs) with `inert` and `aria-hidden="true"`, restoring each
 *    element's exact prior attributes when uncovered or when the stack empties.
 * 2. Exempt elements (such as `ToastViewport` marked with
 *    `data-dialog-inert-exempt="true"`) remain interactive and announced to
 *    assistive technology while modals are open.
 * 3. Single document-level `Escape` handler routed exclusively to the top-most
 *    open dialog, ignoring events that are already prevented or part of IME
 *    composition.
 */

export const DIALOG_INERT_EXEMPT_ATTR = 'data-dialog-inert-exempt';

export interface DialogStackEntry {
  /** Returns the dialog element (or any descendant of its `document.body` portal container). */
  getContainer: () => HTMLElement | null;
  /** Invoked when `Escape` is pressed while this entry is at the top of the stack. */
  onClose: () => void;
}

interface SavedInertState {
  hadInertAttr: boolean;
  inertProp: boolean;
  ariaHidden: string | null;
}

const SKIPPED_BODY_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'NOSCRIPT', 'TEMPLATE']);

const dialogStack: DialogStackEntry[] = [];
const savedInertStates = new Map<HTMLElement, SavedInertState>();
let documentKeyDownAttached = false;

function getBodyChildAncestor(element: HTMLElement | null): HTMLElement | null {
  if (typeof document === 'undefined' || !element) return null;
  let current: HTMLElement | null = element;
  while (current?.parentElement && current.parentElement !== document.body) {
    current = current.parentElement;
  }
  return current && current.parentElement === document.body ? current : null;
}

function isExemptBodyChild(element: HTMLElement): boolean {
  if (SKIPPED_BODY_TAGS.has(element.tagName)) return true;
  if (element.getAttribute(DIALOG_INERT_EXEMPT_ATTR) === 'true') return true;
  return false;
}

function applyInert(element: HTMLElement): void {
  if (!savedInertStates.has(element)) {
    savedInertStates.set(element, {
      hadInertAttr: element.hasAttribute('inert'),
      inertProp: Boolean((element as HTMLElement & { inert?: boolean }).inert),
      ariaHidden: element.getAttribute('aria-hidden'),
    });
  }
  (element as HTMLElement & { inert?: boolean }).inert = true;
  element.setAttribute('inert', '');
  element.setAttribute('aria-hidden', 'true');
}

function restoreInert(element: HTMLElement): void {
  const saved = savedInertStates.get(element);
  if (!saved) return;
  savedInertStates.delete(element);

  (element as HTMLElement & { inert?: boolean }).inert = saved.inertProp;
  if (saved.hadInertAttr) {
    element.setAttribute('inert', '');
  } else {
    element.removeAttribute('inert');
  }

  if (saved.ariaHidden === null) {
    element.removeAttribute('aria-hidden');
  } else {
    element.setAttribute('aria-hidden', saved.ariaHidden);
  }
}

function reconcileInertness(): void {
  if (typeof document === 'undefined' || !document.body) return;

  if (dialogStack.length === 0) {
    for (const element of Array.from(savedInertStates.keys())) {
      restoreInert(element);
    }
    return;
  }

  const topEntry = dialogStack[dialogStack.length - 1]!;
  const activeContainer = getBodyChildAncestor(topEntry.getContainer());

  if (
    import.meta.env.DEV &&
    activeContainer &&
    (activeContainer.id === 'root' || activeContainer === document.getElementById('root'))
  ) {
    console.warn(
      '[dialogStack] Active dialog is mounted inside #root instead of a document.body portal. ' +
        'Dialogs and drawers must portal to document.body (e.g. via Dialog or Drawer) so #root can be marked inert and hidden from assistive technology.',
    );
  }

  // Restore any previously inerted element that is now the active top-of-stack
  // container, exempt, or no longer a direct child of document.body.
  for (const element of Array.from(savedInertStates.keys())) {
    if (
      element === activeContainer ||
      element.parentElement !== document.body ||
      isExemptBodyChild(element)
    ) {
      restoreInert(element);
    }
  }

  // Mark all other non-exempt document.body children inert + aria-hidden="true".
  for (const child of Array.from(document.body.children)) {
    if (!(child instanceof HTMLElement)) continue;
    if (child === activeContainer) continue;
    if (isExemptBodyChild(child)) continue;
    applyInert(child);
  }
}

function handleDocumentKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  if (event.defaultPrevented || event.isComposing) return;
  const topEntry = dialogStack[dialogStack.length - 1];
  if (!topEntry) return;
  event.preventDefault();
  event.stopPropagation();
  topEntry.onClose();
}

function syncDocumentListener(): void {
  if (typeof document === 'undefined') return;
  if (dialogStack.length > 0 && !documentKeyDownAttached) {
    document.addEventListener('keydown', handleDocumentKeyDown);
    documentKeyDownAttached = true;
  } else if (dialogStack.length === 0 && documentKeyDownAttached) {
    document.removeEventListener('keydown', handleDocumentKeyDown);
    documentKeyDownAttached = false;
  }
}

/**
 * Registers an open dialog on the top of the LIFO stack.
 * Returns an idempotent unregister function to call on close/unmount.
 */
export function registerDialog(entry: DialogStackEntry): () => void {
  if (!dialogStack.includes(entry)) {
    dialogStack.push(entry);
  }
  syncDocumentListener();
  reconcileInertness();

  let unregistered = false;
  return () => {
    if (unregistered) return;
    unregistered = true;
    const index = dialogStack.indexOf(entry);
    if (index !== -1) {
      dialogStack.splice(index, 1);
    }
    syncDocumentListener();
    reconcileInertness();
  };
}

/** Returns true when `entry` is currently the top-most open dialog on the stack. */
export function isTopDialog(entry: DialogStackEntry | null): boolean {
  if (!entry || dialogStack.length === 0) return false;
  return dialogStack[dialogStack.length - 1] === entry;
}

/** Returns true when at least one portaled dialog is currently open on the stack. */
export function hasOpenDialog(): boolean {
  return dialogStack.length > 0;
}
