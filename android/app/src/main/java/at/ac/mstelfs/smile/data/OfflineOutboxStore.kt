package at.ac.mstelfs.smile.data

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.util.UUID

@Serializable
enum class OutboxEntryStatus {
    @SerialName("pending") Pending,
    @SerialName("sending") Sending,
    @SerialName("failed") Failed,
}

@Serializable
enum class OutboxMutationKind {
    @SerialName("card") Card,
    @SerialName("red_card") RedCard,
    @SerialName("bulk_card") BulkCard,
    @SerialName("note") Note,
    @SerialName("card_note_edit") CardNoteEdit,
    @SerialName("card_revoke") CardRevoke,
    @SerialName("bulk_card_revoke") BulkCardRevoke,
    @SerialName("timeout") Timeout,
    @SerialName("cooldown") Cooldown,
    @SerialName("timeout_resolve") TimeoutResolve,
    @SerialName("timeout_delete") TimeoutDelete,
    @SerialName("timeout_check_in") TimeoutCheckIn,
    @SerialName("timeout_no_show") TimeoutNoShow,
    @SerialName("rating") Rating,
}

@Serializable
sealed class OutboxPayload {
    @Serializable
    @SerialName("issueCard")
    data class IssueCard(
        val pupilId: Int,
        val classId: Int,
        val cardType: String,
        val note: String? = null,
        val tagId: String? = null,
        val retroactiveDate: String? = null,
        val retroactivePeriod: Int? = null,
    ) : OutboxPayload()

    @Serializable
    @SerialName("issueBulkCards")
    data class IssueBulkCards(
        val items: List<BulkCardTarget>,
        val cardType: String,
        val note: String? = null,
        val tagId: String? = null,
        val retroactiveDate: String? = null,
        val retroactivePeriod: Int? = null,
    ) : OutboxPayload()

    @Serializable
    @SerialName("updateCardNote")
    data class UpdateCardNote(
        val cardId: String,
        val note: String? = null,
        val tagId: String? = null,
        val includeTagId: Boolean = false,
    ) : OutboxPayload()

    @Serializable
    @SerialName("revokeCard")
    data class RevokeCard(
        val cardId: String,
    ) : OutboxPayload()

    @Serializable
    @SerialName("revokeBulkCards")
    data class RevokeBulkCards(
        val cardIds: List<String>,
    ) : OutboxPayload()

    @Serializable
    @SerialName("sendToTimeout")
    data class SendToTimeout(
        val pupilId: Int,
        val classId: Int,
        val taskAssignment: String,
        val tagId: String? = null,
        val retroactiveDate: String? = null,
        val retroactivePeriod: Int? = null,
    ) : OutboxPayload()

    @Serializable
    @SerialName("sendToCooldown")
    data class SendToCooldown(
        val pupilId: Int,
        val classId: Int,
        val note: String? = null,
        val tagId: String? = null,
    ) : OutboxPayload()

    @Serializable
    @SerialName("resolveTimeout")
    data class ResolveTimeout(
        val id: String,
        val resolutionNote: String? = null,
    ) : OutboxPayload()

    @Serializable
    @SerialName("deleteTimeout")
    data class DeleteTimeout(
        val id: String,
    ) : OutboxPayload()

    @Serializable
    @SerialName("checkInTimeout")
    data class CheckInTimeout(
        val id: String,
    ) : OutboxPayload()

    @Serializable
    @SerialName("markTimeoutNoShow")
    data class MarkTimeoutNoShow(
        val id: String,
        val resolutionNote: String? = null,
    ) : OutboxPayload()

    @Serializable
    @SerialName("saveProposedRank")
    data class SaveProposedRank(
        val pupilId: Int,
        val classId: Int,
        val subjectCode: String,
        val rank: String,
    ) : OutboxPayload()

    @Serializable
    @SerialName("submitEvaluation")
    data class SubmitEvaluation(
        val pupilId: Int,
        val classId: Int,
        val subjectCode: String,
        val rank: String,
    ) : OutboxPayload()

    @Serializable
    @SerialName("reopenEvaluation")
    data class ReopenEvaluation(
        val pupilId: Int,
        val classId: Int,
        val subjectCode: String,
    ) : OutboxPayload()
}

@Serializable
data class OutboxEntry(
    val id: String,
    val kind: OutboxMutationKind,
    val label: String = "",
    val pupilName: String? = null,
    val className: String? = null,
    val detail: String? = null,
    val classId: Int? = null,
    val path: String,
    val createdAt: Long,
    val payload: OutboxPayload,
    val status: OutboxEntryStatus = OutboxEntryStatus.Pending,
    val lastError: String? = null,
    val retryCount: Int = 0,
)

data class OutboxSnapshot(
    val entries: List<OutboxEntry> = emptyList(),
    val pendingCount: Int = 0,
    val failedCount: Int = 0,
    val totalCount: Int = 0,
    val isFlushing: Boolean = false,
    val isOnline: Boolean = true,
    val lastFlushedAt: Long = 0L,
)

data class OutboxFlushResult(
    val sentCount: Int,
    val remainingCount: Int,
    val lockedClassIds: List<Int>,
    val failedEntries: List<Pair<OutboxEntry, Throwable>>,
)

interface OutboxPersistenceIO {
    fun read(file: File): String?
    fun write(file: File, encodedJson: String)

    companion object {
        val Default: OutboxPersistenceIO = object : OutboxPersistenceIO {
            override fun read(file: File): String? {
                if (!file.exists()) return null
                return file.readText()
            }

            override fun write(file: File, encodedJson: String) {
                file.parentFile?.mkdirs()
                val tmp = File(file.parentFile, "${file.name}.tmp")
                tmp.writeText(encodedJson)
                if (!tmp.renameTo(file)) {
                    file.writeText(encodedJson)
                    tmp.delete()
                }
            }
        }
    }
}

/**
 * Persistent FIFO offline outbox for `card`, `note`, and `rating` mutations.
 * Mirrors `client/src/services/offlineOutbox.ts`:
 * - Rejects auth (`/auth/login`, `/auth/logout`, `/auth/password`) and restore (`/backup/restore`) paths.
 * - Persists queued mutations to disk on a serial background I/O worker so they survive app restarts.
 * - Replays sequentially on connectivity restore via `ConnectivityManager`.
 * - Clears on session expiry (`401`), logout, or server switch.
 * - Drops queued `rating` mutations for classes locked by conference (`423` / `CLASS_CONFERENCE_LOCKED`).
 */
@OptIn(ExperimentalCoroutinesApi::class)
class OfflineOutboxStore(
    private val storageFile: File,
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO),
    private val onlineProvider: () -> Boolean = { true },
    flushCheckpointInterval: Int = DEFAULT_FLUSH_CHECKPOINT_INTERVAL,
    private val persistenceIO: OutboxPersistenceIO = OutboxPersistenceIO.Default,
    private val flushDispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val ioWriterDispatcher: CoroutineDispatcher = Dispatchers.IO.limitedParallelism(1),
) {
    companion object {
        const val DEFAULT_FILE_NAME = "smile_offline_outbox.json"
        const val DEFAULT_FLUSH_CHECKPOINT_INTERVAL = 10

        private val DISALLOWED_PATH_PREFIXES = listOf(
            "/auth/login",
            "/auth/logout",
            "/auth/password",
            "/backup/restore",
        )

        fun isDisallowedPath(path: String?): Boolean {
            if (path.isNullOrBlank()) return false
            val normalized = path.trim().removePrefix("/api")
            return DISALLOWED_PATH_PREFIXES.any { prefix ->
                normalized == prefix || normalized.startsWith("$prefix/")
            }
        }

        fun isConferenceLockedError(error: Throwable): Boolean {
            return error is ApiException.ServerError &&
                (error.status == 423 || error.code == "CLASS_CONFERENCE_LOCKED")
        }

        fun isOfflineOrNetworkError(error: Throwable): Boolean {
            return error is ApiException.NetworkError
        }

        fun create(context: Context): OfflineOutboxStore {
            val connectivityManager =
                context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            val store = OfflineOutboxStore(
                storageFile = File(context.filesDir, DEFAULT_FILE_NAME),
                onlineProvider = { checkNetworkConnected(connectivityManager) },
            )
            store.registerConnectivityCallback(connectivityManager)
            return store
        }

        private fun checkNetworkConnected(cm: ConnectivityManager?): Boolean {
            if (cm == null) return true
            val active = cm.activeNetwork ?: return false
            val caps = cm.getNetworkCapabilities(active) ?: return false
            return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        }
    }

    private data class PendingWrite(
        val generation: Long,
        val entries: List<OutboxEntry>,
    )

    private val checkpointInterval = flushCheckpointInterval.coerceAtLeast(1)

    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private val lock = Any()
    private val writerLock = Any()
    private val flushMutex = Mutex()
    private val entries = mutableListOf<OutboxEntry>()
    private var isFlushing = false
    private var isOnline = onlineProvider()
    private var lastFlushedAt = 0L

    // Hydration state (guarded by `lock`).
    private var isHydrated = false
    private var clearedBeforeHydration = false
    private var clearFailedBeforeHydration = false
    private val removedIdsBeforeHydration = mutableSetOf<String>()
    private var dirtyBeforeHydration = false
    private val hydrationDeferred = CompletableDeferred<Unit>()

    // Flush checkpoint state (guarded by `lock`).
    private var outcomesSinceLastCheckpoint = 0
    private var hasUncheckpointedFlushChanges = false

    // Serial background writer state (`pendingWrite` & `persistenceGeneration` guarded by `lock`;
    // `writerRunning` & `writerJob` guarded by `writerLock`; lock ordering is always `writerLock -> lock`).
    private var persistenceGeneration = 0L
    private var pendingWrite: PendingWrite? = null
    private var writerRunning = false
    private var writerJob: Job? = null
    private var lastPersistedGeneration = 0L

    @Volatile
    private var executor: (suspend (OutboxEntry) -> Unit)? = null

    private val _snapshot = MutableStateFlow(OutboxSnapshot(isOnline = isOnline))
    val snapshot: StateFlow<OutboxSnapshot> = _snapshot.asStateFlow()

    init {
        synchronized(lock) {
            emitLocked()
        }
        scope.launch(ioWriterDispatcher) {
            val loaded = readEntriesFromDisk()
            val shouldPersist = mergeHydratedEntries(loaded)
            if (shouldPersist) {
                enqueuePersistOutsideLock()
            }
            hydrationDeferred.complete(Unit)
        }
    }

    internal fun isLockHeldByCurrentThread(): Boolean = Thread.holdsLock(lock)

    suspend fun awaitHydration() {
        hydrationDeferred.await()
    }

    suspend fun awaitPendingPersistence() {
        awaitHydration()
        while (true) {
            val job = synchronized(writerLock) { writerJob }
            if (job == null) {
                val hasMore = synchronized(lock) { pendingWrite != null }
                if (!hasMore) break
                enqueuePersistOutsideLock()
            } else {
                job.join()
            }
        }
    }

    fun checkpointIfNeeded() {
        val shouldPersist = synchronized(lock) {
            if (!isHydrated || !hasUncheckpointedFlushChanges) {
                false
            } else {
                hasUncheckpointedFlushChanges = false
                outcomesSinceLastCheckpoint = 0
                captureSnapshotLocked()
                true
            }
        }
        if (shouldPersist) {
            enqueuePersistOutsideLock()
        }
    }

    fun setExecutor(fn: suspend (OutboxEntry) -> Unit) {
        executor = fn
    }

    private fun registerConnectivityCallback(cm: ConnectivityManager?) {
        if (cm == null) return
        try {
            cm.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    val shouldFlush: Boolean
                    synchronized(lock) {
                        val wasOffline = !isOnline
                        isOnline = true
                        emitLocked()
                        val pending = entries.any {
                            it.status == OutboxEntryStatus.Pending || it.status == OutboxEntryStatus.Sending
                        }
                        shouldFlush = wasOffline || !isHydrated || pending
                    }
                    if (shouldFlush) {
                        scope.launch { flush() }
                    }
                }

                override fun onLost(network: Network) {
                    synchronized(lock) {
                        isOnline = checkNetworkConnected(cm)
                        emitLocked()
                    }
                }
            })
        } catch (_: Exception) {
            // SecurityException or OEM quirk: fall back to manual flush / onlineProvider.
        }
    }

    fun getEntries(): List<OutboxEntry> = synchronized(lock) { entries.toList() }

    fun getPendingCount(): Int = synchronized(lock) {
        entries.count { it.status == OutboxEntryStatus.Pending || it.status == OutboxEntryStatus.Sending }
    }

    fun getFailedCount(): Int = synchronized(lock) {
        entries.count { it.status == OutboxEntryStatus.Failed }
    }

    fun getTotalCount(): Int = synchronized(lock) { entries.size }

    fun enqueue(
        kind: OutboxMutationKind,
        label: String,
        path: String,
        payload: OutboxPayload,
        classId: Int? = null,
        pupilName: String? = null,
        className: String? = null,
        detail: String? = null,
    ): OutboxEntry {
        if (isDisallowedPath(path)) {
            throw IllegalArgumentException(
                "Diese Aktion darf nicht in die Offline-Warteschlange aufgenommen werden."
            )
        }
        val entry = OutboxEntry(
            id = "outbox-${System.currentTimeMillis()}-${UUID.randomUUID().toString().take(8)}",
            kind = kind,
            label = label,
            pupilName = pupilName?.trim()?.takeIf { it.isNotEmpty() },
            className = className?.trim()?.takeIf { it.isNotEmpty() },
            detail = detail?.trim()?.takeIf { it.isNotEmpty() },
            classId = classId,
            path = path,
            createdAt = System.currentTimeMillis(),
            payload = payload,
            status = OutboxEntryStatus.Pending,
            lastError = null,
            retryCount = 0,
        )
        val shouldPersist = synchronized(lock) {
            entries.add(entry)
            emitLocked()
            if (!isHydrated) {
                dirtyBeforeHydration = true
                false
            } else {
                hasUncheckpointedFlushChanges = false
                outcomesSinceLastCheckpoint = 0
                captureSnapshotLocked()
                true
            }
        }
        if (shouldPersist) {
            enqueuePersistOutsideLock()
        }
        return entry
    }

    fun remove(id: String): Boolean {
        val (removed, shouldPersist) = synchronized(lock) {
            val didRemove = entries.removeAll { it.id == id }
            if (!isHydrated) {
                removedIdsBeforeHydration.add(id)
                if (didRemove) {
                    dirtyBeforeHydration = true
                    emitLocked()
                }
                didRemove to false
            } else if (didRemove) {
                hasUncheckpointedFlushChanges = false
                outcomesSinceLastCheckpoint = 0
                captureSnapshotLocked()
                emitLocked()
                true to true
            } else {
                false to false
            }
        }
        if (shouldPersist) {
            enqueuePersistOutsideLock()
        }
        return removed
    }

    fun clearFailed(): Int {
        val (removedCount, shouldPersist) = synchronized(lock) {
            val before = entries.size
            entries.removeAll { it.status == OutboxEntryStatus.Failed }
            val removed = before - entries.size
            if (!isHydrated) {
                clearFailedBeforeHydration = true
                if (removed > 0) {
                    dirtyBeforeHydration = true
                    emitLocked()
                }
                removed to false
            } else if (removed > 0) {
                hasUncheckpointedFlushChanges = false
                outcomesSinceLastCheckpoint = 0
                captureSnapshotLocked()
                emitLocked()
                removed to true
            } else {
                0 to false
            }
        }
        if (shouldPersist) {
            enqueuePersistOutsideLock()
        }
        return removedCount
    }

    fun clear() {
        val shouldPersist = synchronized(lock) {
            if (!isHydrated) {
                entries.clear()
                clearedBeforeHydration = true
                clearFailedBeforeHydration = false
                removedIdsBeforeHydration.clear()
                dirtyBeforeHydration = true
                emitLocked()
                false
            } else if (entries.isEmpty() && !isFlushing && !hasUncheckpointedFlushChanges) {
                false
            } else {
                entries.clear()
                hasUncheckpointedFlushChanges = false
                outcomesSinceLastCheckpoint = 0
                captureSnapshotLocked()
                emitLocked()
                true
            }
        }
        if (shouldPersist) {
            enqueuePersistOutsideLock()
        }
    }

    suspend fun retryEntry(
        id: String,
        isClassLocked: ((Int) -> Boolean)? = null,
        customExecutor: (suspend (OutboxEntry) -> Unit)? = null,
    ): OutboxFlushResult = withContext(flushDispatcher) {
        awaitHydration()
        val found = synchronized(lock) {
            val idx = entries.indexOfFirst { it.id == id }
            if (idx == -1) {
                false
            } else {
                entries[idx] = entries[idx].copy(
                    status = OutboxEntryStatus.Pending,
                    lastError = null,
                )
                hasUncheckpointedFlushChanges = false
                outcomesSinceLastCheckpoint = 0
                captureSnapshotLocked()
                emitLocked()
                true
            }
        }
        if (!found) {
            return@withContext OutboxFlushResult(0, getPendingCount(), emptyList(), emptyList())
        }
        enqueuePersistOutsideLock()
        flush(isClassLocked = isClassLocked, customExecutor = customExecutor)
    }

    suspend fun retryAll(
        isClassLocked: ((Int) -> Boolean)? = null,
        customExecutor: (suspend (OutboxEntry) -> Unit)? = null,
    ): OutboxFlushResult = withContext(flushDispatcher) {
        awaitHydration()
        val changed = synchronized(lock) {
            var didChange = false
            for (i in entries.indices) {
                if (entries[i].status == OutboxEntryStatus.Failed) {
                    entries[i] = entries[i].copy(
                        status = OutboxEntryStatus.Pending,
                        lastError = null,
                    )
                    didChange = true
                }
            }
            if (didChange) {
                hasUncheckpointedFlushChanges = false
                outcomesSinceLastCheckpoint = 0
                captureSnapshotLocked()
                emitLocked()
            }
            didChange
        }
        if (changed) {
            enqueuePersistOutsideLock()
        }
        flush(isClassLocked = isClassLocked, customExecutor = customExecutor)
    }

    suspend fun flush(
        isClassLocked: ((Int) -> Boolean)? = null,
        customExecutor: (suspend (OutboxEntry) -> Unit)? = null,
    ): OutboxFlushResult = withContext(flushDispatcher) {
        awaitHydration()
        val runEntry = customExecutor ?: executor
            ?: return@withContext OutboxFlushResult(0, getPendingCount(), emptyList(), emptyList())

        flushMutex.withLock {
            if (getPendingCount() == 0 || !onlineProvider()) {
                return@withLock OutboxFlushResult(0, getPendingCount(), emptyList(), emptyList())
            }

            synchronized(lock) {
                isFlushing = true
                outcomesSinceLastCheckpoint = 0
                hasUncheckpointedFlushChanges = false
                emitLocked()
            }

            var sentCount = 0
            val lockedClassIds = mutableSetOf<Int>()
            val failed = mutableListOf<Pair<OutboxEntry, Throwable>>()

            try {
                while (true) {
                    if (!onlineProvider()) break

                    val current = synchronized(lock) {
                        entries.firstOrNull { it.status == OutboxEntryStatus.Pending }
                    } ?: break

                    if (
                        current.kind == OutboxMutationKind.Rating &&
                        current.classId != null &&
                        (lockedClassIds.contains(current.classId) || isClassLocked?.invoke(current.classId) == true)
                    ) {
                        val shouldCheckpoint = dropLockedClassRatings(current.classId, lockedClassIds)
                        if (shouldCheckpoint) {
                            enqueuePersistOutsideLock()
                        }
                        continue
                    }

                    val markedSending = synchronized(lock) {
                        val idx = entries.indexOfFirst { it.id == current.id }
                        if (idx == -1) {
                            false
                        } else {
                            entries[idx] = entries[idx].copy(status = OutboxEntryStatus.Sending)
                            emitLocked()
                            true
                        }
                    }
                    if (!markedSending) break

                    try {
                        runEntry(current)
                        val (removed, shouldCheckpoint) = synchronized(lock) {
                            val idx = entries.indexOfFirst { it.id == current.id }
                            if (idx == -1) {
                                false to false
                            } else {
                                entries.removeAt(idx)
                                val checkpoint = recordFlushOutcomeLocked(1)
                                emitLocked()
                                true to checkpoint
                            }
                        }
                        if (shouldCheckpoint) {
                            enqueuePersistOutsideLock()
                        }
                        if (!removed) break
                        sentCount += 1
                    } catch (error: Throwable) {
                        val stillPresent = synchronized(lock) { entries.any { it.id == current.id } }
                        if (!stillPresent) break

                        if (error is ApiException.Unauthorized) {
                            // Session expired: clear entire queue to prevent cross-session leakage.
                            clear()
                            break
                        }

                        if (current.kind == OutboxMutationKind.Rating && isConferenceLockedError(error)) {
                            val shouldCheckpoint = if (current.classId != null) {
                                dropLockedClassRatings(current.classId, lockedClassIds)
                            } else {
                                synchronized(lock) {
                                    val idx = entries.indexOfFirst { it.id == current.id }
                                    if (idx != -1) {
                                        entries.removeAt(idx)
                                        val checkpoint = recordFlushOutcomeLocked(1)
                                        emitLocked()
                                        checkpoint
                                    } else {
                                        false
                                    }
                                }
                            }
                            if (shouldCheckpoint) {
                                enqueuePersistOutsideLock()
                            }
                            continue
                        }

                        if (isOfflineOrNetworkError(error)) {
                            // Preserve FIFO order: revert to pending, stop flushing, and persist immediately.
                            val shouldPersist = synchronized(lock) {
                                val idx = entries.indexOfFirst { it.id == current.id }
                                if (idx != -1) {
                                    entries[idx] = entries[idx].copy(status = OutboxEntryStatus.Pending)
                                    hasUncheckpointedFlushChanges = false
                                    outcomesSinceLastCheckpoint = 0
                                    captureSnapshotLocked()
                                    emitLocked()
                                    true
                                } else {
                                    false
                                }
                            }
                            if (shouldPersist) {
                                enqueuePersistOutsideLock()
                            }
                            break
                        }

                        // Permanent server/business error (e.g. 400, 403, 404, 409): mark visible
                        // failed state and continue flushing remaining pending entries.
                        val errorMessage = error.message?.takeIf { it.isNotBlank() }
                            ?: "Eintrag konnte nicht gesendet werden."
                        var failedSnapshot = current.copy(
                            status = OutboxEntryStatus.Failed,
                            retryCount = current.retryCount + 1,
                            lastError = errorMessage,
                        )
                        val shouldCheckpoint = synchronized(lock) {
                            val idx = entries.indexOfFirst { it.id == current.id }
                            if (idx != -1) {
                                failedSnapshot = entries[idx].copy(
                                    status = OutboxEntryStatus.Failed,
                                    retryCount = entries[idx].retryCount + 1,
                                    lastError = errorMessage,
                                )
                                entries[idx] = failedSnapshot
                                val checkpoint = recordFlushOutcomeLocked(1)
                                emitLocked()
                                checkpoint
                            } else {
                                false
                            }
                        }
                        if (shouldCheckpoint) {
                            enqueuePersistOutsideLock()
                        }
                        failed.add(failedSnapshot to error)
                    }
                }
            } finally {
                val shouldPersistFinal = synchronized(lock) {
                    isFlushing = false
                    if (sentCount > 0) {
                        lastFlushedAt = System.currentTimeMillis()
                    }
                    val needsFinalCheckpoint = hasUncheckpointedFlushChanges
                    if (needsFinalCheckpoint) {
                        hasUncheckpointedFlushChanges = false
                        outcomesSinceLastCheckpoint = 0
                        captureSnapshotLocked()
                    }
                    emitLocked()
                    needsFinalCheckpoint
                }
                if (shouldPersistFinal) {
                    enqueuePersistOutsideLock()
                }
            }

            OutboxFlushResult(
                sentCount = sentCount,
                remainingCount = getPendingCount(),
                lockedClassIds = lockedClassIds.toList(),
                failedEntries = failed,
            )
        }
    }

    private fun recordFlushOutcomeLocked(delta: Int): Boolean {
        hasUncheckpointedFlushChanges = true
        outcomesSinceLastCheckpoint += delta.coerceAtLeast(1)
        if (outcomesSinceLastCheckpoint >= checkpointInterval) {
            outcomesSinceLastCheckpoint = 0
            hasUncheckpointedFlushChanges = false
            captureSnapshotLocked()
            return true
        }
        return false
    }

    private fun dropLockedClassRatings(classId: Int, lockedClassIds: MutableSet<Int>): Boolean {
        lockedClassIds.add(classId)
        return synchronized(lock) {
            val before = entries.size
            entries.removeAll { it.kind == OutboxMutationKind.Rating && it.classId == classId }
            val removedCount = before - entries.size
            if (removedCount > 0) {
                val checkpoint = recordFlushOutcomeLocked(removedCount)
                emitLocked()
                checkpoint
            } else {
                false
            }
        }
    }

    private fun readEntriesFromDisk(): List<OutboxEntry> {
        return try {
            val raw = persistenceIO.read(storageFile) ?: return emptyList()
            if (raw.isBlank()) return emptyList()
            val decoded = json.decodeFromString<List<OutboxEntry>>(raw)
            decoded
                .filterNot { isDisallowedPath(it.path) }
                .map { entry ->
                    val normalizedStatus =
                        if (entry.status == OutboxEntryStatus.Failed) OutboxEntryStatus.Failed
                        else OutboxEntryStatus.Pending
                    entry.copy(status = normalizedStatus)
                }
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun mergeHydratedEntries(loaded: List<OutboxEntry>): Boolean {
        return synchronized(lock) {
            val bufferedBeforeHydration = entries.toList()
            val hydratedDiskEntries = if (clearedBeforeHydration) {
                emptyList()
            } else {
                loaded.filterNot { entry ->
                    removedIdsBeforeHydration.contains(entry.id) ||
                        (clearFailedBeforeHydration && entry.status == OutboxEntryStatus.Failed)
                }
            }
            val diskModifiedByPreHydration =
                (clearedBeforeHydration && loaded.isNotEmpty()) ||
                    hydratedDiskEntries.size != loaded.size

            entries.clear()
            entries.addAll(hydratedDiskEntries)
            if (bufferedBeforeHydration.isNotEmpty()) {
                val existingIds = hydratedDiskEntries.mapTo(mutableSetOf()) { it.id }
                for (buffered in bufferedBeforeHydration) {
                    if (existingIds.add(buffered.id)) {
                        entries.add(buffered)
                    }
                }
            }

            isHydrated = true
            val shouldPersist = dirtyBeforeHydration || diskModifiedByPreHydration
            clearedBeforeHydration = false
            clearFailedBeforeHydration = false
            removedIdsBeforeHydration.clear()
            dirtyBeforeHydration = false

            if (shouldPersist) {
                captureSnapshotLocked()
            }
            emitLocked()
            shouldPersist
        }
    }

    private fun captureSnapshotLocked() {
        persistenceGeneration += 1L
        pendingWrite = PendingWrite(
            generation = persistenceGeneration,
            entries = entries.toList(),
        )
    }

    private fun enqueuePersistOutsideLock() {
        val jobToStart: Job? = synchronized(writerLock) {
            if (writerRunning) {
                null
            } else {
                writerRunning = true
                val job = scope.launch(ioWriterDispatcher, start = CoroutineStart.LAZY) {
                    drainWriteLoop()
                }
                writerJob = job
                job
            }
        }
        jobToStart?.start()
    }

    private fun drainWriteLoop() {
        while (true) {
            val next = synchronized(lock) {
                val pending = pendingWrite
                pendingWrite = null
                pending
            }
            if (next == null) {
                val done = synchronized(writerLock) {
                    synchronized(lock) {
                        if (pendingWrite == null) {
                            writerRunning = false
                            writerJob = null
                            true
                        } else {
                            false
                        }
                    }
                }
                if (done) break
                continue
            }
            if (next.generation > lastPersistedGeneration) {
                persistSnapshotToDisk(next.entries)
                lastPersistedGeneration = next.generation
            }
        }
    }

    private fun persistSnapshotToDisk(snapshotEntries: List<OutboxEntry>) {
        try {
            val encoded = json.encodeToString(snapshotEntries)
            persistenceIO.write(storageFile, encoded)
        } catch (_: Exception) {
            // Best-effort persistence; in-memory queue still intact.
        }
    }

    private fun emitLocked() {
        val pendingCount = entries.count {
            it.status == OutboxEntryStatus.Pending || it.status == OutboxEntryStatus.Sending
        }
        val failedCount = entries.count { it.status == OutboxEntryStatus.Failed }
        _snapshot.value = OutboxSnapshot(
            entries = entries.toList(),
            pendingCount = pendingCount,
            failedCount = failedCount,
            totalCount = entries.size,
            isFlushing = isFlushing,
            isOnline = isOnline,
            lastFlushedAt = lastFlushedAt,
        )
    }
}
