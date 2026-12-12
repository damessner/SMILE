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

    func testClientErrorMovesEntryToFailedWithoutBlockingSubsequentEntries() async {
        let store = OfflineOutboxStore(fileURL: makeTempURL(), enableNetworkMonitoring: false)
        store.enqueue(
            kind: .revokeCard,
            method: "DELETE",
            path: "/cards/c1",
            bodyData: nil,
            label: "Karte widerrufen (Max)",
            pupilId: 101,
            cardId: "c1"
        )
        store.enqueue(
            kind: .resolveTimeout,
            method: "POST",
            path: "/timeouts/t1/resolve",
            bodyData: Data("{\"work_completed\":true}".utf8),
            label: "Lernwerkstatt abschließen (Anna)"
        )

        var executed: [String] = []
        store.executor = { entry in
            executed.append(entry.path)
            if entry.kind == .revokeCard {
                return .clientError("Karte nicht mehr vorhanden")
            }
            return .succeeded
        }

        await store.flush()
        XCTAssertEqual(executed, ["/cards/c1", "/timeouts/t1/resolve"])
        XCTAssertEqual(store.pendingCount, 0)
        XCTAssertEqual(store.failedCount, 1)
        XCTAssertEqual(store.failedEntries.first?.label, "Karte widerrufen (Max)")
        XCTAssertEqual(store.failedEntries.first?.errorMessage, "Karte nicht mehr vorhanden")
        XCTAssertEqual(store.syncRevision, 1)

        if let failedId = store.failedEntries.first?.id {
            store.discardFailed(id: failedId)
        }
        XCTAssertEqual(store.failedCount, 0)
    }

    func testRemovePendingAndApiPrefixedAuthRejection() {
        let store = OfflineOutboxStore(fileURL: makeTempURL(), enableNetworkMonitoring: false)
        XCTAssertFalse(store.enqueue(kind: .card, method: "POST", path: "/api/auth/login", bodyData: nil))
        XCTAssertTrue(store.enqueue(kind: .sendToCooldown, method: "POST", path: "/timeouts", bodyData: nil, label: "Cool-Down (Max)"))
        XCTAssertEqual(store.pendingCount, 1)

        if let entryId = store.entries.first?.id {
            store.removePending(id: entryId)
        }
        XCTAssertEqual(store.pendingCount, 0)
    }
}
