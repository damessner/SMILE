import XCTest
@testable import SMILE

private final class CapturingURLProtocol: URLProtocol {
    private static let lock = NSLock()
    private static var _capturedRequests: [URLRequest] = []

    static var capturedRequests: [URLRequest] {
        lock.lock()
        defer { lock.unlock() }
        return _capturedRequests
    }

    static func reset() {
        lock.lock()
        defer { lock.unlock() }
        _capturedRequests.removeAll()
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        Self.lock.lock()
        Self._capturedRequests.append(request)
        Self.lock.unlock()

        let response = HTTPURLResponse(
            url: request.url!,
            statusCode: 200,
            httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": "application/json"]
        )!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data("{}".utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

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
        XCTAssertEqual(store.failedCount, 0)
    }

    func testPermanentClientErrorMarksOnlyThatEntryFailedAndFlushesLaterPendingEntries() async {
        let url = makeTempURL()
        let store = OfflineOutboxStore(fileURL: url, enableNetworkMonitoring: false)
        store.enqueue(kind: .card, method: "POST", path: "/cards", bodyData: nil, label: "Grüne Karte vergeben")
        store.enqueue(kind: .note, method: "PUT", path: "/cards/c1/note", bodyData: nil, label: "Kartennotiz aktualisieren")
        store.enqueue(kind: .card, method: "POST", path: "/cards/bulk", bodyData: nil, label: "Sammelvergabe (2 Schüler*innen)")

        var executedPaths: [String] = []
        store.executor = { entry in
            executedPaths.append(entry.path)
            if entry.path == "/cards" {
                return .clientError("Schüler*in nicht in dieser Klasse.")
            }
            return .succeeded
        }

        await store.flush()

        XCTAssertEqual(executedPaths, ["/cards", "/cards/c1/note", "/cards/bulk"])
        XCTAssertEqual(store.pendingCount, 0)
        XCTAssertEqual(store.failedCount, 1)
        XCTAssertEqual(store.snapshot.pendingCount, 0)
        XCTAssertEqual(store.snapshot.failedCount, 1)
        XCTAssertEqual(store.failedEntries.first?.status, .failed)
        XCTAssertEqual(store.failedEntries.first?.attempts, 1)
        XCTAssertEqual(store.failedEntries.first?.lastError, "Schüler*in nicht in dieser Klasse.")
        XCTAssertEqual(store.failedEntries.first?.label, "Grüne Karte vergeben")

        // Verify persisted failure survives reload
        let reloaded = OfflineOutboxStore(fileURL: url, enableNetworkMonitoring: false)
        XCTAssertEqual(reloaded.pendingCount, 0)
        XCTAssertEqual(reloaded.failedCount, 1)
        XCTAssertEqual(reloaded.failedEntries.first?.status, .failed)
        XCTAssertEqual(reloaded.failedEntries.first?.lastError, "Schüler*in nicht in dieser Klasse.")
    }

    func testRetryRetryAllFailedAndDiscardUpdatePersistedState() async {
        let url = makeTempURL()
        let store = OfflineOutboxStore(fileURL: url, enableNetworkMonitoring: false)
        store.enqueue(kind: .card, method: "POST", path: "/cards", bodyData: nil, label: "Karte 1")
        store.enqueue(kind: .note, method: "PUT", path: "/cards/c2/note", bodyData: nil, label: "Notiz 2")
        store.enqueue(kind: .card, method: "POST", path: "/cards", bodyData: nil, label: "Karte 3")

        store.executor = { _ in .clientError("Konflikt beim Speichern") }
        await store.flush()
        XCTAssertEqual(store.failedCount, 3)
        XCTAssertEqual(store.pendingCount, 0)

        let firstId = store.entries[0].id
        let secondId = store.entries[1].id
        let thirdId = store.entries[2].id

        // Discard second entry
        XCTAssertTrue(store.discard(id: secondId))
        XCTAssertEqual(store.failedCount, 2)
        XCTAssertEqual(OfflineOutboxStore(fileURL: url, enableNetworkMonitoring: false).failedCount, 2)

        // Retry first entry individually -> succeeds
        store.executor = { entry in
            entry.id == firstId ? .succeeded : .clientError("Weiterhin fehlerhaft")
        }
        await store.retry(id: firstId)
        XCTAssertEqual(store.failedCount, 1)
        XCTAssertEqual(store.entries.map(\.id), [thirdId])
        XCTAssertEqual(OfflineOutboxStore(fileURL: url, enableNetworkMonitoring: false).entries.map(\.id), [thirdId])

        // Retry all remaining failed entries -> succeeds
        store.executor = { _ in .succeeded }
        await store.retryAllFailed()
        XCTAssertEqual(store.failedCount, 0)
        XCTAssertEqual(store.pendingCount, 0)
        XCTAssertTrue(OfflineOutboxStore(fileURL: url, enableNetworkMonitoring: false).entries.isEmpty)
    }

    func testDecodesLegacyOutboxJSONWithoutStatusAsPending() throws {
        let url = makeTempURL()
        try FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
        let legacyJSON = """
        [
          {
            "id": "legacy-entry-1",
            "kind": "card",
            "method": "POST",
            "path": "/cards",
            "createdAt": "2026-01-15T08:30:00Z",
            "attempts": 2,
            "lastError": "Zeitüberschreitung"
          }
        ]
        """
        try Data(legacyJSON.utf8).write(to: url)

        let store = OfflineOutboxStore(fileURL: url, enableNetworkMonitoring: false)
        XCTAssertEqual(store.entries.count, 1)
        XCTAssertEqual(store.pendingCount, 1)
        XCTAssertEqual(store.failedCount, 0)
        XCTAssertEqual(store.entries[0].id, "legacy-entry-1")
        XCTAssertEqual(store.entries[0].status, .pending)
        XCTAssertNil(store.entries[0].label)
        XCTAssertEqual(store.entries[0].displayLabel, "Karte vergeben")
    }

    func testReplayOutboxEntrySendsIdempotencyKeyHeader() async {
        CapturingURLProtocol.reset()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [CapturingURLProtocol.self]
        let session = URLSession(configuration: config)
        let store = OfflineOutboxStore(fileURL: makeTempURL(), enableNetworkMonitoring: false)
        let client = APIClient(session: session, baseURL: "https://smile.schule.intern", outbox: store)

        let entry = OutboxEntry(
            id: "outbox-idem-ios-123",
            kind: .card,
            label: "Grüne Karte vergeben",
            method: "POST",
            path: "/cards",
            bodyData: Data("{\"pupilId\":1,\"classId\":2,\"cardType\":\"green\"}".utf8),
            createdAt: Date()
        )

        let result = await client.replayOutboxEntry(entry)
        XCTAssertEqual(result, .succeeded)
        XCTAssertEqual(CapturingURLProtocol.capturedRequests.count, 1)
        XCTAssertEqual(
            CapturingURLProtocol.capturedRequests.first?.value(forHTTPHeaderField: "Idempotency-Key"),
            "outbox-idem-ios-123"
        )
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
}
