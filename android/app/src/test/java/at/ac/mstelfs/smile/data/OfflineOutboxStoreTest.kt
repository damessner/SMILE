package at.ac.mstelfs.smile.data

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class OfflineOutboxStoreTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun persistsQueuedEntriesAcrossRestarts() {
        val file = File(tempFolder.root, "outbox.json")
        val store1 = OfflineOutboxStore(file)
        store1.enqueue(
            kind = OutboxMutationKind.Card,
            label = "Grüne Karte",
            path = "/cards",
            classId = 1,
            payload = OutboxPayload.IssueCard(101, 1, "green", "Super", "tag-1"),
        )
        store1.enqueue(
            kind = OutboxMutationKind.Note,
            label = "Notiz aktualisieren",
            path = "/cards/c1/note",
            payload = OutboxPayload.UpdateCardNote("c1", "Neu", "tag-1", includeTagId = true),
        )
        assertEquals(2, store1.getPendingCount())

        // Simulate app restart with a fresh instance reading the same file
        val store2 = OfflineOutboxStore(file)
        assertEquals(2, store2.getPendingCount())
        assertEquals(OutboxMutationKind.Card, store2.getEntries()[0].kind)
        assertEquals(OutboxMutationKind.Note, store2.getEntries()[1].kind)
    }

    @Test
    fun rejectsDisallowedAuthAndRestorePaths() {
        val file = File(tempFolder.root, "outbox.json")
        val store = OfflineOutboxStore(file)
        val disallowed = listOf(
            "/auth/login",
            "/api/auth/login",
            "/auth/logout",
            "/auth/password",
            "/backup/restore",
            "/api/backup/restore/latest",
        )
        for (path in disallowed) {
            var threw = false
            try {
                store.enqueue(
                    kind = OutboxMutationKind.Card,
                    label = "Forbidden",
                    path = path,
                    payload = OutboxPayload.IssueCard(1, 1, "green"),
                )
            } catch (_: IllegalArgumentException) {
                threw = true
            }
            assertTrue("Expected path $path to be rejected", threw)
        }
        assertEquals(0, store.getPendingCount())
    }

    @Test
    fun flushesSequentiallyInFifoOrderAndStopsOnNetworkError() = runBlocking {
        val file = File(tempFolder.root, "outbox.json")
        val store = OfflineOutboxStore(file, onlineProvider = { true })
        store.enqueue(
            kind = OutboxMutationKind.Card,
            label = "1",
            path = "/cards",
            classId = 1,
            payload = OutboxPayload.IssueCard(101, 1, "green"),
        )
        store.enqueue(
            kind = OutboxMutationKind.Note,
            label = "2",
            path = "/cards/c1/note",
            payload = OutboxPayload.UpdateCardNote("c1", "Updated"),
        )
        store.enqueue(
            kind = OutboxMutationKind.Rating,
            label = "3",
            path = "/evaluations/status",
            classId = 1,
            payload = OutboxPayload.SaveProposedRank(101, 1, "D", "Meister"),
        )

        val executed = mutableListOf<String>()
        val result1 = store.flush { entry ->
            if (entry.label == "2") {
                throw ApiException.NetworkError("Offline")
            }
            executed.add(entry.label)
        }

        assertEquals(listOf("1"), executed)
        assertEquals(1, result1.sentCount)
        assertEquals(2, result1.remainingCount)
        assertEquals("2", store.getEntries().first().label)

        // Now network recovers -> remaining 2 items flush in order
        val result2 = store.flush { entry ->
            executed.add(entry.label)
        }
        assertEquals(listOf("1", "2", "3"), executed)
        assertEquals(2, result2.sentCount)
        assertEquals(0, result2.remainingCount)
        assertEquals(0, store.getPendingCount())
    }

    @Test
    fun dropsLockedClassRatingsOnConferenceLockErrorWithoutDroppingCards() = runBlocking {
        val file = File(tempFolder.root, "outbox.json")
        val store = OfflineOutboxStore(file, onlineProvider = { true })
        store.enqueue(
            kind = OutboxMutationKind.Rating,
            label = "rating-class-1-a",
            path = "/evaluations/status",
            classId = 1,
            payload = OutboxPayload.SaveProposedRank(101, 1, "D", "Meister"),
        )
        store.enqueue(
            kind = OutboxMutationKind.Rating,
            label = "rating-class-1-b",
            path = "/evaluations/submit",
            classId = 1,
            payload = OutboxPayload.SubmitEvaluation(102, 1, "D", "Geselle"),
        )
        store.enqueue(
            kind = OutboxMutationKind.Card,
            label = "card-class-1",
            path = "/cards",
            classId = 1,
            payload = OutboxPayload.IssueCard(101, 1, "green"),
        )

        val executed = mutableListOf<String>()
        val result = store.flush { entry ->
            if (entry.kind == OutboxMutationKind.Rating && entry.classId == 1) {
                throw ApiException.ServerError(423, "Konferenz gesperrt", "CLASS_CONFERENCE_LOCKED")
            }
            executed.add(entry.label)
        }

        assertEquals(listOf("card-class-1"), executed)
        assertEquals(1, result.sentCount)
        assertEquals(0, result.remainingCount)
        assertTrue(result.lockedClassIds.contains(1))
    }

    @Test
    fun clearsQueueOnSessionExpiry() = runBlocking {
        val file = File(tempFolder.root, "outbox.json")
        val store = OfflineOutboxStore(file, onlineProvider = { true })
        store.enqueue(
            kind = OutboxMutationKind.Card,
            label = "card-1",
            path = "/cards",
            classId = 1,
            payload = OutboxPayload.IssueCard(101, 1, "green"),
        )
        store.enqueue(
            kind = OutboxMutationKind.Note,
            label = "note-2",
            path = "/cards/c1/note",
            payload = OutboxPayload.UpdateCardNote("c1", "Test"),
        )

        val result = store.flush {
            throw ApiException.Unauthorized("Sitzung abgelaufen")
        }

        assertEquals(0, result.sentCount)
        assertEquals(0, store.getPendingCount())
        assertFalse(OfflineOutboxStore(file).getEntries().isNotEmpty())
    }

    @Test
    fun movesNonRecoverable4xxToFailedEntriesAndContinuesFlushing() = runBlocking {
        val file = File(tempFolder.root, "outbox.json")
        val store = OfflineOutboxStore(file, onlineProvider = { true })
        store.enqueue(
            kind = OutboxMutationKind.RevokeCard,
            label = "Karte widerrufen (Max)",
            path = "/cards/c1",
            payload = OutboxPayload.RevokeCard(cardId = "c1", pupilId = 101),
        )
        store.enqueue(
            kind = OutboxMutationKind.ResolveTimeout,
            label = "Lernwerkstatt abschließen (Anna)",
            path = "/timeouts/t1/resolve",
            payload = OutboxPayload.ResolveTimeout(timeoutId = "t1", resolutionNote = "Fertig"),
        )

        val executed = mutableListOf<String>()
        val result = store.flush { entry ->
            executed.add(entry.label)
            if (entry.kind == OutboxMutationKind.RevokeCard) {
                throw ApiException.ServerError(404, "Karte nicht gefunden", null)
            }
        }

        assertEquals(2, executed.size)
        assertEquals(1, result.sentCount)
        assertEquals(0, result.remainingCount)
        assertEquals(0, store.getPendingCount())
        assertEquals(1, store.snapshot.value.failedEntries.size)
        assertEquals("Karte widerrufen (Max)", store.snapshot.value.failedEntries[0].label)
        assertEquals(1, store.snapshot.value.syncRevision)

        val failedId = store.snapshot.value.failedEntries[0].id
        store.discardFailed(failedId)
        assertEquals(0, store.snapshot.value.failedEntries.size)
    }

    @Test
    fun isolatesOutboxStorageAcrossUserScopes() {
        val baseFile = File(tempFolder.root, "outbox.json")
        val store = OfflineOutboxStore(baseFile, onlineProvider = { true })
        store.configureScope("teacherA", "https://school1.example")
        store.enqueue(
            kind = OutboxMutationKind.SendToTimeout,
            label = "Time-Out (Max)",
            path = "/timeouts",
            classId = 1,
            payload = OutboxPayload.SendToTimeout(pupilId = 101, classId = 1, taskAssignment = "Seite 10"),
        )
        assertEquals(1, store.getPendingCount())

        // Switching to another user loads a separate empty scope
        store.configureScope("teacherB", "https://school1.example")
        assertEquals(0, store.getPendingCount())

        // Switching back restores teacherA's queued entry
        store.configureScope("teacherA", "https://school1.example")
        assertEquals(1, store.getPendingCount())
        assertEquals(OutboxMutationKind.SendToTimeout, store.getEntries()[0].kind)
    }
}
