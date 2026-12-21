import Combine
import Foundation
import Network

enum OutboxKind: String, Codable, Equatable, Sendable {
    case rating
    case note
    case card
    case redCard = "red_card"
    case bulkCard = "bulk_card"
    case cardNoteEdit = "card_note_edit"
    case cardRevoke = "card_revoke"
    case bulkCardRevoke = "bulk_card_revoke"
    case timeout
    case cooldown
    case timeoutResolve = "timeout_resolve"
    case timeoutDelete = "timeout_delete"
    case timeoutCheckIn = "timeout_check_in"
    case timeoutNoShow = "timeout_no_show"
}

enum OutboxEntryStatus: String, Codable, Equatable, Sendable {
    case pending
    case sending
    case failed
}

struct OutboxEntry: Codable, Identifiable, Equatable {
    let id: String
    let kind: OutboxKind
    let method: String
    let path: String
    let bodyData: Data?
    let createdAt: Date
    var attempts: Int
    var status: OutboxEntryStatus
    var label: String
    var pupilName: String?
    var className: String?
    var detail: String?
    var lastError: String?

    init(
        id: String,
        kind: OutboxKind,
        method: String,
        path: String,
        bodyData: Data?,
        createdAt: Date,
        attempts: Int = 0,
        status: OutboxEntryStatus = .pending,
        label: String = "",
        pupilName: String? = nil,
        className: String? = nil,
        detail: String? = nil,
        lastError: String? = nil
    ) {
        self.id = id
        self.kind = kind
        self.method = method
        self.path = path
        self.bodyData = bodyData
        self.createdAt = createdAt
        self.attempts = attempts
        self.status = status
        self.label = label.isEmpty ? Self.defaultLabel(for: kind) : label
        self.pupilName = pupilName
        self.className = className
        self.detail = detail
        self.lastError = lastError
    }

    enum CodingKeys: String, CodingKey {
        case id, kind, method, path, bodyData, createdAt, attempts
        case status, label, pupilName, className, detail, lastError
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try container.decode(String.self, forKey: .id)
        self.kind = try container.decode(OutboxKind.self, forKey: .kind)
        self.method = try container.decode(String.self, forKey: .method)
        self.path = try container.decode(String.self, forKey: .path)
        self.bodyData = try container.decodeIfPresent(Data.self, forKey: .bodyData)
        self.createdAt = try container.decode(Date.self, forKey: .createdAt)
        self.attempts = try container.decodeIfPresent(Int.self, forKey: .attempts) ?? 0
        let decodedStatus = try container.decodeIfPresent(OutboxEntryStatus.self, forKey: .status) ?? .pending
        // Entries that were mid-flight when the app terminated return to pending.
        self.status = decodedStatus == .failed ? .failed : .pending
        let decodedLabel = try container.decodeIfPresent(String.self, forKey: .label) ?? ""
        self.label = decodedLabel.isEmpty ? Self.defaultLabel(for: self.kind) : decodedLabel
        self.pupilName = try container.decodeIfPresent(String.self, forKey: .pupilName)
        self.className = try container.decodeIfPresent(String.self, forKey: .className)
        self.detail = try container.decodeIfPresent(String.self, forKey: .detail)
        self.lastError = try container.decodeIfPresent(String.self, forKey: .lastError)
    }

    static func defaultLabel(for kind: OutboxKind) -> String {
        switch kind {
        case .card: return "Karte"
        case .redCard: return "Rote Karte"
        case .bulkCard: return "Sammel-Karte"
        case .note: return "Notiz"
        case .cardNoteEdit: return "Notiz bearbeiten"
        case .cardRevoke: return "Karte zurückziehen"
        case .bulkCardRevoke: return "Karten zurückziehen"
        case .timeout: return "Time-Out"
        case .cooldown: return "Cool-Down"
        case .timeoutResolve: return "Time-Out beenden"
        case .timeoutDelete: return "Time-Out löschen"
        case .timeoutCheckIn: return "Ankunft bestätigen"
        case .timeoutNoShow: return "Nicht erschienen"
        case .rating: return "Bewertung"
        }
    }
}

struct OutboxSnapshot: Equatable {
    let pendingCount: Int
    let failedCount: Int
    let totalCount: Int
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
/// Queues safe teacher write mutations across cards, notes, timeouts, and ratings when
/// school Wi-Fi drops, persists them to Application Support, and replays them sequentially
/// with `Idempotency-Key` once `NWPathMonitor` reports connectivity again.
@MainActor
final class OfflineOutboxStore: ObservableObject {
    static let defaultUndoWindowSeconds: TimeInterval = 7.0

    @Published private(set) var entries: [OutboxEntry] = []
    @Published private(set) var pendingDiscard: OutboxEntry?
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

    var totalCount: Int { entries.count }

    var snapshot: OutboxSnapshot {
        OutboxSnapshot(
            pendingCount: pendingCount,
            failedCount: failedCount,
            totalCount: totalCount,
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
    private var pendingDiscardIndex: Int = 0
    private var pendingDiscardTask: Task<Void, Never>?

    private nonisolated static let disallowedPrefixes = [
        "/auth/login",
        "/auth/logout",
        "/auth/password",
        "/backup/restore"
    ]

    nonisolated static func isQueueablePath(_ path: String) -> Bool {
        let trimmed = path.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let normalized = trimmed.hasPrefix("/api/") ? String(trimmed.dropFirst(4)) : trimmed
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
        pendingDiscardTask?.cancel()
        monitor?.cancel()
    }

    @discardableResult
    func enqueue(
        kind: OutboxKind,
        method: String,
        path: String,
        bodyData: Data?,
        label: String? = nil,
        pupilName: String? = nil,
        className: String? = nil,
        detail: String? = nil
    ) -> Bool {
        guard Self.isQueueablePath(path) else {
            return false
        }
        let cleanPupil = pupilName?.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanClass = className?.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanDetail = detail?.trimmingCharacters(in: .whitespacesAndNewlines)
        let entry = OutboxEntry(
            id: UUID().uuidString,
            kind: kind,
            method: method.uppercased(),
            path: path,
            bodyData: bodyData,
            createdAt: Date(),
            attempts: 0,
            status: .pending,
            label: label ?? OutboxEntry.defaultLabel(for: kind),
            pupilName: (cleanPupil?.isEmpty == false) ? cleanPupil : nil,
            className: (cleanClass?.isEmpty == false) ? cleanClass : nil,
            detail: (cleanDetail?.isEmpty == false) ? cleanDetail : nil,
            lastError: nil
        )
        entries.append(entry)
        persist()
        return true
    }

    @discardableResult
    func remove(id: String) -> Bool {
        if pendingDiscard?.id == id {
            commitPendingDiscard()
            return true
        }
        guard let idx = entries.firstIndex(where: { $0.id == id }) else {
            return false
        }
        entries.remove(at: idx)
        persist()
        return true
    }

    @discardableResult
    func discardWithUndo(
        id: String,
        undoWindow: TimeInterval = OfflineOutboxStore.defaultUndoWindowSeconds
    ) -> OutboxEntry? {
        if pendingDiscard != nil {
            commitPendingDiscard()
        }
        guard let idx = entries.firstIndex(where: { $0.id == id }),
              entries[idx].status != .sending else {
            return nil
        }
        let entry = entries.remove(at: idx)
        pendingDiscard = entry
        pendingDiscardIndex = idx
        let clampedSeconds = max(0, undoWindow)
        pendingDiscardTask = Task { [weak self] in
            let nanos = UInt64(clampedSeconds * 1_000_000_000)
            try? await Task.sleep(nanoseconds: nanos)
            guard !Task.isCancelled else { return }
            self?.commitPendingDiscard(expectedId: entry.id)
        }
        return entry
    }

    @discardableResult
    func undoPendingDiscard() -> OutboxEntry? {
        guard let entry = pendingDiscard else { return nil }
        pendingDiscardTask?.cancel()
        pendingDiscardTask = nil
        pendingDiscard = nil
        let savedIndex = pendingDiscardIndex
        pendingDiscardIndex = 0

        if !entries.contains(where: { $0.id == entry.id }) {
            let minIdx = entries.firstIndex(where: { $0.createdAt >= entry.createdAt }) ?? entries.count
            let maxIdx = entries.firstIndex(where: { $0.createdAt > entry.createdAt }) ?? entries.count
            let insertIdx = min(max(savedIndex, minIdx), maxIdx)
            entries.insert(entry, at: insertIdx)
        }
        persist()
        return entry
    }

    func commitPendingDiscard(expectedId: String? = nil) {
        guard let pending = pendingDiscard else { return }
        if let expectedId, pending.id != expectedId { return }
        pendingDiscardTask?.cancel()
        pendingDiscardTask = nil
        pendingDiscard = nil
        pendingDiscardIndex = 0
        persist()
    }

    @discardableResult
    func clearFailed() -> Int {
        commitPendingDiscard()
        let before = entries.count
        entries.removeAll { $0.status == .failed }
        let removed = before - entries.count
        if removed > 0 {
            persist()
        }
        return removed
    }

    func clear() {
        pendingDiscardTask?.cancel()
        pendingDiscardTask = nil
        pendingDiscard = nil
        pendingDiscardIndex = 0
        entries.removeAll()
        lastError = nil
        try? FileManager.default.removeItem(at: fileURL)
    }

    func retryEntry(id: String) async {
        guard let idx = entries.firstIndex(where: { $0.id == id }) else {
            return
        }
        entries[idx].status = .pending
        entries[idx].lastError = nil
        persist()
        await flush()
    }

    func retryAll() async {
        var changed = false
        for idx in entries.indices where entries[idx].status == .failed {
            entries[idx].status = .pending
            entries[idx].lastError = nil
            changed = true
        }
        if changed {
            persist()
        }
        await flush()
    }

    func flush() async {
        guard !isFlushing, pendingCount > 0, let executor = executor else {
            return
        }
        isFlushing = true
        defer { isFlushing = false }

        var flushedAny = false

        while let pendingIdx = entries.firstIndex(where: { $0.status == .pending }) {
            entries[pendingIdx].status = .sending
            let current = entries[pendingIdx]

            let result = await executor(current)

            // Verify entry was not cleared or discarded while in flight.
            guard let idx = entries.firstIndex(where: { $0.id == current.id }) else {
                break
            }

            switch result {
            case .succeeded:
                entries.remove(at: idx)
                lastError = nil
                flushedAny = true
                persist()

            case .drop(let reason):
                entries.remove(at: idx)
                lastError = reason
                persist()

            case .unauthorized:
                clear()
                lastError = "Sitzung abgelaufen. Ausstehende Änderungen wurden verworfen."
                return

            case .networkError(let message):
                entries[idx].status = .pending
                entries[idx].attempts += 1
                entries[idx].lastError = message
                lastError = message
                persist()
                return

            case .clientError(let message):
                // Permanent server/business error: mark visible failed state and continue
                // flushing remaining pending entries without blocking the queue.
                entries[idx].status = .failed
                entries[idx].attempts += 1
                entries[idx].lastError = message.isEmpty ? "Eintrag konnte nicht gesendet werden." : message
                lastError = entries[idx].lastError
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
