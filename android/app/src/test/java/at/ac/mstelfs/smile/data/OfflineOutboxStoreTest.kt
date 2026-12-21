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
    fun decodesLegacyPersistedOutboxJsonWithoutDataLoss() {
        val file = File(tempFolder.root, "smile_offline_outbox.json")
        // Legacy format before status/pupilName/className/detail/lastError/retryCount existed
        file.writeText(
            """
            [
              {
                "id": "outbox-legacy-1",
                "kind": "card",
                "label": "Karte (green) für Schüler #101",
                "classId": 3,
                "path": "/cards",
                "createdAt": 1700000000000,
                "payload": {
                  "type": "issueCard",
                  "pupilId": 101,
                  "classId": 3,
                  "cardType": "green",
                  "note": "Hilfsbereit"
                }
              }
            ]
            """.trimIndent(),
        )

        val store = OfflineOutboxStore(file)
        assertEquals(1, store.getTotalCount())
        assertEquals(1, store.getPendingCount())
        assertEquals(0, store.getFailedCount())
        val entry = store.getEntries().single()
        assertEquals("outbox-legacy-1", entry.id)
        assertEquals(OutboxEntryStatus.Pending, entry.status)
        assertEquals(null, entry.lastError)
        assertEquals(null, entry.pupilName)
        assertEquals(0, entry.retryCount)
    }

    @Test
    fun isolatesPermanentClientErrorAsFailedAndContinuesFlushingRemainingPendingEntries() = runBlocking {
        val file = File(tempFolder.root, "outbox.json")
        val store = OfflineOutboxStore(file, onlineProvider = { true })
        val failedEntry = store.enqueue(
            kind = OutboxMutationKind.CardRevoke,
            label = "Karte zurückziehen",
            path = "/cards/c-1/revoke",
            pupilName = "Mia Gruber",
            className = "2b",
            detail = "Gelbe Karte widerrufen",
            payload = OutboxPayload.RevokeCard("c-1"),
        )
        val validEntry1 = store.enqueue(
            kind = OutboxMutationKind.Timeout,
            label = "Time-Out für Lukas Berger",
            path = "/timeouts",
            classId = 3,
            pupilName = "Lukas Berger",
            className = "3a",
            detail = "Aufgabe: Arbeitsblatt S. 14",
            payload = OutboxPayload.SendToTimeout(101, 3, "Arbeitsblatt S. 14"),
        )
        val validEntry2 = store.enqueue(
            kind = OutboxMutationKind.TimeoutCheckIn,
            label = "Ankunft bestätigen",
            path = "/timeouts/to-1/check-in",
            pupilName = "Emma Leitner",
            className = "3a",
            payload = OutboxPayload.CheckInTimeout("to-1"),
        )

        val executed = mutableListOf<String>()
        val result = store.flush { entry ->
            executed.add(entry.id)
            if (entry.id == failedEntry.id) {
                throw ApiException.ServerError(400, "Karte wurde bereits zurückgezogen.", null)
            }
        }

        assertEquals(listOf(failedEntry.id, validEntry1.id, validEntry2.id), executed)
        assertEquals(2, result.sentCount)
        assertEquals(0, result.remainingCount)
        assertEquals(1, result.failedEntries.size)
        assertEquals(1, store.getFailedCount())
        assertEquals(0, store.getPendingCount())
        assertEquals(1, store.getTotalCount())

        val persisted = OfflineOutboxStore(file).getEntries().single()
        assertEquals(failedEntry.id, persisted.id)
        assertEquals(OutboxEntryStatus.Failed, persisted.status)
        assertEquals("Karte wurde bereits zurückgezogen.", persisted.lastError)
        assertEquals("Mia Gruber", persisted.pupilName)
        assertEquals("2b", persisted.className)
        assertEquals(1, persisted.retryCount)
    }

    @Test
    fun retryEntryAndClearFailedManageFailedEntries() = runBlocking {
        val file = File(tempFolder.root, "outbox.json")
        val store = OfflineOutboxStore(file, onlineProvider = { true })
        val e1 = store.enqueue(
            kind = OutboxMutationKind.TimeoutResolve,
            label = "Time-Out beenden",
            path = "/timeouts/t1/resolve",
            payload = OutboxPayload.ResolveTimeout("t1", "Erledigt"),
        )
        val e2 = store.enqueue(
            kind = OutboxMutationKind.TimeoutNoShow,
            label = "Nicht erschienen",
            path = "/timeouts/t2/no-show",
            payload = OutboxPayload.MarkTimeoutNoShow("t2", null),
        )

        // Both fail permanently
        store.flush { throw ApiException.ServerError(400, "Bereits abgeschlossen", null) }
        assertEquals(2, store.getFailedCount())
        assertEquals(0, store.getPendingCount())

        // Retry single entry e1 -> succeeds, e2 remains failed
        val retryResult = store.retryEntry(e1.id) { entry ->
            if (entry.id != e1.id) throw AssertionError("Should only retry e1")
        }
        assertEquals(1, retryResult.sentCount)
        assertEquals(1, store.getFailedCount())
        assertEquals(e2.id, store.getEntries().single().id)

        // Clear remaining failed entries
        val cleared = store.clearFailed()
        assertEquals(1, cleared)
        assertEquals(0, store.getTotalCount())
        assertEquals(0, store.getFailedCount())
    }

    @Test
    fun attachesIdempotencyKeyHeaderToReplayRequests() {
        val withKey = ApiClient.buildHttpRequest(
            baseUrl = "https://smile.schule.intern",
            path = "/cards",
            method = "POST",
            bodyJson = """{"pupilId":1}""",
            idempotencyKey = "outbox-12345-abc",
        )
        assertEquals("outbox-12345-abc", withKey.header("Idempotency-Key"))
        assertEquals("POST", withKey.method)

        val withoutKey = ApiClient.buildHttpRequest(
            baseUrl = "https://smile.schule.intern",
            path = "/cards",
            method = "POST",
            bodyJson = """{"pupilId":1}""",
            idempotencyKey = null,
        )
        assertEquals(null, withoutKey.header("Idempotency-Key"))
    }

    @Test
    fun discardWithUndoRestoresChronologicalPositionAndPreservesStatusAndError() = runBlocking {
        val file = File(tempFolder.root, "outbox.json")
        val store = OfflineOutboxStore(file, onlineProvider = { true })
        val e1 = store.enqueue(
            kind = OutboxMutationKind.Card,
            label = "Karte 1",
            path = "/cards",
            payload = OutboxPayload.IssueCard(101, 1, "green"),
        )
        val e2 = store.enqueue(
            kind = OutboxMutationKind.Note,
            label = "Notiz 2",
            path = "/cards/c1/note",
            payload = OutboxPayload.UpdateCardNote("c1", "Text"),
        )
        val e3 = store.enqueue(
            kind = OutboxMutationKind.Card,
            label = "Karte 3",
            path = "/cards",
            payload = OutboxPayload.IssueCard(103, 1, "yellow"),
        )

        // Fail e1 and e2, keep e3 pending via network error
        store.flush { entry ->
            when (entry.id) {
                e1.id -> throw ApiException.ServerError(400, "Fehler 1", null)
                e2.id -> throw ApiException.ServerError(400, "Validierungsfehler", null)
                else -> throw ApiException.NetworkError("Offline")
            }
        }
        assertEquals(listOf(e1.id, e2.id, e3.id), store.getEntries().map { it.id })

        // Soft-delete e2 -> hidden immediately and exposed in snapshot.pendingDiscard
        val discarded = store.discardWithUndo(e2.id, undoWindowMs = 7_000L)
        assertEquals(e2.id, discarded?.id)
        assertEquals(e2.id, store.snapshot.value.pendingDiscard?.id)
        assertEquals(listOf(e1.id, e3.id), store.getEntries().map { it.id })

        // Undo restores e2 to middle with Failed status and lastError preserved
        val restored = store.undoPendingDiscard()
        assertEquals(e2.id, restored?.id)
        assertEquals(null, store.snapshot.value.pendingDiscard)
        assertEquals(listOf(e1.id, e2.id, e3.id), store.getEntries().map { it.id })
        assertEquals(OutboxEntryStatus.Failed, store.getEntries()[1].status)
        assertEquals("Validierungsfehler", store.getEntries()[1].lastError)

        // Persisted across restart
        val reloaded = OfflineOutboxStore(file)
        assertEquals(listOf(e1.id, e2.id, e3.id), reloaded.getEntries().map { it.id })
        assertEquals("Validierungsfehler", reloaded.getEntries()[1].lastError)
    }

    @Test
    fun secondDiscardCommitsFirstAndExpiryCommitsDeletion() = runBlocking {
        val file = File(tempFolder.root, "outbox.json")
        val store = OfflineOutboxStore(file, onlineProvider = { false })
        val e1 = store.enqueue(
            kind = OutboxMutationKind.Card,
            label = "Eintrag 1",
            path = "/cards",
            payload = OutboxPayload.IssueCard(101, 1, "green"),
        )
        val e2 = store.enqueue(
            kind = OutboxMutationKind.Card,
            label = "Eintrag 2",
            path = "/cards",
            payload = OutboxPayload.IssueCard(102, 1, "yellow"),
        )

        // Soft-delete e1 then replace with e2 -> e1 commits immediately
        assertTrue(store.discardWithUndo(e1.id, undoWindowMs = 7_000L) != null)
        assertTrue(store.discardWithUndo(e2.id, undoWindowMs = 50L) != null)
        assertEquals(e2.id, store.snapshot.value.pendingDiscard?.id)
        assertEquals(null, store.undoPendingDiscard(expectedId = e1.id))

        // Wait for short undo window to expire -> e2 commits permanently
        kotlinx.coroutines.delay(200L)
        assertEquals(null, store.snapshot.value.pendingDiscard)
        assertEquals(null, store.undoPendingDiscard())
        assertEquals(0, store.getTotalCount())

        val reloaded = OfflineOutboxStore(file)
        assertEquals(0, reloaded.getTotalCount())
    }
}
