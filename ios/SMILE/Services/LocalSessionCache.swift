import CryptoKit
import Foundation

struct CachedSessionSnapshot: Codable, Equatable {
    let serverURL: String
    let user: User
    let cachedAt: Date
}

struct CachedSnapshot<T: Codable>: Codable {
    let cachedAt: Date
    let data: T
}

private struct CachedScopeMeta: Codable {
    let lastCachedClassId: Int?
}

/// File-backed local cache for the last authenticated `User` snapshot and visited read snapshots
/// (`/classes`, `/classes/:id/pupils`, `/behavior-tags`), scoped by user identifier and normalized
/// server base URL under Application Support.
///
/// Security invariants:
/// - Never stores passwords or raw auth secrets (session credentials remain in `HTTPCookieStorage`).
/// - Scopes all read snapshots under a SHA-256 digest of `(normalizedServerURL, userId)` so shared
///   devices never leak another teacher's roster.
/// - `clearAll()` removes all cached user and read snapshots from disk on logout, HTTP 401, server
///   URL change, or insecure URL migration.
final class LocalSessionCache {
    private let rootDirectory: URL
    private let nowProvider: () -> Date
    private let fileManager: FileManager
    private let encoder: JSONEncoder
    private let decoder: JSONDecoder

    init(
        rootDirectory: URL? = nil,
        nowProvider: @escaping () -> Date = { Date() },
        fileManager: FileManager = .default
    ) {
        self.rootDirectory = rootDirectory ?? Self.defaultRootDirectory(fileManager: fileManager)
        self.nowProvider = nowProvider
        self.fileManager = fileManager

        let enc = JSONEncoder()
        enc.dateEncodingStrategy = .iso8601
        self.encoder = enc

        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .iso8601
        self.decoder = dec
    }

    private static func defaultRootDirectory(fileManager: FileManager) -> URL {
        let appSupport = fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? fileManager.temporaryDirectory
        return appSupport
            .appendingPathComponent("SMILE", isDirectory: true)
            .appendingPathComponent("OfflineCache", isDirectory: true)
    }

    private func normalizedServer(_ serverURL: String) -> String {
        APIClient.normalizeServerURL(serverURL)
            ?? serverURL.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    private func scopeDirectory(serverURL: String, userId: String) -> URL {
        let key = "\(normalizedServer(serverURL))|\(userId)"
        let digest = SHA256.hash(data: Data(key.utf8))
        let hex = digest.map { String(format: "%02x", $0) }.joined()
        return rootDirectory.appendingPathComponent("scope_\(hex)", isDirectory: true)
    }

    private func sessionFileURL() -> URL {
        rootDirectory.appendingPathComponent("session.json", isDirectory: false)
    }

    private func classesFileURL(serverURL: String, userId: String) -> URL {
        scopeDirectory(serverURL: serverURL, userId: userId)
            .appendingPathComponent("classes.json", isDirectory: false)
    }

    private func pupilsFileURL(serverURL: String, userId: String, classId: Int) -> URL {
        scopeDirectory(serverURL: serverURL, userId: userId)
            .appendingPathComponent("pupils_\(classId).json", isDirectory: false)
    }

    private func behaviorTagsFileURL(serverURL: String, userId: String, targetType: String?) -> URL {
        let trimmed = targetType?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? ""
        let rawKey = trimmed.isEmpty ? "all" : trimmed
        let safeKey = rawKey.map { ch -> Character in
            if ch.isASCII && (ch.isLetter || ch.isNumber || ch == "_" || ch == "-") {
                return ch
            }
            return "_"
        }
        return scopeDirectory(serverURL: serverURL, userId: userId)
            .appendingPathComponent("behavior_tags_\(String(safeKey)).json", isDirectory: false)
    }

    private func metaFileURL(serverURL: String, userId: String) -> URL {
        scopeDirectory(serverURL: serverURL, userId: userId)
            .appendingPathComponent("meta.json", isDirectory: false)
    }

    func saveSession(user: User, serverURL: String, now: Date? = nil) {
        let normalized = normalizedServer(serverURL)
        let snapshot = CachedSessionSnapshot(
            serverURL: normalized,
            user: user,
            cachedAt: now ?? nowProvider()
        )
        writeEncoded(snapshot, to: sessionFileURL())
    }

    func loadSession(serverURL: String) -> CachedSessionSnapshot? {
        let normalized = normalizedServer(serverURL)
        guard let snapshot: CachedSessionSnapshot = readDecoded(from: sessionFileURL()) else {
            return nil
        }
        return snapshot.serverURL == normalized ? snapshot : nil
    }

    func saveClasses(_ classes: [SchoolClass], serverURL: String, userId: String, now: Date? = nil) {
        let snapshot = CachedSnapshot(cachedAt: now ?? nowProvider(), data: classes)
        writeEncoded(snapshot, to: classesFileURL(serverURL: serverURL, userId: userId))
    }

    func loadClasses(serverURL: String, userId: String) -> CachedSnapshot<[SchoolClass]>? {
        readDecoded(from: classesFileURL(serverURL: serverURL, userId: userId))
    }

    func saveClassPupils(
        _ response: ClassPupilsResponse,
        classId: Int,
        serverURL: String,
        userId: String,
        now: Date? = nil
    ) {
        let snapshot = CachedSnapshot(cachedAt: now ?? nowProvider(), data: response)
        writeEncoded(snapshot, to: pupilsFileURL(serverURL: serverURL, userId: userId, classId: classId))
        writeEncoded(
            CachedScopeMeta(lastCachedClassId: classId),
            to: metaFileURL(serverURL: serverURL, userId: userId)
        )
    }

    func loadClassPupils(
        classId: Int,
        serverURL: String,
        userId: String
    ) -> CachedSnapshot<ClassPupilsResponse>? {
        readDecoded(from: pupilsFileURL(serverURL: serverURL, userId: userId, classId: classId))
    }

    func saveBehaviorTags(
        _ tags: [BehaviorTag],
        targetType: String?,
        serverURL: String,
        userId: String,
        now: Date? = nil
    ) {
        let snapshot = CachedSnapshot(cachedAt: now ?? nowProvider(), data: tags)
        writeEncoded(snapshot, to: behaviorTagsFileURL(serverURL: serverURL, userId: userId, targetType: targetType))
    }

    func loadBehaviorTags(
        targetType: String?,
        serverURL: String,
        userId: String
    ) -> CachedSnapshot<[BehaviorTag]>? {
        readDecoded(from: behaviorTagsFileURL(serverURL: serverURL, userId: userId, targetType: targetType))
    }

    func cachedClassIds(serverURL: String, userId: String) -> Set<Int> {
        let dir = scopeDirectory(serverURL: serverURL, userId: userId)
        guard let urls = try? fileManager.contentsOfDirectory(
            at: dir,
            includingPropertiesForKeys: nil,
            options: [.skipsHiddenFiles]
        ) else {
            return []
        }
        var ids: Set<Int> = []
        for url in urls {
            let name = url.lastPathComponent
            if name.hasPrefix("pupils_"), name.hasSuffix(".json") {
                let rawId = name.dropFirst("pupils_".count).dropLast(".json".count)
                if let parsed = Int(rawId) {
                    ids.insert(parsed)
                }
            }
        }
        return ids
    }

    func lastCachedClassId(serverURL: String, userId: String) -> Int? {
        if let meta: CachedScopeMeta = readDecoded(from: metaFileURL(serverURL: serverURL, userId: userId)),
           let id = meta.lastCachedClassId,
           fileManager.fileExists(atPath: pupilsFileURL(serverURL: serverURL, userId: userId, classId: id).path) {
            return id
        }
        let dir = scopeDirectory(serverURL: serverURL, userId: userId)
        guard let urls = try? fileManager.contentsOfDirectory(
            at: dir,
            includingPropertiesForKeys: [.contentModificationDateKey],
            options: [.skipsHiddenFiles]
        ) else {
            return nil
        }
        let pupilFiles = urls.filter {
            let name = $0.lastPathComponent
            return name.hasPrefix("pupils_") && name.hasSuffix(".json")
        }
        let newest = pupilFiles.max { lhs, rhs in
            let lDate = (try? lhs.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            let rDate = (try? rhs.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            return lDate < rDate
        }
        guard let name = newest?.lastPathComponent else { return nil }
        let rawId = name.dropFirst("pupils_".count).dropLast(".json".count)
        return Int(rawId)
    }

    func clearAll() {
        if fileManager.fileExists(atPath: rootDirectory.path) {
            try? fileManager.removeItem(at: rootDirectory)
        }
    }

    private func writeEncoded<T: Encodable>(_ value: T, to url: URL) {
        do {
            try fileManager.createDirectory(
                at: url.deletingLastPathComponent(),
                withIntermediateDirectories: true
            )
            let data = try encoder.encode(value)
            try data.write(to: url, options: .atomic)
        } catch {
            // Best-effort local cache write; never fail the foreground request.
        }
    }

    private func readDecoded<T: Decodable>(from url: URL) -> T? {
        guard fileManager.fileExists(atPath: url.path),
              let data = try? Data(contentsOf: url) else {
            return nil
        }
        return try? decoder.decode(T.self, from: data)
    }
}

/// Testable coordinator for offline session hydration and read-snapshot fallback.
@MainActor
final class SessionCacheCoordinator {
    enum CheckSessionOutcome: Equatable {
        case online(User)
        case offlineHydrated(user: User, cachedAt: Date)
        case unauthorized
        case unchanged
    }

    struct ReadOutcome<T> {
        let data: T
        let fromCache: Bool
        let cachedAt: Date?
    }

    private let cache: LocalSessionCache
    private let hasPersistedSessionCookie: (String) -> Bool

    init(
        cache: LocalSessionCache,
        hasPersistedSessionCookie: @escaping (String) -> Bool
    ) {
        self.cache = cache
        self.hasPersistedSessionCookie = hasPersistedSessionCookie
    }

    func checkSession(
        serverURL: String,
        fetchMe: () async throws -> User
    ) async -> CheckSessionOutcome {
        do {
            let user = try await fetchMe()
            cache.saveSession(user: user, serverURL: serverURL)
            return .online(user)
        } catch let error as APIError {
            switch error {
            case .unauthorized:
                cache.clearAll()
                return .unauthorized
            case .networkError:
                guard hasPersistedSessionCookie(serverURL),
                      let cached = cache.loadSession(serverURL: serverURL) else {
                    return .unchanged
                }
                return .offlineHydrated(user: cached.user, cachedAt: cached.cachedAt)
            default:
                return .unchanged
            }
        } catch {
            return .unchanged
        }
    }

    func getClasses(
        serverURL: String,
        userId: String?,
        fetchLive: () async throws -> [SchoolClass]
    ) async throws -> ReadOutcome<[SchoolClass]> {
        do {
            let live = try await fetchLive()
            if let userId {
                cache.saveClasses(live, serverURL: serverURL, userId: userId)
            }
            return ReadOutcome(data: live, fromCache: false, cachedAt: nil)
        } catch let error as APIError {
            if case .networkError = error,
               let userId,
               let cached = cache.loadClasses(serverURL: serverURL, userId: userId) {
                return ReadOutcome(data: cached.data, fromCache: true, cachedAt: cached.cachedAt)
            }
            throw error
        }
    }

    func getClassPupils(
        classId: Int,
        serverURL: String,
        userId: String?,
        fetchLive: () async throws -> ClassPupilsResponse
    ) async throws -> ReadOutcome<ClassPupilsResponse> {
        do {
            let live = try await fetchLive()
            if let userId {
                cache.saveClassPupils(live, classId: classId, serverURL: serverURL, userId: userId)
            }
            return ReadOutcome(data: live, fromCache: false, cachedAt: nil)
        } catch let error as APIError {
            if case .networkError = error,
               let userId,
               let cached = cache.loadClassPupils(classId: classId, serverURL: serverURL, userId: userId) {
                return ReadOutcome(data: cached.data, fromCache: true, cachedAt: cached.cachedAt)
            }
            throw error
        }
    }

    func getBehaviorTags(
        targetType: String?,
        serverURL: String,
        userId: String?,
        fetchLive: () async throws -> [BehaviorTag]
    ) async throws -> ReadOutcome<[BehaviorTag]> {
        do {
            let live = try await fetchLive()
            if let userId {
                cache.saveBehaviorTags(live, targetType: targetType, serverURL: serverURL, userId: userId)
            }
            return ReadOutcome(data: live, fromCache: false, cachedAt: nil)
        } catch let error as APIError {
            if case .networkError = error,
               let userId,
               let cached = cache.loadBehaviorTags(targetType: targetType, serverURL: serverURL, userId: userId) {
                return ReadOutcome(data: cached.data, fromCache: true, cachedAt: cached.cachedAt)
            }
            throw error
        }
    }

    func clearAll() {
        cache.clearAll()
    }
}
