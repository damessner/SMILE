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

        // Reload from disk to verify persistence
        let store2 = OfflineOutboxStore(fileURL: url, enableNetworkMonitoring: false)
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

    func testDecodesLegacyPersistedOutboxJsonWithoutDataLoss() throws {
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

        // Verify failed entry persisted across reload
        let reloaded = OfflineOutboxStore(fileURL: url, enableNetworkMonitoring: false)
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

    func testDiscardWithUndoRestoresChronologicalPositionAndPreservesError() async throws {
        let url = makeTempURL()
        let store = OfflineOutboxStore(fileURL: url, enableNetworkMonitoring: false)
        store.enqueue(kind: .card, method: "POST", path: "/cards", bodyData: nil, label: "Karte 1")
        store.enqueue(kind: .note, method: "PUT", path: "/cards/c1/note", bodyData: nil, label: "Notiz 2")
        store.enqueue(kind: .card, method: "POST", path: "/cards", bodyData: nil, label: "Karte 3")

        let firstId = store.entries[0].id
        let secondId = store.entries[1].id
        let thirdId = store.entries[2].id

        store.executor = { entry in
            if entry.id == firstId { return .clientError("Fehlgeschlagen 1") }
            if entry.id == secondId { return .clientError("Validierungsfehler") }
            return .networkError("Offline")
        }
        await store.flush()
        XCTAssertEqual(store.entries.map(\.id), [firstId, secondId, thirdId])

        // Soft-delete middle entry -> hidden immediately and skipped during flush
        let discarded = store.discardWithUndo(id: secondId, undoWindow: 7.0)
        XCTAssertEqual(discarded?.id, secondId)
        XCTAssertEqual(store.pendingDiscard?.id, secondId)
        XCTAssertEqual(store.entries.map(\.id), [firstId, thirdId])

        // Restore via undo -> returns to middle with failed status & lastError intact
        let restored = store.undoPendingDiscard()
        XCTAssertEqual(restored?.id, secondId)
        XCTAssertNil(store.pendingDiscard)
        XCTAssertEqual(store.entries.map(\.id), [firstId, secondId, thirdId])
        XCTAssertEqual(store.entries[1].status, .failed)
        XCTAssertEqual(store.entries[1].lastError, "Validierungsfehler")

        // Verify persisted on disk
        let reloaded = OfflineOutboxStore(fileURL: url, enableNetworkMonitoring: false)
        XCTAssertEqual(reloaded.entries.map(\.id), [firstId, secondId, thirdId])
        XCTAssertEqual(reloaded.entries[1].lastError, "Validierungsfehler")
    }

    func testSecondDiscardCommitsFirstAndExpiryCommitsDeletion() async throws {
        let url = makeTempURL()
        let store = OfflineOutboxStore(fileURL: url, enableNetworkMonitoring: false)
        store.enqueue(kind: .card, method: "POST", path: "/cards", bodyData: nil, label: "Eintrag 1")
        store.enqueue(kind: .card, method: "POST", path: "/cards", bodyData: nil, label: "Eintrag 2")
        let firstId = store.entries[0].id
        let secondId = store.entries[1].id

        // Soft-delete first, then replace with second -> first is permanently committed
        XCTAssertNotNil(store.discardWithUndo(id: firstId, undoWindow: 7.0))
        XCTAssertNotNil(store.discardWithUndo(id: secondId, undoWindow: 0.05))
        XCTAssertEqual(store.pendingDiscard?.id, secondId)

        // Wait for short undo window to expire
        try await Task.sleep(nanoseconds: 150_000_000)
        XCTAssertNil(store.pendingDiscard)
        XCTAssertNil(store.undoPendingDiscard())
        XCTAssertEqual(store.totalCount, 0)

        let reloaded = OfflineOutboxStore(fileURL: url, enableNetworkMonitoring: false)
        XCTAssertEqual(reloaded.totalCount, 0)
    }
}
