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
    fun outboxPayloadSerializesOptionalIntakeFieldsAndPreservesLegacyBackwardsCompatibility() {
        val file = File(tempFolder.root, "outbox-intake.json")
        val store1 = OfflineOutboxStore(file)
        store1.enqueue(
            kind = OutboxMutationKind.Timeout,
            label = "Time-Out Walk-In",
            path = "/timeouts",
            classId = 3,
            payload = OutboxPayload.SendToTimeout(
                pupilId = 42,
                classId = 3,
                taskAssignment = "Arbeitsblatt S. 18",
                tagId = "tag-disrupt",
                sentByTeacherId = 7,
                arrived = true,
                confirmDuplicateDay = true,
            ),
        )
        store1.enqueue(
            kind = OutboxMutationKind.Cooldown,
            label = "Cool-Down Walk-In",
            path = "/timeouts",
            classId = 3,
            payload = OutboxPayload.SendToCooldown(
                pupilId = 43,
                classId = 3,
                note = "Kurze Pause",
                tagId = null,
                sentByTeacherId = 8,
                arrived = false,
            ),
        )

        val store2 = OfflineOutboxStore(file)
        val entries = store2.getEntries()
        assertEquals(2, entries.size)
        val timeoutPayload = entries[0].payload as OutboxPayload.SendToTimeout
        assertEquals(7, timeoutPayload.sentByTeacherId)
        assertEquals(true, timeoutPayload.arrived)
        assertEquals(true, timeoutPayload.confirmDuplicateDay)

        val cooldownPayload = entries[1].payload as OutboxPayload.SendToCooldown
        assertEquals(8, cooldownPayload.sentByTeacherId)
        assertEquals(false, cooldownPayload.arrived)

        // Legacy persisted JSON without the new optional fields must still deserialize cleanly.
        val legacyFile = File(tempFolder.root, "outbox-legacy.json")
        legacyFile.writeText(
            """
            [
              {
                "id": "legacy-1",
                "kind": "timeout",
                "label": "Legacy Time-Out",
                "path": "/timeouts",
                "createdAt": 1700000000000,
                "payload": {
                  "type": "sendToTimeout",
                  "pupilId": 10,
                  "classId": 1,
                  "taskAssignment": "Buch S. 5"
                }
              },
              {
                "id": "legacy-2",
                "kind": "cooldown",
                "label": "Legacy Cool-Down",
                "path": "/timeouts",
                "createdAt": 1700000001000,
                "payload": {
                  "type": "sendToCooldown",
                  "pupilId": 11,
                  "classId": 1
                }
              }
            ]
            """.trimIndent()
        )
        val legacyStore = OfflineOutboxStore(legacyFile)
        assertEquals(2, legacyStore.getEntries().size)
        val legacyTimeout = legacyStore.getEntries()[0].payload as OutboxPayload.SendToTimeout
        assertEquals(null, legacyTimeout.sentByTeacherId)
        assertEquals(null, legacyTimeout.arrived)
        assertEquals(null, legacyTimeout.confirmDuplicateDay)
        val legacyCooldown = legacyStore.getEntries()[1].payload as OutboxPayload.SendToCooldown
        assertEquals(null, legacyCooldown.sentByTeacherId)
        assertEquals(null, legacyCooldown.arrived)
    }
}
