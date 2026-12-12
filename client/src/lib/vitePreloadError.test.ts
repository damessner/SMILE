import { describe, expect, it, vi } from 'vitest';
import {
  registerVitePreloadErrorHandler,
  VITE_PRELOAD_RELOAD_STORAGE_KEY,
} from './vitePreloadError';

function createMemoryStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  const store = new Map<string, string>();
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
  };
}

describe('registerVitePreloadErrorHandler', () => {
  it('reloads at most once per session when the offline outbox is empty', () => {
    const target = new EventTarget();
    const storage = createMemoryStorage();
    const reload = vi.fn();

    const cleanup = registerVitePreloadErrorHandler({
      target: target as unknown as Window,
      storage,
      getPendingOutboxCount: () => 0,
      reload,
    });

    const firstEvent = new CustomEvent('vite:preloadError', { cancelable: true });
    target.dispatchEvent(firstEvent);

    expect(firstEvent.defaultPrevented).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(storage.getItem(VITE_PRELOAD_RELOAD_STORAGE_KEY)).toBe('1');

    const secondEvent = new CustomEvent('vite:preloadError', { cancelable: true });
    target.dispatchEvent(secondEvent);

    expect(secondEvent.defaultPrevented).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);

    cleanup();
  });

  it('defers automatic reload when offlineOutbox has pending items', () => {
    const target = new EventTarget();
    const storage = createMemoryStorage();
    const reload = vi.fn();

    const cleanup = registerVitePreloadErrorHandler({
      target: target as unknown as Window,
      storage,
      getPendingOutboxCount: () => 2,
      reload,
    });

    const event = new CustomEvent('vite:preloadError', { cancelable: true });
    target.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(storage.getItem(VITE_PRELOAD_RELOAD_STORAGE_KEY)).toBeNull();

    cleanup();
  });

  it('does not reload when sessionStorage throws (e.g. private browsing)', () => {
    const target = new EventTarget();
    const reload = vi.fn();
    const failingStorage: Pick<Storage, 'getItem' | 'setItem'> = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('SecurityError');
      },
    };

    const cleanup = registerVitePreloadErrorHandler({
      target: target as unknown as Window,
      storage: failingStorage,
      getPendingOutboxCount: () => 0,
      reload,
    });

    const event = new CustomEvent('vite:preloadError', { cancelable: true });
    target.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(reload).not.toHaveBeenCalled();

    cleanup();
  });
});
