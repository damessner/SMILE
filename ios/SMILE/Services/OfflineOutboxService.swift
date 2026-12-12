import CryptoKit
import Foundation
import Network

enum WriteOutcome: Equatable {
    case sent
    case queued
}

enum OutboxMutationKind: String, Codable, Equatable {
    case issueCard
    case revokeCard
    case sendToTimeout
    case sendToCooldown
    case resolveTimeout
}

struct OutboxEntry: Codable, Identifiable, Equatable {
    let id: String
    let kind: OutboxMutationKind
    let label: String
    let path: String
    let method: String
    let bodyJson: String?
    let createdAtEpochMs: Int64
    let pupilId: Int?
    let cardId: String?
    let cardType: String?
    let note: String?

    init(
        id: String = UUID().uuidString,
        kind: OutboxMutationKind,
        label: String,
        path: String,
        method: String = "POST",
        bodyJson: String? = nil,
        createdAtEpochMs: Int64 = Int64(Date().timeIntervalSince1970 * 1000),
        pupilId: Int? = nil,
        cardId: String? = nil,
        cardType: String? = nil,
        note: String? = nil
    ) {
        self.id = id
        self.kind = kind
        self.label = label
        self.path = path
        self.method = method
        self.bodyJson = bodyJson
        self.createdAtEpochMs = createdAtEpochMs
        self.pupilId = pupilId
        self.cardId = cardId
        self.cardType = cardType
        self.note = note
    }
}

struct FailedOutboxEntry: Codable, Identifiable, Equatable {
    let entry: OutboxEntry
    let errorMessage: String
    let statusCode: Int?
    let failedAtEpochMs: Int64

    var id: String { entry.id }

    init(
        entry: OutboxEntry,
        errorMessage: String,
        statusCode: Int? = nil,
        failedAtEpochMs: Int64 = Int64(Date().timeIntervalSince1970 * 1000)
    ) {
        self.entry = entry
        self.errorMessage = errorMessage
        self.statusCode = statusCode
        self.failedAtEpochMs = failedAtEpochMs
    }
}

struct OutboxFlushResult: Equatable {
    let sentCount: Int
    let remainingCount: Int
    let failed: [FailedOutboxEntry]
}

enum OutboxError: LocalizedError, Equatable {
    case disallowedPath
    case missingScope

    var errorDescription: String? {
        switch self {
        case .disallowedPath:
            return "Diese Aktion darf nicht in die Offline-Warteschlange aufgenommen werden."
        case .missingScope:
            return "Kein aktives Benutzerkonto für die Offline-Warteschlange."
        }
    }
}

private struct PersistedOutboxPayload: Codable {
    var version: Int = 1
    var pending: [OutboxEntry] = []
    var failed: [FailedOutboxEntry] = []
}

/// Persistent FIFO offline outbox for SMILE classroom mutations on iOS.
///
/// Mirrors the web client's `OfflineOutboxService` guardrails:
/// - Never queues auth or restore paths (`/auth/login`, `/auth/logout`, `/auth/password`, `/backup/restore`).
/// - Persists atomically as JSON scoped to `(username, normalizedServerURL)`.
/// - Monitors connectivity via `NWPathMonitor` and replays in FIFO order on reconnect / resume.
/// - Drops non-recoverable server errors from the queue head into `failedEntries` so one bad write
///   never blocks later writes.
/// - Clears all entries from memory and disk immediately on `logout()` or `401` session expiry.
@MainActor
final class OfflineOutboxService: ObservableObject {
    nonisolated static let disallowedPathPrefixes = [
        "/auth/login",
        "/auth/logout",
        "/auth/password",
        "/backup/restore",
    ]

    nonisolated static func isDisallowedPath(_ path: String) -> Bool {
        let trimmed = path.trimmingCharacters(in: .whitespacesAndNewlines)
        let normalized: String
        if trimmed.hasPrefix("/api/") {
            normalized = String(trimmed.dropFirst(4))
        } else if trimmed == "/api" {
            normalized = ""
        } else {
            normalized = trimmed
        }
        return disallowedPathPrefixes.contains { prefix in
            normalized == prefix || normalized.hasPrefix("\(prefix)/")
        }
    }

    nonisolated static func scopeKey(username: String, normalizedServerURL: String) -> String {
        let raw = "\(username.trimmingCharacters(in: .whitespacesAndNewlines).lowercased())|\(normalizedServerURL.trimmingCharacters(in: .whitespacesAndNewlines).lowercased())"
        let digest = SHA256.hash(data: Data(raw.utf8))
        return digest.map { String(format: "%02x", $0) }.joined().prefix(32).description
    }

    @Published private(set) var isOnline: Bool = true
    @Published private(set) var pendingEntries: [OutboxEntry] = []
    @Published private(set) var failedEntries: [FailedOutboxEntry] = []
    @Published private(set) var isFlushing: Bool = false
    @Published private(set) var syncRevision: Int = 0

    var pendingCount: Int { pendingEntries.count }
    var failedCount: Int { failedEntries.count }

    private let storageDirectory: URL
    private let fileManager: FileManager
    private var activeScopeKey: String?
    private var scopeGeneration: UInt64 = 0
    nonisolated(unsafe) private var pathMonitor: NWPathMonitor?
    private let monitorQueue = DispatchQueue(label: "at.ac.ms-telfs.smile.outbox.network")

    var executor: ((OutboxEntry) async throws -> Void)?
    var onSessionExpired: (() -> Void)?

    init(
        storageDirectory: URL? = nil,
        fileManager: FileManager = .default,
        startNetworkMonitor: Bool = true
    ) {
        self.fileManager = fileManager
        if let dir = storageDirectory {
            self.storageDirectory = dir
        } else {
            let appSupport = fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
                ?? fileManager.temporaryDirectory
            self.storageDirectory = appSupport.appendingPathComponent("SMILEOutbox", isDirectory: true)
        }

        if startNetworkMonitor {
            startMonitoring()
        }
    }

    deinit {
        pathMonitor?.cancel()
    }

    private func startMonitoring() {
        let monitor = NWPathMonitor()
        monitor.pathUpdateHandler = { [weak self] path in
            let online = path.status == .satisfied
            Task { @MainActor [weak self] in
                guard let self else { return }
                let wasOffline = !self.isOnline
                self.isOnline = online
                if online && (wasOffline || !self.pendingEntries.isEmpty) {
                    _ = await self.flush()
                }
            }
        }
        self.pathMonitor = monitor
        monitor.start(queue: monitorQueue)
    }

    func setOnlineForTesting(_ online: Bool) {
        self.isOnline = online
    }

    /// Binds the outbox to `(username, serverURL)` and loads that scope's persisted entries.
    /// Passing nil username or serverURL detaches the active scope and clears in-memory state.
    func configureScope(username: String?, serverURL: String?) {
        let normalizedUser = username?.trimmingCharacters(in: .whitespacesAndNewlines)
        let validUser = (normalizedUser?.isEmpty == false) ? normalizedUser : nil
        let normalizedServer = serverURL.flatMap { APIClient.normalizeServerURL($0) }

        let nextKey: String?
        if let user = validUser, let server = normalizedServer {
            nextKey = Self.scopeKey(username: user, normalizedServerURL: server)
        } else {
            nextKey = nil
        }

        if nextKey == activeScopeKey {
            return
        }

        activeScopeKey = nextKey
        scopeGeneration &+= 1

        guard let key = nextKey else {
            pendingEntries = []
            failedEntries = []
            return
        }

        let loaded = readPersistedPayload(from: fileURL(for: key))
        pendingEntries = loaded.pending
        failedEntries = loaded.failed

        if isOnline && !pendingEntries.isEmpty {
            Task { _ = await self.flush() }
        }
    }

    @discardableResult
    func enqueue(_ entry: OutboxEntry) throws -> OutboxEntry {
        guard !Self.isDisallowedPath(entry.path) else {
            throw OutboxError.disallowedPath
        }
        guard let key = activeScopeKey else {
            throw OutboxError.missingScope
        }
        pendingEntries.append(entry)
        persist(for: key)
        return entry
    }

    @discardableResult
    func removePending(id: String) -> Bool {
        guard let key = activeScopeKey,
              let index = pendingEntries.firstIndex(where: { $0.id == id }) else {
            return false
        }
        pendingEntries.remove(at: index)
        persist(for: key)
        return true
    }

    @discardableResult
    func discardFailed(id: String) -> Bool {
        guard let key = activeScopeKey,
              let index = failedEntries.firstIndex(where: { $0.entry.id == id }) else {
            return false
        }
        failedEntries.remove(at: index)
        persist(for: key)
        return true
    }

    func clearFailed() {
        guard let key = activeScopeKey, !failedEntries.isEmpty else { return }
        failedEntries.removeAll()
        persist(for: key)
    }

    /// Clears all pending and failed outbox items from memory and disk for the active scope.
    /// Invoked immediately on logout or 401 session expiry.
    func clearAll() {
        scopeGeneration &+= 1
        if let key = activeScopeKey {
            deleteScopeFile(at: fileURL(for: key))
        }
        pendingEntries.removeAll()
        failedEntries.removeAll()
    }

    /// Replays queued classroom writes in strict FIFO order.
    @discardableResult
    func flush() async -> OutboxFlushResult {
        if isFlushing {
            return OutboxFlushResult(sentCount: 0, remainingCount: pendingEntries.count, failed: [])
        }
        guard !pendingEntries.isEmpty, isOnline, let executor = executor else {
            return OutboxFlushResult(sentCount: 0, remainingCount: pendingEntries.count, failed: [])
        }

        isFlushing = true
        var sentCount = 0
        var newlyFailed: [FailedOutboxEntry] = []

        defer {
            isFlushing = false
            if sentCount > 0 {
                syncRevision += 1
            }
        }

        while !pendingEntries.isEmpty {
            if !isOnline { break }
            guard let key = activeScopeKey, let current = pendingEntries.first else { break }
            let gen = scopeGeneration

            do {
                try await executor(current)
                // Guard against scope change or clearAll while request was in flight.
                guard scopeGeneration == gen, activeScopeKey == key, pendingEntries.first?.id == current.id else {
                    break
                }
                pendingEntries.removeFirst()
                persist(for: key)
                sentCount += 1
            } catch let apiError as APIError {
                guard scopeGeneration == gen, activeScopeKey == key, pendingEntries.first?.id == current.id else {
                    break
                }
                switch apiError {
                case .unauthorized:
                    clearAll()
                    onSessionExpired?()
                    return OutboxFlushResult(sentCount: sentCount, remainingCount: 0, failed: newlyFailed)
                case .networkError:
                    if apiError.isOfflineOrTransient {
                        // Preserve FIFO order: stop flushing and keep this item at the head.
                        return OutboxFlushResult(sentCount: sentCount, remainingCount: pendingEntries.count, failed: newlyFailed)
                    }
                    let failedItem = FailedOutboxEntry(
                        entry: current,
                        errorMessage: apiError.localizedDescription
                    )
                    pendingEntries.removeFirst()
                    failedEntries.append(failedItem)
                    persist(for: key)
                    newlyFailed.append(failedItem)
                case .serverError(let status, let message, _):
                    // Drop non-recoverable server/business error from queue head so later writes proceed.
                    let failedItem = FailedOutboxEntry(
                        entry: current,
                        errorMessage: message,
                        statusCode: status
                    )
                    pendingEntries.removeFirst()
                    failedEntries.append(failedItem)
                    persist(for: key)
                    newlyFailed.append(failedItem)
                default:
                    let failedItem = FailedOutboxEntry(
                        entry: current,
                        errorMessage: apiError.localizedDescription
                    )
                    pendingEntries.removeFirst()
                    failedEntries.append(failedItem)
                    persist(for: key)
                    newlyFailed.append(failedItem)
                }
            } catch {
                guard scopeGeneration == gen, activeScopeKey == key, pendingEntries.first?.id == current.id else {
                    break
                }
                let failedItem = FailedOutboxEntry(
                    entry: current,
                    errorMessage: error.localizedDescription
                )
                pendingEntries.removeFirst()
                failedEntries.append(failedItem)
                persist(for: key)
                newlyFailed.append(failedItem)
            }
        }

        return OutboxFlushResult(
            sentCount: sentCount,
            remainingCount: pendingEntries.count,
            failed: newlyFailed
        )
    }

    // MARK: - Persistence

    private func fileURL(for key: String) -> URL {
        storageDirectory.appendingPathComponent("outbox_\(key).json", isDirectory: false)
    }

    private func readPersistedPayload(from url: URL) -> PersistedOutboxPayload {
        guard fileManager.fileExists(atPath: url.path) else {
            return PersistedOutboxPayload()
        }
        do {
            let data = try Data(contentsOf: url)
            return try JSONDecoder().decode(PersistedOutboxPayload.self, from: data)
        } catch {
            return PersistedOutboxPayload()
        }
    }

    private func persist(for key: String) {
        let url = fileURL(for: key)
        if pendingEntries.isEmpty && failedEntries.isEmpty {
            deleteScopeFile(at: url)
            return
        }
        do {
            if !fileManager.fileExists(atPath: storageDirectory.path) {
                try fileManager.createDirectory(at: storageDirectory, withIntermediateDirectories: true)
            }
            let payload = PersistedOutboxPayload(pending: pendingEntries, failed: failedEntries)
            let data = try JSONEncoder().encode(payload)
            try data.write(to: url, options: [.atomic])
        } catch {
            // Disk write errors must not crash the classroom flow
        }
    }

    private func deleteScopeFile(at url: URL) {
        if fileManager.fileExists(atPath: url.path) {
            try? fileManager.removeItem(at: url)
        }
    }
}
