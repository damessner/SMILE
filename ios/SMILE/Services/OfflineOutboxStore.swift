import Combine
import Foundation
import Network

enum OutboxKind: String, Codable, Equatable {
    case rating
    case note
    case card
}

enum OutboxEntryStatus: String, Codable, Equatable {
    case pending
    case sending
    case failed
}

struct OutboxEntry: Codable, Identifiable, Equatable {
    let id: String
    let kind: OutboxKind
    let label: String?
    let method: String
    let path: String
    let bodyData: Data?
    let createdAt: Date
    var status: OutboxEntryStatus
    var attempts: Int
    var lastError: String?

    var displayLabel: String {
        if let label = label?.trimmingCharacters(in: .whitespacesAndNewlines), !label.isEmpty {
            return label
        }
        switch kind {
        case .card: return "Karte vergeben"
        case .note: return "Kartennotiz aktualisieren"
        case .rating: return "Bewertung speichern"
        }
    }

    init(
        id: String,
        kind: OutboxKind,
        label: String? = nil,
        method: String,
        path: String,
        bodyData: Data?,
        createdAt: Date,
        status: OutboxEntryStatus = .pending,
        attempts: Int = 0,
        lastError: String? = nil
    ) {
        self.id = id
        self.kind = kind
        self.label = label
        self.method = method
        self.path = path
        self.bodyData = bodyData
        self.createdAt = createdAt
        self.status = status
        self.attempts = attempts
        self.lastError = lastError
    }

    private enum CodingKeys: String, CodingKey {
        case id, kind, label, method, path, bodyData, createdAt, status, attempts, lastError
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        kind = try container.decode(OutboxKind.self, forKey: .kind)
        label = try container.decodeIfPresent(String.self, forKey: .label)
        method = try container.decode(String.self, forKey: .method)
        path = try container.decode(String.self, forKey: .path)
        bodyData = try container.decodeIfPresent(Data.self, forKey: .bodyData)
        createdAt = try container.decode(Date.self, forKey: .createdAt)
        status = try container.decodeIfPresent(OutboxEntryStatus.self, forKey: .status) ?? .pending
        attempts = try container.decodeIfPresent(Int.self, forKey: .attempts) ?? 0
        lastError = try container.decodeIfPresent(String.self, forKey: .lastError)
    }
}

struct OutboxSnapshot: Equatable {
    let pendingCount: Int
    let failedCount: Int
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

    var pendingCount: Int {
        entries.filter { $0.status == .pending || $0.status == .sending }.count
    }

    var failedCount: Int {
        entries.filter { $0.status == .failed }.count
    }

    var pendingEntries: [OutboxEntry] {
        entries.filter { $0.status == .pending || $0.status == .sending }
    }

    var failedEntries: [OutboxEntry] {
        entries.filter { $0.status == .failed }
    }

    var snapshot: OutboxSnapshot {
        OutboxSnapshot(
            pendingCount: pendingCount,
            failedCount: failedCount,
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
                    if satisfied && (wasOffline || self.pendingCount > 0) {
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
    func enqueue(
        kind: OutboxKind,
        method: String,
        path: String,
        bodyData: Data?,
        label: String? = nil
    ) -> Bool {
        guard Self.isQueueablePath(path) else {
            return false
        }
        let entry = OutboxEntry(
            id: UUID().uuidString,
            kind: kind,
            label: label,
            method: method.uppercased(),
            path: path,
            bodyData: bodyData,
            createdAt: Date(),
            status: .pending,
            attempts: 0,
            lastError: nil
        )
        entries.append(entry)
        persist()
        return true
    }

    @discardableResult
    func discard(id: String) -> Bool {
        guard let idx = entries.firstIndex(where: { $0.id == id }) else {
            return false
        }
        entries.remove(at: idx)
        if failedCount == 0 {
            lastError = nil
        }
        persist()
        return true
    }

    func retry(id: String) async {
        guard let idx = entries.firstIndex(where: { $0.id == id }) else {
            return
        }
        entries[idx].status = .pending
        entries[idx].lastError = nil
        persist()
        await flush()
    }

    func retryAllFailed() async {
        var changed = false
        for idx in entries.indices where entries[idx].status == .failed {
            entries[idx].status = .pending
            entries[idx].lastError = nil
            changed = true
        }
        if changed {
            lastError = nil
            persist()
        }
        await flush()
    }

    func clear() {
        entries.removeAll()
        lastError = nil
        try? FileManager.default.removeItem(at: fileURL)
    }

    func flush() async {
        guard !isFlushing,
              entries.contains(where: { $0.status == .pending }),
              let executor = executor else {
            return
        }
        isFlushing = true
        defer { isFlushing = false }

        var flushedAny = false

        while let idx = entries.firstIndex(where: { $0.status == .pending }) {
            let currentId = entries[idx].id
            entries[idx].status = .sending
            let current = entries[idx]
            let result = await executor(current)

            guard let liveIdx = entries.firstIndex(where: { $0.id == currentId }) else {
                break
            }

            switch result {
            case .succeeded:
                entries.remove(at: liveIdx)
                lastError = nil
                flushedAny = true
                persist()

            case .drop(let reason):
                entries.remove(at: liveIdx)
                lastError = reason
                persist()

            case .unauthorized:
                clear()
                lastError = "Sitzung abgelaufen. Ausstehende Änderungen wurden verworfen."
                return

            case .networkError(let message):
                entries[liveIdx].status = .pending
                entries[liveIdx].attempts += 1
                entries[liveIdx].lastError = message
                lastError = message
                persist()
                return

            case .clientError(let message):
                let cleanMessage = message.trimmingCharacters(in: .whitespacesAndNewlines)
                let errorText = cleanMessage.isEmpty ? "Eintrag konnte nicht gesendet werden." : cleanMessage
                entries[liveIdx].status = .failed
                entries[liveIdx].attempts += 1
                entries[liveIdx].lastError = errorText
                lastError = errorText
                persist()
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
        guard let decoded = try? decoder.decode([OutboxEntry].self, from: data) else { return [] }
        return decoded
            .filter { isQueueablePath($0.path) }
            .map { entry in
                var normalized = entry
                if normalized.status == .sending {
                    normalized.status = .pending
                }
                return normalized
            }
    }

    private static func defaultFileURL() -> URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return base
            .appendingPathComponent("SMILE", isDirectory: true)
            .appendingPathComponent("offline_outbox.json")
    }
}
