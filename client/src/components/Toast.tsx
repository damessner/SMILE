import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, Info, RefreshCw, X, Undo2 } from 'lucide-react';
import { DIALOG_INERT_EXEMPT_ATTR, hasOpenDialog } from './ui/dialogStack';

/**
 * Toast system.
 *
 * Replaces the native `alert()` / `window.confirm()` calls that previously
 * interrupted nearly every action in the Schulalltag. Native dialogs block the
 * whole page, cannot be styled, and read as a crash next to an otherwise
 * polished dark interface — including for SUCCESS messages, which is exactly
 * when a teacher most needs to keep moving.
 */

export type ToastVariant = 'success' | 'error' | 'info';

export interface ToastAction {
  label: string;
  onClick: () => void | Promise<void>;
  /** Optional icon hint; defaults to 'retry' for error toasts and 'undo' otherwise. */
  icon?: 'undo' | 'retry';
}

export interface Toast {
  id: number;
  variant: ToastVariant;
  message: string;
  /** Optional inline action, e.g. "Rückgängig". Action toasts persist until dismissed or displaced. */
  action?: ToastAction;
  durationMs: number;
  onDismiss?: () => void;
}

interface ToastApi {
  success: (message: string, opts?: { action?: ToastAction }) => number;
  error: (message: string, opts?: { action?: ToastAction }) => number;
  info: (message: string, opts?: { action?: ToastAction }) => number;
  /** Show a persistent toast with an explicit action button, e.g. "Rückgängig". */
  withAction: (message: string, action: ToastAction, variant?: ToastVariant) => number;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

const DEFAULT_DURATION = 4000;

const MAX_VISIBLE = 3;

/** Vertical gap (1rem / md:bottom-4) between ToastViewport and its bottom anchor. */
const TOAST_VIEWPORT_GAP_PX = 16;

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [politeAnnouncement, setPoliteAnnouncement] = useState('');
  const [assertiveAnnouncement, setAssertiveAnnouncement] = useState('');
  const nextId = useRef(1);
  const lastPoliteRef = useRef('');
  const lastAssertiveRef = useRef('');
  const politeRafRef = useRef<number | null>(null);
  const assertiveRafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (politeRafRef.current !== null) cancelAnimationFrame(politeRafRef.current);
      if (assertiveRafRef.current !== null) cancelAnimationFrame(assertiveRafRef.current);
    };
  }, []);

  const announce = useCallback((variant: ToastVariant, message: string) => {
    const isError = variant === 'error';
    const lastRef = isError ? lastAssertiveRef : lastPoliteRef;
    const rafRef = isError ? assertiveRafRef : politeRafRef;
    const setAnnouncement = isError ? setAssertiveAnnouncement : setPoliteAnnouncement;

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (lastRef.current === message) {
      // Clear and re-populate on the next animation frame so screen readers
      // announce consecutive identical messages reliably.
      setAnnouncement('');
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        setAnnouncement(message);
      });
    } else {
      lastRef.current = message;
      setAnnouncement(message);
    }
  }, []);

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => {
      const target = prev.find((t) => t.id === id);
      target?.onDismiss?.();
      return prev.filter((t) => t.id !== id);
    });
  }, []);

  useEffect(() => {
    if (toasts.length === 0 || typeof document === 'undefined') return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (event.defaultPrevented || event.isComposing) return;
      if (hasOpenDialog()) return;
      const newest = toasts[toasts.length - 1];
      if (!newest) return;
      event.preventDefault();
      dismiss(newest.id);
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [toasts, dismiss]);

  const push = useCallback(
    (variant: ToastVariant, message: string, action?: ToastAction, onDismiss?: () => void) => {
      const id = nextId.current++;
      const toast: Toast = {
        id,
        variant,
        message,
        action,
        durationMs: variant === 'error' || action ? 0 : DEFAULT_DURATION,
        onDismiss,
      };
      // Keep the stack short so toasts never cover the pupil list.
      setToasts((prev) => [...prev, toast].slice(-MAX_VISIBLE));
      announce(variant, message);
      return id;
    },
    [announce],
  );

  const api = useMemo<ToastApi>(
    () => ({
      success: (message, opts) => push('success', message, opts?.action),
      error: (message, opts) => push('error', message, opts?.action),
      info: (message, opts) => push('info', message, opts?.action),
      withAction: (message, action, variant = 'info') => push(variant, message, action),
      dismiss,
    }),
    [push, dismiss],
  );

  return (
    <ToastContext value={api}>
      {children}
      <div role="status" aria-atomic="true" className="sr-only">
        {politeAnnouncement}
      </div>
      <div role="alert" aria-atomic="true" className="sr-only">
        {assertiveAnnouncement}
      </div>
      <ToastViewport toasts={toasts} onDismiss={dismiss} />
    </ToastContext>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast() must be used inside <ToastProvider>');
  return ctx;
}

export function useOptionalToast(): ToastApi | null {
  return useContext(ToastContext);
}

/*
  The toast surface follows the theme (slate-900 is the raised card colour in both
  themes); only the border and icon carry the semantic colour. The previous
  `bg-emerald-950/95` stayed dark green in light mode while the app around it turned
  white — a black-looking card with near-white text.
*/
const VARIANT_STYLE: Record<ToastVariant, { wrap: string; icon: React.ReactNode }> = {
  success: {
    wrap: 'bg-surface-1/95 border-emerald-500/50 text-on-surface',
    icon: <CheckCircle2 className="w-5 h-5 text-positive shrink-0" aria-hidden="true" />,
  },
  error: {
    wrap: 'bg-surface-1/95 border-rose-500/50 text-on-surface',
    icon: <AlertTriangle className="w-5 h-5 text-critical shrink-0" aria-hidden="true" />,
  },
  info: {
    wrap: 'bg-surface-1/95 border-hairline-strong/60 text-on-surface',
    icon: <Info className="w-5 h-5 text-on-surface-muted shrink-0" aria-hidden="true" />,
  },
};

function ToastViewport({
  toasts,
  onDismiss,
}: {
  toasts: Toast[];
  onDismiss: (id: number) => void;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const hasToasts = toasts.length > 0;

  useLayoutEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    if (!hasToasts) {
      root.style.setProperty('--toast-viewport-offset', '0px');
      return;
    }

    const el = viewportRef.current;
    if (!el) return;

    const updateOffset = () => {
      const computed =
        typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
          ? window.getComputedStyle(el)
          : null;
      if (computed?.position === 'static') {
        root.style.setProperty('--toast-viewport-offset', '0px');
        return;
      }
      const rect = el.getBoundingClientRect();
      const height = Math.ceil(rect.height || el.offsetHeight || 0);
      root.style.setProperty('--toast-viewport-offset', `${height + TOAST_VIEWPORT_GAP_PX}px`);
    };

    updateOffset();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(updateOffset);
      observer.observe(el);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', updateOffset);
    }

    return () => {
      observer?.disconnect();
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', updateOffset);
      }
      root.style.setProperty('--toast-viewport-offset', '0px');
    };
  }, [hasToasts]);

  const viewport = (
    <div
      ref={viewportRef}
      // Above MobileBottomNav + safe-area on <md viewports; bottom-centre on md+
      // so toasts are reachable with a thumb and never overlap bottom navigation.
      className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom,0px))] md:bottom-4 left-1/2 -translate-x-1/2 z-[100] flex flex-col gap-2
                 items-center w-[min(36rem,calc(100vw-2rem))] pointer-events-none"
      role="region"
      aria-label="Benachrichtigungen"
      aria-live="off"
      {...{ [DIALOG_INERT_EXEMPT_ATTR]: 'true' }}
    >
      {toasts.map((t) => (
        <ToastRow key={t.id} toast={t} onDismiss={onDismiss} />
      ))}
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(viewport, document.body) : viewport;
}

function ToastRow({ toast, onDismiss }: { toast: Toast; onDismiss: (id: number) => void }) {
  const isPersistent = toast.variant === 'error' || toast.durationMs <= 0;
  const [remaining, setRemaining] = useState(toast.durationMs);
  const [paused, setPaused] = useState(false);
  const startedAt = useRef(Date.now());
  const style = VARIANT_STYLE[toast.variant];

  useEffect(() => {
    startedAt.current = Date.now();
    setRemaining(toast.durationMs);
  }, [toast.durationMs]);

  useEffect(() => {
    if (isPersistent || paused) return;
    const interval = setInterval(() => {
      setRemaining((r) => {
        if (r <= 250) {
          clearInterval(interval);
          return 0;
        }
        return r - 250;
      });
    }, 250);
    return () => clearInterval(interval);
  }, [isPersistent, paused]);

  useEffect(() => {
    if (!isPersistent && remaining <= 0) onDismiss(toast.id);
  }, [isPersistent, remaining, toast.id, onDismiss]);

  const handleAction = async () => {
    await toast.action?.onClick();
    onDismiss(toast.id);
  };

  const seconds = isPersistent ? 0 : Math.ceil(remaining / 1000);

  return (
    <div
      className={`pointer-events-auto w-full rounded-2xl border px-4 py-2.5 shadow-lg
                  backdrop-blur-md flex items-center gap-3 animate-[toast-in_180ms_ease-out] ${style.wrap}`}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      {style.icon}

      <p className="flex-1 text-sm font-semibold leading-snug">{toast.message}</p>

      {toast.action && (
        <button
          type="button"
          onClick={handleAction}
          className="pressable focus-ring shrink-0 inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-3 rounded-xl
                     bg-surface-3 hover:bg-surface-bright border border-hairline-strong text-on-surface text-sm font-bold transition"
        >
          {(toast.action.icon ?? (toast.variant === 'error' ? 'retry' : 'undo')) === 'retry' ? (
            <RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : (
            <Undo2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
          <span>{toast.action.label}</span>
        </button>
      )}

      {!isPersistent && seconds > 0 && (
        <span aria-hidden="true" className="shrink-0 text-2xs tabular-nums opacity-60 w-6 text-right">
          {seconds}
        </span>
      )}

      <button
        onClick={() => onDismiss(toast.id)}
        aria-label="Meldung schließen"
        className="pressable focus-ring shrink-0 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg
                   hover:bg-surface-2/10 transition"
      >
        <X className="w-4 h-4 opacity-70" aria-hidden="true" />
      </button>
    </div>
  );
}