import { act, render, screen } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChunkErrorBoundary } from '../components/ChunkErrorBoundary';
import {
  DEFAULT_LAZY_RETRY_DELAYS_MS,
  isChunkLoadError,
  isRetryableImportError,
  lazyWithRetry,
  retryDynamicImport,
} from './lazyWithRetry';

describe('lazyWithRetry', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('classifies chunk load and network errors as retryable, and plain syntax/logic errors as non-retryable', () => {
    expect(isChunkLoadError(new Error('Failed to fetch dynamically imported module: /x.js'))).toBe(
      true,
    );
    expect(isChunkLoadError(new Error('Importing a module script failed.'))).toBe(true);
    const chunkErr = new Error('Loading chunk 42 failed');
    chunkErr.name = 'ChunkLoadError';
    expect(isChunkLoadError(chunkErr)).toBe(true);
    expect(isRetryableImportError(new TypeError('Failed to fetch'))).toBe(true);

    expect(isChunkLoadError(new Error('Unexpected application state'))).toBe(false);
    expect(isRetryableImportError(new Error('Unexpected application state'))).toBe(false);
  });

  it('retries transient network/chunk failures with 400 ms and 1200 ms backoff before succeeding', async () => {
    vi.useFakeTimers();
    const factory = vi
      .fn<() => Promise<{ default: string }>>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'))
      .mockRejectedValueOnce(new Error('Loading chunk 7 failed'))
      .mockResolvedValueOnce({ default: 'ok' });

    const promise = retryDynamicImport(factory);

    const [firstDelay = 400, secondDelay = 1200] = DEFAULT_LAZY_RETRY_DELAYS_MS;

    await vi.advanceTimersByTimeAsync(0);
    expect(factory).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(firstDelay - 1);
    expect(factory).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(factory).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(secondDelay - 1);
    expect(factory).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(1);
    expect(factory).toHaveBeenCalledTimes(3);

    await expect(promise).resolves.toEqual({ default: 'ok' });
  });

  it('rethrows non-network/non-chunk errors immediately without retrying', async () => {
    const factory = vi
      .fn<() => Promise<{ default: string }>>()
      .mockRejectedValue(new Error('Invariant violation'));

    await expect(retryDynamicImport(factory, { retryDelaysMs: [10, 20] })).rejects.toThrow(
      'Invariant violation',
    );
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it('succeeds silently on a transient first-attempt failure without triggering ChunkErrorBoundary', async () => {
    const factory = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'))
      .mockResolvedValueOnce({
        default: () => <div data-testid="recovered-lazy">Loaded after retry</div>,
      });

    const LazyWidget = lazyWithRetry(factory, { retryDelaysMs: [1, 1] });

    render(
      <ChunkErrorBoundary variant="panel">
        <Suspense fallback={<div>Loading...</div>}>
          <LazyWidget />
        </Suspense>
      </ChunkErrorBoundary>,
    );

    expect(await screen.findByTestId('recovered-lazy')).toHaveTextContent('Loaded after retry');
    expect(factory).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Ansicht konnte nicht geladen werden')).toBeNull();
  });

  it('clears cached React.lazy rejection so manual ChunkErrorBoundary retry re-invokes factory', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const factory = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'))
      .mockResolvedValueOnce({
        default: () => <div data-testid="manual-retry-ok">Recovered on manual retry</div>,
      });

    const LazyWidget = lazyWithRetry(factory, { retryDelaysMs: [1, 1] });

    render(
      <ChunkErrorBoundary variant="panel">
        <Suspense fallback={<div>Loading...</div>}>
          <LazyWidget />
        </Suspense>
      </ChunkErrorBoundary>,
    );

    expect(await screen.findByText('Ansicht konnte nicht geladen werden')).toBeInTheDocument();
    expect(factory).toHaveBeenCalledTimes(3);

    await act(async () => {
      screen.getByRole('button', { name: 'Erneut versuchen' }).click();
    });

    expect(await screen.findByTestId('manual-retry-ok')).toHaveTextContent(
      'Recovered on manual retry',
    );
    expect(factory).toHaveBeenCalledTimes(4);
    consoleSpy.mockRestore();
  });
});
