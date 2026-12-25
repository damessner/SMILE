import XCTest
@testable import SMILE

@MainActor
final class OfflineOutboxStoreTests: XCTestCase {

    private func makeTempURL() -> URL {
        FileManager.default.temporaryDirectory
            .appendingPathComponent("smile-outbox-test-\(UUID().uuidString)")
            .appendingPathComponent("outbox.json")
    }

    func testRejectsDisallowedAuthAndBackupPaths() {
        let store = OfflineOutboxStore(fileURL: makeTempURL(), enableNetworkMonitoring: false)
        XCTAssertFalse(store.enqueue(kind: .card, method: "POST", path: "/auth/login", bodyData: nil))
        XCTAssertFalse(store.enqueue(kind: .card, method: "POST", path: "/auth/logout", bodyData: nil))
        XCTAssertFalse(store.enqueue(kind: .card, method: "POST", path: "/auth/password", bodyData: nil))
        XCTAssertFalse(store.enqueue(kind: .card, method: "POST", path: "/backup/restore", bodyData: nil))
        XCTAssertFalse(store.enqueue(kind: .card, method: "POST", path: "/auth/login?next=/", bodyData: nil))
        XCTAssertEqual(store.pendingCount, 0)
    }

    func testPersistsAndReplaysFIFO() async {
        let url = makeTempURL()
        let store1 = OfflineOutboxStore(fileURL: url, enableNetworkMonitoring: false)
        XCTAssertTrue(store1.enqueue(kind: .card, method: "POST", path: "/cards", bodyData: Data("{\"a\":1}".utf8)))
        XCTAssertTrue(store1.enqueue(kind: .note, method: "PUT", path: "/cards/c1/note", bodyData: Data("{\"note\":\"x\"}".utf8)))
        XCTAssertTrue(store1.enqueue(kind: .rating, method: "POST", path: "/evaluations/status", bodyData: Data("{}".utf8)))
        XCTAssertEqual(store1.pendingCount, 3)
        await store1.awaitPendingPersistence()

        // Reload from disk to verify persistence
        let store2 = OfflineOutboxStore(fileURL: url, enableNetworkMonitoring: false)
        await store2.ensureHydrated()
        XCTAssertEqual(store2.pendingCount, 3)

        var replayedPaths: [String] = []
        store2.executor = { entry in
            replayedPaths.append(entry.path)
            return .succeeded
        }

        await store2.flush()
        XCTAssertEqual(replayedPaths, ["/cards", "/cards/c1/note", "/evaluations/status"])
        XCTAssertEqual(store2.pendingCount, 0)
        XCTAssertNotNil(store2.lastFlushedAt)
    }

    func testDropsLockedRatingsOn423AndPreservesOtherEntries() async {
        XCTAssertTrue(OfflineOutboxStore.shouldDropEntry(kind: .rating, status: 423, code: nil))
        XCTAssertTrue(OfflineOutboxStore.shouldDropEntry(kind: .rating, status: 400, code: "CLASS_CONFERENCE_LOCKED"))
        XCTAssertFalse(OfflineOutboxStore.shouldDropEntry(kind: .card, status: 423, code: "CLASS_CONFERENCE_LOCKED"))
        XCTAssertFalse(OfflineOutboxStore.shouldDropEntry(kind: .note, status: 423, code: "CLASS_CONFERENCE_LOCKED"))

        let store = OfflineOutboxStore(fileURL: makeTempURL(), enableNetworkMonitoring: false)
        store.enqueue(kind: .rating, method: "POST", path: "/evaluations/status", bodyData: nil)
        store.enqueue(kind: .card, method: "POST", path: "/cards", bodyData: nil)

        var executed: [String] = []
        store.executor = { entry in
            executed.append(entry.path)
            if entry.kind == .rating {
                return .drop("Konferenzsperre aktiv")
            }
            return .succeeded
        }

        await store.flush()
        XCTAssertEqual(executed, ["/evaluations/status", "/cards"])
        XCTAssertEqual(store.pendingCount, 0)
    }

    func testClearsOutboxOnUnauthorized() async {
        let store = OfflineOutboxStore(fileURL: makeTempURL(), enableNetworkMonitoring: false)
        store.enqueue(kind: .card, method: "POST", path: "/cards", bodyData: nil)
        store.enqueue(kind: .note, method: "PUT", path: "/cards/1/note", bodyData: nil)

        store.executor = { _ in .unauthorized }
        await store.flush()
        XCTAssertEqual(store.pendingCount, 0)
    }

    func testDemoReviewServiceParity() {
        let demo = DemoReviewService()
        let greenTags = demo.getBehaviorTags(targetType: "green")
        XCTAssertFalse(greenTags.isEmpty)
        XCTAssertTrue(greenTags.allSatisfy { $0.targetType == "green" || $0.targetType == "all" })

        // Bulk cards restricted to green/yellow
        let rejected = demo.issueBulkCards(
            items: [BulkCardTarget(pupilId: 101, classId: 1)],
            cardType: "red",
            note: "Not allowed"
        )
        XCTAssertEqual(rejected.count, 0)

        let bulk = demo.issueBulkCards(
            items: [BulkCardTarget(pupilId: 101, classId: 1), BulkCardTarget(pupilId: 102, classId: 1)],
            cardType: "green",
            note: "Gute Mitarbeit"
        )
        XCTAssertEqual(bulk.count, 2)

        // Update card note & tag
        let updated = demo.updateCardNote(
            cardId: "demo-c-1",
            note: "Aktualisierte Notiz",
            tagId: "demo-tag-g3",
            updateTag: true
        )
        XCTAssertEqual(updated?.note, "Aktualisierte Notiz")
        XCTAssertEqual(updated?.tagId, "demo-tag-g3")
        XCTAssertEqual(updated?.tagLabel, "Tolle Gruppenarbeit")

        // Delete timeout
        let initialTimeouts = demo.getClassTimeouts(classId: 1).count
        demo.deleteTimeout(id: "demo-to-1")
        XCTAssertEqual(demo.getClassTimeouts(classId: 1).count, initialTimeouts - 1)

        // Date-filtered statistics
        let emptyRangeStats = demo.getStatistics(classId: "all", startDate: "2020-01-01", endDate: "2020-01-31")
        XCTAssertEqual(emptyRangeStats.cardsSummary?.totals.total, 0)
    }

    func testDecodesLegacyPersistedOutboxJsonWithoutDataLoss() async throws {
        let url = makeTempURL()
        let dir = url.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let legacyJSON = """
        [
          {
            "id": "legacy-entry-1",
            "kind": "card",
            "method": "POST",
            "path": "/cards",
            "createdAt": "2026-01-15T08:14:00Z",
            "attempts": 0
          }
        ]
        """
        try Data(legacyJSON.utf8).write(to: url)

        let store = OfflineOutboxStore(fileURL: url, enableNetworkMonitoring: false)
        await store.ensureHydrated()
        XCTAssertEqual(store.totalCount, 1)
        XCTAssertEqual(store.pendingCount, 1)
        XCTAssertEqual(store.failedCount, 0)
        let entry = try XCTUnwrap(store.entries.first)
        XCTAssertEqual(entry.id, "legacy-entry-1")
        XCTAssertEqual(entry.status, .pending)
        XCTAssertEqual(entry.label, "Karte")
        XCTAssertNil(entry.pupilName)
        XCTAssertNil(entry.className)
        XCTAssertNil(entry.detail)
        XCTAssertNil(entry.lastError)
    }

    func testIsolatesClientErrorAsFailedAndContinuesFlushingRemainingEntries() async {
        let url = makeTempURL()
        let store = OfflineOutboxStore(fileURL: url, enableNetworkMonitoring: false)
        XCTAssertTrue(
            store.enqueue(
                kind: .cardRevoke,
                method: "POST",
                path: "/cards/c1/revoke",
                bodyData: nil,
                label: "Karte zurückziehen",
                pupilName: "Mia Gruber",
                className: "2b",
                detail: "Gelbe Karte widerrufen"
            )
        )
        XCTAssertTrue(
            store.enqueue(
                kind: .timeout,
                method: "POST",
                path: "/timeouts",
                bodyData: Data("{\"kind\":\"timeout\"}".utf8),
                label: "Time-Out für Lukas Berger",
                pupilName: "Lukas Berger",
                className: "3a",
                detail: "Aufgabe: Arbeitsblatt S. 14"
            )
        )
        XCTAssertTrue(
            store.enqueue(
                kind: .timeoutCheckIn,
                method: "POST",
                path: "/timeouts/t1/check-in",
                bodyData: Data("{}".utf8),
                label: "Ankunft bestätigen"
            )
        )

        var executedPaths: [String] = []
        store.executor = { entry in
            executedPaths.append(entry.path)
            if entry.kind == .cardRevoke {
                return .clientError("Karte wurde bereits zurückgezogen.")
            }
            return .succeeded
        }

        await store.flush()
        XCTAssertEqual(executedPaths, ["/cards/c1/revoke", "/timeouts", "/timeouts/t1/check-in"])
        XCTAssertEqual(store.pendingCount, 0)
        XCTAssertEqual(store.failedCount, 1)
        XCTAssertEqual(store.totalCount, 1)
        await store.awaitPendingPersistence()

        // Verify failed entry persisted across reload
        let reloaded = OfflineOutboxStore(fileURL: url, enableNetworkMonitoring: false)
        await reloaded.ensureHydrated()
        XCTAssertEqual(reloaded.failedCount, 1)
        XCTAssertEqual(reloaded.entries.first?.status, .failed)
        XCTAssertEqual(reloaded.entries.first?.lastError, "Karte wurde bereits zurückgezogen.")
        XCTAssertEqual(reloaded.entries.first?.pupilName, "Mia Gruber")
        XCTAssertEqual(reloaded.entries.first?.className, "2b")
    }

    func testRetryEntryRemoveAndClearFailed() async throws {
        let store = OfflineOutboxStore(fileURL: makeTempURL(), enableNetworkMonitoring: false)
        store.enqueue(kind: .timeoutResolve, method: "POST", path: "/timeouts/t1/resolve", bodyData: nil)
        store.enqueue(kind: .timeoutNoShow, method: "POST", path: "/timeouts/t2/no-show", bodyData: nil)
        store.enqueue(kind: .timeoutDelete, method: "DELETE", path: "/timeouts/t3", bodyData: nil)

        store.executor = { _ in .clientError("Bereits abgeschlossen") }
        await store.flush()
        XCTAssertEqual(store.failedCount, 3)

        let firstId = try XCTUnwrap(store.entries.first?.id)
        let secondId = store.entries[1].id

        // Retry first entry -> succeeds
        store.executor = { entry in
            entry.id == firstId ? .succeeded : .clientError("Still failing")
        }
        await store.retryEntry(id: firstId)
        XCTAssertEqual(store.failedCount, 2)
        XCTAssertFalse(store.entries.contains { $0.id == firstId })

        // Discard second entry
        XCTAssertTrue(store.remove(id: secondId))
        XCTAssertEqual(store.failedCount, 1)

        // Clear remaining failed entries
        XCTAssertEqual(store.clearFailed(), 1)
        XCTAssertEqual(store.totalCount, 0)
    }

    func testBuildsReplayRequestWithIdempotencyKeyHeader() throws {
        let reqWithKey = try APIClient.buildURLRequest(
            baseURL: "https://smile.schule.intern",
            path: "/cards",
            method: "POST",
            rawBody: Data("{\"pupilId\":1}".utf8),
            idempotencyKey: "outbox-entry-uuid-1"
        )
        XCTAssertEqual(reqWithKey.value(forHTTPHeaderField: "Idempotency-Key"), "outbox-entry-uuid-1")
        XCTAssertEqual(reqWithKey.httpMethod, "POST")

        let reqWithoutKey = try APIClient.buildURLRequest(
            baseURL: "https://smile.schule.intern",
            path: "/cards",
            method: "POST",
            rawBody: Data("{\"pupilId\":1}".utf8),
            idempotencyKey: nil
        )
        XCTAssertNil(reqWithoutKey.value(forHTTPHeaderField: "Idempotency-Key"))
    }

    func testColdStartInitPerformsNoSyncDiskIOAndHydratesFIFO() async {
        let url = makeTempURL()
        let seedStore = OfflineOutboxStore(fileURL: url, enableNetworkMonitoring: false)
        seedStore.enqueue(kind: .card, method: "POST", path: "/cards", bodyData: nil, label: "disk-1")
        seedStore.enqueue(kind: .note, method: "PUT", path: "/cards/c1/note", bodyData: nil, label: "disk-2")
        await seedStore.awaitPendingPersistence()

        let gate = AsyncTestGate()
        let tracker = LockedPersistenceTracker()

        let io = OutboxPersistenceIO(
            load: { fileURL in
                tracker.recordLoad(isMainThread: Thread.isMainThread)
                return OutboxPersistenceIO.live.load(fileURL)
            },
            write: { entries, fileURL in
                tracker.recordWrite(isMainThread: Thread.isMainThread)
                OutboxPersistenceIO.live.write(entries, fileURL)
            },
            clear: { fileURL in
                tracker.recordClear(isMainThread: Thread.isMainThread)
                OutboxPersistenceIO.live.clear(fileURL)
            },
            beforeLoad: {
                await gate.wait()
            }
        )

        let store = OfflineOutboxStore(
            fileURL: url,
            enableNetworkMonitoring: false,
            persistenceIO: io
        )
        // Init must return immediately without synchronous disk reads.
        XCTAssertEqual(store.totalCount, 0)
        XCTAssertEqual(tracker.snapshot().loadCount, 0)

        await gate.open()
        await store.ensureHydrated()

        let stats = tracker.snapshot()
        XCTAssertEqual(stats.loadCount, 1)
        XCTAssertFalse(stats.ranOnMainThread)
        XCTAssertEqual(store.entries.map(\.label), ["disk-1", "disk-2"])
    }

    func testPreHydrationEnqueuesAppendAfterDiskEntriesAndSurviveRestart() async {
        let url = makeTempURL()
        let seedStore = OfflineOutboxStore(fileURL: url, enableNetworkMonitoring: false)
        seedStore.enqueue(kind: .card, method: "POST", path: "/cards", bodyData: nil, label: "disk-1")
        seedStore.enqueue(kind: .card, method: "POST", path: "/cards", bodyData: nil, label: "disk-2")
        await seedStore.awaitPendingPersistence()

        let gate = AsyncTestGate()
        let tracker = LockedPersistenceTracker()
        let io = OutboxPersistenceIO(
            load: { fileURL in
                tracker.recordLoad(isMainThread: Thread.isMainThread)
                return OutboxPersistenceIO.live.load(fileURL)
            },
            write: { entries, fileURL in
                tracker.recordWrite(isMainThread: Thread.isMainThread)
                OutboxPersistenceIO.live.write(entries, fileURL)
            },
            clear: { fileURL in
                tracker.recordClear(isMainThread: Thread.isMainThread)
                OutboxPersistenceIO.live.clear(fileURL)
            },
            beforeLoad: {
                await gate.wait()
            }
        )

        let store = OfflineOutboxStore(
            fileURL: url,
            enableNetworkMonitoring: false,
            persistenceIO: io
        )

        // Enqueue before hydration finishes
        store.enqueue(kind: .note, method: "PUT", path: "/cards/c1/note", bodyData: nil, label: "live-3")
        store.enqueue(kind: .rating, method: "POST", path: "/evaluations/status", bodyData: nil, label: "live-4")

        // Must not overwrite disk before hydration finishes
        XCTAssertEqual(tracker.snapshot().writeCount, 0)

        await gate.open()
        await store.awaitPendingPersistence()

        XCTAssertEqual(store.entries.map(\.label), ["disk-1", "disk-2", "live-3", "live-4"])

        // Verify merged FIFO order survived restart
        let reloaded = OfflineOutboxStore(fileURL: url, enableNetworkMonitoring: false)
        await reloaded.ensureHydrated()
        XCTAssertEqual(reloaded.entries.map(\.label), ["disk-1", "disk-2", "live-3", "live-4"])
    }

    func testMainActorGuardVerifiesAllPersistenceRunsOffMainThread() async throws {
        let url = makeTempURL()
        let tracker = LockedPersistenceTracker()
        let io = OutboxPersistenceIO(
            load: { fileURL in
                tracker.recordLoad(isMainThread: Thread.isMainThread)
                return OutboxPersistenceIO.live.load(fileURL)
            },
            write: { entries, fileURL in
                tracker.recordWrite(isMainThread: Thread.isMainThread)
                OutboxPersistenceIO.live.write(entries, fileURL)
            },
            clear: { fileURL in
                tracker.recordClear(isMainThread: Thread.isMainThread)
                OutboxPersistenceIO.live.clear(fileURL)
            }
        )

        let store = OfflineOutboxStore(
            fileURL: url,
            enableNetworkMonitoring: false,
            persistenceIO: io
        )
        await store.ensureHydrated()

        store.enqueue(kind: .card, method: "POST", path: "/cards", bodyData: nil, label: "e1")
        store.enqueue(kind: .note, method: "PUT", path: "/cards/1/note", bodyData: nil, label: "e2")
        let firstId = try XCTUnwrap(store.entries.first?.id)

        store.executor = { entry in
            entry.id == firstId ? .clientError("Failed") : .succeeded
        }
        await store.flush()

        store.executor = { _ in .clientError("Still failed") }
        await store.retryEntry(id: firstId)
        await store.retryAll()
        XCTAssertEqual(store.clearFailed(), 1)

        store.enqueue(kind: .card, method: "POST", path: "/cards", bodyData: nil, label: "e3")
        let thirdId = try XCTUnwrap(store.entries.first?.id)
        XCTAssertTrue(store.remove(id: thirdId))
        store.clear()

        await store.awaitPendingPersistence()

        let stats = tracker.snapshot()
        XCTAssertGreaterThanOrEqual(stats.loadCount, 1)
        XCTAssertGreaterThanOrEqual(stats.writeCount, 1)
        XCTAssertGreaterThanOrEqual(stats.clearCount, 1)
        XCTAssertFalse(stats.ranOnMainThread, "All persistence I/O must execute off @MainActor")
    }

    func testFlushCheckpointsPreventPerEntryWritesForFiftyEntries() async {
        let url = makeTempURL()
        let tracker = LockedPersistenceTracker()
        let n = 50
        let k = 10

        let io = OutboxPersistenceIO(
            load: { fileURL in
                tracker.recordLoad(isMainThread: Thread.isMainThread)
                return OutboxPersistenceIO.live.load(fileURL)
            },
            write: { entries, fileURL in
                tracker.recordWrite(isMainThread: Thread.isMainThread)
                OutboxPersistenceIO.live.write(entries, fileURL)
            },
            clear: { fileURL in
                tracker.recordClear(isMainThread: Thread.isMainThread)
                OutboxPersistenceIO.live.clear(fileURL)
            }
        )

        let store = OfflineOutboxStore(
            fileURL: url,
            enableNetworkMonitoring: false,
            flushCheckpointInterval: k,
            persistenceIO: io
        )
        await store.ensureHydrated()

        for i in 1...n {
            store.enqueue(kind: .card, method: "POST", path: "/cards", bodyData: nil, label: "card-\(i)")
        }
        await store.awaitPendingPersistence()

        tracker.resetWriteCount()
        store.executor = { _ in .succeeded }
        await store.flush()
        await store.awaitPendingPersistence()

        let stats = tracker.snapshot()
        let maxAllowedWrites = Int(ceil(Double(n) / Double(k))) + 1
        XCTAssertEqual(store.totalCount, 0)
        XCTAssertFalse(stats.ranOnMainThread)
        XCTAssertLessThanOrEqual(
            stats.writeCount,
            maxAllowedWrites,
            "Expected writeCount <= \(maxAllowedWrites) for N=\(n), K=\(k), got \(stats.writeCount)"
        )
    }

    func testBenchmarkHundredEntryFlushBoundsDiskWritesAndMainActorTime() async {
        let url = makeTempURL()
        let tracker = LockedPersistenceTracker()
        let n = 100
        let k = OfflineOutboxStore.defaultFlushCheckpointInterval

        let io = OutboxPersistenceIO(
            load: { fileURL in
                tracker.recordLoad(isMainThread: Thread.isMainThread)
                return OutboxPersistenceIO.live.load(fileURL)
            },
            write: { entries, fileURL in
                tracker.recordWrite(isMainThread: Thread.isMainThread)
                OutboxPersistenceIO.live.write(entries, fileURL)
            },
            clear: { fileURL in
                tracker.recordClear(isMainThread: Thread.isMainThread)
                OutboxPersistenceIO.live.clear(fileURL)
            }
        )

        let initStart = CFAbsoluteTimeGetCurrent()
        let store = OfflineOutboxStore(
            fileURL: url,
            enableNetworkMonitoring: false,
            flushCheckpointInterval: k,
            persistenceIO: io
        )
        let initElapsedMs = (CFAbsoluteTimeGetCurrent() - initStart) * 1000.0
        await store.ensureHydrated()

        for i in 1...n {
            store.enqueue(
                kind: .card,
                method: "POST",
                path: "/cards",
                bodyData: Data("{\"i\":\(i)}".utf8),
                label: "bench-\(i)"
            )
        }
        await store.awaitPendingPersistence()

        tracker.resetWriteCount()
        store.executor = { _ in .succeeded }
        await store.flush()
        await store.awaitPendingPersistence()

        let stats = tracker.snapshot()
        XCTAssertEqual(store.pendingCount, 0)
        XCTAssertFalse(stats.ranOnMainThread)
        XCTAssertGreaterThan(stats.writeCount, 0)
        XCTAssertLessThanOrEqual(stats.writeCount, 11)
        XCTAssertLessThan(initElapsedMs, 16.0)
    }
}

private actor AsyncTestGate {
    private var isOpen = false
    private var waiters: [CheckedContinuation<Void, Never>] = []

    func wait() async {
        if isOpen { return }
        await withCheckedContinuation { continuation in
            waiters.append(continuation)
        }
    }

    func open() {
        isOpen = true
        let pending = waiters
        waiters.removeAll()
        for continuation in pending {
            continuation.resume()
        }
    }
}

private final class LockedPersistenceTracker: @unchecked Sendable {
    struct Stats {
        let loadCount: Int
        let writeCount: Int
        let clearCount: Int
        let ranOnMainThread: Bool
    }

    private let lock = NSLock()
    private var loadCount = 0
    private var writeCount = 0
    private var clearCount = 0
    private var ranOnMainThread = false

    func recordLoad(isMainThread: Bool) {
        lock.lock()
        loadCount += 1
        if isMainThread { ranOnMainThread = true }
        lock.unlock()
    }

    func recordWrite(isMainThread: Bool) {
        lock.lock()
        writeCount += 1
        if isMainThread { ranOnMainThread = true }
        lock.unlock()
    }

    func recordClear(isMainThread: Bool) {
        lock.lock()
        clearCount += 1
        if isMainThread { ranOnMainThread = true }
        lock.unlock()
    }

    func resetWriteCount() {
        lock.lock()
        writeCount = 0
        lock.unlock()
    }

    func snapshot() -> Stats {
        lock.lock()
        let stats = Stats(
            loadCount: loadCount,
            writeCount: writeCount,
            clearCount: clearCount,
            ranOnMainThread: ranOnMainThread
        )
        lock.unlock()
        return stats
    }
}
