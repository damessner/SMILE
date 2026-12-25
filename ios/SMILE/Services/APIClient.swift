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
    private let wsSession: URLSession
    private let trustDelegate: InternalCATrustDelegate
    let outbox = OfflineOutboxStore()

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

        let wsConfig = URLSessionConfiguration.default
        wsConfig.timeoutIntervalForRequest = 30
        wsConfig.timeoutIntervalForResource = 0
        wsConfig.httpCookieAcceptPolicy = .always
        wsConfig.httpShouldSetCookies = true
        wsConfig.httpCookieStorage = HTTPCookieStorage.shared
        self.wsSession = URLSession(configuration: wsConfig, delegate: trustDelegate, delegateQueue: nil)

        if resolution.rejectedURL != nil {
            UserDefaults.standard.set(resolution.url, forKey: Self.serverURLKey)
            clearCookies()
        }

        self.outbox.executor = { [weak self] entry in
            guard let self else { return .clientError("Client nicht verfügbar") }
            return await self.replayOutboxEntry(entry)
        }
    }

    func flushOutbox() async {
        await outbox.flush()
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
            currentUser = nil
            isAuthenticated = false
            isDemoMode = false
            clearCookies()
            outbox.clear()
        }
    }

    private func clearCookies() {
        if let cookies = HTTPCookieStorage.shared.cookies {
            for cookie in cookies {
                HTTPCookieStorage.shared.deleteCookie(cookie)
            }
        }
    }

    nonisolated static func makeWebSocketURL(from rawBaseURL: String) -> URL? {
        guard let normalized = normalizeServerURL(rawBaseURL) else { return nil }
        let wsString: String
        if normalized.hasPrefix("https://") {
            wsString = "wss://" + normalized.dropFirst("https://".count) + "/ws"
        } else if normalized.hasPrefix("http://") {
            wsString = "ws://" + normalized.dropFirst("http://".count) + "/ws"
        } else {
            return nil
        }
        return URL(string: wsString)
    }

    func createWebSocketTask() -> URLSessionWebSocketTask? {
        guard let normalized = Self.normalizeServerURL(baseURL),
              let wsURL = Self.makeWebSocketURL(from: normalized),
              let httpURL = URL(string: "\(normalized)/ws") else {
            return nil
        }
        var req = URLRequest(url: wsURL)
        req.mainDocumentURL = httpURL
        // Explicitly attach cookies stored for the http(s) origin because URLSessionWebSocketTask
        // does not always forward https cookies automatically for wss:// URLs.
        if let cookies = HTTPCookieStorage.shared.cookies(for: httpURL), !cookies.isEmpty {
            let headers = HTTPCookie.requestHeaderFields(with: cookies)
            for (field, value) in headers {
                req.setValue(value, forHTTPHeaderField: field)
            }
        }
        return wsSession.webSocketTask(with: req)
    }

    nonisolated static func buildURLRequest(
        baseURL: String,
        path: String,
        method: String = "GET",
        body: [String: Any]? = nil,
        rawBody: Data? = nil,
        idempotencyKey: String? = nil
    ) throws -> URLRequest {
        guard let base = Self.normalizeServerURL(baseURL),
              let url = URL(string: "\(base)/api\(path)") else {
            throw APIError.invalidURL
        }
        var req = URLRequest(url: url)
        req.mainDocumentURL = url
        req.httpMethod = method
        // The 30-second polling in the views must always see fresh server state;
        // URLSession would otherwise answer GETs from its heuristic cache.
        req.cachePolicy = .reloadIgnoringLocalCacheData
        req.setValue("application/json", forHTTPHeaderField: "Accept")

        if let key = idempotencyKey?.trimmingCharacters(in: .whitespacesAndNewlines), !key.isEmpty {
            req.setValue(key, forHTTPHeaderField: "Idempotency-Key")
        }

        if let rawBody = rawBody {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = rawBody
        } else if let body = body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        return req
    }

    private func perform(
        _ path: String,
        method: String = "GET",
        body: [String: Any]? = nil,
        rawBody: Data? = nil,
        idempotencyKey: String? = nil,
        baseURLOverride: String? = nil
    ) async throws -> Data {
        let raw = baseURLOverride?.trimmingCharacters(in: .whitespacesAndNewlines)
        let effectiveBaseURL = (raw?.isEmpty == false) ? raw! : baseURL
        let req = try Self.buildURLRequest(
            baseURL: effectiveBaseURL,
            path: path,
            method: method,
            body: body,
            rawBody: rawBody,
            idempotencyKey: idempotencyKey
        )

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
            self.currentUser = nil
            self.isAuthenticated = false
            self.outbox.clear()
            throw APIError.unauthorized(message)
        }

        if http.statusCode == 403 && code == "PASSWORD_CHANGE_REQUIRED" {
            throw APIError.passwordChangeRequired
        }

        throw APIError.serverError(status: http.statusCode, message: message, code: code)
    }

    private func replayOutboxEntry(_ entry: OutboxEntry) async -> OutboxFlushResult {
        do {
            _ = try await perform(
                entry.path,
                method: entry.method,
                rawBody: entry.bodyData,
                idempotencyKey: entry.id
            )
            return .succeeded
        } catch let apiError as APIError {
            switch apiError {
            case .unauthorized:
                return .unauthorized
            case .networkError(let err):
                return .networkError(err.localizedDescription)
            case .serverError(let status, let message, let code):
                if OfflineOutboxStore.shouldDropEntry(kind: entry.kind, status: status, code: code) {
                    return .drop(message)
                }
                return .clientError(message)
            default:
                return .clientError(apiError.localizedDescription)
            }
        } catch {
            return .networkError(error.localizedDescription)
        }
    }

    private func request<T: Decodable>(
        _ path: String,
        method: String = "GET",
        body: [String: Any]? = nil,
        baseURLOverride: String? = nil
    ) async throws -> T {
        let data = try await perform(path, method: method, body: body, baseURLOverride: baseURLOverride)
        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw APIError.decodingError(error.localizedDescription)
        }
    }

    // MARK: - Auth

    func login(username: String, password: String) async throws -> User {
        if DemoReviewService.matchesCredentials(username: username, password: password) {
            demoService.reset()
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
        return res.user
    }

    func checkSession() async {
        if migratedInsecureServerURL != nil {
            return
        }
        if isDemoMode {
            self.currentUser = demoService.demoUser
            self.isAuthenticated = true
            return
        }
        do {
            let res: MeResponse = try await request("/auth/me")
            self.currentUser = res.user
            self.isAuthenticated = true
        } catch let error as APIError {
            // Only an explicit 401 ends the session. A network or decoding failure
            // (server unreachable, captive portal, …) must NOT sign the teacher out:
            // the session cookie may still be perfectly valid.
            if case .unauthorized = error {
                self.currentUser = nil
                self.isAuthenticated = false
            }
        } catch {
            // Unknown error: keep the current state for the same reason.
        }
    }

    func logout() async {
        if isDemoMode {
            self.isDemoMode = false
            self.currentUser = nil
            self.isAuthenticated = false
            self.outbox.clear()
            return
        }
        struct EmptyResponse: Decodable {}
        _ = try? await request("/auth/logout", method: "POST") as EmptyResponse
        clearCookies()
        self.outbox.clear()
        self.currentUser = nil
        self.isAuthenticated = false
    }

    func changePassword(currentPassword: String, newPassword: String) async throws -> User {
        if isDemoMode {
            throw APIError.serverError(
                status: 403,
                message: "Im Demo-Modus können keine Änderungen gespeichert werden.",
                code: "DEMO_MODE"
            )
        }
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

    func updateRecoveryEmail(_ email: String?) async throws -> RecoveryEmailResponse {
        if isDemoMode {
            throw APIError.serverError(
                status: 403,
                message: "Im Demo-Modus können keine Änderungen gespeichert werden.",
                code: "DEMO_MODE"
            )
        }
        let trimmed = email?.trimmingCharacters(in: .whitespacesAndNewlines)
        let normalized: String? = (trimmed?.isEmpty == false) ? trimmed : nil
        let body: [String: Any] = normalized.map { ["email": $0] } ?? ["email": NSNull()]
        let res: RecoveryEmailResponse = try await request(
            "/auth/me/email",
            method: "PUT",
            body: body
        )
        if let updated = res.user {
            self.currentUser = updated
        } else {
            self.currentUser?.email = normalized
            self.currentUser?.hasRecoveryEmail = (normalized != nil)
        }
        return res
    }

    func getPasswordResetStatus(baseURLOverride: String? = nil) async throws -> PasswordResetStatusResponse {
        try await request("/auth/password-reset-status", baseURLOverride: baseURLOverride)
    }

    func requestPasswordReset(
        identifier: String,
        baseURLOverride: String? = nil
    ) async throws -> PasswordResetNoticeResponse {
        try await request(
            "/auth/forgot-password",
            method: "POST",
            body: ["identifier": identifier.trimmingCharacters(in: .whitespacesAndNewlines)],
            baseURLOverride: baseURLOverride
        )
    }

    func confirmPasswordReset(
        token: String,
        newPassword: String,
        baseURLOverride: String? = nil
    ) async throws -> PasswordResetNoticeResponse {
        try await request(
            "/auth/reset-password",
            method: "POST",
            body: [
                "token": token.trimmingCharacters(in: .whitespacesAndNewlines),
                "newPassword": newPassword
            ],
            baseURLOverride: baseURLOverride
        )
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

    func getWebUntisAbsences(date: String, classId: Int? = nil) async throws -> WebUntisAbsencesResponse {
        if isDemoMode { return WebUntisAbsencesResponse(absences: []) }
        var queryItems: [String] = []
        let trimmedDate = date.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmedDate.isEmpty,
           let encoded = trimmedDate.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) {
            queryItems.append("date=\(encoded)")
        }
        if let classId {
            queryItems.append("classId=\(classId)")
        }
        let query = queryItems.isEmpty ? "" : "?\(queryItems.joined(separator: "&"))"
        return try await request("/webuntis/absences\(query)")
    }

    // MARK: - WebUntis Account, Auto-Sync & Outbox

    func getWebUntisStatus() async throws -> WebUntisStatusResponse {
        if isDemoMode {
            return WebUntisStatusResponse(
                connected: false,
                environment: nil,
                server: nil,
                school: nil,
                account: "none",
                teacherShort: nil,
                error: nil
            )
        }
        return try await request("/webuntis/status")
    }

    func getWebUntisAccount() async throws -> WebUntisAccountResponse {
        if isDemoMode {
            return WebUntisAccountResponse(connected: false, account: nil)
        }
        return try await request("/webuntis/account")
    }

    func connectWebUntisAccount(
        server: String?,
        school: String?,
        username: String,
        secret: String
    ) async throws -> WebUntisConnectResponse {
        if isDemoMode {
            throw APIError.serverError(
                status: 403,
                message: "Im Demo-Modus können keine Änderungen gespeichert werden.",
                code: "DEMO_MODE"
            )
        }
        var body: [String: Any] = [
            "username": username.trimmingCharacters(in: .whitespacesAndNewlines),
            // Never trim the secret: leading/trailing spaces are legal in passwords.
            "secret": secret
        ]
        if let trimmedServer = server?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmedServer.isEmpty {
            body["server"] = trimmedServer
        }
        if let trimmedSchool = school?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmedSchool.isEmpty {
            body["school"] = trimmedSchool
        }
        return try await request("/webuntis/account/connect", method: "POST", body: body)
    }

    func disconnectWebUntisAccount() async throws -> SimpleSuccessResponse {
        if isDemoMode {
            throw APIError.serverError(
                status: 403,
                message: "Im Demo-Modus können keine Änderungen gespeichert werden.",
                code: "DEMO_MODE"
            )
        }
        return try await request("/webuntis/account/disconnect", method: "POST")
    }

    func setWebUntisAutoSyncCards(enabled: Bool) async throws -> WebUntisAutoSyncResponse {
        if isDemoMode {
            throw APIError.serverError(
                status: 403,
                message: "Im Demo-Modus können keine Änderungen gespeichert werden.",
                code: "DEMO_MODE"
            )
        }
        let res: WebUntisAutoSyncResponse = try await request(
            "/webuntis/auto-sync-cards",
            method: "PUT",
            body: ["enabled": enabled]
        )
        self.currentUser?.webuntisAutoSyncCards = res.webuntisAutoSyncCards
        return res
    }

    func getWebUntisOutbox() async throws -> WebUntisOutboxResponse {
        if isDemoMode {
            return .empty
        }
        return try await request("/webuntis/outbox")
    }

    func retryAllWebUntisOutbox() async throws -> WebUntisOutboxRetryAllResponse {
        if isDemoMode {
            throw APIError.serverError(
                status: 403,
                message: "Im Demo-Modus können keine Änderungen gespeichert werden.",
                code: "DEMO_MODE"
            )
        }
        return try await request("/webuntis/outbox/retry", method: "POST")
    }

    func retryWebUntisOutboxItem(id: String) async throws -> WebUntisOutboxRetryOneResponse {
        if isDemoMode {
            throw APIError.serverError(
                status: 403,
                message: "Im Demo-Modus können keine Änderungen gespeichert werden.",
                code: "DEMO_MODE"
            )
        }
        return try await request("/webuntis/outbox/\(id)/retry", method: "POST")
    }

    func clearFailedWebUntisOutbox() async throws -> WebUntisOutboxDeleteResponse {
        if isDemoMode {
            throw APIError.serverError(
                status: 403,
                message: "Im Demo-Modus können keine Änderungen gespeichert werden.",
                code: "DEMO_MODE"
            )
        }
        return try await request("/webuntis/outbox/failed", method: "DELETE")
    }

    func discardWebUntisOutboxItem(id: String) async throws -> WebUntisOutboxDeleteResponse {
        if isDemoMode {
            throw APIError.serverError(
                status: 403,
                message: "Im Demo-Modus können keine Änderungen gespeichert werden.",
                code: "DEMO_MODE"
            )
        }
        return try await request("/webuntis/outbox/\(id)", method: "DELETE")
    }

    // MARK: - Notification Preferences

    func getNotificationPreferences() async throws -> NotificationPreferencesResponse {
        if isDemoMode {
            return NotificationPreferencesResponse(email: "", classes: [])
        }
        return try await request("/notifications/preferences")
    }

    func saveNotificationPreferences(
        email: String,
        subscriptions: [NotificationClassSubscription]
    ) async throws -> SimpleSuccessResponse {
        if isDemoMode {
            throw APIError.serverError(
                status: 403,
                message: "Im Demo-Modus können keine Änderungen gespeichert werden.",
                code: "DEMO_MODE"
            )
        }
        let active: [[String: Any]] = subscriptions
            .filter(\.hasAnyFlag)
            .map { sub -> [String: Any] in
                [
                    "classId": sub.classId,
                    "green": sub.green,
                    "yellow": sub.yellow,
                    "red": sub.red,
                    "timeout": sub.timeout,
                    "cooldown": sub.cooldown,
                    "weeklyDigest": sub.weeklyDigest
                ]
            }
        let body: [String: Any] = [
            "email": email.trimmingCharacters(in: .whitespacesAndNewlines),
            "subscriptions": active
        ]
        return try await request("/notifications/preferences", method: "PUT", body: body)
    }

    // MARK: - Behavior Tags & Cards (Grün, Gelb, Rot)

    func getBehaviorTags(targetType: String? = nil) async throws -> [BehaviorTag] {
        if isDemoMode { return demoService.getBehaviorTags(targetType: targetType) }
        let query: String
        if let targetType = targetType?.trimmingCharacters(in: .whitespacesAndNewlines), !targetType.isEmpty,
           let encoded = targetType.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) {
            query = "?targetType=\(encoded)"
        } else {
            query = ""
        }
        let response: BehaviorTagsResponse = try await request("/behavior-tags\(query)")
        return response.tags
    }

    func getClassCards(classId: Int) async throws -> [ClassCardItem] {
        if isDemoMode { return demoService.getClassCards(classId: classId) }
        return try await request("/cards/class/\(classId)")
    }

    func issueCard(
        pupilId: Int,
        classId: Int,
        cardType: String,
        note: String?,
        tagId: String? = nil,
        retroactiveDate: String? = nil,
        retroactivePeriod: Int? = nil,
        pupilName: String? = nil,
        className: String? = nil
    ) async throws {
        if isDemoMode {
            demoService.issueCard(
                pupilId: pupilId,
                classId: classId,
                cardType: cardType,
                note: note?.trimmingCharacters(in: .whitespacesAndNewlines),
                tagId: tagId
            )
            return
        }
        let trimmedNote = note?.trimmingCharacters(in: .whitespacesAndNewlines)
        var body: [String: Any] = [
            "pupilId": pupilId,
            "classId": classId,
            "cardType": cardType
        ]
        if let trimmedNote = trimmedNote, !trimmedNote.isEmpty {
            body["note"] = trimmedNote
        }
        if let tagId = tagId, !tagId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            body["tagId"] = tagId.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        if let rDate = retroactiveDate, let rPeriod = retroactivePeriod {
            body["retroactive"] = true
            body["retroactiveDate"] = rDate
            body["retroactivePeriod"] = rPeriod
        }
        let bodyData = try JSONSerialization.data(withJSONObject: body)
        do {
            _ = try await perform("/cards", method: "POST", rawBody: bodyData)
        } catch APIError.networkError {
            let kind: OutboxKind = cardType == "red" ? .redCard : .card
            let label: String
            switch cardType {
            case "green": label = "Grüne Karte"
            case "yellow": label = "Gelbe Karte"
            case "red": label = "Rote Karte"
            default: label = "Karte"
            }
            outbox.enqueue(
                kind: kind,
                method: "POST",
                path: "/cards",
                bodyData: bodyData,
                label: label,
                pupilName: pupilName,
                className: className,
                detail: (trimmedNote?.isEmpty == false) ? trimmedNote : nil
            )
        }
    }

    func issueBulkCards(
        items: [BulkCardTarget],
        cardType: String,
        note: String?,
        tagId: String? = nil,
        retroactiveDate: String? = nil,
        retroactivePeriod: Int? = nil,
        className: String? = nil
    ) async throws -> BulkCardsResponse {
        guard cardType == "green" || cardType == "yellow" else {
            throw APIError.serverError(
                status: 400,
                message: "Sammelvergabe ist nur für grüne und gelbe Karten erlaubt.",
                code: "INVALID_CARD_TYPE"
            )
        }
        if isDemoMode {
            return demoService.issueBulkCards(
                items: items,
                cardType: cardType,
                note: note,
                tagId: tagId
            )
        }
        let trimmedNote = note?.trimmingCharacters(in: .whitespacesAndNewlines)
        var body: [String: Any] = [
            "items": items.map { ["pupilId": $0.pupilId, "classId": $0.classId] },
            "cardType": cardType
        ]
        if let trimmedNote = trimmedNote, !trimmedNote.isEmpty {
            body["note"] = trimmedNote
        }
        if let tagId = tagId, !tagId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            body["tagId"] = tagId.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        if let rDate = retroactiveDate, let rPeriod = retroactivePeriod {
            body["retroactive"] = true
            body["retroactiveDate"] = rDate
            body["retroactivePeriod"] = rPeriod
        }
        let bodyData = try JSONSerialization.data(withJSONObject: body)
        do {
            let data = try await perform("/cards/bulk", method: "POST", rawBody: bodyData)
            return try JSONDecoder().decode(BulkCardsResponse.self, from: data)
        } catch APIError.networkError {
            let colorName = cardType == "green" ? "Grüne" : "Gelbe"
            outbox.enqueue(
                kind: .bulkCard,
                method: "POST",
                path: "/cards/bulk",
                bodyData: bodyData,
                label: "\(colorName) Sammel-Karte (\(items.count) SuS)",
                className: className,
                detail: (trimmedNote?.isEmpty == false) ? trimmedNote : nil
            )
            return BulkCardsResponse(cards: [], alertTriggered: false, alertPupilIds: [])
        } catch let error as APIError {
            throw error
        } catch {
            throw APIError.decodingError(error.localizedDescription)
        }
    }

    func updateCardNote(
        cardId: String,
        note: String?,
        tagId: String? = nil,
        updateTag: Bool = false,
        pupilName: String? = nil,
        className: String? = nil
    ) async throws {
        if isDemoMode {
            demoService.updateCardNote(cardId: cardId, note: note, tagId: tagId, updateTag: updateTag)
            return
        }
        let trimmed = note?.trimmingCharacters(in: .whitespacesAndNewlines)
        var body: [String: Any] = [
            "note": (trimmed?.isEmpty == false) ? trimmed! : NSNull()
        ]
        if updateTag {
            body["tagId"] = (tagId?.isEmpty == false) ? tagId! : NSNull()
        }
        let bodyData = try JSONSerialization.data(withJSONObject: body)
        let path = "/cards/\(cardId)/note"
        do {
            _ = try await perform(path, method: "PUT", rawBody: bodyData)
        } catch APIError.networkError {
            outbox.enqueue(
                kind: .cardNoteEdit,
                method: "PUT",
                path: path,
                bodyData: bodyData,
                label: "Notiz bearbeiten",
                pupilName: pupilName,
                className: className,
                detail: (trimmed?.isEmpty == false) ? trimmed : nil
            )
        }
    }

    func revokeBulkCards(
        cardIds: [String],
        className: String? = nil
    ) async throws {
        if isDemoMode {
            demoService.revokeBulkCards(cardIds: cardIds)
            return
        }
        let body: [String: Any] = ["cardIds": cardIds]
        let bodyData = try JSONSerialization.data(withJSONObject: body)
        do {
            _ = try await perform("/cards/bulk-revoke", method: "POST", rawBody: bodyData)
        } catch APIError.networkError {
            outbox.enqueue(
                kind: .bulkCardRevoke,
                method: "POST",
                path: "/cards/bulk-revoke",
                bodyData: bodyData,
                label: "Karten zurückziehen (\(cardIds.count))",
                className: className
            )
        }
    }

    func revokeCard(
        cardId: String,
        pupilName: String? = nil,
        className: String? = nil
    ) async throws {
        if isDemoMode {
            demoService.revokeCard(cardId: cardId)
            return
        }
        let path = "/cards/\(cardId)/revoke"
        do {
            _ = try await perform(path, method: "POST")
        } catch APIError.networkError {
            outbox.enqueue(
                kind: .cardRevoke,
                method: "POST",
                path: path,
                bodyData: nil,
                label: "Karte zurückziehen",
                pupilName: pupilName,
                className: className
            )
        }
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

    func getTimeoutHistory(
        q: String? = nil,
        from: String? = nil,
        to: String? = nil,
        limit: Int = 50,
        offset: Int = 0,
        includeMeta: Bool = true
    ) async throws -> TimeoutHistoryPage {
        if isDemoMode {
            return demoService.getTimeoutHistoryPage(
                q: q,
                from: from,
                to: to,
                limit: limit,
                offset: offset
            )
        }
        var queryItems: [String] = []
        if let q = q?.trimmingCharacters(in: .whitespacesAndNewlines), !q.isEmpty,
           let encoded = q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) {
            queryItems.append("q=\(encoded)")
        }
        if let from = from?.trimmingCharacters(in: .whitespacesAndNewlines), !from.isEmpty {
            queryItems.append("from=\(from)")
        }
        if let to = to?.trimmingCharacters(in: .whitespacesAndNewlines), !to.isEmpty {
            queryItems.append("to=\(to)")
        }
        queryItems.append("limit=\(limit)")
        queryItems.append("offset=\(offset)")
        if includeMeta {
            queryItems.append("includeMeta=true")
        }
        let path = "/timeouts/history?\(queryItems.joined(separator: "&"))"
        if includeMeta {
            return try await request(path)
        }
        let rows: [TimeoutIncident] = try await request(path)
        return TimeoutHistoryPage(
            items: rows,
            total: offset + rows.count,
            limit: limit,
            offset: offset,
            hasMore: false
        )
    }

    func sendToTimeout(
        pupilId: Int,
        classId: Int,
        taskAssignment: String,
        tagId: String? = nil,
        retroactiveDate: String? = nil,
        retroactivePeriod: Int? = nil,
        pupilName: String? = nil,
        className: String? = nil
    ) async throws {
        if isDemoMode {
            demoService.sendToTimeout(
                pupilId: pupilId,
                classId: classId,
                kind: "timeout",
                taskAssignment: taskAssignment,
                tagId: tagId
            )
            return
        }
        var body: [String: Any] = [
            "pupilId": pupilId,
            "classId": classId,
            "kind": "timeout"
        ]
        let trimmedTask = taskAssignment.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmedTask.isEmpty {
            body["taskAssignment"] = trimmedTask
        }
        if let tagId = tagId, !tagId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            body["tagId"] = tagId.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        if let date = retroactiveDate, let period = retroactivePeriod {
            body["retroactive"] = true
            body["retroactiveDate"] = date
            body["retroactivePeriod"] = period
        }
        let bodyData = try JSONSerialization.data(withJSONObject: body)
        do {
            _ = try await perform("/timeouts", method: "POST", rawBody: bodyData)
        } catch APIError.networkError {
            outbox.enqueue(
                kind: .timeout,
                method: "POST",
                path: "/timeouts",
                bodyData: bodyData,
                label: "Time-Out",
                pupilName: pupilName,
                className: className,
                detail: trimmedTask.isEmpty ? nil : trimmedTask
            )
        }
    }

    func sendToCooldown(
        pupilId: Int,
        classId: Int,
        note: String?,
        tagId: String? = nil,
        pupilName: String? = nil,
        className: String? = nil
    ) async throws {
        if isDemoMode {
            demoService.sendToTimeout(
                pupilId: pupilId,
                classId: classId,
                kind: "cooldown",
                taskAssignment: note?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "",
                tagId: tagId
            )
            return
        }
        let trimmedNote = note?.trimmingCharacters(in: .whitespacesAndNewlines)
        var body: [String: Any] = [
            "pupilId": pupilId,
            "classId": classId,
            "kind": "cooldown"
        ]
        if let trimmedNote = trimmedNote, !trimmedNote.isEmpty {
            body["taskAssignment"] = trimmedNote
        }
        if let tagId = tagId, !tagId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            body["tagId"] = tagId.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        let bodyData = try JSONSerialization.data(withJSONObject: body)
        do {
            _ = try await perform("/timeouts", method: "POST", rawBody: bodyData)
        } catch APIError.networkError {
            outbox.enqueue(
                kind: .cooldown,
                method: "POST",
                path: "/timeouts",
                bodyData: bodyData,
                label: "Cool-Down",
                pupilName: pupilName,
                className: className,
                detail: (trimmedNote?.isEmpty == false) ? trimmedNote : nil
            )
        }
    }

    func resolveTimeout(
        id: String,
        resolutionNote: String?,
        pupilName: String? = nil,
        className: String? = nil
    ) async throws {
        if isDemoMode {
            demoService.resolveTimeout(
                id: id,
                resolutionNote: resolutionNote?.trimmingCharacters(in: .whitespacesAndNewlines)
            )
            return
        }
        let trimmedNote = resolutionNote?.trimmingCharacters(in: .whitespacesAndNewlines)
        var body: [String: Any] = [:]
        if let trimmedNote = trimmedNote, !trimmedNote.isEmpty {
            body["resolutionNote"] = trimmedNote
        }
        let bodyData = try JSONSerialization.data(withJSONObject: body)
        let path = "/timeouts/\(id)/resolve"
        do {
            _ = try await perform(path, method: "POST", rawBody: bodyData)
        } catch APIError.networkError {
            outbox.enqueue(
                kind: .timeoutResolve,
                method: "POST",
                path: path,
                bodyData: bodyData,
                label: "Time-Out beenden",
                pupilName: pupilName,
                className: className,
                detail: (trimmedNote?.isEmpty == false) ? trimmedNote : nil
            )
        }
    }

    func deleteTimeout(
        id: String,
        pupilName: String? = nil,
        className: String? = nil
    ) async throws {
        if isDemoMode {
            demoService.deleteTimeout(id: id)
            return
        }
        let path = "/timeouts/\(id)"
        do {
            _ = try await perform(path, method: "DELETE")
        } catch APIError.networkError {
            outbox.enqueue(
                kind: .timeoutDelete,
                method: "DELETE",
                path: path,
                bodyData: nil,
                label: "Time-Out löschen",
                pupilName: pupilName,
                className: className
            )
        }
    }

    func checkInTimeout(
        id: String,
        pupilName: String? = nil,
        className: String? = nil
    ) async throws {
        if isDemoMode {
            demoService.checkInTimeout(id: id)
            return
        }
        let bodyData = try JSONSerialization.data(withJSONObject: [:] as [String: Any])
        let path = "/timeouts/\(id)/check-in"
        do {
            _ = try await perform(path, method: "POST", rawBody: bodyData)
        } catch APIError.networkError {
            outbox.enqueue(
                kind: .timeoutCheckIn,
                method: "POST",
                path: path,
                bodyData: bodyData,
                label: "Ankunft bestätigen",
                pupilName: pupilName,
                className: className
            )
        }
    }

    func markTimeoutNoShow(
        id: String,
        resolutionNote: String? = nil,
        pupilName: String? = nil,
        className: String? = nil
    ) async throws {
        if isDemoMode {
            demoService.markTimeoutNoShow(
                id: id,
                resolutionNote: resolutionNote?.trimmingCharacters(in: .whitespacesAndNewlines)
            )
            return
        }
        let trimmedNote = resolutionNote?.trimmingCharacters(in: .whitespacesAndNewlines)
        var body: [String: Any] = [:]
        if let trimmedNote = trimmedNote, !trimmedNote.isEmpty {
            body["resolutionNote"] = trimmedNote
        }
        let bodyData = try JSONSerialization.data(withJSONObject: body)
        let path = "/timeouts/\(id)/no-show"
        do {
            _ = try await perform(path, method: "POST", rawBody: bodyData)
        } catch APIError.networkError {
            outbox.enqueue(
                kind: .timeoutNoShow,
                method: "POST",
                path: path,
                bodyData: bodyData,
                label: "Nicht erschienen",
                pupilName: pupilName,
                className: className,
                detail: (trimmedNote?.isEmpty == false) ? trimmedNote : nil
            )
        }
    }

    // MARK: - Timeout Escalations (Schulleitung)

    func getTimeoutEscalations() async throws -> TimeoutEscalationsResponse {
        if isDemoMode { return demoService.getTimeoutEscalations() }
        return try await request("/timeouts/escalations")
    }

    @discardableResult
    func updateTimeoutEscalation(
        _ payload: UpdateTimeoutEscalationRequest
    ) async throws -> EscalationMutationResponse {
        if isDemoMode { return try demoService.updateTimeoutEscalation(payload) }
        var body: [String: Any] = [
            "pupilId": payload.pupilId,
            "milestoneCount": payload.milestoneCount
        ]
        if let status = payload.status {
            body["status"] = status.rawValue
        }
        if payload.includeContactChannel {
            body["contactChannel"] = payload.contactChannel?.rawValue ?? NSNull()
        }
        if payload.includeParentContactedAt {
            let trimmed = payload.parentContactedAt?.trimmingCharacters(in: .whitespacesAndNewlines)
            body["parentContactedAt"] = (trimmed?.isEmpty == false) ? trimmed! : NSNull()
        }
        if let logAttempt = payload.logContactAttempt {
            body["logContactAttempt"] = logAttempt
        }
        if let attempts = payload.contactAttempts {
            body["contactAttempts"] = min(100, max(0, attempts))
        }
        if payload.includeScheduledFor {
            let trimmed = payload.scheduledFor?.trimmingCharacters(in: .whitespacesAndNewlines)
            body["scheduledFor"] = (trimmed?.isEmpty == false) ? trimmed! : NSNull()
        }
        if payload.includeNotes {
            let trimmed = payload.notes?
                .trimmingCharacters(in: .whitespacesAndNewlines)
                .prefix(EscalationLimits.maxNotesLength)
            body["notes"] = (trimmed?.isEmpty == false) ? String(trimmed!) : NSNull()
        }
        if payload.includeReopenReason {
            let trimmed = payload.reopenReason?
                .trimmingCharacters(in: .whitespacesAndNewlines)
                .prefix(EscalationLimits.maxReopenReasonLength)
            body["reopenReason"] = (trimmed?.isEmpty == false) ? String(trimmed!) : NSNull()
        }
        return try await request("/timeouts/escalations", method: "PATCH", body: body)
    }

    @discardableResult
    func acknowledgeTimeoutEscalation(
        _ payload: AcknowledgeTimeoutEscalationRequest
    ) async throws -> EscalationMutationResponse {
        if isDemoMode { return try demoService.acknowledgeTimeoutEscalation(payload) }
        var body: [String: Any] = [
            "pupilId": payload.pupilId,
            "milestoneCount": payload.milestoneCount
        ]
        if let notes = payload.notes?.trimmingCharacters(in: .whitespacesAndNewlines), !notes.isEmpty {
            body["notes"] = String(notes.prefix(EscalationLimits.maxNotesLength))
        }
        if let channel = payload.contactChannel {
            body["contactChannel"] = channel.rawValue
        }
        if let scheduledFor = payload.scheduledFor?.trimmingCharacters(in: .whitespacesAndNewlines), !scheduledFor.isEmpty {
            body["scheduledFor"] = scheduledFor
        }
        if let contactedAt = payload.parentContactedAt?.trimmingCharacters(in: .whitespacesAndNewlines), !contactedAt.isEmpty {
            body["parentContactedAt"] = contactedAt
        }
        return try await request("/timeouts/escalations/acknowledge", method: "POST", body: body)
    }

    // MARK: - Schulstatistik

    func getStatistics(
        classId: String = "all",
        startDate: String? = nil,
        endDate: String? = nil
    ) async throws -> StatisticsResponse {
        if isDemoMode {
            return demoService.getStatistics(classId: classId, startDate: startDate, endDate: endDate)
        }
        var queryItems = ["classId=\(classId)", "includeEvaluations=false"]
        if let startDate = startDate?.trimmingCharacters(in: .whitespacesAndNewlines), !startDate.isEmpty {
            queryItems.append("startDate=\(startDate)")
        }
        if let endDate = endDate?.trimmingCharacters(in: .whitespacesAndNewlines), !endDate.isEmpty {
            queryItems.append("endDate=\(endDate)")
        }
        return try await request("/statistics/overview?\(queryItems.joined(separator: "&"))")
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
}
