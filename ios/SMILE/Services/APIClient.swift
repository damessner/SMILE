import Darwin
import Foundation
import Security

enum APIError: LocalizedError {
    case invalidURL
    case unauthorized(String)
    case passwordChangeRequired
    case serverError(status: Int, message: String, code: String?)
    case networkError(Error)
    case decodingError(String)

    var errorDescription: String? {
        switch self {
        case .invalidURL:
            return "Ungültige Server-Adresse."
        case .unauthorized(let msg):
            return msg
        case .passwordChangeRequired:
            return "Bitte ändern Sie zuerst Ihr Start-Passwort."
        case .serverError(_, let msg, _):
            return msg
        case .networkError(let err):
            if let urlErr = err as? URLError {
                switch urlErr.code {
                case .cannotConnectToHost, .timedOut, .cannotFindHost, .networkConnectionLost, .notConnectedToInternet:
                    return "SMILE-Server nicht erreichbar. Bitte Schul-WLAN und unter Einstellungen → SMILE „Lokales Netzwerk“ prüfen."
                case .serverCertificateUntrusted, .serverCertificateHasUnknownRoot, .secureConnectionFailed, .clientCertificateRejected:
                    return "TLS-Zertifikat des SMILE-Servers nicht vertrauenswürdig. Bitte Server-Adresse prüfen oder Admin kontaktieren."
                default:
                    break
                }
            }
            return "Netzwerkfehler: \(err.localizedDescription)"
        case .decodingError(let detail):
            return "Antwort des Servers konnte nicht verarbeitet werden (\(detail))."
        }
    }

    var isOfflineOrTransient: Bool {
        guard case .networkError(let err) = self else { return false }
        if let urlErr = err as? URLError {
            switch urlErr.code {
            case .serverCertificateUntrusted, .serverCertificateHasUnknownRoot, .secureConnectionFailed, .clientCertificateRejected:
                return false
            case .cannotConnectToHost, .timedOut, .cannotFindHost, .networkConnectionLost, .notConnectedToInternet, .dnsLookupFailed, .dataNotAllowed, .internationalRoamingOff:
                return true
            default:
                return true
            }
        }
        return true
    }
}

/// Validates TLS connections against the bundled SMILE Internal Caddy Root CA (`smile-internal-ca.cer`)
/// in addition to the system trust store — but **only for the host of the currently configured
/// server**. For every other host the system trust store alone decides, so the school-internal
/// CA can never vouch for an unrelated server (the previous version added it as an anchor for
/// every host the app happened to contact).
final class InternalCATrustDelegate: NSObject, URLSessionDelegate, Sendable {
    private let pinnedRootCert: SecCertificate? = {
        guard let url = Bundle.main.url(forResource: "smile-internal-ca", withExtension: "cer"),
              let data = try? Data(contentsOf: url) as CFData,
              let cert = SecCertificateCreateWithData(nil, data) else {
            return nil
        }
        return cert
    }()

    /// Returns the host of the server the user configured (persisted base URL, or the default).
    private let trustedHostProvider: @Sendable () -> String?

    init(trustedHostProvider: @escaping @Sendable () -> String?) {
        self.trustedHostProvider = trustedHostProvider
    }

    func urlSession(
        _ session: URLSession,
        didReceive challenge: URLAuthenticationChallenge,
        completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
    ) {
        guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
              let serverTrust = challenge.protectionSpace.serverTrust else {
            completionHandler(.performDefaultHandling, nil)
            return
        }

        let challengeHost = challenge.protectionSpace.host.lowercased()
        let trustedHost = trustedHostProvider()?.lowercased()
        let isConfiguredServer = trustedHost != nil && challengeHost == trustedHost

        if let rootCert = pinnedRootCert, isConfiguredServer {
            // Add the internal root as an *additional* anchor (system anchors stay active)
            // so publicly trusted certificates keep working for the configured server too.
            SecTrustSetAnchorCertificates(serverTrust, [rootCert] as CFArray)
            SecTrustSetAnchorCertificatesOnly(serverTrust, false)
        }

        var error: CFError?
        if SecTrustEvaluateWithError(serverTrust, &error) {
            completionHandler(.useCredential, URLCredential(trust: serverTrust))
        } else {
            completionHandler(.cancelAuthenticationChallenge, nil)
        }
    }
}

@MainActor
final class APIClient: ObservableObject {
    static let shared = APIClient()

    // `nonisolated`: the URLSession delegate runs on a background queue and must be able
    // to read the configured host without hopping to the main actor.
    private nonisolated static let serverURLKey = "smile_server_base_url"
    private nonisolated static let lastUsernameKey = "smile_last_username"
    nonisolated static let defaultServerURL = "https://172.16.1.11"

    @Published var baseURL: String {
        didSet {
            UserDefaults.standard.set(baseURL, forKey: Self.serverURLKey)
        }
    }

    /// Last successfully used login name, prefilled on the login form. Not secret.
    var lastUsername: String? {
        get { UserDefaults.standard.string(forKey: Self.lastUsernameKey) }
        set { UserDefaults.standard.setValue(newValue, forKey: Self.lastUsernameKey) }
    }

    @Published var currentUser: User?
    @Published var isAuthenticated = false
    @Published private(set) var isDemoMode = false
    /// Non-nil when a previously persisted server URL (e.g. http:// DDNS) was rejected on startup.
    @Published private(set) var migratedInsecureServerURL: String?

    private let demoService = DemoReviewService()
    private let session: URLSession
    private let trustDelegate: InternalCATrustDelegate
    let outbox: OfflineOutboxService

    private nonisolated static func stripBrackets(_ host: String) -> String {
        if host.hasPrefix("[") && host.hasSuffix("]") && host.count >= 2 {
            return String(host.dropFirst().dropLast())
        }
        return host
    }

    /// True for loopback, `.local`, and strictly parsed private/link-local/ULA IP literals.
    nonisolated static func isPrivateOrLocalHost(_ host: String) -> Bool {
        let h = stripBrackets(host.lowercased())
        guard !h.isEmpty, !h.contains("\0") else { return false }
        if h == "localhost" || (h.count > ".local".count && h.hasSuffix(".local")) {
            return true
        }

        var addr4 = in_addr()
        if h.withCString({ inet_pton(AF_INET, $0, &addr4) }) == 1 {
            return withUnsafeBytes(of: &addr4) { bytes in
                guard bytes.count == 4 else { return false }
                let a = bytes[0]
                let b = bytes[1]
                return a == 10
                    || (a == 172 && b >= 16 && b <= 31)
                    || (a == 192 && b == 168)
                    || (a == 169 && b == 254)
                    || a == 127
            }
        }

        var addr6 = in6_addr()
        if h.withCString({ inet_pton(AF_INET6, $0, &addr6) }) == 1 {
            return withUnsafeBytes(of: &addr6) { bytes in
                guard bytes.count == 16 else { return false }
                let b0 = bytes[0]
                let b1 = bytes[1]
                let isLoopback = bytes.prefix(15).allSatisfy { $0 == 0 } && bytes[15] == 1
                // Unique-local fc00::/7
                let isUniqueLocal = (b0 & 0xFE) == 0xFC
                // Link-local fe80::/10
                let isLinkLocal = b0 == 0xFE && (b1 & 0xC0) == 0x80
                return isLoopback || isUniqueLocal || isLinkLocal
            }
        }

        return false
    }

    nonisolated static func isLoopbackHost(_ host: String) -> Bool {
        let h = stripBrackets(host.lowercased())
        return h == "localhost" || h == "127.0.0.1" || h == "::1"
    }

    /// Normalizes a user-entered server address to `scheme://host[:port]`.
    ///
    /// Accepts a bare domain or IP (`smile.schule.intern`, `172.16.1.11`, `172.16.1.11:3000`)
    /// by assuming `https://`. Plain `http` requires the scheme to be typed explicitly
    /// and is only accepted for verified loopback, `.local`, or strict private IP literals —
    /// the login password must not travel in cleartext to any public internet host. Any path,
    /// query or userinfo in the input is dropped: the field is a server *address*, not a URL path.
    nonisolated static func normalizeServerURL(_ raw: String) -> String? {
        var trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        if !trimmed.contains("://") {
            trimmed = "https://" + trimmed
        }
        guard let url = URL(string: trimmed),
              let scheme = url.scheme?.lowercased(),
              let rawHost = url.host, !rawHost.isEmpty,
              url.user == nil, url.password == nil else {
            return nil
        }
        let host = stripBrackets(rawHost)
        guard !host.isEmpty else { return nil }
        guard scheme == "https" || (scheme == "http" && isPrivateOrLocalHost(host)) else {
            return nil
        }
        var normalized = "\(scheme)://"
        let lowerHost = host.lowercased()
        normalized += lowerHost.contains(":") ? "[\(lowerHost)]" : lowerHost
        if let port = url.port {
            normalized += ":\(port)"
        }
        return normalized
    }

    nonisolated static func isAllowedServerURL(_ raw: String) -> Bool {
        normalizeServerURL(raw) != nil
    }

    /// Resolves a persisted server URL on startup. If a previously stored URL is no longer
    /// permitted (for example an old `http://` public DDNS URL), falls back to
    /// `defaultServerURL` and returns `rejectedURL` so the UI can fail closed and prompt
    /// the user to switch to `https://`.
    nonisolated static func resolvePersistedServerURL(_ saved: String?) -> (url: String, rejectedURL: String?) {
        let trimmed = saved?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !trimmed.isEmpty else {
            return (defaultServerURL, nil)
        }
        if let normalized = normalizeServerURL(trimmed) {
            return (normalized, nil)
        }
        return (defaultServerURL, trimmed)
    }

    /// The persisted server address, or the default when nothing valid is stored.
    private nonisolated static func persistedBaseURL() -> String {
        resolvePersistedServerURL(UserDefaults.standard.string(forKey: serverURLKey)).url
    }

    private nonisolated static func persistedBaseURLHost() -> String? {
        URL(string: persistedBaseURL())?.host?.lowercased()
    }

    private init() {
        let resolution = Self.resolvePersistedServerURL(UserDefaults.standard.string(forKey: Self.serverURLKey))
        self.baseURL = resolution.url
        self.migratedInsecureServerURL = resolution.rejectedURL

        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 30
        config.timeoutIntervalForResource = 120
        config.httpCookieAcceptPolicy = .always
        config.httpShouldSetCookies = true
        config.httpCookieStorage = HTTPCookieStorage.shared
        self.trustDelegate = InternalCATrustDelegate(trustedHostProvider: { Self.persistedBaseURLHost() })
        self.session = URLSession(configuration: config, delegate: trustDelegate, delegateQueue: nil)
        self.outbox = OfflineOutboxService()

        self.outbox.executor = { [weak self] entry in
            guard let self else { return }
            let bodyData = entry.bodyJson.flatMap { $0.data(using: .utf8) }
            _ = try await self.performRaw(entry.path, method: entry.method, bodyData: bodyData)
        }
        self.outbox.onSessionExpired = { [weak self] in
            guard let self else { return }
            self.currentUser = nil
            self.isAuthenticated = false
        }

        if resolution.rejectedURL != nil {
            UserDefaults.standard.set(resolution.url, forKey: Self.serverURLKey)
            clearCookies()
        }
    }

    /// Sets and persists a new server address. Changing the server invalidates the current
    /// session: the cookies belong to the old host and any cached user no longer applies.
    func setBaseURL(_ raw: String) throws {
        guard let normalized = Self.normalizeServerURL(raw) else {
            throw APIError.invalidURL
        }
        let changed = normalized != baseURL
        baseURL = normalized // didSet persists to UserDefaults
        migratedInsecureServerURL = nil
        if changed {
            outbox.configureScope(username: nil, serverURL: nil)
            currentUser = nil
            isAuthenticated = false
            isDemoMode = false
            clearCookies()
        }
    }

    private func clearCookies() {
        if let cookies = HTTPCookieStorage.shared.cookies {
            for cookie in cookies {
                HTTPCookieStorage.shared.deleteCookie(cookie)
            }
        }
    }

    private func makeURL(_ path: String) throws -> URL {
        guard let base = Self.normalizeServerURL(baseURL),
              let url = URL(string: "\(base)/api\(path)") else {
            throw APIError.invalidURL
        }
        return url
    }

    private func perform(
        _ path: String,
        method: String = "GET",
        body: [String: Any]? = nil
    ) async throws -> Data {
        let bodyData: Data?
        if let body = body {
            bodyData = try JSONSerialization.data(withJSONObject: body)
        } else {
            bodyData = nil
        }
        return try await performRaw(path, method: method, bodyData: bodyData)
    }

    private func performRaw(
        _ path: String,
        method: String = "GET",
        bodyData: Data? = nil
    ) async throws -> Data {
        let url = try makeURL(path)
        var req = URLRequest(url: url)
        req.mainDocumentURL = url
        req.httpMethod = method
        // The 30-second polling in the views must always see fresh server state;
        // URLSession would otherwise answer GETs from its heuristic cache.
        req.cachePolicy = .reloadIgnoringLocalCacheData
        req.setValue("application/json", forHTTPHeaderField: "Accept")

        if let bodyData = bodyData {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = bodyData
        }

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: req)
        } catch {
            throw APIError.networkError(error)
        }

        guard let http = response as? HTTPURLResponse else {
            throw APIError.serverError(status: 0, message: "Ungültige Serverantwort.", code: nil)
        }

        if (200...299).contains(http.statusCode) {
            return data
        }

        let errPayload = try? JSONDecoder().decode(APIErrorPayload.self, from: data)
        let message = errPayload?.error ?? "Anfrage fehlgeschlagen (\(http.statusCode))"
        let code = errPayload?.code

        if http.statusCode == 401 && path != "/auth/login" && code != "INVALID_CURRENT_PASSWORD" {
            self.outbox.clearAll()
            self.outbox.configureScope(username: nil, serverURL: nil)
            self.currentUser = nil
            self.isAuthenticated = false
            throw APIError.unauthorized(message)
        }

        if http.statusCode == 403 && code == "PASSWORD_CHANGE_REQUIRED" {
            throw APIError.passwordChangeRequired
        }

        throw APIError.serverError(status: http.statusCode, message: message, code: code)
    }

    private func request<T: Decodable>(
        _ path: String,
        method: String = "GET",
        body: [String: Any]? = nil
    ) async throws -> T {
        let data = try await perform(path, method: method, body: body)
        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw APIError.decodingError(error.localizedDescription)
        }
    }

    /// For write endpoints whose response body the app does not need.
    private func requestWithoutResponse(
        _ path: String,
        method: String = "POST",
        body: [String: Any]? = nil
    ) async throws {
        _ = try await perform(path, method: method, body: body)
    }

    private func canQueueClassroomWrite(path: String) -> Bool {
        guard let user = currentUser else { return false }
        if isDemoMode || user.viewAs == true { return false }
        return !OfflineOutboxService.isDisallowedPath(path)
    }

    private func encodeJSONObject(_ object: [String: Any]) throws -> String {
        let data = try JSONSerialization.data(withJSONObject: object)
        return String(data: data, encoding: .utf8) ?? "{}"
    }

    private func performClassroomWrite(_ entry: OutboxEntry) async throws -> WriteOutcome {
        let canQueue = canQueueClassroomWrite(path: entry.path)
        if canQueue && !outbox.isOnline {
            try outbox.enqueue(entry)
            return .queued
        }
        do {
            let bodyData = entry.bodyJson.flatMap { $0.data(using: .utf8) }
            _ = try await performRaw(entry.path, method: entry.method, bodyData: bodyData)
            return .sent
        } catch let error as APIError {
            if canQueue && error.isOfflineOrTransient {
                try outbox.enqueue(entry)
                return .queued
            }
            throw error
        }
    }

    // MARK: - Auth

    func login(username: String, password: String) async throws -> User {
        if DemoReviewService.matchesCredentials(username: username, password: password) {
            demoService.reset()
            self.outbox.configureScope(username: nil, serverURL: nil)
            self.isDemoMode = true
            self.currentUser = demoService.demoUser
            self.isAuthenticated = true
            return demoService.demoUser
        }
        self.isDemoMode = false
        let res: LoginResponse = try await request(
            "/auth/login",
            method: "POST",
            body: ["username": username, "password": password]
        )
        self.currentUser = res.user
        self.isAuthenticated = true
        if res.user.viewAs == true {
            self.outbox.configureScope(username: nil, serverURL: nil)
        } else {
            self.outbox.configureScope(username: res.user.username, serverURL: self.baseURL)
        }
        return res.user
    }

    func checkSession() async {
        if migratedInsecureServerURL != nil {
            return
        }
        if isDemoMode {
            self.outbox.configureScope(username: nil, serverURL: nil)
            self.currentUser = demoService.demoUser
            self.isAuthenticated = true
            return
        }
        do {
            let res: MeResponse = try await request("/auth/me")
            self.currentUser = res.user
            self.isAuthenticated = true
            if res.user.viewAs == true {
                self.outbox.configureScope(username: nil, serverURL: nil)
            } else {
                self.outbox.configureScope(username: res.user.username, serverURL: self.baseURL)
            }
        } catch let error as APIError {
            // Only an explicit 401 ends the session. A network or decoding failure
            // (server unreachable, captive portal, …) must NOT sign the teacher out:
            // the session cookie may still be perfectly valid.
            if case .unauthorized = error {
                self.outbox.clearAll()
                self.outbox.configureScope(username: nil, serverURL: nil)
                self.currentUser = nil
                self.isAuthenticated = false
            }
        } catch {
            // Unknown error: keep the current state for the same reason.
        }
    }

    func logout() async {
        self.outbox.clearAll()
        self.outbox.configureScope(username: nil, serverURL: nil)
        if isDemoMode {
            self.isDemoMode = false
            self.currentUser = nil
            self.isAuthenticated = false
            return
        }
        struct EmptyResponse: Decodable {}
        _ = try? await request("/auth/logout", method: "POST") as EmptyResponse
        clearCookies()
        self.currentUser = nil
        self.isAuthenticated = false
    }

    func changePassword(currentPassword: String, newPassword: String) async throws -> User {
        let res: PasswordChangeResponse = try await request(
            "/auth/password",
            method: "POST",
            body: [
                "currentPassword": currentPassword,
                "newPassword": newPassword
            ]
        )
        if let updated = res.user {
            self.currentUser = updated
            return updated
        }
        self.currentUser?.mustChangePassword = false
        return self.currentUser!
    }

    // MARK: - Timetable & Classes

    func getCurrentTimetable(day: Int? = nil, period: Int? = nil) async throws -> TimetableResponse {
        if isDemoMode { return demoService.getCurrentTimetable() }
        var queryItems: [String] = []
        if let day = day { queryItems.append("day=\(day)") }
        if let period = period { queryItems.append("period=\(period)") }
        let query = queryItems.isEmpty ? "" : "?\(queryItems.joined(separator: "&"))"
        return try await request("/timetable/current\(query)")
    }

    func getClasses() async throws -> [SchoolClass] {
        if isDemoMode { return demoService.getClasses() }
        return try await request("/classes")
    }

    func getClassPupils(classId: Int) async throws -> ClassPupilsResponse {
        if isDemoMode { return demoService.getClassPupils(classId: classId) }
        return try await request("/classes/\(classId)/pupils")
    }

    // MARK: - Cards (Grün, Gelb, Rot)

    func getClassCards(classId: Int) async throws -> [ClassCardItem] {
        if isDemoMode { return demoService.getClassCards(classId: classId) }
        return try await request("/cards/class/\(classId)")
    }

    @discardableResult
    func issueCard(
        pupilId: Int,
        classId: Int,
        cardType: String,
        note: String?,
        pupilName: String? = nil
    ) async throws -> WriteOutcome {
        let trimmedNote = note?.trimmingCharacters(in: .whitespacesAndNewlines)
        let nonEmptyNote = (trimmedNote?.isEmpty == false) ? trimmedNote : nil
        if isDemoMode {
            demoService.issueCard(
                pupilId: pupilId,
                classId: classId,
                cardType: cardType,
                note: nonEmptyNote
            )
            return .sent
        }
        var body: [String: Any] = [
            "pupilId": pupilId,
            "classId": classId,
            "cardType": cardType
        ]
        if let nonEmptyNote {
            body["note"] = nonEmptyNote
        }
        let cardTitle: String
        switch cardType {
        case "green": cardTitle = "Grüne Karte"
        case "yellow": cardTitle = "Gelbe Karte"
        case "red": cardTitle = "Rote Karte"
        default: cardTitle = "Karte"
        }
        let label = (pupilName?.isEmpty == false) ? "\(cardTitle) für \(pupilName!)" : cardTitle
        let bodyJson = try encodeJSONObject(body)
        return try await performClassroomWrite(
            OutboxEntry(
                kind: .issueCard,
                label: label,
                path: "/cards",
                method: "POST",
                bodyJson: bodyJson,
                pupilId: pupilId,
                cardType: cardType,
                note: nonEmptyNote
            )
        )
    }

    @discardableResult
    func revokeCard(
        cardId: String,
        pupilId: Int? = nil,
        pupilName: String? = nil
    ) async throws -> WriteOutcome {
        if isDemoMode {
            demoService.revokeCard(cardId: cardId)
            return .sent
        }
        let label = (pupilName?.isEmpty == false) ? "Karte widerrufen (\(pupilName!))" : "Karte widerrufen"
        return try await performClassroomWrite(
            OutboxEntry(
                kind: .revokeCard,
                label: label,
                path: "/cards/\(cardId)/revoke",
                method: "POST",
                bodyJson: nil,
                pupilId: pupilId,
                cardId: cardId
            )
        )
    }

    // MARK: - Time-Out & Cool-Down (Lernwerkstatt)

    func getClassTimeouts(classId: Int) async throws -> [TimeoutIncident] {
        if isDemoMode { return demoService.getClassTimeouts(classId: classId) }
        return try await request("/timeouts/class/\(classId)")
    }

    func getActiveTimeouts() async throws -> [TimeoutIncident] {
        if isDemoMode { return demoService.getActiveTimeouts() }
        return try await request("/timeouts/active")
    }

    func getTimeoutHistory() async throws -> [TimeoutIncident] {
        if isDemoMode { return demoService.getTimeoutHistory() }
        return try await request("/timeouts/history")
    }

    @discardableResult
    func sendToTimeout(
        pupilId: Int,
        classId: Int,
        taskAssignment: String,
        retroactiveDate: String? = nil,
        retroactivePeriod: Int? = nil,
        pupilName: String? = nil
    ) async throws -> WriteOutcome {
        if isDemoMode {
            demoService.sendToTimeout(pupilId: pupilId, classId: classId, kind: "timeout", taskAssignment: taskAssignment)
            return .sent
        }
        var body: [String: Any] = [
            "pupilId": pupilId,
            "classId": classId,
            "kind": "timeout",
            "taskAssignment": taskAssignment
        ]
        if let date = retroactiveDate, let period = retroactivePeriod {
            body["retroactive"] = true
            body["retroactiveDate"] = date
            body["retroactivePeriod"] = period
        }
        let label = (pupilName?.isEmpty == false) ? "Time-Out für \(pupilName!)" : "Time-Out senden"
        let bodyJson = try encodeJSONObject(body)
        return try await performClassroomWrite(
            OutboxEntry(
                kind: .sendToTimeout,
                label: label,
                path: "/timeouts",
                method: "POST",
                bodyJson: bodyJson,
                pupilId: pupilId,
                note: taskAssignment
            )
        )
    }

    @discardableResult
    func sendToCooldown(
        pupilId: Int,
        classId: Int,
        note: String?,
        pupilName: String? = nil
    ) async throws -> WriteOutcome {
        let trimmedNote = note?.trimmingCharacters(in: .whitespacesAndNewlines)
        let nonEmptyNote = (trimmedNote?.isEmpty == false) ? trimmedNote : nil
        if isDemoMode {
            demoService.sendToTimeout(
                pupilId: pupilId,
                classId: classId,
                kind: "cooldown",
                taskAssignment: nonEmptyNote ?? "Cool-Down"
            )
            return .sent
        }
        var body: [String: Any] = [
            "pupilId": pupilId,
            "classId": classId,
            "kind": "cooldown"
        ]
        if let nonEmptyNote {
            body["taskAssignment"] = nonEmptyNote
        }
        let label = (pupilName?.isEmpty == false) ? "Cool-Down für \(pupilName!)" : "Cool-Down senden"
        let bodyJson = try encodeJSONObject(body)
        return try await performClassroomWrite(
            OutboxEntry(
                kind: .sendToCooldown,
                label: label,
                path: "/timeouts",
                method: "POST",
                bodyJson: bodyJson,
                pupilId: pupilId,
                note: nonEmptyNote
            )
        )
    }

    @discardableResult
    func resolveTimeout(
        id: String,
        resolutionNote: String?,
        pupilName: String? = nil
    ) async throws -> WriteOutcome {
        let trimmedNote = resolutionNote?.trimmingCharacters(in: .whitespacesAndNewlines)
        let nonEmptyNote = (trimmedNote?.isEmpty == false) ? trimmedNote : nil
        if isDemoMode {
            demoService.resolveTimeout(
                id: id,
                resolutionNote: nonEmptyNote
            )
            return .sent
        }
        var body: [String: Any] = [:]
        if let nonEmptyNote {
            body["resolutionNote"] = nonEmptyNote
        }
        let label = (pupilName?.isEmpty == false) ? "Lernwerkstatt abschließen (\(pupilName!))" : "Lernwerkstatt abschließen"
        let bodyJson = try encodeJSONObject(body)
        return try await performClassroomWrite(
            OutboxEntry(
                kind: .resolveTimeout,
                label: label,
                path: "/timeouts/\(id)/resolve",
                method: "POST",
                bodyJson: bodyJson,
                note: nonEmptyNote
            )
        )
    }

    // MARK: - Schulstatistik

    func getStatistics(classId: String = "all") async throws -> StatisticsResponse {
        if isDemoMode { return demoService.getStatistics(classId: classId) }
        return try await request("/statistics/overview?classId=\(classId)")
    }

    // MARK: - School-wide Behaviour ("Alle Klassen")

    func getBehaviorOverview() async throws -> BehaviorOverview {
        if isDemoMode { return demoService.getBehaviorOverview() }
        return try await request("/behavior/overview")
    }

    func getPupilBehaviorProfile(pupilId: Int) async throws -> PupilBehaviorProfile {
        if isDemoMode { return demoService.getPupilBehaviorProfile(pupilId: pupilId) }
        return try await request("/pupils/\(pupilId)/behavior-profile")
    }

    // MARK: - Bewertung / Einstufung

    /// Saves the teacher's proposed rank for one pupil and subject (no submission).
    func saveProposedRank(
        pupilId: Int,
        classId: Int,
        subjectCode: String,
        rank: String
    ) async throws {
        if isDemoMode {
            demoService.saveEvaluation(pupilId: pupilId, classId: classId, subjectCode: subjectCode, rank: rank, submit: false)
            return
        }
        try await requestWithoutResponse(
            "/evaluations/status",
            body: [
                "pupilId": pupilId,
                "classId": classId,
                "subjectCode": subjectCode,
                "proposedStatus": rank
            ]
        )
    }

    /// Submits the ballot for one pupil and subject; the server treats it as final.
    func submitEvaluation(
        pupilId: Int,
        classId: Int,
        subjectCode: String,
        rank: String
    ) async throws {
        if isDemoMode {
            demoService.saveEvaluation(pupilId: pupilId, classId: classId, subjectCode: subjectCode, rank: rank, submit: true)
            return
        }
        try await requestWithoutResponse(
            "/evaluations/submit",
            body: [
                "pupilId": pupilId,
                "classId": classId,
                "subjectCode": subjectCode,
                "proposedStatus": rank
            ]
        )
    }

    /// Withdraws a submitted ballot before the deadline so it can be edited again.
    func reopenEvaluation(pupilId: Int, classId: Int, subjectCode: String) async throws {
        if isDemoMode {
            demoService.reopenEvaluation(pupilId: pupilId, subjectCode: subjectCode)
            return
        }
        try await requestWithoutResponse(
            "/evaluations/reopen",
            body: [
                "pupilId": pupilId,
                "classId": classId,
                "subjectCode": subjectCode
            ]
        )
    }
}
