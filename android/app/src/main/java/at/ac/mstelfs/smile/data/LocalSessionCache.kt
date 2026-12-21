package at.ac.mstelfs.smile.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.security.MessageDigest

@Serializable
data class CachedSessionSnapshot(
    val serverUrl: String,
    val user: User,
    val cachedAt: Long,
)

@Serializable
data class CachedSnapshot<T>(
    val cachedAt: Long,
    val data: T,
)

@Serializable
private data class CachedScopeMeta(
    val lastCachedClassId: Int? = null,
)

/**
 * File-backed local cache for the last authenticated [User] snapshot and visited read snapshots
 * (`/classes`, `/classes/:id/pupils`, `/behavior-tags`), scoped by user identifier and normalized
 * server base URL.
 *
 * Security invariants:
 * - Never stores passwords or raw auth secrets (session credentials remain in [PersistentCookieJar]).
 * - Scopes all read snapshots under a SHA-256 digest of `(normalizedServerUrl, userId)` so shared
 *   devices never leak another teacher's roster.
 * - [clearAll] removes all cached user and read snapshots from disk on logout, HTTP 401, server
 *   URL change, or insecure URL migration.
 */
class LocalSessionCache(
    private val rootDir: File,
    private val nowMs: () -> Long = { System.currentTimeMillis() },
) {
    private val lock = Any()
    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
    }

    private fun normalizedServer(serverUrl: String): String =
        ServerAddress.normalizeServerURL(serverUrl) ?: serverUrl.trim().lowercase()

    private fun scopeDir(serverUrl: String, userId: String): File {
        val key = "${normalizedServer(serverUrl)}|$userId"
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(key.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }
        return File(rootDir, "scope_$digest")
    }

    private fun sessionFile(): File = File(rootDir, "session.json")

    private fun classesFile(serverUrl: String, userId: String): File =
        File(scopeDir(serverUrl, userId), "classes.json")

    private fun pupilsFile(serverUrl: String, userId: String, classId: Int): File =
        File(scopeDir(serverUrl, userId), "pupils_$classId.json")

    private fun behaviorTagsFile(serverUrl: String, userId: String, targetType: String?): File {
        val rawKey = targetType?.trim()?.lowercase()?.takeIf { it.isNotEmpty() } ?: "all"
        val safeKey = rawKey.replace(Regex("[^a-z0-9_-]"), "_")
        return File(scopeDir(serverUrl, userId), "behavior_tags_$safeKey.json")
    }

    private fun metaFile(serverUrl: String, userId: String): File =
        File(scopeDir(serverUrl, userId), "meta.json")

    fun saveSession(user: User, serverUrl: String, timestampMs: Long = nowMs()) {
        val normalized = normalizedServer(serverUrl)
        val snapshot = CachedSessionSnapshot(
            serverUrl = normalized,
            user = user,
            cachedAt = timestampMs,
        )
        synchronized(lock) {
            writeTextAtomically(sessionFile(), json.encodeToString(snapshot))
        }
    }

    fun loadSession(serverUrl: String): CachedSessionSnapshot? {
        val normalized = normalizedServer(serverUrl)
        return synchronized(lock) {
            val file = sessionFile()
            if (!file.exists()) return@synchronized null
            try {
                val snapshot = json.decodeFromString<CachedSessionSnapshot>(file.readText(Charsets.UTF_8))
                if (snapshot.serverUrl == normalized) snapshot else null
            } catch (_: Exception) {
                null
            }
        }
    }

    fun saveClasses(
        classes: List<SchoolClass>,
        serverUrl: String,
        userId: String,
        timestampMs: Long = nowMs(),
    ) {
        val snapshot = CachedSnapshot(cachedAt = timestampMs, data = classes)
        synchronized(lock) {
            writeTextAtomically(classesFile(serverUrl, userId), json.encodeToString(snapshot))
        }
    }

    fun loadClasses(serverUrl: String, userId: String): CachedSnapshot<List<SchoolClass>>? {
        return synchronized(lock) {
            readSnapshot<List<SchoolClass>>(classesFile(serverUrl, userId))
        }
    }

    fun saveClassPupils(
        response: ClassPupilsResponse,
        classId: Int,
        serverUrl: String,
        userId: String,
        timestampMs: Long = nowMs(),
    ) {
        val snapshot = CachedSnapshot(cachedAt = timestampMs, data = response)
        synchronized(lock) {
            writeTextAtomically(pupilsFile(serverUrl, userId, classId), json.encodeToString(snapshot))
            writeTextAtomically(
                metaFile(serverUrl, userId),
                json.encodeToString(CachedScopeMeta(lastCachedClassId = classId)),
            )
        }
    }

    fun loadClassPupils(
        classId: Int,
        serverUrl: String,
        userId: String,
    ): CachedSnapshot<ClassPupilsResponse>? {
        return synchronized(lock) {
            readSnapshot<ClassPupilsResponse>(pupilsFile(serverUrl, userId, classId))
        }
    }

    fun saveBehaviorTags(
        tags: List<BehaviorTag>,
        targetType: String?,
        serverUrl: String,
        userId: String,
        timestampMs: Long = nowMs(),
    ) {
        val snapshot = CachedSnapshot(cachedAt = timestampMs, data = tags)
        synchronized(lock) {
            writeTextAtomically(
                behaviorTagsFile(serverUrl, userId, targetType),
                json.encodeToString(snapshot),
            )
        }
    }

    fun loadBehaviorTags(
        targetType: String?,
        serverUrl: String,
        userId: String,
    ): CachedSnapshot<List<BehaviorTag>>? {
        return synchronized(lock) {
            readSnapshot<List<BehaviorTag>>(behaviorTagsFile(serverUrl, userId, targetType))
        }
    }

    fun cachedClassIds(serverUrl: String, userId: String): Set<Int> {
        return synchronized(lock) {
            val dir = scopeDir(serverUrl, userId)
            if (!dir.exists() || !dir.isDirectory) return@synchronized emptySet()
            dir.listFiles()
                ?.mapNotNull { file ->
                    val name = file.name
                    if (name.startsWith("pupils_") && name.endsWith(".json")) {
                        name.removePrefix("pupils_").removeSuffix(".json").toIntOrNull()
                    } else {
                        null
                    }
                }
                ?.toSet()
                ?: emptySet()
        }
    }

    fun lastCachedClassId(serverUrl: String, userId: String): Int? {
        return synchronized(lock) {
            val meta = metaFile(serverUrl, userId)
            if (meta.exists()) {
                try {
                    val decoded = json.decodeFromString<CachedScopeMeta>(meta.readText(Charsets.UTF_8))
                    val id = decoded.lastCachedClassId
                    if (id != null && pupilsFile(serverUrl, userId, id).exists()) {
                        return@synchronized id
                    }
                } catch (_: Exception) { /* fall through */ }
            }
            val dir = scopeDir(serverUrl, userId)
            if (!dir.exists() || !dir.isDirectory) return@synchronized null
            dir.listFiles()
                ?.filter { it.name.startsWith("pupils_") && it.name.endsWith(".json") }
                ?.maxByOrNull { it.lastModified() }
                ?.name
                ?.removePrefix("pupils_")
                ?.removeSuffix(".json")
                ?.toIntOrNull()
        }
    }

    fun clearAll() {
        synchronized(lock) {
            if (rootDir.exists()) {
                rootDir.deleteRecursively()
            }
        }
    }

    private inline fun <reified T> readSnapshot(file: File): CachedSnapshot<T>? {
        if (!file.exists()) return null
        return try {
            json.decodeFromString<CachedSnapshot<T>>(file.readText(Charsets.UTF_8))
        } catch (_: Exception) {
            null
        }
    }

    private fun writeTextAtomically(target: File, content: String) {
        try {
            target.parentFile?.mkdirs()
            val tmp = File(target.parentFile, "${target.name}.tmp")
            tmp.writeText(content, Charsets.UTF_8)
            if (!tmp.renameTo(target)) {
                tmp.copyTo(target, overwrite = true)
                tmp.delete()
            }
        } catch (_: Exception) {
            // Best-effort local cache write; never fail the foreground request.
        }
    }
}

/**
 * Pure-Kotlin coordinator for offline session hydration and read-snapshot fallback so
 * [ApiClient] behavior can be unit-tested on the JVM without Android Context or real sockets.
 */
internal class SessionCacheCoordinator(
    private val cache: LocalSessionCache,
    private val hasPersistedSessionCookie: (serverUrl: String) -> Boolean,
) {
    sealed class CheckSessionOutcome {
        data class Online(val user: User) : CheckSessionOutcome()
        data class OfflineHydrated(val user: User, val cachedAt: Long) : CheckSessionOutcome()
        data object Unauthorized : CheckSessionOutcome()
        data object Unchanged : CheckSessionOutcome()
    }

    data class ReadOutcome<T>(
        val data: T,
        val fromCache: Boolean,
        val cachedAt: Long? = null,
    )

    suspend fun checkSession(
        serverUrl: String,
        fetchMe: suspend () -> User,
    ): CheckSessionOutcome {
        return try {
            val user = fetchMe()
            cache.saveSession(user = user, serverUrl = serverUrl)
            CheckSessionOutcome.Online(user)
        } catch (error: ApiException.Unauthorized) {
            cache.clearAll()
            CheckSessionOutcome.Unauthorized
        } catch (_: ApiException.NetworkError) {
            if (!hasPersistedSessionCookie(serverUrl)) {
                return CheckSessionOutcome.Unchanged
            }
            val cached = cache.loadSession(serverUrl) ?: return CheckSessionOutcome.Unchanged
            CheckSessionOutcome.OfflineHydrated(user = cached.user, cachedAt = cached.cachedAt)
        } catch (_: Exception) {
            CheckSessionOutcome.Unchanged
        }
    }

    suspend fun getClasses(
        serverUrl: String,
        userId: String?,
        fetchLive: suspend () -> List<SchoolClass>,
    ): ReadOutcome<List<SchoolClass>> {
        return try {
            val live = fetchLive()
            if (userId != null) {
                cache.saveClasses(classes = live, serverUrl = serverUrl, userId = userId)
            }
            ReadOutcome(data = live, fromCache = false)
        } catch (error: ApiException.NetworkError) {
            val cached = userId?.let { cache.loadClasses(serverUrl = serverUrl, userId = it) }
                ?: throw error
            ReadOutcome(data = cached.data, fromCache = true, cachedAt = cached.cachedAt)
        }
    }

    suspend fun getClassPupils(
        classId: Int,
        serverUrl: String,
        userId: String?,
        fetchLive: suspend () -> ClassPupilsResponse,
    ): ReadOutcome<ClassPupilsResponse> {
        return try {
            val live = fetchLive()
            if (userId != null) {
                cache.saveClassPupils(
                    response = live,
                    classId = classId,
                    serverUrl = serverUrl,
                    userId = userId,
                )
            }
            ReadOutcome(data = live, fromCache = false)
        } catch (error: ApiException.NetworkError) {
            val cached = userId?.let {
                cache.loadClassPupils(classId = classId, serverUrl = serverUrl, userId = it)
            } ?: throw error
            ReadOutcome(data = cached.data, fromCache = true, cachedAt = cached.cachedAt)
        }
    }

    suspend fun getBehaviorTags(
        targetType: String?,
        serverUrl: String,
        userId: String?,
        fetchLive: suspend () -> List<BehaviorTag>,
    ): ReadOutcome<List<BehaviorTag>> {
        return try {
            val live = fetchLive()
            if (userId != null) {
                cache.saveBehaviorTags(
                    tags = live,
                    targetType = targetType,
                    serverUrl = serverUrl,
                    userId = userId,
                )
            }
            ReadOutcome(data = live, fromCache = false)
        } catch (error: ApiException.NetworkError) {
            val cached = userId?.let {
                cache.loadBehaviorTags(targetType = targetType, serverUrl = serverUrl, userId = it)
            } ?: throw error
            ReadOutcome(data = cached.data, fromCache = true, cachedAt = cached.cachedAt)
        }
    }

    fun clearAll() {
        cache.clearAll()
    }
}
