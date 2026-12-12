import { offlineOutbox } from '../services/offlineOutbox';

export const VITE_PRELOAD_RELOAD_STORAGE_KEY = 'smile_vite_preload_reloaded';

export interface VitePreloadErrorHandlerOptions {
  target?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  getPendingOutboxCount?: () => number;
  reload?: () => void;
}

/**
 * Registers a `vite:preloadError` listener that performs at most one guarded
 * page reload per browser session after a deployment invalidates old chunk
 * hashes. Never reloads when offline classroom writes are waiting in
 * `offlineOutbox`; in that case the error propagates to `ChunkErrorBoundary`.
 */
export function registerVitePreloadErrorHandler(
  options: VitePreloadErrorHandlerOptions = {},
): () => void {
  const target = options.target ?? (typeof window !== 'undefined' ? window : undefined);
  if (!target) {
    return () => {};
  }

  const getPendingCount = options.getPendingOutboxCount ?? (() => offlineOutbox.getPendingCount());
  const triggerReload =
    options.reload ??
    (() => {
      if (typeof window !== 'undefined') {
        window.location.reload();
      }
    });

  const handlePreloadError = (event: Event) => {
    if (getPendingCount() > 0) {
      return;
    }

    const storage =
      options.storage !== undefined
        ? options.storage
        : typeof window !== 'undefined'
          ? window.sessionStorage
          : null;
    if (!storage) {
      return;
    }

    try {
      if (storage.getItem(VITE_PRELOAD_RELOAD_STORAGE_KEY) === '1') {
        return;
      }
      storage.setItem(VITE_PRELOAD_RELOAD_STORAGE_KEY, '1');
    } catch {
      // Without writable sessionStorage we cannot guard against reload loops.
      return;
    }

    event.preventDefault();
    triggerReload();
  };

  target.addEventListener('vite:preloadError', handlePreloadError);
  return () => {
    target.removeEventListener('vite:preloadError', handlePreloadError);
  };
}
