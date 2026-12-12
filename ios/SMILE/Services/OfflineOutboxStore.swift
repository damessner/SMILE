import Combine
import Foundation
import Network

enum OutboxKind: String, Codable, Equatable {
    case rating
    case note
    case card
}

struct OutboxEntry: Codable, Identifiable, Equatable {
    let id: String
    let kind: OutboxKind
    let method: String
    let path: String
    let bodyData: Data?
    let createdAt: Date
    var attempts: Int
    var lastError: String?
}

struct OutboxSnapshot: Equatable {
    let pendingCount: Int
    let isFlushing: Bool
    let isOnline: Bool
    let lastError: String?
    let lastFlushedAt: Date?
}

enum OutboxFlushResult: Equatable {
    case succeeded
    case networkError(String)
    case unauthorized
    case drop(String?)
    case clientError(String)
}

/// Persistent FIFO offline outbox mirroring `client/src/services/offlineOutbox.ts`.
///
/// Queues safe teacher write mutations (`card`, `note`, `rating`) when the school Wi-Fi
/// drops, persists them to Application Support, and replays them sequentially once
/// `NWPathMonitor` reports connectivity again.
@MainActor
final class OfflineOutboxStore: ObservableObject {
    @Published private(set) var entries: [OutboxEntry] = []
    @Published private(set) var isFlushing = false
    @Published private(set) var isOnline = true
    @Published private(set) var lastError: String?
    @Published private(set) var lastFlushedAt: Date?

    var pendingCount: Int { entries.count }

    var snapshot: OutboxSnapshot {
        OutboxSnapshot(
            pendingCount: entries.count,
            isFlushing: isFlushing,
            isOnline: isOnline,
            lastError: lastError,
            lastFlushedAt: lastFlushedAt
        )
    }

    var executor: ((OutboxEntry) async -> OutboxFlushResult)?

    private let fileURL: URL
    private let monitor: NWPathMonitor?
    private let monitorQueue = DispatchQueue(label: "at.ac.mstelfs.smile.outbox.network")

    private nonisolated static let disallowedPrefixes = [
        "/auth/login",
        "/auth/logout",
        "/auth/password",
        "/backup/restore"
    ]

    nonisolated static func isQueueablePath(_ path: String) -> Bool {
        let normalized = path.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !normalized.isEmpty else { return false }
        for prefix in disallowedPrefixes {
            if normalized == prefix
                || normalized.hasPrefix(prefix + "?")
                || normalized.hasPrefix(prefix + "/") {
                return false
            }
        }
        return true
    }

    nonisolated static func shouldDropEntry(kind: OutboxKind, status: Int, code: String?) -> Bool {
        kind == .rating && (status == 423 || code == "CLASS_CONFERENCE_LOCKED")
    }

    init(fileURL: URL? = nil, enableNetworkMonitoring: Bool = true) {
        self.fileURL = fileURL ?? Self.defaultFileURL()
        self.entries = Self.loadEntries(from: self.fileURL)

        if enableNetworkMonitoring {
            let pathMonitor = NWPathMonitor()
            self.monitor = pathMonitor
            pathMonitor.pathUpdateHandler = { [weak self] path in
                let satisfied = path.status == .satisfied
                Task { @MainActor [weak self] in
                    guard let self else { return }
                    let wasOffline = !self.isOnline
                    self.isOnline = satisfied
                    if satisfied && (wasOffline || !self.entries.isEmpty) {
                        await self.flush()
                    }
                }
            }
            pathMonitor.start(queue: monitorQueue)
        } else {
            self.monitor = nil
        }
    }

    deinit {
        monitor?.cancel()
    }

    @discardableResult
    func enqueue(kind: OutboxKind, method: String, path: String, bodyData: Data?) -> Bool {
        guard Self.isQueueablePath(path) else {
            return false
        }
        let entry = OutboxEntry(
            id: UUID().uuidString,
            kind: kind,
            method: method.uppercased(),
            path: path,
            bodyData: bodyData,
            createdAt: Date(),
            attempts: 0,
            lastError: nil
        )
        entries.append(entry)
        persist()
        return true
    }

    func clear() {
        entries.removeAll()
        lastError = nil
        try? FileManager.default.removeItem(at: fileURL)
    }

    func flush() async {
        guard !isFlushing, !entries.isEmpty, let executor = executor else {
            return
        }
        isFlushing = true
        defer { isFlushing = false }

        var flushedAny = false

        while let head = entries.first {
            let result = await executor(head)
            switch result {
            case .succeeded:
                entries.removeFirst()
                lastError = nil
                flushedAny = true
                persist()

            case .drop(let reason):
                entries.removeFirst()
                lastError = reason
                persist()

            case .unauthorized:
                clear()
                lastError = "Sitzung abgelaufen. Ausstehende Änderungen wurden verworfen."
                return

            case .networkError(let message):
                if !entries.isEmpty {
                    entries[0].attempts += 1
                    entries[0].lastError = message
                }
                lastError = message
                persist()
                return

            case .clientError(let message):
                if !entries.isEmpty {
                    entries[0].attempts += 1
                    entries[0].lastError = message
                }
                lastError = message
                persist()
                return
            }
        }

        if flushedAny {
            lastFlushedAt = Date()
        }
    }

    private func persist() {
        let dir = fileURL.deletingLastPathComponent()
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        if let data = try? encoder.encode(entries) {
            try? data.write(to: fileURL, options: [.atomic])
        }
    }

    private static func loadEntries(from url: URL) -> [OutboxEntry] {
        guard let data = try? Data(contentsOf: url) else { return [] }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return (try? decoder.decode([OutboxEntry].self, from: data)) ?? []
    }

    private static func defaultFileURL() -> URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return base
            .appendingPathComponent("SMILE", isDirectory: true)
            .appendingPathComponent("offline_outbox.json")
    }
}
