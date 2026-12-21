package at.ac.mstelfs.smile.data

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class LocalSessionCacheTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    private val teacherA = User(
        id = "user-teacher-a",
        username = "m.muster",
        role = "teacher",
        teacherId = 10,
        teacher = TeacherInfo(id = 10, shortName = "MUS", fullName = "Max Mustermann"),
    )

    private val teacherB = User(
        id = "user-teacher-b",
        username = "e.beispiel",
        role = "teacher",
        teacherId = 20,
        teacher = TeacherInfo(id = 20, shortName = "BEI", fullName = "Erika Beispiel"),
    )

    private val serverA = "https://172.16.1.11"
    private val serverB = "https://smiletelfs.dpdns.org"

    private val sampleClasses = listOf(
        SchoolClass(id = 31, name = "3A", grade = 3),
        SchoolClass(id = 22, name = "2B", grade = 2),
    )

    private val samplePupils3A = ClassPupilsResponse(
        pupils = listOf(
            PupilWithData(id = 101, classId = 31, fullName = "Anna Gruber"),
            PupilWithData(id = 102, classId = 31, fullName = "Lukas Hofer"),
        ),
    )

    private val sampleTags = listOf(
        BehaviorTag(
            id = "tag-1",
            targetType = "green",
            label = "Hilfsbereit",
        ),
    )

    @Test
    fun checkSessionHydratesCachedUserOfflineOnlyWhenCookieAndServerMatch() = runBlocking {
        var now = 1_735_000_000_000L
        val cache = LocalSessionCache(tempFolder.newFolder("cache"), nowMs = { now })
        var hasCookie = true
        val coordinator = SessionCacheCoordinator(
            cache = cache,
            hasPersistedSessionCookie = { hasCookie },
        )

        // Online /auth/me persists the user snapshot.
        val online = coordinator.checkSession(serverUrl = serverA) { teacherA }
        assertTrue(online is SessionCacheCoordinator.CheckSessionOutcome.Online)
        assertEquals(teacherA, (online as SessionCacheCoordinator.CheckSessionOutcome.Online).user)

        // Offline cold launch with persisted cookie hydrates the cached user.
        val hydrated = coordinator.checkSession(serverUrl = serverA) {
            throw ApiException.NetworkError("Offline")
        }
        assertTrue(hydrated is SessionCacheCoordinator.CheckSessionOutcome.OfflineHydrated)
        val offline = hydrated as SessionCacheCoordinator.CheckSessionOutcome.OfflineHydrated
        assertEquals(teacherA, offline.user)
        assertEquals(now, offline.cachedAt)

        // Without a persisted session cookie, offline launch must NOT hydrate.
        hasCookie = false
        val withoutCookie = coordinator.checkSession(serverUrl = serverA) {
            throw ApiException.NetworkError("Offline")
        }
        assertEquals(SessionCacheCoordinator.CheckSessionOutcome.Unchanged, withoutCookie)

        // Mismatched server URL must NOT hydrate even if a cookie exists.
        hasCookie = true
        val otherServer = coordinator.checkSession(serverUrl = serverB) {
            throw ApiException.NetworkError("Offline")
        }
        assertEquals(SessionCacheCoordinator.CheckSessionOutcome.Unchanged, otherServer)
    }

    @Test
    fun checkSessionClearsCacheOn401Unauthorized() = runBlocking {
        val cache = LocalSessionCache(tempFolder.newFolder("cache401"), nowMs = { 1_735_000_123_000L })
        val coordinator = SessionCacheCoordinator(
            cache = cache,
            hasPersistedSessionCookie = { true },
        )

        cache.saveSession(teacherA, serverA)
        cache.saveClasses(sampleClasses, serverA, teacherA.id)
        cache.saveClassPupils(samplePupils3A, classId = 31, serverUrl = serverA, userId = teacherA.id)
        cache.saveBehaviorTags(sampleTags, targetType = null, serverUrl = serverA, userId = teacherA.id)

        val outcome = coordinator.checkSession(serverUrl = serverA) {
            throw ApiException.Unauthorized("Sitzung abgelaufen")
        }
        assertEquals(SessionCacheCoordinator.CheckSessionOutcome.Unauthorized, outcome)
        assertNull(cache.loadSession(serverA))
        assertNull(cache.loadClasses(serverA, teacherA.id))
        assertNull(cache.loadClassPupils(31, serverA, teacherA.id))
        assertNull(cache.loadBehaviorTags(null, serverA, teacherA.id))
    }

    @Test
    fun readCacheFallsBackOnNetworkErrorAndIsolatesUsersAndServers() = runBlocking {
        val ts = 1_735_000_555_000L
        val cache = LocalSessionCache(tempFolder.newFolder("cacheRead"), nowMs = { ts })
        val coordinator = SessionCacheCoordinator(
            cache = cache,
            hasPersistedSessionCookie = { true },
        )

        // Save live reads for teacherA on serverA.
        val liveClasses = coordinator.getClasses(serverA, teacherA.id) { sampleClasses }
        assertFalse(liveClasses.fromCache)
        assertEquals(sampleClasses, liveClasses.data)

        val livePupils = coordinator.getClassPupils(31, serverA, teacherA.id) { samplePupils3A }
        assertFalse(livePupils.fromCache)
        assertEquals(samplePupils3A, livePupils.data)

        val liveTags = coordinator.getBehaviorTags(null, serverA, teacherA.id) { sampleTags }
        assertFalse(liveTags.fromCache)
        assertEquals(sampleTags, liveTags.data)

        assertEquals(setOf(31), cache.cachedClassIds(serverA, teacherA.id))
        assertEquals(31, cache.lastCachedClassId(serverA, teacherA.id))

        // Offline fallback returns cached snapshots with cachedAt timestamp.
        val cachedClasses = coordinator.getClasses(serverA, teacherA.id) {
            throw ApiException.NetworkError("Offline")
        }
        assertTrue(cachedClasses.fromCache)
        assertEquals(ts, cachedClasses.cachedAt)
        assertEquals(sampleClasses, cachedClasses.data)

        val cachedPupils = coordinator.getClassPupils(31, serverA, teacherA.id) {
            throw ApiException.NetworkError("Offline")
        }
        assertTrue(cachedPupils.fromCache)
        assertEquals(ts, cachedPupils.cachedAt)
        assertEquals(samplePupils3A, cachedPupils.data)

        val cachedTags = coordinator.getBehaviorTags(null, serverA, teacherA.id) {
            throw ApiException.NetworkError("Offline")
        }
        assertTrue(cachedTags.fromCache)
        assertEquals(ts, cachedTags.cachedAt)
        assertEquals(sampleTags, cachedTags.data)

        // Uncached class throws NetworkError instead of returning another class's pupils.
        var threwForUncached = false
        try {
            coordinator.getClassPupils(22, serverA, teacherA.id) {
                throw ApiException.NetworkError("Offline")
            }
        } catch (_: ApiException.NetworkError) {
            threwForUncached = true
        }
        assertTrue(threwForUncached)

        // Different teacher on same device cannot see teacherA's cached roster.
        assertNull(cache.loadClasses(serverA, teacherB.id))
        assertNull(cache.loadClassPupils(31, serverA, teacherB.id))
        assertTrue(cache.cachedClassIds(serverA, teacherB.id).isEmpty())

        // Same teacher on different server URL cannot see serverA's cached roster.
        assertNull(cache.loadClasses(serverB, teacherA.id))
        assertNull(cache.loadClassPupils(31, serverB, teacherA.id))

        // Explicit clearAll (logout / server URL change) wipes everything from disk.
        coordinator.clearAll()
        assertNotNull(teacherA)
        assertNull(cache.loadClasses(serverA, teacherA.id))
        assertNull(cache.loadClassPupils(31, serverA, teacherA.id))
        assertNull(cache.loadBehaviorTags(null, serverA, teacherA.id))
        assertTrue(cache.cachedClassIds(serverA, teacherA.id).isEmpty())
    }
}
