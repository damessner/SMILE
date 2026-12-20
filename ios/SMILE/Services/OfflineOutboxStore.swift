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

struct OutboxEntry: Codable, Identifiable, Equatable, Sendable {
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

enum OutboxPersistenceOperation: Sendable {
    case write([OutboxEntry])
    case clear
}

struct OutboxPersistenceIO: Sendable {
    let load: @Sendable (URL) -> [OutboxEntry]
    let write: @Sendable ([OutboxEntry], URL) -> Void
    let clear: @Sendable (URL) -> Void
    let beforeLoad: (@Sendable () async -> Void)?

    init(
        load: @escaping @Sendable (URL) -> [OutboxEntry],
        write: @escaping @Sendable ([OutboxEntry], URL) -> Void,
        clear: @escaping @Sendable (URL) -> Void,
        beforeLoad: (@Sendable () async -> Void)? = nil
    ) {
        self.load = load
        self.write = write
        self.clear = clear
        self.beforeLoad = beforeLoad
    }

    static let live = OutboxPersistenceIO(
        load: { url in
            guard let data = try? Data(contentsOf: url) else { return [] }
            let decoder = JSONDecoder()
            decoder.dateDecodingStrategy = .iso8601
            return (try? decoder.decode([OutboxEntry].self, from: data)) ?? []
        },
        write: { entries, url in
            let dir = url.deletingLastPathComponent()
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let encoder = JSONEncoder()
            encoder.dateEncodingStrategy = .iso8601
            if let data = try? encoder.encode(entries) {
                try? data.write(to: url, options: [.atomic])
            }
        },
        clear: { url in
            try? FileManager.default.removeItem(at: url)
        }
    )
}

/// Dedicated serial background worker for outbox JSON encoding, atomic disk writes,
/// reads, and deletes so no file I/O executes on `@MainActor`.
actor OutboxPersistenceWorker {
    private let fileURL: URL
    private let io: OutboxPersistenceIO
    private var lastAppliedGeneration: UInt64 = 0

    init(fileURL: URL, io: OutboxPersistenceIO = .live) {
        self.fileURL = fileURL
        self.io = io
    }

    func load() async -> [OutboxEntry] {
        if let beforeLoad = io.beforeLoad {
            await beforeLoad()
        }
        return io.load(fileURL)
    }

    func perform(_ operation: OutboxPersistenceOperation, generation: UInt64) {
        guard generation > lastAppliedGeneration else { return }
        switch operation {
        case .write(let entries):
            io.write(entries, fileURL)
        case .clear:
            io.clear(fileURL)
        }
        lastAppliedGeneration = generation
    }
}

/// Persistent FIFO offline outbox mirroring `client/src/services/offlineOutbox.ts`.
///
/// Queues safe teacher write mutations across cards, notes, timeouts, and ratings when
/// school Wi-Fi drops, persists them to Application Support on a serial background worker,
/// and replays them sequentially with `Idempotency-Key` once `NWPathMonitor` reports
/// connectivity again.
@MainActor
final class OfflineOutboxStore: ObservableObject {
    static let defaultFlushCheckpointInterval = 10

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
    private let checkpointInterval: Int
    private let persistenceWorker: OutboxPersistenceWorker
    private let monitor: NWPathMonitor?
    private let monitorQueue = DispatchQueue(label: "at.ac.mstelfs.smile.outbox.network")

    // Hydration state (isolated to @MainActor).
    private var isHydrated = false
    private var clearedBeforeHydration = false
    private var clearFailedBeforeHydration = false
    private var removedIdsBeforeHydration: Set<String> = []
    private var dirtyBeforeHydration = false
    private var hydrationTask: Task<Void, Never>?

    // Flush checkpoint state (isolated to @MainActor).
    private var outcomesSinceLastCheckpoint = 0
    private var hasUncheckpointedFlushChanges = false

    // Coalesced serial persistence state (isolated to @MainActor).
    private var persistenceGeneration: UInt64 = 0
    private var pendingPersistence: (generation: UInt64, operation: OutboxPersistenceOperation)?
    private var persistenceTask: Task<Void, Never>?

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

    init(
        fileURL: URL? = nil,
        enableNetworkMonitoring: Bool = true,
        flushCheckpointInterval: Int = OfflineOutboxStore.defaultFlushCheckpointInterval,
        persistenceIO: OutboxPersistenceIO = .live
    ) {
        let resolvedURL = fileURL ?? Self.defaultFileURL()
        self.fileURL = resolvedURL
        self.checkpointInterval = max(1, flushCheckpointInterval)
        let worker = OutboxPersistenceWorker(fileURL: resolvedURL, io: persistenceIO)
        self.persistenceWorker = worker

        if enableNetworkMonitoring {
            let pathMonitor = NWPathMonitor()
            self.monitor = pathMonitor
            pathMonitor.pathUpdateHandler = { [weak self] path in
                let satisfied = path.status == .satisfied
                Task { @MainActor [weak self] in
                    guard let self else { return }
                    let wasOffline = !self.isOnline
                    self.isOnline = satisfied
                    if satisfied && (wasOffline || !self.isHydrated || self.pendingCount > 0) {
                        await self.flush()
                    }
                }
            }
            pathMonitor.start(queue: monitorQueue)
        } else {
            self.monitor = nil
        }

        self.hydrationTask = Task { [weak self] in
            let loaded = await worker.load()
            self?.finishHydration(loadedEntries: loaded)
        }
    }

    deinit {
        monitor?.cancel()
    }

    func ensureHydrated() async {
        await hydrationTask?.value
    }

    func awaitPendingPersistence() async {
        await ensureHydrated()
        while let task = persistenceTask {
            await task.value
        }
    }

    func checkpointIfNeeded() {
        guard isHydrated, hasUncheckpointedFlushChanges else { return }
        hasUncheckpointedFlushChanges = false
        outcomesSinceLastCheckpoint = 0
        schedulePersist(.write(entries))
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
        if !isHydrated {
            dirtyBeforeHydration = true
        } else {
            hasUncheckpointedFlushChanges = false
            outcomesSinceLastCheckpoint = 0
            schedulePersist(.write(entries))
        }
        return true
    }

    @discardableResult
    func remove(id: String) -> Bool {
        let removed: Bool
        if let idx = entries.firstIndex(where: { $0.id == id }) {
            entries.remove(at: idx)
            removed = true
        } else {
            removed = false
        }
        if !isHydrated {
            removedIdsBeforeHydration.insert(id)
            if removed {
                dirtyBeforeHydration = true
            }
            return removed
        }
        if removed {
            hasUncheckpointedFlushChanges = false
            outcomesSinceLastCheckpoint = 0
            schedulePersist(.write(entries))
        }
        return removed
    }

    @discardableResult
    func clearFailed() -> Int {
        let before = entries.count
        entries.removeAll { $0.status == .failed }
        let removed = before - entries.count
        if !isHydrated {
            clearFailedBeforeHydration = true
            if removed > 0 {
                dirtyBeforeHydration = true
            }
            return removed
        }
        if removed > 0 {
            hasUncheckpointedFlushChanges = false
            outcomesSinceLastCheckpoint = 0
            schedulePersist(.write(entries))
        }
        return removed
    }

    func clear() {
        entries.removeAll()
        lastError = nil
        if !isHydrated {
            clearedBeforeHydration = true
            clearFailedBeforeHydration = false
            removedIdsBeforeHydration.removeAll()
            dirtyBeforeHydration = true
            return
        }
        hasUncheckpointedFlushChanges = false
        outcomesSinceLastCheckpoint = 0
        schedulePersist(.clear)
    }

    func retryEntry(id: String) async {
        await ensureHydrated()
        guard let idx = entries.firstIndex(where: { $0.id == id }) else {
            return
        }
        entries[idx].status = .pending
        entries[idx].lastError = nil
        hasUncheckpointedFlushChanges = false
        outcomesSinceLastCheckpoint = 0
        schedulePersist(.write(entries))
        await flush()
    }

    func retryAll() async {
        await ensureHydrated()
        var changed = false
        for idx in entries.indices where entries[idx].status == .failed {
            entries[idx].status = .pending
            entries[idx].lastError = nil
            changed = true
        }
        if changed {
            hasUncheckpointedFlushChanges = false
            outcomesSinceLastCheckpoint = 0
            schedulePersist(.write(entries))
        }
        await flush()
    }

    func flush() async {
        await ensureHydrated()
        guard !isFlushing, pendingCount > 0, let executor = executor else {
            return
        }
        isFlushing = true
        outcomesSinceLastCheckpoint = 0
        hasUncheckpointedFlushChanges = false
        defer {
            isFlushing = false
            if hasUncheckpointedFlushChanges {
                hasUncheckpointedFlushChanges = false
                outcomesSinceLastCheckpoint = 0
                schedulePersist(.write(entries))
            }
        }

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
                recordFlushOutcome()

            case .drop(let reason):
                entries.remove(at: idx)
                lastError = reason
                recordFlushOutcome()

            case .unauthorized:
                clear()
                lastError = "Sitzung abgelaufen. Ausstehende Änderungen wurden verworfen."
                return

            case .networkError(let message):
                entries[idx].status = .pending
                entries[idx].attempts += 1
                entries[idx].lastError = message
                lastError = message
                hasUncheckpointedFlushChanges = false
                outcomesSinceLastCheckpoint = 0
                schedulePersist(.write(entries))
                return

            case .clientError(let message):
                // Permanent server/business error: mark visible failed state and continue
                // flushing remaining pending entries without blocking the queue.
                entries[idx].status = .failed
                entries[idx].attempts += 1
                entries[idx].lastError = message.isEmpty ? "Eintrag konnte nicht gesendet werden." : message
                lastError = entries[idx].lastError
                recordFlushOutcome()
            }
        }

        if flushedAny {
            lastFlushedAt = Date()
        }
    }

    private func recordFlushOutcome() {
        hasUncheckpointedFlushChanges = true
        outcomesSinceLastCheckpoint += 1
        if outcomesSinceLastCheckpoint >= checkpointInterval {
            outcomesSinceLastCheckpoint = 0
            hasUncheckpointedFlushChanges = false
            schedulePersist(.write(entries))
        }
    }

    private func finishHydration(loadedEntries: [OutboxEntry]) {
        let bufferedBeforeHydration = entries
        let hydratedDiskEntries: [OutboxEntry]
        if clearedBeforeHydration {
            hydratedDiskEntries = []
        } else {
            hydratedDiskEntries = loadedEntries.filter { entry in
                if removedIdsBeforeHydration.contains(entry.id) {
                    return false
                }
                if clearFailedBeforeHydration && entry.status == .failed {
                    return false
                }
                return true
            }
        }

        let diskModifiedByPreHydration =
            (clearedBeforeHydration && !loadedEntries.isEmpty)
            || hydratedDiskEntries.count != loadedEntries.count

        var merged = hydratedDiskEntries
        if !bufferedBeforeHydration.isEmpty {
            var existingIds = Set(hydratedDiskEntries.map(\.id))
            for buffered in bufferedBeforeHydration where existingIds.insert(buffered.id).inserted {
                merged.append(buffered)
            }
        }

        let shouldClearDisk = clearedBeforeHydration && merged.isEmpty
        let shouldPersist = dirtyBeforeHydration || diskModifiedByPreHydration

        entries = merged
        isHydrated = true
        clearedBeforeHydration = false
        clearFailedBeforeHydration = false
        removedIdsBeforeHydration.removeAll()
        dirtyBeforeHydration = false

        if shouldClearDisk {
            schedulePersist(.clear)
        } else if shouldPersist {
            schedulePersist(.write(entries))
        }
    }

    private func schedulePersist(_ operation: OutboxPersistenceOperation) {
        persistenceGeneration &+= 1
        pendingPersistence = (persistenceGeneration, operation)
        if persistenceTask == nil {
            persistenceTask = Task { [weak self] in
                await self?.runPersistenceLoop()
            }
        }
    }

    private func runPersistenceLoop() async {
        while let next = pendingPersistence {
            pendingPersistence = nil
            await persistenceWorker.perform(next.operation, generation: next.generation)
        }
        persistenceTask = nil
    }

    private static func defaultFileURL() -> URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return base
            .appendingPathComponent("SMILE", isDirectory: true)
            .appendingPathComponent("offline_outbox.json")
    }
}
