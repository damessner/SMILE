import {
  type ComponentProps,
  type ComponentType,
  createContext,
  createElement,
  type LazyExoticComponent,
  lazy,
  useContext,
} from 'react';
import { isOfflineOrNetworkError } from '../services/networkErrors';

/**
 * Provided by ChunkErrorBoundary; incremented whenever a user clicks retry,
 * closes a failed modal, or navigates to a different resetKey.
 */
export const ChunkRetryContext = createContext(0);

export const DEFAULT_LAZY_RETRY_DELAYS_MS: readonly number[] = [400, 1200];

const CHUNK_ERROR_MESSAGE_RE =
  /failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module|loading chunk|loading css chunk|chunkloaderror|unable to preload css/i;

export interface LazyRetryOptions {
  /** Backoff delays in milliseconds for each retry attempt (default: [400, 1200]). */
  retryDelaysMs?: readonly number[];
}

/** True when an error indicates a failed dynamic import / stale chunk fetch. */
export function isChunkLoadError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const err = error as { name?: unknown; message?: unknown };
  if (err.name === 'ChunkLoadError') return true;
  if (typeof err.message === 'string' && CHUNK_ERROR_MESSAGE_RE.test(err.message)) {
    return true;
  }
  return false;
}

/** True when a failed lazy import is likely transient (offline, network drop, or chunk fetch error). */
export function isRetryableImportError(error: unknown): boolean {
  return isOfflineOrNetworkError(error) || isChunkLoadError(error);
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, ms);
  });
}

/**
 * Invokes a dynamic import factory with short exponential backoff retries on
 * network and chunk load failures. Non-network errors rethrow immediately.
 */
export async function retryDynamicImport<T>(
  factory: () => Promise<T>,
  options: LazyRetryOptions = {},
): Promise<T> {
  const delays = options.retryDelaysMs ?? DEFAULT_LAZY_RETRY_DELAYS_MS;
  let attempt = 0;

  while (true) {
    try {
      return await factory();
    } catch (error) {
      if (!isRetryableImportError(error) || attempt >= delays.length) {
        throw error;
      }
      const delayMs = delays[attempt] ?? 0;
      attempt += 1;
      await wait(delayMs);
    }
  }
}

/**
 * Drop-in replacement for React.lazy that automatically retries transient
 * network/chunk errors and clears its cached lazy instance after terminal
 * failure so a subsequent ChunkErrorBoundary retry remount re-invokes `factory`.
 */
// biome-ignore lint/suspicious/noExplicitAny: React.lazy accepts any component prop signature.
export function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
  options: LazyRetryOptions = {},
): ComponentType<ComponentProps<T>> {
  let cachedLazy: LazyExoticComponent<T> | null = null;
  let cachedEpoch = -1;
  let hasFailed = false;

  const getLazyComponent = (retryEpoch: number): LazyExoticComponent<T> => {
    if (!cachedLazy || (hasFailed && cachedEpoch !== retryEpoch)) {
      cachedEpoch = retryEpoch;
      hasFailed = false;
      cachedLazy = lazy(() =>
        retryDynamicImport(factory, options).catch((error) => {
          // Mark failed without clearing cachedLazy immediately so React 19's
          // synchronous error-recovery pass sees the same rejected promise and
          // hands control to ChunkErrorBoundary instead of restarting retries.
          hasFailed = true;
          throw error;
        }),
      );
    }
    return cachedLazy;
  };

  // biome-ignore lint/correctness/noComponentHookFactories: lazyWithRetry is a module-level component factory (like React.lazy), not called during render.
  function LazyWithRetryWrapper(props: ComponentProps<T>) {
    const retryEpoch = useContext(ChunkRetryContext);
    const LazyComponent = getLazyComponent(retryEpoch);
    return createElement(LazyComponent, props);
  }

  return LazyWithRetryWrapper;
}
