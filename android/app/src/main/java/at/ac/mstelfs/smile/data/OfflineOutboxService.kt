package at.ac.mstelfs.smile.data

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.io.FileOutputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.util.UUID

enum class WriteOutcome {
    Sent,
    Queued,
}

@Serializable
enum class OutboxMutationKind {
    IssueCard,
    RevokeCard,
    SendToTimeout,
    SendToCooldown,
    ResolveTimeout,
}

@Serializable
data class OutboxEntry(
    val id: String = UUID.randomUUID().toString(),
    val kind: OutboxMutationKind,
    val label: String,
    val path: String,
    val method: String = "POST",
    val bodyJson: String? = null,
    val createdAtEpochMs: Long = System.currentTimeMillis(),
    val pupilId: Int? = null,
    val cardId: String? = null,
    val cardType: String? = null,
    val note: String? = null,
)

@Serializable
data class FailedOutboxEntry(
    val entry: OutboxEntry,
    val errorMessage: String,
    val statusCode: Int? = null,
    val failedAtEpochMs: Long = System.currentTimeMillis(),
)

@Serializable
private data class PersistedOutboxPayload(
    val version: Int = 1,
    val pending: List<OutboxEntry> = emptyList(),
    val failed: List<FailedOutboxEntry> = emptyList(),
)

data class OutboxState(
    val isOnline: Boolean = true,
    val pendingEntries: List<OutboxEntry> = emptyList(),
    val failedEntries: List<FailedOutboxEntry> = emptyList(),
    val isFlushing: Boolean = false,
    val syncRevision: Int = 0,
) {
    val pendingCount: Int get() = pendingEntries.size
    val failedCount: Int get() = failedEntries.size
}

data class OutboxFlushResult(
    val sentCount: Int,
    val remainingCount: Int,
    val failed: List<FailedOutboxEntry>,
)

interface ConnectivityMonitor {
    fun isCurrentlyOnline(): Boolean
    fun start(onChanged: (Boolean) -> Unit)
    fun stop()
}

class AndroidConnectivityMonitor(private val appContext: Context) : ConnectivityMonitor {
    private val connectivityManager: ConnectivityManager? =
        appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
    private var callback: ConnectivityManager.NetworkCallback? = null

    override fun isCurrentlyOnline(): Boolean {
        val cm = connectivityManager ?: return true
        return try {
            val active = cm.activeNetwork ?: return false
            val caps = cm.getNetworkCapabilities(active) ?: return false
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) ||
                caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ||
                caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
        } catch (_: Exception) {
            true
        }
    }

    override fun start(onChanged: (Boolean) -> Unit) {
        val cm = connectivityManager ?: return
        if (callback != null) return
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                onChanged(true)
            }

            override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
                val online = networkCapabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) ||
                    networkCapabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                    networkCapabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ||
                    networkCapabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
                onChanged(online)
            }

            override fun onLost(network: Network) {
                onChanged(isCurrentlyOnline())
            }

            override fun onUnavailable() {
                onChanged(false)
            }
        }
        callback = cb
        try {
            cm.registerDefaultNetworkCallback(cb)
        } catch (_: Exception) {
            try {
                val request = NetworkRequest.Builder()
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .build()
                cm.registerNetworkCallback(request, cb)
            } catch (_: Exception) {
                callback = null
            }
        }
    }

    override fun stop() {
        val cm = connectivityManager ?: return
        val cb = callback ?: return
        callback = null
        try {
            cm.unregisterNetworkCallback(cb)
        } catch (_: Exception) {
            // Ignore already-unregistered callback
        }
    }
}

/**
 * Persistent FIFO offline outbox for SMILE classroom mutations on Android.
 *
 * Mirrors the web client's `OfflineOutboxService` guardrails:
 * - Never queues auth or restore paths (`/auth/login`, `/auth/logout`, `/auth/password`, `/backup/restore`).
 * - Persists atomically as JSON scoped to `(username, normalizedServerURL)`.
 * - Replays in FIFO order on reconnect / foreground resume / manual trigger.
 * - Drops non-recoverable server errors from the queue head into `failedEntries` so one bad write
 *   never blocks later writes.
 * - Clears all entries from memory and disk immediately on `logout()` or `401` session expiry.
 */
class OfflineOutboxService(
    private val storageDir: File,
    private val connectivityMonitor: ConnectivityMonitor? = null,
    private val executor: suspend (OutboxEntry) -> Unit,
    private val onSessionExpired: () -> Unit = {},
) {
    companion object {
        private val DISALLOWED_PATH_PREFIXES = listOf(
            "/auth/login",
            "/auth/logout",
            "/auth/password",
            "/backup/restore",
        )

        fun isDisallowedPath(path: String): Boolean {
            val trimmed = path.trim()
            val normalized = if (trimmed.startsWith("/api/")) {
                trimmed.removePrefix("/api")
            } else if (trimmed == "/api") {
                ""
            } else {
                trimmed
            }
            return DISALLOWED_PATH_PREFIXES.any { prefix ->
                normalized == prefix || normalized.startsWith("$prefix/")
            }
        }

        fun scopeKey(username: String, normalizedServerURL: String): String {
            val raw = "${username.trim().lowercase()}|${normalizedServerURL.trim().lowercase()}"
            val digest = MessageDigest.getInstance("SHA-256").digest(raw.toByteArray(Charsets.UTF_8))
            return digest.joinToString("") { "%02x".format(it) }.take(32)
        }
    }

    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val stateLock = Any()
    private val flushMutex = Mutex()

    private var activeScopeKey: String? = null
    private var scopeGeneration: Long = 0

    private val _state = MutableStateFlow(
        OutboxState(isOnline = connectivityMonitor?.isCurrentlyOnline() ?: true)
    )
    val state: StateFlow<OutboxState> = _state.asStateFlow()

    val isOnline: Boolean get() = _state.value.isOnline

    init {
        connectivityMonitor?.start { online ->
            val wasOffline = !_state.value.isOnline
            _state.update { it.copy(isOnline = online) }
            if (online && (wasOffline || _state.value.pendingEntries.isNotEmpty())) {
                scope.launch { flush() }
            }
        }
    }

    /**
     * Binds the outbox to `(username, serverURL)` and loads that scope's persisted entries.
     * Passing null username or serverURL detaches the active scope and clears in-memory state.
     */
    fun configureScope(username: String?, serverURL: String?) {
        val normalizedUser = username?.trim()?.takeIf { it.isNotEmpty() }
        val normalizedServer = serverURL?.let { ServerAddress.normalizeServerURL(it) }
        val nextKey = if (normalizedUser != null && normalizedServer != null) {
            scopeKey(normalizedUser, normalizedServer)
        } else {
            null
        }

        synchronized(stateLock) {
            if (nextKey == activeScopeKey) return
            activeScopeKey = nextKey
            scopeGeneration += 1
            if (nextKey == null) {
                _state.update {
                    it.copy(
                        pendingEntries = emptyList(),
                        failedEntries = emptyList(),
                    )
                }
                return
            }
            val loaded = readPersistedPayload(fileForScope(nextKey))
            _state.update {
                it.copy(
                    pendingEntries = loaded.pending,
                    failedEntries = loaded.failed,
                )
            }
        }

        if (_state.value.isOnline && _state.value.pendingEntries.isNotEmpty()) {
            scope.launch { flush() }
        }
    }

    fun setOnlineForTesting(online: Boolean) {
        _state.update { it.copy(isOnline = online) }
    }

    fun enqueue(entry: OutboxEntry): OutboxEntry {
        if (isDisallowedPath(entry.path)) {
            throw IllegalArgumentException(
                "Diese Aktion darf nicht in die Offline-Warteschlange aufgenommen werden."
            )
        }
        synchronized(stateLock) {
            val key = activeScopeKey
                ?: throw IllegalStateException("Kein aktives Benutzerkonto für die Offline-Warteschlange.")
            val updatedPending = _state.value.pendingEntries + entry
            _state.update { it.copy(pendingEntries = updatedPending) }
            persistLocked(key, updatedPending, _state.value.failedEntries)
            return entry
        }
    }

    fun removePending(id: String): Boolean {
        synchronized(stateLock) {
            val key = activeScopeKey ?: return false
            val current = _state.value.pendingEntries
            val updated = current.filterNot { it.id == id }
            if (updated.size == current.size) return false
            _state.update { it.copy(pendingEntries = updated) }
            persistLocked(key, updated, _state.value.failedEntries)
            return true
        }
    }

    fun discardFailed(id: String): Boolean {
        synchronized(stateLock) {
            val key = activeScopeKey ?: return false
            val current = _state.value.failedEntries
            val updated = current.filterNot { it.entry.id == id }
            if (updated.size == current.size) return false
            _state.update { it.copy(failedEntries = updated) }
            persistLocked(key, _state.value.pendingEntries, updated)
            return true
        }
    }

    fun clearFailed() {
        synchronized(stateLock) {
            val key = activeScopeKey ?: return
            if (_state.value.failedEntries.isEmpty()) return
            _state.update { it.copy(failedEntries = emptyList()) }
            persistLocked(key, _state.value.pendingEntries, emptyList())
        }
    }

    /**
     * Clears all pending and failed outbox items from both memory and disk for the active scope.
     * Invoked immediately on logout or 401 session expiry.
     */
    fun clearAll() {
        synchronized(stateLock) {
            scopeGeneration += 1
            activeScopeKey?.let { key ->
                deleteScopeFile(fileForScope(key))
            }
            _state.update {
                it.copy(
                    pendingEntries = emptyList(),
                    failedEntries = emptyList(),
                )
            }
        }
    }

    /**
     * Replays queued classroom writes in strict FIFO order.
     */
    suspend fun flush(): OutboxFlushResult {
        if (!flushMutex.tryLock()) {
            return OutboxFlushResult(
                sentCount = 0,
                remainingCount = _state.value.pendingCount,
                failed = emptyList(),
            )
        }

        var sentCount = 0
        val newlyFailed = mutableListOf<FailedOutboxEntry>()

        try {
            if (_state.value.pendingEntries.isEmpty() || !_state.value.isOnline) {
                return OutboxFlushResult(
                    sentCount = 0,
                    remainingCount = _state.value.pendingCount,
                    failed = emptyList(),
                )
            }

            _state.update { it.copy(isFlushing = true) }

            while (true) {
                if (!_state.value.isOnline) break

                val (current, gen, key) = synchronized(stateLock) {
                    val head = _state.value.pendingEntries.firstOrNull()
                    Triple(head, scopeGeneration, activeScopeKey)
                }
                if (current == null || key == null) break

                try {
                    executor(current)
                    val committed = synchronized(stateLock) {
                        if (scopeGeneration != gen || activeScopeKey != key) return@synchronized false
                        val pending = _state.value.pendingEntries
                        if (pending.firstOrNull()?.id != current.id) return@synchronized false
                        val remaining = pending.drop(1)
                        _state.update { it.copy(pendingEntries = remaining) }
                        persistLocked(key, remaining, _state.value.failedEntries)
                        true
                    }
                    if (!committed) break
                    sentCount += 1
                } catch (e: ApiException.Unauthorized) {
                    // Session expired: clear all queued writes immediately from memory and disk.
                    clearAll()
                    onSessionExpired()
                    break
                } catch (e: ApiException.NetworkError) {
                    if (e.isOfflineOrTransient) {
                        // Preserve FIFO order: stop flushing and keep this item at the head.
                        break
                    }
                    // Non-transient network error (e.g. TLS failure): drop head into failed list.
                    val failedEntry = FailedOutboxEntry(
                        entry = current,
                        errorMessage = e.localizedMessage ?: "Netzwerkfehler",
                    )
                    val recorded = recordFailure(gen, key, current.id, failedEntry)
                    if (!recorded) break
                    newlyFailed.add(failedEntry)
                } catch (e: ApiException.ServerError) {
                    // Drop non-recoverable server/business error from queue head so later writes proceed.
                    val failedEntry = FailedOutboxEntry(
                        entry = current,
                        errorMessage = e.localizedMessage ?: "Serverfehler (${e.status})",
                        statusCode = e.status,
                    )
                    val recorded = recordFailure(gen, key, current.id, failedEntry)
                    if (!recorded) break
                    newlyFailed.add(failedEntry)
                } catch (e: Exception) {
                    val failedEntry = FailedOutboxEntry(
                        entry = current,
                        errorMessage = e.localizedMessage ?: "Aktion konnte nicht gesendet werden.",
                    )
                    val recorded = recordFailure(gen, key, current.id, failedEntry)
                    if (!recorded) break
                    newlyFailed.add(failedEntry)
                }
            }
        } finally {
            _state.update { current ->
                current.copy(
                    isFlushing = false,
                    syncRevision = if (sentCount > 0) current.syncRevision + 1 else current.syncRevision,
                )
            }
            flushMutex.unlock()
        }

        return OutboxFlushResult(
            sentCount = sentCount,
            remainingCount = _state.value.pendingCount,
            failed = newlyFailed,
        )
    }

    private fun recordFailure(
        expectedGen: Long,
        expectedKey: String,
        expectedEntryId: String,
        failedEntry: FailedOutboxEntry,
    ): Boolean = synchronized(stateLock) {
        if (scopeGeneration != expectedGen || activeScopeKey != expectedKey) return@synchronized false
        val pending = _state.value.pendingEntries
        if (pending.firstOrNull()?.id != expectedEntryId) return@synchronized false
        val remaining = pending.drop(1)
        val updatedFailed = _state.value.failedEntries + failedEntry
        _state.update {
            it.copy(
                pendingEntries = remaining,
                failedEntries = updatedFailed,
            )
        }
        persistLocked(expectedKey, remaining, updatedFailed)
        true
    }

    private fun fileForScope(key: String): File = File(storageDir, "outbox_$key.json")

    private fun readPersistedPayload(file: File): PersistedOutboxPayload {
        if (!file.exists()) return PersistedOutboxPayload()
        return try {
            val raw = file.readText(Charsets.UTF_8)
            json.decodeFromString<PersistedOutboxPayload>(raw)
        } catch (_: Exception) {
            PersistedOutboxPayload()
        }
    }

    private fun persistLocked(
        key: String,
        pending: List<OutboxEntry>,
        failed: List<FailedOutboxEntry>,
    ) {
        val target = fileForScope(key)
        if (pending.isEmpty() && failed.isEmpty()) {
            deleteScopeFile(target)
            return
        }
        try {
            if (!storageDir.exists()) {
                storageDir.mkdirs()
            }
            val payload = json.encodeToString(PersistedOutboxPayload(pending = pending, failed = failed))
            val tmp = File(storageDir, "${target.name}.${UUID.randomUUID()}.tmp")
            FileOutputStream(tmp).use { out ->
                out.write(payload.toByteArray(Charsets.UTF_8))
                out.flush()
                try {
                    out.fd.sync()
                } catch (_: Exception) {
                    // Best-effort fsync
                }
            }
            try {
                Files.move(
                    tmp.toPath(),
                    target.toPath(),
                    StandardCopyOption.ATOMIC_MOVE,
                    StandardCopyOption.REPLACE_EXISTING,
                )
            } catch (_: Exception) {
                if (target.exists()) target.delete()
                tmp.renameTo(target)
            }
        } catch (_: Exception) {
            // Disk write errors must not crash the classroom flow
        }
    }

    private fun deleteScopeFile(file: File) {
        try {
            if (file.exists()) file.delete()
        } catch (_: Exception) {
            // Best-effort delete
        }
    }
}
