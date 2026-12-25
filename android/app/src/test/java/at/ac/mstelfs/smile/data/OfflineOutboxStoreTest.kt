package at.ac.mstelfs.smile.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.ceil

class OfflineOutboxStoreTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun persistsQueuedEntriesAcrossRestarts() = runBlocking {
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
        store1.awaitPendingPersistence()

        // Simulate app restart with a fresh instance reading the same file
        val store2 = OfflineOutboxStore(file)
        store2.awaitHydration()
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
        store.awaitPendingPersistence()
        val reloaded = OfflineOutboxStore(file)
        reloaded.awaitHydration()
        assertFalse(reloaded.getEntries().isNotEmpty())
    }

    @Test
    fun decodesLegacyPersistedOutboxJsonWithoutDataLoss() = runBlocking {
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
        store.awaitHydration()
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

        store.awaitPendingPersistence()
        val reloaded = OfflineOutboxStore(file)
        reloaded.awaitHydration()
        val persisted = reloaded.getEntries().single()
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
    fun coldStartInitPerformsNoSyncDiskIoAndHydratesInFifoOrder() = runBlocking {
        val file = File(tempFolder.root, "smile_offline_outbox.json")
        val seedStore = OfflineOutboxStore(file)
        seedStore.enqueue(
            kind = OutboxMutationKind.Card,
            label = "disk-1",
            path = "/cards",
            classId = 1,
            payload = OutboxPayload.IssueCard(101, 1, "green"),
        )
        seedStore.enqueue(
            kind = OutboxMutationKind.Note,
            label = "disk-2",
            path = "/cards/c1/note",
            payload = OutboxPayload.UpdateCardNote("c1", "Second"),
        )
        seedStore.awaitPendingPersistence()

        val callerThread = Thread.currentThread()
        val readStarted = CountDownLatch(1)
        val allowReadToFinish = CountDownLatch(1)
        val readOnCallerThread = AtomicBoolean(false)

        val io = object : OutboxPersistenceIO {
            override fun read(file: File): String? {
                if (Thread.currentThread() == callerThread) {
                    readOnCallerThread.set(true)
                }
                readStarted.countDown()
                allowReadToFinish.await(5, TimeUnit.SECONDS)
                return OutboxPersistenceIO.Default.read(file)
            }

            override fun write(file: File, encodedJson: String) {
                OutboxPersistenceIO.Default.write(file, encodedJson)
            }
        }

        // Constructor must return immediately without waiting for blocked disk read.
        val store = OfflineOutboxStore(file, persistenceIO = io)
        assertTrue("Background hydration should start on worker thread", readStarted.await(5, TimeUnit.SECONDS))
        assertEquals(0, store.getTotalCount())
        assertFalse("Cold start must not read disk synchronously on caller thread", readOnCallerThread.get())

        allowReadToFinish.countDown()
        store.awaitHydration()

        assertEquals(listOf("disk-1", "disk-2"), store.getEntries().map { it.label })
        assertEquals(2, store.snapshot.value.pendingCount)
    }

    @Test
    fun preHydrationEnqueuesAppendAfterDiskEntriesAndSurviveRestart() = runBlocking {
        val file = File(tempFolder.root, "smile_offline_outbox.json")
        val seedStore = OfflineOutboxStore(file)
        seedStore.enqueue(
            kind = OutboxMutationKind.Card,
            label = "disk-1",
            path = "/cards",
            classId = 1,
            payload = OutboxPayload.IssueCard(101, 1, "green"),
        )
        seedStore.enqueue(
            kind = OutboxMutationKind.Card,
            label = "disk-2",
            path = "/cards",
            classId = 1,
            payload = OutboxPayload.IssueCard(102, 1, "yellow"),
        )
        seedStore.awaitPendingPersistence()

        val readStarted = CountDownLatch(1)
        val allowReadToFinish = CountDownLatch(1)
        val writeCountBeforeHydration = AtomicInteger(0)
        val hydrationAllowed = AtomicBoolean(false)

        val io = object : OutboxPersistenceIO {
            override fun read(file: File): String? {
                readStarted.countDown()
                allowReadToFinish.await(5, TimeUnit.SECONDS)
                return OutboxPersistenceIO.Default.read(file)
            }

            override fun write(file: File, encodedJson: String) {
                if (!hydrationAllowed.get()) {
                    writeCountBeforeHydration.incrementAndGet()
                }
                OutboxPersistenceIO.Default.write(file, encodedJson)
            }
        }

        val store = OfflineOutboxStore(file, persistenceIO = io)
        assertTrue(readStarted.await(5, TimeUnit.SECONDS))

        // Enqueue while hydration is still in flight
        store.enqueue(
            kind = OutboxMutationKind.Note,
            label = "live-3",
            path = "/cards/c1/note",
            payload = OutboxPayload.UpdateCardNote("c1", "During startup"),
        )
        store.enqueue(
            kind = OutboxMutationKind.Rating,
            label = "live-4",
            path = "/evaluations/status",
            classId = 1,
            payload = OutboxPayload.SaveProposedRank(101, 1, "D", "Meister"),
        )

        // Flush started before hydration completes must gate behind hydration
        val replayed = CopyOnWriteArrayList<String>()
        val flushDeferred = async(Dispatchers.Default) {
            store.flush { entry ->
                replayed.add(entry.label)
            }
        }

        assertEquals(
            "Pre-hydration enqueue must not overwrite disk file before hydration finishes",
            0,
            writeCountBeforeHydration.get(),
        )

        hydrationAllowed.set(true)
        allowReadToFinish.countDown()

        val flushResult = flushDeferred.await()
        assertEquals(4, flushResult.sentCount)
        assertEquals(listOf("disk-1", "disk-2", "live-3", "live-4"), replayed.toList())
        store.awaitPendingPersistence()

        // Also verify pre-hydration enqueues survive a restart without flushing
        val file2 = File(tempFolder.root, "smile_offline_outbox_restart.json")
        val seed2 = OfflineOutboxStore(file2)
        seed2.enqueue(
            kind = OutboxMutationKind.Card,
            label = "persisted-a",
            path = "/cards",
            classId = 1,
            payload = OutboxPayload.IssueCard(101, 1, "green"),
        )
        seed2.awaitPendingPersistence()

        val read2Started = CountDownLatch(1)
        val allowRead2 = CountDownLatch(1)
        val io2 = object : OutboxPersistenceIO {
            override fun read(file: File): String? {
                read2Started.countDown()
                allowRead2.await(5, TimeUnit.SECONDS)
                return OutboxPersistenceIO.Default.read(file)
            }

            override fun write(file: File, encodedJson: String) {
                OutboxPersistenceIO.Default.write(file, encodedJson)
            }
        }
        val store2 = OfflineOutboxStore(file2, persistenceIO = io2)
        assertTrue(read2Started.await(5, TimeUnit.SECONDS))
        store2.enqueue(
            kind = OutboxMutationKind.Note,
            label = "queued-b",
            path = "/cards/c1/note",
            payload = OutboxPayload.UpdateCardNote("c1", "Queued before hydration"),
        )
        allowRead2.countDown()
        store2.awaitPendingPersistence()

        val store3 = OfflineOutboxStore(file2)
        store3.awaitHydration()
        assertEquals(listOf("persisted-a", "queued-b"), store3.getEntries().map { it.label })
    }

    @Test
    fun mainThreadGuardVerifiesZeroCallerThreadIoAndNeverHoldsLockDuringDiskWrites() = runBlocking {
        val file = File(tempFolder.root, "guard_outbox.json")
        val callerThread = Thread.currentThread()
        val ioOnCallerThread = AtomicBoolean(false)
        val lockHeldDuringIo = AtomicBoolean(false)
        val flushOnCallerThread = AtomicBoolean(false)
        val readCount = AtomicInteger(0)
        val writeCount = AtomicInteger(0)
        val storeRef = AtomicReference<OfflineOutboxStore?>()

        val io = object : OutboxPersistenceIO {
            override fun read(file: File): String? {
                readCount.incrementAndGet()
                if (Thread.currentThread() == callerThread) ioOnCallerThread.set(true)
                if (storeRef.get()?.isLockHeldByCurrentThread() == true) lockHeldDuringIo.set(true)
                return OutboxPersistenceIO.Default.read(file)
            }

            override fun write(file: File, encodedJson: String) {
                writeCount.incrementAndGet()
                if (Thread.currentThread() == callerThread) ioOnCallerThread.set(true)
                if (storeRef.get()?.isLockHeldByCurrentThread() == true) lockHeldDuringIo.set(true)
                OutboxPersistenceIO.Default.write(file, encodedJson)
            }
        }

        val store = OfflineOutboxStore(file, persistenceIO = io)
        storeRef.set(store)
        store.awaitHydration()

        val e1 = store.enqueue(
            kind = OutboxMutationKind.Card,
            label = "e1",
            path = "/cards",
            classId = 1,
            payload = OutboxPayload.IssueCard(101, 1, "green"),
        )
        val e2 = store.enqueue(
            kind = OutboxMutationKind.Card,
            label = "e2",
            path = "/cards",
            classId = 1,
            payload = OutboxPayload.IssueCard(102, 1, "yellow"),
        )
        val e3 = store.enqueue(
            kind = OutboxMutationKind.Card,
            label = "e3",
            path = "/cards",
            classId = 1,
            payload = OutboxPayload.IssueCard(103, 1, "green"),
        )

        // Fail e1 & e2 permanently, succeed e3
        store.flush { entry ->
            if (Thread.currentThread() == callerThread) flushOnCallerThread.set(true)
            if (entry.id == e1.id || entry.id == e2.id) {
                throw ApiException.ServerError(400, "Failed", null)
            }
        }

        // retryEntry on e1 -> succeeds
        store.retryEntry(e1.id) {
            if (Thread.currentThread() == callerThread) flushOnCallerThread.set(true)
        }

        // retryAll on e2 -> still fails
        store.retryAll {
            if (Thread.currentThread() == callerThread) flushOnCallerThread.set(true)
            throw ApiException.ServerError(400, "Still failed", null)
        }

        // remove & clearFailed
        val e4 = store.enqueue(
            kind = OutboxMutationKind.Note,
            label = "e4",
            path = "/cards/c1/note",
            payload = OutboxPayload.UpdateCardNote("c1", "Note"),
        )
        assertTrue(store.remove(e4.id))
        assertEquals(1, store.clearFailed())

        store.awaitPendingPersistence()

        assertTrue("Expected at least one background read", readCount.get() >= 1)
        assertTrue("Expected at least one background write", writeCount.get() >= 1)
        assertFalse("File I/O must never run on calling thread", ioOnCallerThread.get())
        assertFalse("synchronized(lock) must never be held during disk I/O", lockHeldDuringIo.get())
        assertFalse("flush/retryEntry/retryAll must run on Dispatchers.IO, not caller thread", flushOnCallerThread.get())
    }

    @Test
    fun flushCheckpointsPreventPerEntryWritesForFiftyEntries() = runBlocking {
        val file = File(tempFolder.root, "checkpoint_regression.json")
        val callerThread = Thread.currentThread()
        val writeCount = AtomicInteger(0)
        val ioOnCallerThread = AtomicBoolean(false)
        val n = 50
        val k = 10

        val io = object : OutboxPersistenceIO {
            override fun read(file: File): String? {
                if (Thread.currentThread() == callerThread) ioOnCallerThread.set(true)
                return OutboxPersistenceIO.Default.read(file)
            }

            override fun write(file: File, encodedJson: String) {
                if (Thread.currentThread() == callerThread) ioOnCallerThread.set(true)
                writeCount.incrementAndGet()
                OutboxPersistenceIO.Default.write(file, encodedJson)
            }
        }

        val store = OfflineOutboxStore(
            storageFile = file,
            flushCheckpointInterval = k,
            persistenceIO = io,
        )
        store.awaitHydration()

        for (i in 1..n) {
            store.enqueue(
                kind = OutboxMutationKind.Card,
                label = "card-$i",
                path = "/cards",
                classId = 1,
                payload = OutboxPayload.IssueCard(100 + i, 1, "green"),
            )
        }
        store.awaitPendingPersistence()

        // Reset counter before flush to measure flush writes strictly
        writeCount.set(0)
        val result = store.flush { /* succeed */ }
        store.awaitPendingPersistence()

        val maxAllowedWrites = ceil(n.toDouble() / k.toDouble()).toInt() + 1
        assertEquals(n, result.sentCount)
        assertEquals(0, store.getTotalCount())
        assertFalse("Disk I/O must never run on caller thread", ioOnCallerThread.get())
        assertTrue(
            "Expected writeCount <= $maxAllowedWrites for N=$n, K=$k, but was ${writeCount.get()}",
            writeCount.get() <= maxAllowedWrites,
        )
    }

    @Test
    fun benchmarkHundredEntryFlushBoundsDiskWritesAndCallerThreadTime() = runBlocking {
        val file = File(tempFolder.root, "benchmark_100.json")
        val callerThread = Thread.currentThread()
        val writeCount = AtomicInteger(0)
        val callerThreadIoCount = AtomicInteger(0)
        val n = 100
        val k = OfflineOutboxStore.DEFAULT_FLUSH_CHECKPOINT_INTERVAL

        val io = object : OutboxPersistenceIO {
            override fun read(file: File): String? {
                if (Thread.currentThread() == callerThread) callerThreadIoCount.incrementAndGet()
                return OutboxPersistenceIO.Default.read(file)
            }

            override fun write(file: File, encodedJson: String) {
                if (Thread.currentThread() == callerThread) callerThreadIoCount.incrementAndGet()
                writeCount.incrementAndGet()
                OutboxPersistenceIO.Default.write(file, encodedJson)
            }
        }

        val initStartNs = System.nanoTime()
        val store = OfflineOutboxStore(
            storageFile = file,
            flushCheckpointInterval = k,
            persistenceIO = io,
        )
        val initWallMs = (System.nanoTime() - initStartNs) / 1_000_000.0
        store.awaitHydration()

        for (i in 1..n) {
            store.enqueue(
                kind = OutboxMutationKind.Card,
                label = "bench-$i",
                path = "/cards",
                classId = 1,
                payload = OutboxPayload.IssueCard(1000 + i, 1, "green", "Note $i"),
            )
        }
        store.awaitPendingPersistence()

        writeCount.set(0)
        val flushResult = store.flush { /* fast in-memory mock server */ }
        store.awaitPendingPersistence()

        assertEquals(n, flushResult.sentCount)
        assertEquals(0, store.getPendingCount())
        assertEquals("Zero disk I/O must occur on caller thread", 0, callerThreadIoCount.get())
        assertTrue(
            "Expected <= 11 disk writes for 100-entry flush at K=10, got ${writeCount.get()}",
            writeCount.get() <= 11,
        )
        assertTrue(
            "Expected cold-start init wall time < 16ms, got ${"%.2f".format(initWallMs)}ms",
            initWallMs < 16.0,
        )
        assertNotEquals(0, writeCount.get())
    }

    @Test
    fun checkpointIfNeededPersistsMidFlushProgressOnBackground() = runBlocking {
        val file = File(tempFolder.root, "bg_checkpoint.json")
        val store = OfflineOutboxStore(file, flushCheckpointInterval = 10)
        store.awaitHydration()

        for (i in 1..5) {
            store.enqueue(
                kind = OutboxMutationKind.Card,
                label = "bg-$i",
                path = "/cards",
                classId = 1,
                payload = OutboxPayload.IssueCard(i, 1, "green"),
            )
        }
        store.awaitPendingPersistence()

        val thirdEntered = CountDownLatch(1)
        val releaseThird = CountDownLatch(1)
        val flushJob = async(Dispatchers.Default) {
            store.flush { entry ->
                if (entry.label == "bg-3") {
                    thirdEntered.countDown()
                    releaseThird.await(5, TimeUnit.SECONDS)
                }
            }
        }

        // Wait until entries 1 and 2 have succeeded and entry 3 is in flight (below K=10)
        assertTrue(thirdEntered.await(5, TimeUnit.SECONDS))
        store.checkpointIfNeeded()
        store.awaitPendingPersistence()

        // A freshly hydrated store should see only entries 3, 4, 5 remaining
        val reloaded = OfflineOutboxStore(file)
        reloaded.awaitHydration()
        assertEquals(listOf("bg-3", "bg-4", "bg-5"), reloaded.getEntries().map { it.label })

        releaseThird.countDown()
        flushJob.await()
        store.awaitPendingPersistence()
        assertEquals(0, store.getTotalCount())
    }
}
