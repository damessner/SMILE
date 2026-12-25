import { useSyncExternalStore } from 'react';
import { apiJson } from './api';
import {
  isBrowserOffline,
  isConferenceLockedError,
  isOfflineOrNetworkError,
  SESSION_EXPIRED_EVENT,
} from './networkErrors';

export const OUTBOX_REPLAYED_EVENT = 'smile-outbox-replayed';
export const OUTBOX_UNDO_WINDOW_MS = 7000;

export type OutboxMutationKind =
  | 'card'
  | 'red_card'
  | 'bulk_card'
  | 'note'
  | 'card_note_edit'
  | 'card_revoke'
  | 'timeout'
  | 'cooldown'
  | 'timeout_resolve'
  | 'timeout_delete'
  | 'rating';

export type OutboxEntryStatus = 'pending' | 'sending' | 'failed';
export type OutboxStorageMode = 'indexeddb' | 'localstorage' | 'memory';

export interface OutboxMutationInput {
  kind: OutboxMutationKind;
  /** Short German label describing the queued write (e.g. "Grüne Karte für Lukas Berger"). */
  label: string;
  /** Optional pupil display name for the queue drawer. */
  pupilName?: string;
  /** Optional class display name (e.g. "3a") for the queue drawer. */
  className?: string;
  /** Optional detail/reason shown in the queue drawer. */
  detail?: string;
  /** Required for rating mutations so conference-lock checks can gate replay. */
  classId?: number;
  /** Additional affected class IDs (e.g. multi-class bulk card batches). */
  affectedClassIds?: number[];
  /** API path (without /api prefix) — auth & destructive restore endpoints are never queued. */
  path: string;
  /** JSON-serializable command payload sent on replay. */
  payload: Record<string, unknown>;
  /** Optional explicit user ID (defaults to currently active user). */
  userId?: string;
}

export interface OutboxEntry {
  id: string;
  userId: string;
  kind: OutboxMutationKind;
  label: string;
  pupilName?: string;
  className?: string;
  detail?: string;
  classId?: number;
  affectedClassIds?: number[];
  path: string;
  payload: Record<string, unknown>;
  createdAt: number;
  retryCount: number;
  status: OutboxEntryStatus;
  lastError?: string;
}

export interface OutboxReplayedEventDetail {
  entry: OutboxEntry;
  result: unknown;
  affectedClassIds: number[];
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
  /** Entries waiting to be sent (pending + currently sending). */
  pendingCount: number;
  /** Entries that failed with a permanent server/business error and await user action. */
  failedCount: number;
  /** Total entries currently in the queue (pending + sending + failed). */
  totalCount: number;
  isFlushing: boolean;
  storageMode: OutboxStorageMode;
}

const DISALLOWED_PATH_PREFIXES = [
  '/auth/login',
  '/auth/logout',
  '/auth/password',
  '/backup/restore',
];

const IDB_DB_NAME = 'smile-offline-outbox';
const IDB_STORE_NAME = 'entries';
const IDB_VERSION = 1;
const LS_STORAGE_KEY = 'smile:offline-outbox:v1';

function isDisallowedPath(path?: string): boolean {
  if (!path) return false;
  const normalized = path.replace(/^\/api/, '');
  return DISALLOWED_PATH_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
  );
}

function generateIdempotencyId(sequence: number): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `outbox-${Date.now().toString(36)}-${sequence.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function getAffectedClassIds(entry: OutboxEntry): number[] {
  const ids = new Set<number>();
  if (typeof entry.classId === 'number') ids.add(entry.classId);
  if (Array.isArray(entry.affectedClassIds)) {
    for (const cid of entry.affectedClassIds) {
      if (typeof cid === 'number') ids.add(cid);
    }
  }
  return Array.from(ids);
}

function normalizePersistedEntry(raw: unknown): OutboxEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<OutboxEntry>;
  if (
    typeof candidate.id !== 'string' ||
    typeof candidate.userId !== 'string' ||
    typeof candidate.kind !== 'string' ||
    typeof candidate.label !== 'string' ||
    typeof candidate.path !== 'string' ||
    typeof candidate.createdAt !== 'number'
  ) {
    return null;
  }
  return {
    id: candidate.id,
    userId: candidate.userId,
    kind: candidate.kind as OutboxMutationKind,
    label: candidate.label,
    ...(candidate.pupilName ? { pupilName: candidate.pupilName } : {}),
    ...(candidate.className ? { className: candidate.className } : {}),
    ...(candidate.detail ? { detail: candidate.detail } : {}),
    ...(typeof candidate.classId === 'number' ? { classId: candidate.classId } : {}),
    ...(Array.isArray(candidate.affectedClassIds)
      ? { affectedClassIds: candidate.affectedClassIds.filter((n) => typeof n === 'number') }
      : {}),
    path: candidate.path,
    payload:
      candidate.payload && typeof candidate.payload === 'object'
        ? (candidate.payload as Record<string, unknown>)
        : {},
    createdAt: candidate.createdAt,
    retryCount: typeof candidate.retryCount === 'number' ? candidate.retryCount : 0,
    // An entry that was mid-flight when the tab closed/reloaded returns to pending.
    status: candidate.status === 'failed' ? 'failed' : 'pending',
    ...(typeof candidate.lastError === 'string' ? { lastError: candidate.lastError } : {}),
  };
}

function readLocalStorageEntries(): OutboxEntry[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizePersistedEntry)
      .filter((item): item is OutboxEntry => item !== null)
      .sort((a, b) => a.createdAt - b.createdAt);
  } catch {
    return [];
  }
}

function writeLocalStorageEntries(entries: OutboxEntry[]): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    if (entries.length === 0) {
      localStorage.removeItem(LS_STORAGE_KEY);
    } else {
      localStorage.setItem(LS_STORAGE_KEY, JSON.stringify(entries));
    }
    return true;
  } catch {
    return false;
  }
}

function clearLocalStorageEntries(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(LS_STORAGE_KEY);
  } catch {
    // Ignore storage access errors in restricted modes.
  }
}

function openOutboxDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(IDB_DB_NAME, IDB_VERSION);
    } catch (error) {
      reject(error);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
        const store = db.createObjectStore(IDB_STORE_NAME, { keyPath: 'id' });
        store.createIndex('userId', 'userId', { unique: false });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
    req.onblocked = () => reject(new Error('IndexedDB open blocked'));
  });
}

async function idbGetAll(db: IDBDatabase): Promise<OutboxEntry[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE_NAME, 'readonly');
    const store = tx.objectStore(IDB_STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => {
      const rows = Array.isArray(req.result) ? req.result : [];
      resolve(
        rows
          .map(normalizePersistedEntry)
          .filter((item): item is OutboxEntry => item !== null)
          .sort((a, b) => a.createdAt - b.createdAt),
      );
    };
    req.onerror = () => reject(req.error ?? new Error('IndexedDB read failed'));
  });
}

async function idbPut(db: IDBDatabase, entry: OutboxEntry): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
    tx.objectStore(IDB_STORE_NAME).put(entry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
  });
}

async function idbDelete(db: IDBDatabase, id: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
    tx.objectStore(IDB_STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB delete failed'));
  });
}

async function idbClear(db: IDBDatabase): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
    tx.objectStore(IDB_STORE_NAME).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB clear failed'));
  });
}

/**
 * Central replay executor: dispatches a typed command descriptor through `api.ts`
 * with `Idempotency-Key` set to the descriptor `id`.
 */
async function executeDescriptor(entry: OutboxEntry): Promise<unknown> {
  const headers: Record<string, string> = {
    'Idempotency-Key': entry.id,
  };

  switch (entry.kind) {
    case 'card':
    case 'red_card':
    case 'note':
    case 'bulk_card':
    case 'timeout':
    case 'cooldown':
    case 'rating':
      return apiJson(entry.path, {
        method: 'POST',
        headers,
        body: JSON.stringify(entry.payload),
      });

    case 'card_note_edit': {
      const { note, tagId } = entry.payload as { note?: string | null; tagId?: string | null };
      return apiJson(entry.path, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          note: note ?? null,
          ...(tagId !== undefined ? { tagId } : {}),
        }),
      });
    }

    case 'card_revoke':
      return apiJson(entry.path, {
        method: 'POST',
        headers,
      });

    case 'timeout_resolve': {
      const { resolutionNote } = entry.payload as { resolutionNote?: string };
      return apiJson(entry.path, {
        method: 'POST',
        headers,
        body: JSON.stringify({ resolutionNote }),
      });
    }

    case 'timeout_delete':
      return apiJson(entry.path, {
        method: 'DELETE',
        headers,
      });
  }
}

export class OfflineOutboxService {
  private entries: OutboxEntry[] = [];
  private activeUserId: string | null = null;
  private flushing = false;
  private listeners = new Set<() => void>();
  private sequence = 0;
  private storageMode: OutboxStorageMode = 'memory';
  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private persistenceQueue: Promise<void> = Promise.resolve();
  private pendingDiscard: {
    entry: OutboxEntry;
    originalIndex: number;
    timer: ReturnType<typeof setTimeout> | null;
  } | null = null;
  private snapshot: OutboxSnapshot = {
    entries: [],
    pendingCount: 0,
    failedCount: 0,
    totalCount: 0,
    isFlushing: false,
    storageMode: 'memory',
  };

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener(SESSION_EXPIRED_EVENT, this.handleSessionExpired);
      window.addEventListener('pagehide', this.handlePageHide);
    }
  }

  private handleSessionExpired = () => {
    this.clear();
  };

  private handlePageHide = () => {
    this.commitPendingDiscard();
  };

  dispose(): void {
    this.commitPendingDiscard();
    if (typeof window !== 'undefined') {
      window.removeEventListener(SESSION_EXPIRED_EVENT, this.handleSessionExpired);
      window.removeEventListener('pagehide', this.handlePageHide);
    }
  }

  private async getDb(): Promise<IDBDatabase | null> {
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = openOutboxDatabase()
      .then((db) => {
        this.storageMode = 'indexeddb';
        return db;
      })
      .catch(() => {
        this.storageMode = typeof localStorage !== 'undefined' ? 'localstorage' : 'memory';
        return null;
      });
    return this.dbPromise;
  }

  private enqueuePersistence(task: () => Promise<void>): void {
    this.persistenceQueue = this.persistenceQueue.then(task).catch(() => {});
  }

  /** Resolves once all queued IndexedDB / localStorage operations have settled. */
  async waitForPersistence(): Promise<void> {
    await this.persistenceQueue;
  }

  private persistPut(entry: OutboxEntry): void {
    const snapshotCopy = [...this.entries];
    this.enqueuePersistence(async () => {
      const db = await this.getDb();
      if (db) {
        try {
          await idbPut(db, entry);
          return;
        } catch {
          this.storageMode = typeof localStorage !== 'undefined' ? 'localstorage' : 'memory';
        }
      }
      writeLocalStorageEntries(snapshotCopy);
    });
  }

  private persistDelete(id: string): void {
    const snapshotCopy = [...this.entries];
    this.enqueuePersistence(async () => {
      const db = await this.getDb();
      if (db) {
        try {
          await idbDelete(db, id);
          return;
        } catch {
          this.storageMode = typeof localStorage !== 'undefined' ? 'localstorage' : 'memory';
        }
      }
      writeLocalStorageEntries(snapshotCopy);
    });
  }

  private persistClearAll(): void {
    clearLocalStorageEntries();
    this.enqueuePersistence(async () => {
      clearLocalStorageEntries();
      const db = await this.getDb();
      if (db) {
        try {
          await idbClear(db);
        } catch {
          // Best-effort clear on degraded IndexedDB.
        }
      }
    });
  }

  private emit() {
    const pendingCount = this.entries.filter(
      (entry) => entry.status === 'pending' || entry.status === 'sending',
    ).length;
    const failedCount = this.entries.filter((entry) => entry.status === 'failed').length;
    this.snapshot = {
      entries: [...this.entries],
      pendingCount,
      failedCount,
      totalCount: this.entries.length,
      isFlushing: this.flushing,
      storageMode: this.storageMode,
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
    return this.snapshot.pendingCount;
  }

  getFailedCount(): number {
    return this.snapshot.failedCount;
  }

  getTotalCount(): number {
    return this.snapshot.totalCount;
  }

  isFlushing(): boolean {
    return this.flushing;
  }

  getActiveUserId(): string | null {
    return this.activeUserId;
  }

  /**
   * Activates durable storage for `userId`: loads persisted entries belonging to
   * `userId` and purges any entries belonging to other users (shared-device isolation).
   * Passing `null` clears all persisted and in-memory entries.
   */
  async activateUser(userId: string | null): Promise<void> {
    this.commitPendingDiscard();
    if (!userId) {
      this.activeUserId = null;
      this.clear();
      await this.waitForPersistence();
      return;
    }

    const switchingUsers = this.activeUserId !== null && this.activeUserId !== userId;
    this.activeUserId = userId;
    if (switchingUsers) {
      this.entries = [];
      this.emit();
    }

    const db = await this.getDb();
    let persisted: OutboxEntry[] = [];
    if (db) {
      try {
        persisted = await idbGetAll(db);
        // Also merge any fallback localStorage records if present (e.g. mode switch).
        const lsEntries = readLocalStorageEntries();
        if (lsEntries.length > 0) {
          const seen = new Set(persisted.map((e) => e.id));
          for (const item of lsEntries) {
            if (!seen.has(item.id)) persisted.push(item);
          }
          clearLocalStorageEntries();
        }
      } catch {
        this.storageMode = typeof localStorage !== 'undefined' ? 'localstorage' : 'memory';
        persisted = readLocalStorageEntries();
      }
    } else {
      persisted = readLocalStorageEntries();
    }

    // If the user switched or logged out while we were awaiting storage, abort hydration.
    if (this.activeUserId !== userId) return;

    const ownEntries: OutboxEntry[] = [];
    const foreignIds: string[] = [];
    for (const entry of persisted) {
      if (entry.userId === userId) {
        ownEntries.push(entry);
      } else {
        foreignIds.push(entry.id);
      }
    }

    // Purge any stale entries from another teacher on this shared device.
    if (foreignIds.length > 0) {
      if (db) {
        for (const id of foreignIds) {
          await idbDelete(db, id).catch(() => {});
        }
      } else {
        writeLocalStorageEntries(ownEntries);
      }
    }

    // Merge with any entries enqueued synchronously while hydration was in flight.
    const byId = new Map<string, OutboxEntry>();
    for (const entry of ownEntries) byId.set(entry.id, entry);
    for (const entry of this.entries) {
      if (entry.userId === userId) byId.set(entry.id, entry);
    }

    this.entries = Array.from(byId.values()).sort((a, b) => a.createdAt - b.createdAt);
    this.emit();
  }

  enqueue(input: OutboxMutationInput): OutboxEntry {
    if (isDisallowedPath(input.path)) {
      throw new Error('Diese Aktion darf nicht in die Offline-Warteschlange aufgenommen werden.');
    }

    const userId = input.userId ?? this.activeUserId ?? 'anonymous';
    const entry: OutboxEntry = {
      id: generateIdempotencyId(++this.sequence),
      userId,
      kind: input.kind,
      label: input.label,
      ...(input.pupilName ? { pupilName: input.pupilName } : {}),
      ...(input.className ? { className: input.className } : {}),
      ...(input.detail ? { detail: input.detail } : {}),
      ...(typeof input.classId === 'number' ? { classId: input.classId } : {}),
      ...(Array.isArray(input.affectedClassIds) && input.affectedClassIds.length > 0
        ? { affectedClassIds: input.affectedClassIds }
        : {}),
      path: input.path,
      payload: input.payload,
      createdAt: Date.now(),
      retryCount: 0,
      status: 'pending',
    };

    this.entries.push(entry);
    this.emit();
    this.persistPut(entry);
    return entry;
  }

  remove(id: string): boolean {
    if (this.pendingDiscard?.entry.id === id) {
      this.commitPendingDiscard();
      return true;
    }
    const idx = this.entries.findIndex((e) => e.id === id);
    if (idx === -1) return false;
    this.entries.splice(idx, 1);
    this.emit();
    this.persistDelete(id);
    return true;
  }

  /**
   * Soft-deletes a single entry from the active queue immediately (hiding it from UI
   * and pausing auto-flush for it) and commits permanent removal from local storage
   * after `undoWindowMs` unless restored via `undoDiscard()`.
   */
  softRemove(
    id: string,
    undoWindowMs = OUTBOX_UNDO_WINDOW_MS,
    onCommit?: (entry: OutboxEntry) => void,
  ): OutboxEntry | null {
    if (this.pendingDiscard) {
      this.commitPendingDiscard();
    }
    const idx = this.entries.findIndex((e) => e.id === id);
    if (idx === -1) return null;
    const target = this.entries[idx];
    if (!target || target.status === 'sending') return null;

    this.entries.splice(idx, 1);
    const entryCopy: OutboxEntry = { ...target };
    const timer = setTimeout(() => {
      if (this.pendingDiscard?.entry.id === entryCopy.id) {
        this.commitPendingDiscard();
        onCommit?.(entryCopy);
      }
    }, Math.max(0, undoWindowMs));

    this.pendingDiscard = {
      entry: entryCopy,
      originalIndex: idx,
      timer,
    };
    this.emit();
    return { ...entryCopy };
  }

  /** Restores the currently soft-deleted entry to its chronological position and persists it. */
  undoDiscard(id?: string): OutboxEntry | null {
    const pending = this.pendingDiscard;
    if (!pending) return null;
    if (id !== undefined && pending.entry.id !== id) return null;

    if (pending.timer !== null) {
      clearTimeout(pending.timer);
    }
    this.pendingDiscard = null;

    if (this.activeUserId !== null && pending.entry.userId !== this.activeUserId) {
      return null;
    }

    const entry = pending.entry;
    if (!this.entries.some((e) => e.id === entry.id)) {
      const firstSameOrAfter = this.entries.findIndex((e) => e.createdAt >= entry.createdAt);
      const firstStrictlyAfter = this.entries.findIndex((e) => e.createdAt > entry.createdAt);
      const minIdx = firstSameOrAfter === -1 ? this.entries.length : firstSameOrAfter;
      const maxIdx = firstStrictlyAfter === -1 ? this.entries.length : firstStrictlyAfter;
      const insertAt = Math.min(Math.max(pending.originalIndex, minIdx), maxIdx);
      this.entries.splice(insertAt, 0, entry);
    }

    this.emit();
    this.persistPut(entry);
    return { ...entry };
  }

  /** Permanently commits any pending soft-deleted entry to local storage. */
  commitPendingDiscard(): OutboxEntry | null {
    const pending = this.pendingDiscard;
    if (!pending) return null;
    if (pending.timer !== null) {
      clearTimeout(pending.timer);
    }
    this.pendingDiscard = null;
    this.persistDelete(pending.entry.id);
    return { ...pending.entry };
  }

  getPendingDiscard(): OutboxEntry | null {
    return this.pendingDiscard ? { ...this.pendingDiscard.entry } : null;
  }

  clearFailed(): number {
    this.commitPendingDiscard();
    const failedIds = this.entries.filter((e) => e.status === 'failed').map((e) => e.id);
    if (failedIds.length === 0) return 0;
    const failedSet = new Set(failedIds);
    this.entries = this.entries.filter((e) => !failedSet.has(e.id));
    this.emit();
    for (const id of failedIds) {
      this.persistDelete(id);
    }
    return failedIds.length;
  }

  clear(): void {
    if (this.pendingDiscard?.timer != null) {
      clearTimeout(this.pendingDiscard.timer);
    }
    this.pendingDiscard = null;
    this.entries = [];
    this.emit();
    this.persistClearAll();
  }

  private dropLockedClassRatings(classId: number, lockedClassIds: Set<number>): void {
    lockedClassIds.add(classId);
    const removedIds: string[] = [];
    this.entries = this.entries.filter((item) => {
      if (item.kind === 'rating' && item.classId === classId) {
        removedIds.push(item.id);
        return false;
      }
      return true;
    });
    this.emit();
    for (const id of removedIds) {
      this.persistDelete(id);
    }
  }

  private emitReplayedEvent(entry: OutboxEntry, result: unknown): void {
    if (typeof window === 'undefined') return;
    const detail: OutboxReplayedEventDetail = {
      entry,
      result,
      affectedClassIds: getAffectedClassIds(entry),
    };
    window.dispatchEvent(
      new CustomEvent<OutboxReplayedEventDetail>(OUTBOX_REPLAYED_EVENT, { detail }),
    );
  }

  /** Resets a single failed entry back to pending and attempts to send it. */
  async retry(id: string, options: OutboxFlushOptions = {}): Promise<OutboxFlushResult> {
    const entry = this.entries.find((e) => e.id === id);
    if (!entry) {
      return {
        sentCount: 0,
        remainingCount: this.entries.length,
        lockedClassIds: [],
        failed: [],
      };
    }
    entry.status = 'pending';
    entry.lastError = undefined;
    this.emit();
    this.persistPut(entry);
    return this.flush(options);
  }

  /** Resets all failed entries back to pending and flushes the queue. */
  async retryAllFailed(options: OutboxFlushOptions = {}): Promise<OutboxFlushResult> {
    let changed = false;
    for (const entry of this.entries) {
      if (entry.status === 'failed') {
        entry.status = 'pending';
        entry.lastError = undefined;
        this.persistPut(entry);
        changed = true;
      }
    }
    if (changed) this.emit();
    return this.flush(options);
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

    const hasPending = this.entries.some((e) => e.status === 'pending');
    if (!hasPending || isBrowserOffline()) {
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
      while (true) {
        if (isBrowserOffline()) {
          break;
        }

        const current = this.entries.find((e) => e.status === 'pending');
        if (!current) {
          break;
        }

        // Guardrail: never replay rating mutations for a class locked by conference.
        if (
          current.kind === 'rating' &&
          typeof current.classId === 'number' &&
          (lockedClassIds.has(current.classId) || options.isClassLocked?.(current.classId))
        ) {
          this.dropLockedClassRatings(current.classId, lockedClassIds);
          continue;
        }

        current.status = 'sending';
        this.emit();

        try {
          const result = await executeDescriptor(current);
          // Verify the entry was not cleared mid-flight (e.g. session expiry or user switch).
          const idx = this.entries.findIndex((e) => e.id === current.id);
          if (idx === -1) {
            break;
          }
          this.entries.splice(idx, 1);
          sentCount += 1;
          this.emit();
          this.persistDelete(current.id);
          this.emitReplayedEvent(current, result);
        } catch (error) {
          // If the queue was cleared while this request was in flight, stop immediately.
          const idx = this.entries.findIndex((e) => e.id === current.id);
          if (idx === -1) {
            break;
          }

          if (current.kind === 'rating' && isConferenceLockedError(error)) {
            if (typeof current.classId === 'number') {
              this.dropLockedClassRatings(current.classId, lockedClassIds);
            } else {
              this.entries.splice(idx, 1);
              this.emit();
              this.persistDelete(current.id);
            }
            continue;
          }

          if (isOfflineOrNetworkError(error)) {
            // Preserve FIFO order: revert to pending, stop flushing, and keep queued.
            current.status = 'pending';
            this.emit();
            this.persistPut(current);
            break;
          }

          // Permanent server/business error (e.g. 400, 403): move to visible failed state
          // instead of silently dropping, so the teacher can inspect, retry, or discard it.
          current.status = 'failed';
          current.retryCount += 1;
          current.lastError =
            error instanceof Error && error.message
              ? error.message
              : 'Eintrag konnte nicht gesendet werden.';
          failed.push({ entry: { ...current }, error });
          this.emit();
          this.persistPut(current);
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
