import { useSyncExternalStore } from 'react';
import {
  isBrowserOffline,
  isConferenceLockedError,
  isOfflineOrNetworkError,
  SESSION_EXPIRED_EVENT,
} from './networkErrors';

export type OutboxMutationKind = 'card' | 'note' | 'rating';

export interface OutboxMutationInput {
  kind: OutboxMutationKind;
  /** Short German label describing the queued write (e.g. "Grüne Karte für Lukas Berger"). */
  label: string;
  /** Required for rating mutations so conference-lock checks can gate replay. */
  classId?: number;
  /** Optional API path guard — auth & destructive restore endpoints are never queued. */
  path?: string;
  /** Performs the actual server write. */
  execute: () => Promise<unknown>;
  /** Optional hook invoked after a successful replay (e.g. refresh roster). */
  onSuccess?: (result: unknown) => Promise<void> | void;
}

export interface OutboxEntry extends OutboxMutationInput {
  id: string;
  createdAt: number;
}

export interface OutboxFlushOptions {
  /** Returns true if the given class is currently locked by conference. */
  isClassLocked?: (classId: number) => boolean;
}

export interface OutboxFlushResult {
  sentCount: number;
  remainingCount: number;
  lockedClassIds: number[];
  failed: Array<{ entry: OutboxEntry; error: unknown }>;
}

export interface OutboxSnapshot {
  entries: readonly OutboxEntry[];
  pendingCount: number;
  isFlushing: boolean;
}

const DISALLOWED_PATH_PREFIXES = [
  '/auth/login',
  '/auth/logout',
  '/auth/password',
  '/backup/restore',
];

function isDisallowedPath(path?: string): boolean {
  if (!path) return false;
  const normalized = path.replace(/^\/api/, '');
  return DISALLOWED_PATH_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
  );
}

class OfflineOutboxService {
  private entries: OutboxEntry[] = [];
  private flushing = false;
  private listeners = new Set<() => void>();
  private sequence = 0;
  private snapshot: OutboxSnapshot = {
    entries: [],
    pendingCount: 0,
    isFlushing: false,
  };

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener(SESSION_EXPIRED_EVENT, () => {
        this.clear();
      });
    }
  }

  private emit() {
    this.snapshot = {
      entries: [...this.entries],
      pendingCount: this.entries.length,
      isFlushing: this.flushing,
    };
    for (const listener of this.listeners) {
      listener();
    }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): OutboxSnapshot => this.snapshot;

  getEntries(): readonly OutboxEntry[] {
    return this.snapshot.entries;
  }

  getPendingCount(): number {
    return this.entries.length;
  }

  isFlushing(): boolean {
    return this.flushing;
  }

  enqueue(input: OutboxMutationInput): OutboxEntry {
    if (isDisallowedPath(input.path)) {
      throw new Error('Diese Aktion darf nicht in die Offline-Warteschlange aufgenommen werden.');
    }

    const entry: OutboxEntry = {
      ...input,
      id: `outbox-${Date.now().toString(36)}-${(++this.sequence).toString(36)}`,
      createdAt: Date.now(),
    };
    this.entries.push(entry);
    this.emit();
    return entry;
  }

  remove(id: string): boolean {
    const idx = this.entries.findIndex((e) => e.id === id);
    if (idx === -1) return false;
    this.entries.splice(idx, 1);
    this.emit();
    return true;
  }

  clear(): void {
    if (this.entries.length === 0 && !this.flushing) return;
    this.entries = [];
    this.emit();
  }

  private dropLockedClassRatings(classId: number, lockedClassIds: Set<number>): void {
    lockedClassIds.add(classId);
    this.entries = this.entries.filter(
      (item) => !(item.kind === 'rating' && item.classId === classId),
    );
    this.emit();
  }

  async flush(options: OutboxFlushOptions = {}): Promise<OutboxFlushResult> {
    if (this.flushing) {
      return {
        sentCount: 0,
        remainingCount: this.entries.length,
        lockedClassIds: [],
        failed: [],
      };
    }

    if (this.entries.length === 0 || isBrowserOffline()) {
      return {
        sentCount: 0,
        remainingCount: this.entries.length,
        lockedClassIds: [],
        failed: [],
      };
    }

    this.flushing = true;
    this.emit();

    let sentCount = 0;
    const lockedClassIds = new Set<number>();
    const failed: Array<{ entry: OutboxEntry; error: unknown }> = [];

    try {
      while (this.entries.length > 0) {
        if (isBrowserOffline()) {
          break;
        }

        const current = this.entries[0]!;

        // Guardrail: never replay rating mutations for a class locked by conference.
        if (
          current.kind === 'rating' &&
          typeof current.classId === 'number' &&
          (lockedClassIds.has(current.classId) || options.isClassLocked?.(current.classId))
        ) {
          this.dropLockedClassRatings(current.classId, lockedClassIds);
          continue;
        }

        try {
          const result = await current.execute();
          // Verify the entry was not cleared mid-flight (e.g. session expiry or user switch).
          if (this.entries[0]?.id !== current.id) {
            break;
          }
          this.entries.shift();
          sentCount += 1;
          this.emit();
          if (current.onSuccess) {
            try {
              await current.onSuccess(result);
            } catch {
              // Post-send refresh failures must not re-queue an already persisted write.
            }
          }
        } catch (error) {
          // If the queue was cleared while this request was in flight, stop immediately.
          if (this.entries[0]?.id !== current.id) {
            break;
          }

          if (current.kind === 'rating' && isConferenceLockedError(error)) {
            if (typeof current.classId === 'number') {
              this.dropLockedClassRatings(current.classId, lockedClassIds);
            } else {
              this.entries.shift();
              this.emit();
            }
            continue;
          }

          if (isOfflineOrNetworkError(error)) {
            // Preserve FIFO order: stop flushing and keep this item at the head.
            break;
          }

          // Non-recoverable server/business error: drop this item so it does not block the queue.
          this.entries.shift();
          failed.push({ entry: current, error });
          this.emit();
        }
      }
    } finally {
      this.flushing = false;
      this.emit();
    }

    return {
      sentCount,
      remainingCount: this.entries.length,
      lockedClassIds: Array.from(lockedClassIds),
      failed,
    };
  }
}

export const offlineOutbox = new OfflineOutboxService();

export function useOfflineOutbox(): OutboxSnapshot {
  return useSyncExternalStore(offlineOutbox.subscribe, offlineOutbox.getSnapshot);
}
