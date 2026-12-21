package at.ac.mstelfs.smile.data

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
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
    val pendingDiscard: OutboxEntry? = null,
)

data class OutboxFlushResult(
    val sentCount: Int,
    val remainingCount: Int,
    val lockedClassIds: List<Int>,
    val failedEntries: List<Pair<OutboxEntry, Throwable>>,
)

/**
 * Persistent FIFO offline outbox for `card`, `note`, and `rating` mutations.
 * Mirrors `client/src/services/offlineOutbox.ts`:
 * - Rejects auth (`/auth/login`, `/auth/logout`, `/auth/password`) and restore (`/backup/restore`) paths.
 * - Persists queued mutations to disk so they survive app restarts.
 * - Replays sequentially on connectivity restore via `ConnectivityManager`.
 * - Clears on session expiry (`401`), logout, or server switch.
 * - Drops queued `rating` mutations for classes locked by conference (`423` / `CLASS_CONFERENCE_LOCKED`).
 */
class OfflineOutboxStore(
    private val storageFile: File,
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO),
    private val onlineProvider: () -> Boolean = { true },
) {
    companion object {
        const val DEFAULT_FILE_NAME = "smile_offline_outbox.json"
        const val DEFAULT_UNDO_WINDOW_MS = 7_000L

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

    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private val lock = Any()
    private val flushMutex = Mutex()
    private val entries = mutableListOf<OutboxEntry>()
    private var pendingDiscard: OutboxEntry? = null
    private var pendingDiscardIndex: Int = 0
    private var pendingDiscardJob: Job? = null
    private var isFlushing = false
    private var isOnline = onlineProvider()
    private var lastFlushedAt = 0L

    @Volatile
    private var executor: (suspend (OutboxEntry) -> Unit)? = null

    private val _snapshot = MutableStateFlow(OutboxSnapshot(isOnline = isOnline))
    val snapshot: StateFlow<OutboxSnapshot> = _snapshot.asStateFlow()

    init {
        loadFromDisk()
        emitLocked()
    }

    fun setExecutor(fn: suspend (OutboxEntry) -> Unit) {
        executor = fn
    }

    private fun registerConnectivityCallback(cm: ConnectivityManager?) {
        if (cm == null) return
        try {
            cm.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    val wasOffline: Boolean
                    synchronized(lock) {
                        wasOffline = !isOnline
                        isOnline = true
                        emitLocked()
                    }
                    if (wasOffline || getPendingCount() > 0) {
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
        synchronized(lock) {
            entries.add(entry)
            persistLocked()
            emitLocked()
        }
        return entry
    }

    fun remove(id: String): Boolean = synchronized(lock) {
        if (pendingDiscard?.id == id) {
            commitPendingDiscardLocked()
            return true
        }
        val removed = entries.removeAll { it.id == id }
        if (removed) {
            persistLocked()
            emitLocked()
        }
        removed
    }

    fun discardWithUndo(
        id: String,
        undoWindowMs: Long = DEFAULT_UNDO_WINDOW_MS,
    ): OutboxEntry? = synchronized(lock) {
        if (pendingDiscard != null) {
            commitPendingDiscardLocked()
        }
        val idx = entries.indexOfFirst { it.id == id }
        if (idx == -1) return null
        if (entries[idx].status == OutboxEntryStatus.Sending) return null

        val removed = entries.removeAt(idx)
        pendingDiscard = removed
        pendingDiscardIndex = idx
        val delayMs = undoWindowMs.coerceAtLeast(0L)
        pendingDiscardJob = scope.launch {
            delay(delayMs)
            commitPendingDiscard(expectedId = removed.id)
        }
        emitLocked()
        removed
    }

    fun undoPendingDiscard(expectedId: String? = null): OutboxEntry? = synchronized(lock) {
        val entry = pendingDiscard ?: return null
        if (expectedId != null && entry.id != expectedId) return null

        pendingDiscardJob?.cancel()
        pendingDiscardJob = null
        pendingDiscard = null
        val savedIndex = pendingDiscardIndex
        pendingDiscardIndex = 0

        if (entries.none { it.id == entry.id }) {
            val firstSameOrAfter = entries.indexOfFirst { it.createdAt >= entry.createdAt }
            val firstStrictlyAfter = entries.indexOfFirst { it.createdAt > entry.createdAt }
            val minIdx = if (firstSameOrAfter == -1) entries.size else firstSameOrAfter
            val maxIdx = if (firstStrictlyAfter == -1) entries.size else firstStrictlyAfter
            val insertIdx = savedIndex.coerceIn(minIdx, maxIdx)
            entries.add(insertIdx, entry)
        }
        persistLocked()
        emitLocked()
        entry
    }

    fun commitPendingDiscard(expectedId: String? = null): OutboxEntry? = synchronized(lock) {
        val current = pendingDiscard ?: return null
        if (expectedId != null && current.id != expectedId) return null
        commitPendingDiscardLocked()
    }

    private fun commitPendingDiscardLocked(): OutboxEntry? {
        val current = pendingDiscard ?: return null
        pendingDiscardJob?.cancel()
        pendingDiscardJob = null
        pendingDiscard = null
        pendingDiscardIndex = 0
        persistLocked()
        emitLocked()
        return current
    }

    fun clearFailed(): Int = synchronized(lock) {
        if (pendingDiscard != null) {
            commitPendingDiscardLocked()
        }
        val before = entries.size
        entries.removeAll { it.status == OutboxEntryStatus.Failed }
        val removedCount = before - entries.size
        if (removedCount > 0) {
            persistLocked()
            emitLocked()
        }
        removedCount
    }

    fun clear() {
        synchronized(lock) {
            pendingDiscardJob?.cancel()
            pendingDiscardJob = null
            pendingDiscard = null
            pendingDiscardIndex = 0
            if (entries.isEmpty() && !isFlushing) return
            entries.clear()
            persistLocked()
            emitLocked()
        }
    }

    suspend fun retryEntry(
        id: String,
        isClassLocked: ((Int) -> Boolean)? = null,
        customExecutor: (suspend (OutboxEntry) -> Unit)? = null,
    ): OutboxFlushResult {
        val found = synchronized(lock) {
            val idx = entries.indexOfFirst { it.id == id }
            if (idx == -1) {
                false
            } else {
                entries[idx] = entries[idx].copy(
                    status = OutboxEntryStatus.Pending,
                    lastError = null,
                )
                persistLocked()
                emitLocked()
                true
            }
        }
        if (!found) {
            return OutboxFlushResult(0, getPendingCount(), emptyList(), emptyList())
        }
        return flush(isClassLocked = isClassLocked, customExecutor = customExecutor)
    }

    suspend fun retryAll(
        isClassLocked: ((Int) -> Boolean)? = null,
        customExecutor: (suspend (OutboxEntry) -> Unit)? = null,
    ): OutboxFlushResult {
        synchronized(lock) {
            var changed = false
            for (i in entries.indices) {
                if (entries[i].status == OutboxEntryStatus.Failed) {
                    entries[i] = entries[i].copy(
                        status = OutboxEntryStatus.Pending,
                        lastError = null,
                    )
                    changed = true
                }
            }
            if (changed) {
                persistLocked()
                emitLocked()
            }
        }
        return flush(isClassLocked = isClassLocked, customExecutor = customExecutor)
    }

    suspend fun flush(
        isClassLocked: ((Int) -> Boolean)? = null,
        customExecutor: (suspend (OutboxEntry) -> Unit)? = null,
    ): OutboxFlushResult {
        val runEntry = customExecutor ?: executor
            ?: return OutboxFlushResult(0, getPendingCount(), emptyList(), emptyList())

        return flushMutex.withLock {
            if (getPendingCount() == 0 || !onlineProvider()) {
                return@withLock OutboxFlushResult(0, getPendingCount(), emptyList(), emptyList())
            }

            synchronized(lock) {
                isFlushing = true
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
                        dropLockedClassRatings(current.classId, lockedClassIds)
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
                        val removed = synchronized(lock) {
                            val idx = entries.indexOfFirst { it.id == current.id }
                            if (idx == -1) {
                                false
                            } else {
                                entries.removeAt(idx)
                                persistLocked()
                                emitLocked()
                                true
                            }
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
                            if (current.classId != null) {
                                dropLockedClassRatings(current.classId, lockedClassIds)
                            } else {
                                synchronized(lock) {
                                    val idx = entries.indexOfFirst { it.id == current.id }
                                    if (idx != -1) {
                                        entries.removeAt(idx)
                                        persistLocked()
                                        emitLocked()
                                    }
                                }
                            }
                            continue
                        }

                        if (isOfflineOrNetworkError(error)) {
                            // Preserve FIFO order: revert to pending, stop flushing, and keep queued.
                            synchronized(lock) {
                                val idx = entries.indexOfFirst { it.id == current.id }
                                if (idx != -1) {
                                    entries[idx] = entries[idx].copy(status = OutboxEntryStatus.Pending)
                                    persistLocked()
                                    emitLocked()
                                }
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
                        synchronized(lock) {
                            val idx = entries.indexOfFirst { it.id == current.id }
                            if (idx != -1) {
                                failedSnapshot = entries[idx].copy(
                                    status = OutboxEntryStatus.Failed,
                                    retryCount = entries[idx].retryCount + 1,
                                    lastError = errorMessage,
                                )
                                entries[idx] = failedSnapshot
                                persistLocked()
                                emitLocked()
                            }
                        }
                        failed.add(failedSnapshot to error)
                    }
                }
            } finally {
                synchronized(lock) {
                    isFlushing = false
                    if (sentCount > 0) {
                        lastFlushedAt = System.currentTimeMillis()
                    }
                    emitLocked()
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

    private fun dropLockedClassRatings(classId: Int, lockedClassIds: MutableSet<Int>) {
        lockedClassIds.add(classId)
        synchronized(lock) {
            entries.removeAll { it.kind == OutboxMutationKind.Rating && it.classId == classId }
            persistLocked()
            emitLocked()
        }
    }

    private fun loadFromDisk() {
        if (!storageFile.exists()) return
        try {
            val raw = storageFile.readText()
            if (raw.isBlank()) return
            val decoded = json.decodeFromString<List<OutboxEntry>>(raw)
            entries.clear()
            entries.addAll(
                decoded
                    .filterNot { isDisallowedPath(it.path) }
                    .map { entry ->
                        val normalizedStatus =
                            if (entry.status == OutboxEntryStatus.Failed) OutboxEntryStatus.Failed
                            else OutboxEntryStatus.Pending
                        entry.copy(status = normalizedStatus)
                    },
            )
        } catch (_: Exception) {
            entries.clear()
        }
    }

    private fun persistLocked() {
        try {
            storageFile.parentFile?.mkdirs()
            val encoded = json.encodeToString(entries.toList())
            val tmp = File(storageFile.parentFile, "${storageFile.name}.tmp")
            tmp.writeText(encoded)
            if (!tmp.renameTo(storageFile)) {
                storageFile.writeText(encoded)
                tmp.delete()
            }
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
            pendingDiscard = pendingDiscard,
        )
    }
}
