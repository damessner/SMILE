package at.ac.mstelfs.smile.data

import kotlinx.coroutines.runBlocking
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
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
        assertEquals(0, store.getFailedCount())
        assertFalse(OfflineOutboxStore(file).getEntries().isNotEmpty())
    }

    @Test
    fun permanentServerErrorMarksOnlyThatEntryFailedAndFlushesLaterPendingEntries() = runBlocking {
        val file = File(tempFolder.root, "outbox.json")
        val store = OfflineOutboxStore(file, onlineProvider = { true })
        val failedTarget = store.enqueue(
            kind = OutboxMutationKind.Card,
            label = "Grüne Karte vergeben",
            path = "/cards",
            classId = 1,
            payload = OutboxPayload.IssueCard(101, 1, "green", "Mitarbeit"),
        )
        store.enqueue(
            kind = OutboxMutationKind.Note,
            label = "Kartennotiz aktualisieren",
            path = "/cards/c1/note",
            payload = OutboxPayload.UpdateCardNote("c1", "Korrigiert"),
        )
        store.enqueue(
            kind = OutboxMutationKind.Card,
            label = "Sammelvergabe (2 Schüler*innen)",
            path = "/cards/bulk",
            classId = 1,
            payload = OutboxPayload.IssueBulkCards(
                items = listOf(BulkCardTarget(101, 1), BulkCardTarget(102, 1)),
                cardType = "green",
                note = "Gut",
            ),
        )

        val executedPaths = mutableListOf<String>()
        val result = store.flush { entry ->
            executedPaths.add(entry.path)
            if (entry.id == failedTarget.id) {
                throw ApiException.ServerError(409, "Konflikt beim Speichern der Karte.", "CONFLICT")
            }
        }

        assertEquals(listOf("/cards", "/cards/c1/note", "/cards/bulk"), executedPaths)
        assertEquals(2, result.sentCount)
        assertEquals(0, result.remainingCount)
        assertEquals(1, result.failedEntries.size)
        assertEquals(0, store.getPendingCount())
        assertEquals(1, store.getFailedCount())
        assertEquals(0, store.snapshot.value.pendingCount)
        assertEquals(1, store.snapshot.value.failedCount)

        val storedEntry = store.getEntries().single()
        assertEquals(failedTarget.id, storedEntry.id)
        assertEquals(OutboxEntryStatus.Failed, storedEntry.status)
        assertEquals(1, storedEntry.attempts)
        assertEquals("Konflikt beim Speichern der Karte.", storedEntry.lastError)

        // Verify persisted failed state survives restart
        val reloaded = OfflineOutboxStore(file, onlineProvider = { true })
        assertEquals(0, reloaded.getPendingCount())
        assertEquals(1, reloaded.getFailedCount())
        assertEquals(OutboxEntryStatus.Failed, reloaded.getEntries().single().status)
        assertEquals("Konflikt beim Speichern der Karte.", reloaded.getEntries().single().lastError)
    }

    @Test
    fun retryRetryAllFailedAndDiscardUpdatePersistedStateAndFailedCount() = runBlocking {
        val file = File(tempFolder.root, "outbox.json")
        val store = OfflineOutboxStore(file, onlineProvider = { true })
        val first = store.enqueue(
            kind = OutboxMutationKind.Card,
            label = "Karte 1",
            path = "/cards",
            classId = 1,
            payload = OutboxPayload.IssueCard(101, 1, "green"),
        )
        val second = store.enqueue(
            kind = OutboxMutationKind.Note,
            label = "Notiz 2",
            path = "/cards/c2/note",
            payload = OutboxPayload.UpdateCardNote("c2", "Text"),
        )
        val third = store.enqueue(
            kind = OutboxMutationKind.Card,
            label = "Karte 3",
            path = "/cards",
            classId = 1,
            payload = OutboxPayload.IssueCard(102, 1, "yellow"),
        )

        store.flush {
            throw ApiException.ServerError(400, "Ungültige Eingabe", "BAD_REQUEST")
        }
        assertEquals(3, store.getFailedCount())
        assertEquals(0, store.getPendingCount())

        // Discard second entry
        assertTrue(store.discard(second.id))
        assertEquals(2, store.getFailedCount())
        assertEquals(2, OfflineOutboxStore(file).getFailedCount())

        // Retry first entry individually
        val retryResult = store.retry(first.id) { entry ->
            if (entry.id != first.id) {
                throw ApiException.ServerError(400, "Noch fehlerhaft", "BAD_REQUEST")
            }
        }
        assertEquals(1, retryResult.sentCount)
        assertEquals(1, store.getFailedCount())
        assertEquals(listOf(third.id), store.getEntries().map { it.id })
        assertEquals(listOf(third.id), OfflineOutboxStore(file).getEntries().map { it.id })

        // Retry all remaining failed entries
        val retryAllResult = store.retryAllFailed { /* succeeds */ }
        assertEquals(1, retryAllResult.sentCount)
        assertEquals(0, store.getFailedCount())
        assertEquals(0, store.getPendingCount())
        assertTrue(OfflineOutboxStore(file).getEntries().isEmpty())
    }

    @Test
    fun decodesLegacyOutboxJsonWithoutStatusAsPending() {
        val file = File(tempFolder.root, "legacy_outbox.json")
        file.writeText(
            """
            [
              {
                "id": "outbox-legacy-1",
                "kind": "card",
                "label": "Grüne Karte vergeben",
                "classId": 3,
                "path": "/cards",
                "createdAt": 1736929800000,
                "payload": {
                  "type": "issueCard",
                  "pupilId": 42,
                  "classId": 3,
                  "cardType": "green",
                  "note": "Tolle Mitarbeit"
                }
              }
            ]
            """.trimIndent()
        )

        val store = OfflineOutboxStore(file)
        assertEquals(1, store.getEntries().size)
        assertEquals(1, store.getPendingCount())
        assertEquals(0, store.getFailedCount())
        val entry = store.getEntries().single()
        assertEquals("outbox-legacy-1", entry.id)
        assertEquals(OutboxEntryStatus.Pending, entry.status)
        assertEquals(0, entry.attempts)
        assertNull(entry.lastError)
    }

    @Test
    fun replayOutboxEntrySendsIdempotencyKeyHeader() = runBlocking {
        val file = File(tempFolder.root, "idempotency_outbox.json")
        val capturedRequests = mutableListOf<Request>()
        val client = OkHttpClient.Builder()
            .addInterceptor(Interceptor { chain ->
                val req = chain.request()
                capturedRequests.add(req)
                val body = if (req.url.encodedPath.endsWith("/cards/bulk")) {
                    """{"cards":[],"alertTriggered":false,"alertPupilIds":[]}"""
                } else {
                    "{}"
                }
                Response.Builder()
                    .request(req)
                    .protocol(Protocol.HTTP_1_1)
                    .code(200)
                    .message("OK")
                    .body(body.toResponseBody("application/json".toMediaType()))
                    .build()
            })
            .build()

        val prefs = TestSharedPreferences()
        val store = OfflineOutboxStore(file, onlineProvider = { true })
        val apiClient = ApiClient(prefs = prefs, httpClient = client, outboxStore = store)

        val cardEntry = store.enqueue(
            kind = OutboxMutationKind.Card,
            label = "Grüne Karte vergeben",
            path = "/cards",
            classId = 1,
            payload = OutboxPayload.IssueCard(101, 1, "green", "Super"),
        )
        val bulkEntry = store.enqueue(
            kind = OutboxMutationKind.Card,
            label = "Sammelvergabe (1 Schüler*in)",
            path = "/cards/bulk",
            classId = 1,
            payload = OutboxPayload.IssueBulkCards(
                items = listOf(BulkCardTarget(101, 1)),
                cardType = "green",
                note = "Gut",
            ),
        )
        val noteEntry = store.enqueue(
            kind = OutboxMutationKind.Note,
            label = "Kartennotiz aktualisieren",
            path = "/cards/c1/note",
            payload = OutboxPayload.UpdateCardNote("c1", "Notiz"),
        )

        val result = apiClient.outbox.flush()
        assertEquals(3, result.sentCount)
        assertEquals(3, capturedRequests.size)
        assertEquals(cardEntry.id, capturedRequests[0].header("Idempotency-Key"))
        assertEquals(bulkEntry.id, capturedRequests[1].header("Idempotency-Key"))
        assertEquals(noteEntry.id, capturedRequests[2].header("Idempotency-Key"))
    }

    private class TestSharedPreferences : android.content.SharedPreferences {
        private val data = mutableMapOf<String, Any>()
        override fun getAll(): MutableMap<String, *> = HashMap(data)
        override fun getString(key: String?, defValue: String?): String? =
            (key?.let { data[it] } as? String) ?: defValue
        override fun getStringSet(key: String?, defValues: MutableSet<String>?): MutableSet<String>? = defValues
        override fun getInt(key: String?, defValue: Int): Int = (key?.let { data[it] } as? Int) ?: defValue
        override fun getLong(key: String?, defValue: Long): Long = (key?.let { data[it] } as? Long) ?: defValue
        override fun getFloat(key: String?, defValue: Float): Float = (key?.let { data[it] } as? Float) ?: defValue
        override fun getBoolean(key: String?, defValue: Boolean): Boolean = (key?.let { data[it] } as? Boolean) ?: defValue
        override fun contains(key: String?): Boolean = key != null && data.containsKey(key)
        override fun registerOnSharedPreferenceChangeListener(listener: android.content.SharedPreferences.OnSharedPreferenceChangeListener?) {}
        override fun unregisterOnSharedPreferenceChangeListener(listener: android.content.SharedPreferences.OnSharedPreferenceChangeListener?) {}
        override fun edit(): android.content.SharedPreferences.Editor = object : android.content.SharedPreferences.Editor {
            override fun putString(key: String?, value: String?): android.content.SharedPreferences.Editor {
                if (key != null) {
                    if (value == null) data.remove(key) else data[key] = value
                }
                return this
            }
            override fun putStringSet(key: String?, values: MutableSet<String>?): android.content.SharedPreferences.Editor = this
            override fun putInt(key: String?, value: Int): android.content.SharedPreferences.Editor = this
            override fun putLong(key: String?, value: Long): android.content.SharedPreferences.Editor = this
            override fun putFloat(key: String?, value: Float): android.content.SharedPreferences.Editor = this
            override fun putBoolean(key: String?, value: Boolean): android.content.SharedPreferences.Editor = this
            override fun remove(key: String?): android.content.SharedPreferences.Editor {
                if (key != null) data.remove(key)
                return this
            }
            override fun clear(): android.content.SharedPreferences.Editor {
                data.clear()
                return this
            }
            override fun commit(): Boolean = true
            override fun apply() {}
        }
    }
}
