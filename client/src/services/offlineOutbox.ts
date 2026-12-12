import { useSyncExternalStore } from 'react';
import {
  isBrowserOffline,
  isConferenceLockedError,
  isOfflineOrNetworkError,
  SESSION_EXPIRED_EVENT,
} from './networkErrors';

export type OutboxMutationKind = 'card' | 'note' | 'rating' | 'timeout' | 'action';

export type OutboxCommand =
  | {
      type: 'issue_card';
      pupilId: number;
      classId: number;
      cardType: 'green' | 'yellow' | 'red';
      note?: string;
      tagId?: string | null;
    }
  | {
      type: 'issue_bulk_cards';
      items: Array<{ pupilId: number; classId: number }>;
      cardType: 'green' | 'yellow';
      note?: string;
    }
  | {
      type: 'inline_note';
      pupilId: number;
      classId: number;
      note: string;
    }
  | {
      type: 'update_card_note';
      cardId: string;
      note: string | null;
      tagId?: string | null;
    }
  | {
      type: 'send_timeout';
      pupilId: number;
      classId: number;
      taskAssignment: string;
      retroactive?: { date: string; period: number };
      tagId?: string | null;
    }
  | {
      type: 'send_cooldown';
      pupilId: number;
      classId: number;
      note?: string;
      tagId?: string | null;
    }
  | {
      type: 'resolve_timeout';
      timeoutId: string;
      resolutionNote?: string;
    }
  | {
      type: 'record_stage_action';
      pupilId: number;
      classId?: number;
      data: {
        stageLevel: number;
        stageTitle: string;
        notes?: string;
        status?: string;
        tagId?: string | null;
      };
    }
  | {
      type: 'update_rating';
      pupilId: number;
      classId: number;
      subjectCode: string;
      criterionId: string;
      itemKey: string;
      rating: string;
      expectedVersion: number;
    };

export interface OutboxMutationInput {
  kind: OutboxMutationKind;
  /** Short German label describing the queued write (e.g. "Grüne Karte für Lukas Berger"). */
  label: string;
  /** Required for rating mutations so conference-lock checks can gate replay. */
  classId?: number;
  /** Optional API path guard — auth & destructive restore endpoints are never queued. */
  path?: string;
  /** Serializable typed command persisted across page reloads. */
  command?: OutboxCommand;
  /** Optional in-memory executor (used by tests or custom non-persisted entries). */
  execute?: () => Promise<unknown>;
  /** Optional in-session hook invoked after a successful replay (e.g. refresh roster). */
  onSuccess?: (result: unknown) => Promise<void> | void;
}

export interface OutboxEntry extends OutboxMutationInput {
  id: string;
  createdAt: number;
}

export interface OutboxFailedEntry extends OutboxEntry {
  errorMessage: string;
  failedAt: number;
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
  failedEntries: readonly OutboxFailedEntry[];
  pendingCount: number;
  failedCount: number;
  totalCount: number;
  isFlushing: boolean;
}

interface PersistedOutboxEntry {
  id: string;
  kind: OutboxMutationKind;
  label: string;
  classId?: number;
  path?: string;
  createdAt: number;
  command: OutboxCommand;
}

interface PersistedOutboxFailedEntry extends PersistedOutboxEntry {
  errorMessage: string;
  failedAt: number;
}

interface PersistedOutboxPayload {
  version: 1;
  entries: PersistedOutboxEntry[];
  failedEntries: PersistedOutboxFailedEntry[];
}

const STORAGE_KEY_PREFIX = 'smile_offline_outbox_v1_';
const IDB_NAME = 'smile_offline_outbox_db';
const IDB_STORE = 'outbox';
const IDB_VERSION = 1;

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

function getStorageKey(userId: string | number): string {
  return `${STORAGE_KEY_PREFIX}${String(userId)}`;
}

function formatOutboxError(error: unknown, label: string): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    'message' in error &&
    typeof (error as { message?: unknown }).message === 'string' &&
    (error as { message: string }).message.trim()
  ) {
    return (error as { message: string }).message.trim();
  }
  return `${label} konnte nicht gesendet werden.`;
}

function toPersistedEntry(entry: OutboxEntry): PersistedOutboxEntry | null {
  if (!entry.command) return null;
  return {
    id: entry.id,
    kind: entry.kind,
    label: entry.label,
    ...(typeof entry.classId === 'number' ? { classId: entry.classId } : {}),
    ...(entry.path ? { path: entry.path } : {}),
    createdAt: entry.createdAt,
    command: entry.command,
  };
}

function toPersistedFailedEntry(entry: OutboxFailedEntry): PersistedOutboxFailedEntry | null {
  const base = toPersistedEntry(entry);
  if (!base) return null;
  return {
    ...base,
    errorMessage: entry.errorMessage,
    failedAt: entry.failedAt,
  };
}

function isValidPersistedEntry(raw: unknown): raw is PersistedOutboxEntry {
  if (typeof raw !== 'object' || raw === null) return false;
  const item = raw as Record<string, unknown>;
  return (
    typeof item.id === 'string' &&
    typeof item.kind === 'string' &&
    typeof item.label === 'string' &&
    typeof item.createdAt === 'number' &&
    typeof item.command === 'object' &&
    item.command !== null &&
    typeof (item.command as Record<string, unknown>).type === 'string' &&
    !isDisallowedPath(typeof item.path === 'string' ? item.path : undefined)
  );
}

function parsePersistedPayload(raw: unknown): {
  entries: OutboxEntry[];
  failedEntries: OutboxFailedEntry[];
} | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const data = raw as Partial<PersistedOutboxPayload>;
  if (data.version !== 1) return null;
  const entries: OutboxEntry[] = Array.isArray(data.entries)
    ? data.entries.filter(isValidPersistedEntry).map((item) => ({ ...item }))
    : [];
  const failedEntries: OutboxFailedEntry[] = Array.isArray(data.failedEntries)
    ? data.failedEntries
        .filter((item): item is PersistedOutboxFailedEntry => {
          if (!isValidPersistedEntry(item)) return false;
          const rec = item as unknown as Record<string, unknown>;
          return typeof rec.errorMessage === 'string' && typeof rec.failedAt === 'number';
        })
        .map((item) => ({ ...item }))
    : [];
  return { entries, failedEntries };
}

function openOutboxIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeIdbPayload(key: string, payload: PersistedOutboxPayload): Promise<void> {
  const db = await openOutboxIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(payload, key);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

async function readIdbPayload(key: string): Promise<unknown> {
  const db = await openOutboxIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => {
        db.close();
        resolve(req.result ?? null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function deleteIdbPayload(key: string): Promise<void> {
  const db = await openOutboxIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function executeOutboxCommand(command: OutboxCommand): Promise<unknown> {
  const api = await import('./api');
  switch (command.type) {
    case 'issue_card':
      return command.tagId !== undefined
        ? api.issueCard(command.pupilId, command.classId, command.cardType, command.note, command.tagId)
        : api.issueCard(command.pupilId, command.classId, command.cardType, command.note);
    case 'issue_bulk_cards':
      return api.issueBulkCards(command.items, command.cardType, command.note);
    case 'inline_note':
      return api.issueCard(command.pupilId, command.classId, 'green', command.note);
    case 'update_card_note':
      return command.tagId !== undefined
        ? api.updateCardNote(command.cardId, command.note, command.tagId)
        : api.updateCardNote(command.cardId, command.note);
    case 'send_timeout':
      return command.tagId !== undefined
        ? api.sendToTimeout(
            command.pupilId,
            command.classId,
            command.taskAssignment,
            command.retroactive,
            command.tagId,
          )
        : api.sendToTimeout(
            command.pupilId,
            command.classId,
            command.taskAssignment,
            command.retroactive,
          );
    case 'send_cooldown':
      return command.tagId !== undefined
        ? api.sendToCooldown(command.pupilId, command.classId, command.note, command.tagId)
        : api.sendToCooldown(command.pupilId, command.classId, command.note);
    case 'resolve_timeout':
      return api.resolveTimeout(command.timeoutId, command.resolutionNote);
    case 'record_stage_action':
      return api.savePupilBehaviorAction(command.pupilId, command.data);
    case 'update_rating':
      return api.batchUpdateItems(command.pupilId, command.classId, command.subjectCode, [
        {
          criterionId: command.criterionId,
          itemKey: command.itemKey,
          rating: command.rating,
          version: command.expectedVersion,
        },
      ]);
  }
}

class OfflineOutboxService {
  private entries: OutboxEntry[] = [];
  private failedEntries: OutboxFailedEntry[] = [];
  private flushing = false;
  private listeners = new Set<() => void>();
  private sequence = 0;
  private activeUserId: string | null = null;
  private snapshot: OutboxSnapshot = {
    entries: [],
    failedEntries: [],
    pendingCount: 0,
    failedCount: 0,
    totalCount: 0,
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
      failedEntries: [...this.failedEntries],
      pendingCount: this.entries.length,
      failedCount: this.failedEntries.length,
      totalCount: this.entries.length + this.failedEntries.length,
      isFlushing: this.flushing,
    };
    for (const listener of this.listeners) {
      listener();
    }
  }

  private persist(): void {
    if (this.activeUserId === null) return;
    const key = getStorageKey(this.activeUserId);
    const persistedEntries = this.entries
      .map(toPersistedEntry)
      .filter((item): item is PersistedOutboxEntry => item !== null);
    const persistedFailed = this.failedEntries
      .map(toPersistedFailedEntry)
      .filter((item): item is PersistedOutboxFailedEntry => item !== null);

    if (persistedEntries.length === 0 && persistedFailed.length === 0) {
      this.removePersistedKey(key);
      return;
    }

    const payload: PersistedOutboxPayload = {
      version: 1,
      entries: persistedEntries,
      failedEntries: persistedFailed,
    };

    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(key, JSON.stringify(payload));
        void deleteIdbPayload(key);
        return;
      }
    } catch {
      // localStorage quota exceeded or disabled — fall back to IndexedDB.
    }

    void writeIdbPayload(key, payload);
  }

  private removePersistedKey(key: string): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(key);
      }
    } catch {
      // Ignore storage removal errors in restricted environments.
    }
    void deleteIdbPayload(key);
  }

  private hydrateFromLocalStorage(userId: string): boolean {
    if (typeof localStorage === 'undefined') return false;
    try {
      const raw = localStorage.getItem(getStorageKey(userId));
      if (!raw) return false;
      const parsed = parsePersistedPayload(JSON.parse(raw));
      if (!parsed) {
        this.removePersistedKey(getStorageKey(userId));
        return false;
      }
      this.entries = parsed.entries;
      this.failedEntries = parsed.failedEntries;
      return true;
    } catch {
      return false;
    }
  }

  private async hydrateFromIdb(userId: string): Promise<void> {
    const raw = await readIdbPayload(getStorageKey(userId));
    if (this.activeUserId !== userId) return;
    const parsed = parsePersistedPayload(raw);
    if (!parsed) return;
    if (parsed.entries.length === 0 && parsed.failedEntries.length === 0) return;

    const existingIds = new Set([
      ...this.entries.map((e) => e.id),
      ...this.failedEntries.map((e) => e.id),
    ]);
    let changed = false;
    for (const entry of parsed.entries) {
      if (!existingIds.has(entry.id)) {
        this.entries.push(entry);
        existingIds.add(entry.id);
        changed = true;
      }
    }
    for (const entry of parsed.failedEntries) {
      if (!existingIds.has(entry.id)) {
        this.failedEntries.push(entry);
        existingIds.add(entry.id);
        changed = true;
      }
    }
    if (changed) {
      this.entries.sort((a, b) => a.createdAt - b.createdAt);
      this.failedEntries.sort((a, b) => a.createdAt - b.createdAt);
      this.emit();
    }
  }

  /**
   * Bind the outbox to an authenticated user ID.
   * - On logout (`null`) or user switch (`A -> B`), immediately clears previous
   *   user's persisted and in-memory entries to protect shared devices.
   * - On boot/reload for the same user, hydrates persisted pending and failed entries.
   */
  setActiveUser(userId: string | number | null): void {
    const normalizedId = userId === null ? null : String(userId);
    if (this.activeUserId === normalizedId) return;

    const previousUserId = this.activeUserId;
    if (previousUserId !== null) {
      this.removePersistedKey(getStorageKey(previousUserId));
    }

    this.activeUserId = normalizedId;
    this.entries = [];
    this.failedEntries = [];
    this.flushing = false;

    if (normalizedId !== null) {
      const hydrated = this.hydrateFromLocalStorage(normalizedId);
      if (!hydrated) {
        void this.hydrateFromIdb(normalizedId);
      }
    }

    this.emit();
  }

  getActiveUserId(): string | null {
    return this.activeUserId;
  }

  clearPersistedForUser(userId: string | number): void {
    this.removePersistedKey(getStorageKey(userId));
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

  getFailedEntries(): readonly OutboxFailedEntry[] {
    return this.snapshot.failedEntries;
  }

  getPendingCount(): number {
    return this.entries.length;
  }

  getFailedCount(): number {
    return this.failedEntries.length;
  }

  isFlushing(): boolean {
    return this.flushing;
  }

  private async runEntry(entry: OutboxEntry): Promise<unknown> {
    if (entry.execute) {
      return entry.execute();
    }
    if (entry.command) {
      return executeOutboxCommand(entry.command);
    }
    throw new Error(`${entry.label} hat keinen ausführbaren Befehl.`);
  }

  enqueue(input: OutboxMutationInput): OutboxEntry {
    if (isDisallowedPath(input.path)) {
      throw new Error('Diese Aktion darf nicht in die Offline-Warteschlange aufgenommen werden.');
    }
    if (!input.command && !input.execute) {
      throw new Error('Warteschlangen-Eintrag benötigt einen Befehl oder eine Ausführungsfunktion.');
    }

    const entry: OutboxEntry = {
      ...input,
      id: `outbox-${Date.now().toString(36)}-${(++this.sequence).toString(36)}`,
      createdAt: Date.now(),
    };
    this.entries.push(entry);
    this.persist();
    this.emit();
    return entry;
  }

  remove(id: string): boolean {
    const pendingIdx = this.entries.findIndex((e) => e.id === id);
    if (pendingIdx !== -1) {
      this.entries.splice(pendingIdx, 1);
      this.persist();
      this.emit();
      return true;
    }
    const failedIdx = this.failedEntries.findIndex((e) => e.id === id);
    if (failedIdx !== -1) {
      this.failedEntries.splice(failedIdx, 1);
      this.persist();
      this.emit();
      return true;
    }
    return false;
  }

  dismissFailed(id: string): boolean {
    const idx = this.failedEntries.findIndex((e) => e.id === id);
    if (idx === -1) return false;
    this.failedEntries.splice(idx, 1);
    this.persist();
    this.emit();
    return true;
  }

  clearFailed(): void {
    if (this.failedEntries.length === 0) return;
    this.failedEntries = [];
    this.persist();
    this.emit();
  }

  clear(options: { clearStorage?: boolean } = {}): void {
    const { clearStorage = true } = options;
    if (clearStorage && this.activeUserId !== null) {
      this.removePersistedKey(getStorageKey(this.activeUserId));
    }
    if (this.entries.length === 0 && this.failedEntries.length === 0 && !this.flushing) return;
    this.entries = [];
    this.failedEntries = [];
    this.flushing = false;
    this.emit();
  }

  private dropLockedClassRatings(classId: number, lockedClassIds: Set<number>): void {
    lockedClassIds.add(classId);
    this.entries = this.entries.filter(
      (item) => !(item.kind === 'rating' && item.classId === classId),
    );
    this.failedEntries = this.failedEntries.filter(
      (item) => !(item.kind === 'rating' && item.classId === classId),
    );
    this.persist();
    this.emit();
  }

  async retryEntry(id: string, options: OutboxFlushOptions = {}): Promise<OutboxFlushResult> {
    const idx = this.failedEntries.findIndex((e) => e.id === id);
    if (idx === -1) {
      return {
        sentCount: 0,
        remainingCount: this.entries.length,
        lockedClassIds: [],
        failed: [],
      };
    }

    const failedItem = this.failedEntries[idx]!;
    const { errorMessage: _errMsg, failedAt: _failedAt, ...baseEntry } = failedItem;

    if (
      baseEntry.kind === 'rating' &&
      typeof baseEntry.classId === 'number' &&
      options.isClassLocked?.(baseEntry.classId)
    ) {
      const lockedClassIds = new Set<number>();
      this.dropLockedClassRatings(baseEntry.classId, lockedClassIds);
      return {
        sentCount: 0,
        remainingCount: this.entries.length,
        lockedClassIds: Array.from(lockedClassIds),
        failed: [],
      };
    }

    if (isBrowserOffline()) {
      this.failedEntries.splice(idx, 1);
      this.entries.push(baseEntry);
      this.entries.sort((a, b) => a.createdAt - b.createdAt);
      this.persist();
      this.emit();
      return {
        sentCount: 0,
        remainingCount: this.entries.length,
        lockedClassIds: [],
        failed: [],
      };
    }

    if (this.flushing) {
      return {
        sentCount: 0,
        remainingCount: this.entries.length,
        lockedClassIds: [],
        failed: [],
      };
    }

    this.flushing = true;
    this.emit();

    const lockedClassIds = new Set<number>();
    const failed: Array<{ entry: OutboxEntry; error: unknown }> = [];
    let sentCount = 0;

    try {
      const result = await this.runEntry(baseEntry);
      const currentIdx = this.failedEntries.findIndex((e) => e.id === id);
      if (currentIdx !== -1) {
        this.failedEntries.splice(currentIdx, 1);
        sentCount = 1;
        this.persist();
        this.emit();
        if (baseEntry.onSuccess) {
          try {
            await baseEntry.onSuccess(result);
          } catch {
            // Post-send refresh failures must not re-queue an already persisted write.
          }
        }
      }
    } catch (error) {
      const currentIdx = this.failedEntries.findIndex((e) => e.id === id);
      if (currentIdx !== -1) {
        if (baseEntry.kind === 'rating' && isConferenceLockedError(error)) {
          if (typeof baseEntry.classId === 'number') {
            this.dropLockedClassRatings(baseEntry.classId, lockedClassIds);
          } else {
            this.failedEntries.splice(currentIdx, 1);
            this.persist();
            this.emit();
          }
        } else if (isOfflineOrNetworkError(error)) {
          this.failedEntries.splice(currentIdx, 1);
          this.entries.push(baseEntry);
          this.entries.sort((a, b) => a.createdAt - b.createdAt);
          this.persist();
          this.emit();
        } else {
          this.failedEntries[currentIdx] = {
            ...baseEntry,
            errorMessage: formatOutboxError(error, baseEntry.label),
            failedAt: Date.now(),
          };
          failed.push({ entry: baseEntry, error });
          this.persist();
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

  async retryAll(options: OutboxFlushOptions = {}): Promise<OutboxFlushResult> {
    if (this.failedEntries.length > 0) {
      const requeued: OutboxEntry[] = this.failedEntries.map(
        ({ errorMessage: _errMsg, failedAt: _failedAt, ...entry }) => entry,
      );
      this.failedEntries = [];
      this.entries = [...this.entries, ...requeued].sort((a, b) => a.createdAt - b.createdAt);
      this.persist();
      this.emit();
    }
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
          const result = await this.runEntry(current);
          // Verify the entry was not cleared mid-flight (e.g. session expiry or user switch).
          if (this.entries[0]?.id !== current.id) {
            break;
          }
          this.entries.shift();
          sentCount += 1;
          this.persist();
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
              this.persist();
              this.emit();
            }
            continue;
          }

          if (isOfflineOrNetworkError(error)) {
            // Preserve FIFO order: stop flushing and keep this item at the head.
            break;
          }

          // Non-network server/business error: move to failedEntries for explicit teacher review.
          this.entries.shift();
          this.failedEntries.push({
            ...current,
            errorMessage: formatOutboxError(error, current.label),
            failedAt: Date.now(),
          });
          failed.push({ entry: current, error });
          this.persist();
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
