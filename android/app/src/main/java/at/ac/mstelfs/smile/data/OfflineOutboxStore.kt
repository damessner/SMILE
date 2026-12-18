package at.ac.mstelfs.smile.data

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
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
enum class OutboxMutationKind {
    @SerialName("card") Card,
    @SerialName("note") Note,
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
enum class OutboxEntryStatus {
    @SerialName("pending") Pending,
    @SerialName("sending") Sending,
    @SerialName("failed") Failed,
}

@Serializable
data class OutboxEntry(
    val id: String,
    val kind: OutboxMutationKind,
    val label: String,
    val classId: Int? = null,
    val path: String,
    val createdAt: Long,
    val payload: OutboxPayload,
    val status: OutboxEntryStatus = OutboxEntryStatus.Pending,
    val attempts: Int = 0,
    val lastError: String? = null,
)

data class OutboxSnapshot(
    val entries: List<OutboxEntry> = emptyList(),
    val pendingCount: Int = 0,
    val failedCount: Int = 0,
    val isFlushing: Boolean = false,
    val isOnline: Boolean = true,
    val lastError: String? = null,
    val lastFlushedAt: Long = 0L,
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
    private var isFlushing = false
    private var isOnline = onlineProvider()
    private var lastError: String? = null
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

    fun enqueue(
        kind: OutboxMutationKind,
        label: String,
        path: String,
        payload: OutboxPayload,
        classId: Int? = null,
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
            classId = classId,
            path = path,
            createdAt = System.currentTimeMillis(),
            payload = payload,
            status = OutboxEntryStatus.Pending,
            attempts = 0,
            lastError = null,
        )
        synchronized(lock) {
            entries.add(entry)
            persistLocked()
            emitLocked()
        }
        return entry
    }

    fun remove(id: String): Boolean = synchronized(lock) {
        val removed = entries.removeAll { it.id == id }
        if (removed) {
            if (entries.none { it.status == OutboxEntryStatus.Failed }) {
                lastError = null
            }
            persistLocked()
            emitLocked()
        }
        removed
    }

    fun discard(id: String): Boolean = remove(id)

    suspend fun retry(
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

    suspend fun retryAllFailed(
        isClassLocked: ((Int) -> Boolean)? = null,
        customExecutor: (suspend (OutboxEntry) -> Unit)? = null,
    ): OutboxFlushResult {
        synchronized(lock) {
            var changed = false
            for (idx in entries.indices) {
                if (entries[idx].status == OutboxEntryStatus.Failed) {
                    entries[idx] = entries[idx].copy(
                        status = OutboxEntryStatus.Pending,
                        lastError = null,
                    )
                    changed = true
                }
            }
            if (changed) {
                lastError = null
                persistLocked()
                emitLocked()
            }
        }
        return flush(isClassLocked = isClassLocked, customExecutor = customExecutor)
    }

    fun clear() {
        synchronized(lock) {
            if (entries.isEmpty() && !isFlushing && lastError == null) return
            entries.clear()
            lastError = null
            persistLocked()
            emitLocked()
        }
    }

    suspend fun flush(
        isClassLocked: ((Int) -> Boolean)? = null,
        customExecutor: (suspend (OutboxEntry) -> Unit)? = null,
    ): OutboxFlushResult {
        val runEntry = customExecutor ?: executor
            ?: return OutboxFlushResult(0, getPendingCount(), emptyList(), emptyList())

        return flushMutex.withLock {
            val hasPending = synchronized(lock) {
                entries.any { it.status == OutboxEntryStatus.Pending }
            }
            if (!hasPending || !onlineProvider()) {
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
                        val idx = entries.indexOfFirst { it.status == OutboxEntryStatus.Pending }
                        if (idx == -1) {
                            null
                        } else {
                            val sending = entries[idx].copy(status = OutboxEntryStatus.Sending)
                            entries[idx] = sending
                            emitLocked()
                            sending
                        }
                    } ?: break

                    if (
                        current.kind == OutboxMutationKind.Rating &&
                        current.classId != null &&
                        (lockedClassIds.contains(current.classId) || isClassLocked?.invoke(current.classId) == true)
                    ) {
                        dropLockedClassRatings(current.classId, lockedClassIds)
                        continue
                    }

                    try {
                        runEntry(current)
                        val stillPresent = synchronized(lock) {
                            val idx = entries.indexOfFirst { it.id == current.id }
                            if (idx == -1) {
                                false
                            } else {
                                entries.removeAt(idx)
                                lastError = null
                                persistLocked()
                                emitLocked()
                                true
                            }
                        }
                        if (!stillPresent) break
                        sentCount += 1
                    } catch (error: Throwable) {
                        val stillPresent = synchronized(lock) {
                            entries.any { it.id == current.id }
                        }
                        if (!stillPresent) break

                        if (error is ApiException.Unauthorized) {
                            // Session expired: clear entire queue to prevent cross-session leakage.
                            synchronized(lock) {
                                entries.clear()
                                lastError = "Sitzung abgelaufen. Ausstehende Änderungen wurden verworfen."
                                persistLocked()
                                emitLocked()
                            }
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
                            val networkMessage = error.localizedMessage?.takeIf { it.isNotBlank() }
                                ?: "Keine Verbindung zum Server."
                            synchronized(lock) {
                                val idx = entries.indexOfFirst { it.id == current.id }
                                if (idx != -1) {
                                    entries[idx] = entries[idx].copy(
                                        status = OutboxEntryStatus.Pending,
                                        attempts = entries[idx].attempts + 1,
                                        lastError = networkMessage,
                                    )
                                    lastError = networkMessage
                                    persistLocked()
                                    emitLocked()
                                }
                            }
                            break
                        }

                        // Permanent server/client error: mark this entry failed and continue flushing later pending entries.
                        val errorText = error.localizedMessage?.takeIf { it.isNotBlank() }
                            ?: "Eintrag konnte nicht gesendet werden."
                        var failedEntry: OutboxEntry? = null
                        synchronized(lock) {
                            val idx = entries.indexOfFirst { it.id == current.id }
                            if (idx != -1) {
                                val updated = entries[idx].copy(
                                    status = OutboxEntryStatus.Failed,
                                    attempts = entries[idx].attempts + 1,
                                    lastError = errorText,
                                )
                                entries[idx] = updated
                                failedEntry = updated
                                lastError = errorText
                                persistLocked()
                                emitLocked()
                            }
                        }
                        failedEntry?.let { failed.add(it to error) }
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
                        if (entry.status == OutboxEntryStatus.Sending) {
                            entry.copy(status = OutboxEntryStatus.Pending)
                        } else {
                            entry
                        }
                    }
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
        val pending = entries.count {
            it.status == OutboxEntryStatus.Pending || it.status == OutboxEntryStatus.Sending
        }
        val failed = entries.count { it.status == OutboxEntryStatus.Failed }
        _snapshot.value = OutboxSnapshot(
            entries = entries.toList(),
            pendingCount = pending,
            failedCount = failed,
            isFlushing = isFlushing,
            isOnline = isOnline,
            lastError = lastError,
            lastFlushedAt = lastFlushedAt,
        )
    }
}
