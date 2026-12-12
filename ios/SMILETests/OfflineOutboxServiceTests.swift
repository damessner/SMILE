import XCTest
@testable import SMILE

@MainActor
final class OfflineOutboxServiceTests: XCTestCase {

    private func makeTempDir() throws -> URL {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("smile-outbox-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        addTeardownBlock {
            try? FileManager.default.removeItem(at: dir)
        }
        return dir
    }

    func testRejectsDisallowedAuthAndRestorePaths() throws {
        let disallowed = [
            "/auth/login",
            "/api/auth/login",
            "/auth/logout",
            "/api/auth/logout/all",
            "/auth/password",
            "/api/auth/password",
            "/backup/restore",
            "/api/backup/restore/latest",
        ]
        for path in disallowed {
            XCTAssertTrue(OfflineOutboxService.isDisallowedPath(path), "Expected \(path) to be disallowed")
        }

        let allowed = [
            "/cards",
            "/cards/abc/revoke",
            "/timeouts",
            "/timeouts/123/resolve",
        ]
        for path in allowed {
            XCTAssertFalse(OfflineOutboxService.isDisallowedPath(path), "Expected \(path) to be allowed")
        }

        let service = OfflineOutboxService(storageDirectory: try makeTempDir(), startNetworkMonitor: false)
        service.configureScope(username: "teacher1", serverURL: "https://172.16.1.11")

        XCTAssertThrowsError(
            try service.enqueue(OutboxEntry(kind: .issueCard, label: "Login", path: "/auth/login"))
        )
        XCTAssertEqual(service.pendingCount, 0)
    }

    func testPersistsAtomicallyAcrossRestartsAndIsolatesScopes() throws {
        let dir = try makeTempDir()
        let service1 = OfflineOutboxService(storageDirectory: dir, startNetworkMonitor: false)
        service1.setOnlineForTesting(false)
        service1.configureScope(username: "ms", serverURL: "https://172.16.1.11")

        try service1.enqueue(
            OutboxEntry(
                id: "e1",
                kind: .issueCard,
                label: "Gelbe Karte für Lukas Berger",
                path: "/cards",
                bodyJson: #"{"pupilId":1,"classId":2,"cardType":"yellow"}"#,
                pupilId: 1,
                cardType: "yellow"
            )
        )
        try service1.enqueue(
            OutboxEntry(
                id: "e2",
                kind: .sendToTimeout,
                label: "Time-Out für Lukas Berger",
                path: "/timeouts",
                bodyJson: #"{"pupilId":1,"classId":2,"kind":"timeout","taskAssignment":"S. 42"}"#,
                pupilId: 1
            )
        )
        XCTAssertEqual(service1.pendingCount, 2)

        // Simulate app restart
        let service2 = OfflineOutboxService(storageDirectory: dir, startNetworkMonitor: false)
        service2.setOnlineForTesting(false)
        service2.configureScope(username: "ms", serverURL: "https://172.16.1.11")
        XCTAssertEqual(service2.pendingEntries.map(\.id), ["e1", "e2"])

        // Different username or server URL must not see ms's entries
        service2.configureScope(username: "other_teacher", serverURL: "https://172.16.1.11")
        XCTAssertEqual(service2.pendingCount, 0)

        service2.configureScope(username: "ms", serverURL: "https://other.schule.intern")
        XCTAssertEqual(service2.pendingCount, 0)

        // Switching back restores original entries
        service2.configureScope(username: "ms", serverURL: "https://172.16.1.11")
        XCTAssertEqual(service2.pendingCount, 2)
    }

    func testReplaysInFifoOrderOnFlush() async throws {
        let dir = try makeTempDir()
        var executed: [String] = []
        let service = OfflineOutboxService(storageDirectory: dir, startNetworkMonitor: false)
        service.executor = { entry in
            executed.append(entry.id)
        }
        service.setOnlineForTesting(false)
        service.configureScope(username: "ms", serverURL: "https://172.16.1.11")

        try service.enqueue(OutboxEntry(id: "first", kind: .issueCard, label: "1", path: "/cards"))
        try service.enqueue(OutboxEntry(id: "second", kind: .revokeCard, label: "2", path: "/cards/c1/revoke"))
        try service.enqueue(OutboxEntry(id: "third", kind: .resolveTimeout, label: "3", path: "/timeouts/t1/resolve"))

        let offlineResult = await service.flush()
        XCTAssertEqual(offlineResult.sentCount, 0)
        XCTAssertEqual(offlineResult.remainingCount, 3)

        service.setOnlineForTesting(true)
        let onlineResult = await service.flush()
        XCTAssertEqual(onlineResult.sentCount, 3)
        XCTAssertEqual(onlineResult.remainingCount, 0)
        XCTAssertEqual(executed, ["first", "second", "third"])
        XCTAssertEqual(service.syncRevision, 1)
    }

    func testPausesOnNetworkErrorAndDropsNonRecoverable4xxWithoutBlockingQueue() async throws {
        let dir = try makeTempDir()
        var executed: [String] = []
        var failWithNetwork = true

        let service = OfflineOutboxService(storageDirectory: dir, startNetworkMonitor: false)
        service.executor = { entry in
            executed.append(entry.id)
            if entry.id == "bad403" {
                throw APIError.serverError(status: 403, message: "Keine Berechtigung", code: "FORBIDDEN")
            }
            if entry.id == "netErr" && failWithNetwork {
                throw APIError.networkError(URLError(.notConnectedToInternet))
            }
        }
        service.setOnlineForTesting(false)
        service.configureScope(username: "ms", serverURL: "https://172.16.1.11")

        try service.enqueue(OutboxEntry(id: "bad403", kind: .revokeCard, label: "Karte widerrufen", path: "/cards/1/revoke"))
        try service.enqueue(OutboxEntry(id: "okAfter403", kind: .issueCard, label: "Grüne Karte", path: "/cards"))
        try service.enqueue(OutboxEntry(id: "netErr", kind: .sendToCooldown, label: "Cool-Down", path: "/timeouts"))
        try service.enqueue(OutboxEntry(id: "afterNetErr", kind: .resolveTimeout, label: "Abschließen", path: "/timeouts/2/resolve"))

        service.setOnlineForTesting(true)
        let firstFlush = await service.flush()
        XCTAssertEqual(firstFlush.sentCount, 1)
        XCTAssertEqual(firstFlush.remainingCount, 2)
        XCTAssertEqual(firstFlush.failed.count, 1)
        XCTAssertEqual(firstFlush.failed.first?.entry.id, "bad403")
        XCTAssertEqual(firstFlush.failed.first?.statusCode, 403)
        XCTAssertEqual(service.pendingEntries.map(\.id), ["netErr", "afterNetErr"])
        XCTAssertEqual(service.failedCount, 1)

        failWithNetwork = false
        let secondFlush = await service.flush()
        XCTAssertEqual(secondFlush.sentCount, 2)
        XCTAssertEqual(secondFlush.remainingCount, 0)
        XCTAssertEqual(executed, ["bad403", "okAfter403", "netErr", "netErr", "afterNetErr"])

        XCTAssertTrue(service.discardFailed(id: "bad403"))
        XCTAssertEqual(service.failedCount, 0)
    }

    func testClearsMemoryAndDiskOn401() async throws {
        let dir = try makeTempDir()
        var sessionExpiredCalled = false
        let service = OfflineOutboxService(storageDirectory: dir, startNetworkMonitor: false)
        service.executor = { _ in
            throw APIError.unauthorized("Sitzung abgelaufen")
        }
        service.onSessionExpired = {
            sessionExpiredCalled = true
        }
        service.setOnlineForTesting(false)
        service.configureScope(username: "ms", serverURL: "https://172.16.1.11")
        try service.enqueue(OutboxEntry(id: "c1", kind: .issueCard, label: "Karte", path: "/cards"))
        try service.enqueue(OutboxEntry(id: "c2", kind: .issueCard, label: "Karte 2", path: "/cards"))

        service.setOnlineForTesting(true)
        _ = await service.flush()

        XCTAssertTrue(sessionExpiredCalled)
        XCTAssertEqual(service.pendingCount, 0)
        XCTAssertEqual(service.failedCount, 0)

        let reloaded = OfflineOutboxService(storageDirectory: dir, startNetworkMonitor: false)
        reloaded.setOnlineForTesting(false)
        reloaded.configureScope(username: "ms", serverURL: "https://172.16.1.11")
        XCTAssertEqual(reloaded.pendingCount, 0)
    }
}
