package at.ac.mstelfs.smile.data

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class OfflineOutboxServiceTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun rejectsDisallowedAuthAndRestorePaths() {
        val disallowed = listOf(
            "/auth/login",
            "/api/auth/login",
            "/auth/logout",
            "/api/auth/logout/all",
            "/auth/password",
            "/api/auth/password",
            "/backup/restore",
            "/api/backup/restore/latest",
        )
        for (path in disallowed) {
            assertTrue("Expected $path to be disallowed", OfflineOutboxService.isDisallowedPath(path))
        }

        val allowed = listOf(
            "/cards",
            "/cards/abc/revoke",
            "/timeouts",
            "/timeouts/123/resolve",
        )
        for (path in allowed) {
            assertFalse("Expected $path to be allowed", OfflineOutboxService.isDisallowedPath(path))
        }

        val service = OfflineOutboxService(
            storageDir = tempFolder.newFolder("disallowed"),
            executor = {},
        )
        service.configureScope("teacher1", "https://172.16.1.11")

        var threw = false
        try {
            service.enqueue(
                OutboxEntry(
                    kind = OutboxMutationKind.IssueCard,
                    label = "Login",
                    path = "/auth/login",
                )
            )
        } catch (_: IllegalArgumentException) {
            threw = true
        }
        assertTrue("Enqueueing /auth/login must throw", threw)
        assertEquals(0, service.state.value.pendingCount)
    }

    @Test
    fun persistsAtomicallyAcrossRestartsAndIsolatesScopes() {
        val dir = tempFolder.newFolder("persist")
        val service1 = OfflineOutboxService(storageDir = dir, executor = {})
        service1.setOnlineForTesting(false)
        service1.configureScope("ms", "https://172.16.1.11")

        service1.enqueue(
            OutboxEntry(
                id = "e1",
                kind = OutboxMutationKind.IssueCard,
                label = "Gelbe Karte für Lukas Berger",
                path = "/cards",
                bodyJson = """{"pupilId":1,"classId":2,"cardType":"yellow"}""",
                pupilId = 1,
                cardType = "yellow",
            )
        )
        service1.enqueue(
            OutboxEntry(
                id = "e2",
                kind = OutboxMutationKind.SendToTimeout,
                label = "Time-Out für Lukas Berger",
                path = "/timeouts",
                bodyJson = """{"pupilId":1,"classId":2,"kind":"timeout","taskAssignment":"S. 42"}""",
                pupilId = 1,
            )
        )
        assertEquals(2, service1.state.value.pendingCount)

        // Simulate app restart with a fresh OfflineOutboxService instance
        val service2 = OfflineOutboxService(storageDir = dir, executor = {})
        service2.setOnlineForTesting(false)
        service2.configureScope("ms", "https://172.16.1.11")
        assertEquals(listOf("e1", "e2"), service2.state.value.pendingEntries.map { it.id })

        // Different username or server URL must not see ms's entries
        service2.configureScope("other_teacher", "https://172.16.1.11")
        assertEquals(0, service2.state.value.pendingCount)

        service2.configureScope("ms", "https://other.schule.intern")
        assertEquals(0, service2.state.value.pendingCount)

        // Switching back restores original entries
        service2.configureScope("ms", "https://172.16.1.11")
        assertEquals(2, service2.state.value.pendingCount)
    }

    @Test
    fun replaysInFifoOrderOnFlush() = runBlocking {
        val dir = tempFolder.newFolder("fifo")
        val executed = mutableListOf<String>()
        val service = OfflineOutboxService(
            storageDir = dir,
            executor = { entry -> executed.add(entry.id) },
        )
        service.setOnlineForTesting(false)
        service.configureScope("ms", "https://172.16.1.11")

        service.enqueue(OutboxEntry(id = "first", kind = OutboxMutationKind.IssueCard, label = "1", path = "/cards"))
        service.enqueue(OutboxEntry(id = "second", kind = OutboxMutationKind.RevokeCard, label = "2", path = "/cards/c1/revoke"))
        service.enqueue(OutboxEntry(id = "third", kind = OutboxMutationKind.ResolveTimeout, label = "3", path = "/timeouts/t1/resolve"))

        // Offline flush does nothing
        val offlineResult = service.flush()
        assertEquals(0, offlineResult.sentCount)
        assertEquals(3, offlineResult.remainingCount)

        // Online flush replays in exact FIFO order
        service.setOnlineForTesting(true)
        val onlineResult = service.flush()
        assertEquals(3, onlineResult.sentCount)
        assertEquals(0, onlineResult.remainingCount)
        assertEquals(listOf("first", "second", "third"), executed)
        assertEquals(1, service.state.value.syncRevision)
    }

    @Test
    fun pausesOnNetworkErrorAndDropsNonRecoverable4xxWithoutBlockingQueue() = runBlocking {
        val dir = tempFolder.newFolder("errors")
        val executed = mutableListOf<String>()
        var failSecondWithNetwork = true

        val service = OfflineOutboxService(
            storageDir = dir,
            executor = { entry ->
                executed.add(entry.id)
                when (entry.id) {
                    "bad403" -> throw ApiException.ServerError(403, "Keine Berechtigung", "FORBIDDEN")
                    "netErr" -> if (failSecondWithNetwork) {
                        throw ApiException.NetworkError("Offline", isOfflineOrTransient = true)
                    }
                    else -> Unit
                }
            },
        )
        service.setOnlineForTesting(false)
        service.configureScope("ms", "https://172.16.1.11")

        service.enqueue(OutboxEntry(id = "bad403", kind = OutboxMutationKind.RevokeCard, label = "Karte widerrufen", path = "/cards/1/revoke"))
        service.enqueue(OutboxEntry(id = "okAfter403", kind = OutboxMutationKind.IssueCard, label = "Grüne Karte", path = "/cards"))
        service.enqueue(OutboxEntry(id = "netErr", kind = OutboxMutationKind.SendToCooldown, label = "Cool-Down", path = "/timeouts"))
        service.enqueue(OutboxEntry(id = "afterNetErr", kind = OutboxMutationKind.ResolveTimeout, label = "Abschließen", path = "/timeouts/2/resolve"))

        service.setOnlineForTesting(true)
        val firstFlush = service.flush()

        // bad403 dropped into failedEntries, okAfter403 sent, netErr paused queue preserving FIFO for netErr + afterNetErr
        assertEquals(1, firstFlush.sentCount)
        assertEquals(2, firstFlush.remainingCount)
        assertEquals(1, firstFlush.failed.size)
        assertEquals("bad403", firstFlush.failed.first().entry.id)
        assertEquals(403, firstFlush.failed.first().statusCode)
        assertEquals(listOf("netErr", "afterNetErr"), service.state.value.pendingEntries.map { it.id })
        assertEquals(1, service.state.value.failedCount)

        // When network recovers, remaining items replay in FIFO order
        failSecondWithNetwork = false
        val secondFlush = service.flush()
        assertEquals(2, secondFlush.sentCount)
        assertEquals(0, secondFlush.remainingCount)
        assertEquals(listOf("bad403", "okAfter403", "netErr", "netErr", "afterNetErr"), executed)

        // Discarding failed item removes it
        assertTrue(service.discardFailed("bad403"))
        assertEquals(0, service.state.value.failedCount)
    }

    @Test
    fun clearsMemoryAndDiskOn401AndClearAll() = runBlocking {
        val dir = tempFolder.newFolder("auth401")
        var sessionExpiredCalled = false
        val service = OfflineOutboxService(
            storageDir = dir,
            executor = { throw ApiException.Unauthorized("Sitzung abgelaufen") },
            onSessionExpired = { sessionExpiredCalled = true },
        )
        service.setOnlineForTesting(false)
        service.configureScope("ms", "https://172.16.1.11")
        service.enqueue(OutboxEntry(id = "c1", kind = OutboxMutationKind.IssueCard, label = "Karte", path = "/cards"))
        service.enqueue(OutboxEntry(id = "c2", kind = OutboxMutationKind.IssueCard, label = "Karte 2", path = "/cards"))
        assertEquals(2, service.state.value.pendingCount)

        service.setOnlineForTesting(true)
        service.flush()

        assertTrue(sessionExpiredCalled)
        assertEquals(0, service.state.value.pendingCount)
        assertEquals(0, service.state.value.failedCount)

        // Recreating service must see an empty disk queue
        val reloaded = OfflineOutboxService(storageDir = dir, executor = {})
        reloaded.setOnlineForTesting(false)
        reloaded.configureScope("ms", "https://172.16.1.11")
        assertEquals(0, reloaded.state.value.pendingCount)
    }
}
