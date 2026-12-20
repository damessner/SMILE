package at.ac.mstelfs.smile.data

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.add
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.jsonObject
import okhttp3.CacheControl
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.net.ConnectException
import java.net.Socket
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.security.KeyStore
import java.security.cert.CertificateException
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLException
import javax.net.ssl.SSLEngine
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509ExtendedTrustManager
import javax.net.ssl.X509TrustManager
import kotlin.coroutines.cancellation.CancellationException

sealed class ApiException(message: String) : Exception(message) {
    data object InvalidURL : ApiException("Ungültige Server-Adresse.")
    class Unauthorized(message: String) : ApiException(message)
    data object PasswordChangeRequired : ApiException("Bitte ändern Sie zuerst Ihr Start-Passwort.")
    class ServerError(val status: Int, message: String, val code: String?) : ApiException(message)
    class NetworkError(message: String) : ApiException(message)
    class DecodingError(detail: String) : ApiException("Antwort des Servers konnte nicht verarbeitet werden ($detail).")
}

/**
 * Read-only API contract used by tab ViewModels so loaders can be unit-tested
 * with fake implementations without Android Context or real network sockets.
 */
interface SmileApi {
    suspend fun getCurrentTimetable(day: Int? = null, period: Int? = null): TimetableResponse
    suspend fun getClasses(): List<SchoolClass>
    suspend fun getClassPupils(classId: Int): ClassPupilsResponse
    suspend fun getBehaviorTags(targetType: String? = null): List<BehaviorTag>
    suspend fun getClassCards(classId: Int): List<ClassCardItem>
    suspend fun getClassTimeouts(classId: Int): List<TimeoutIncident>
    suspend fun getActiveTimeouts(): List<TimeoutIncident>
    suspend fun getTimeoutHistory(): List<TimeoutIncident>
    suspend fun getTimeoutHistory(
        q: String? = null,
        from: String? = null,
        to: String? = null,
        limit: Int = 50,
        offset: Int = 0,
        includeMeta: Boolean = true,
    ): TimeoutHistoryPage {
        val items = getTimeoutHistory()
        return TimeoutHistoryPage(
            items = items,
            total = items.size,
            limit = limit,
            offset = offset,
            hasMore = false,
        )
    }
    suspend fun getStatistics(classId: String = "all"): StatisticsResponse
    suspend fun getStatistics(classId: String, startDate: String?, endDate: String?): StatisticsResponse =
        getStatistics(classId)
    suspend fun getWebUntisAbsences(date: String, classId: Int? = null): WebUntisAbsencesResponse =
        WebUntisAbsencesResponse()
}

/**
 * Escalation API contract for school leadership so EscalationsViewModel can be
 * unit-tested with a fake implementation without Android Context or sockets.
 */
interface EscalationsApi {
    suspend fun getTimeoutEscalations(): TimeoutEscalationsResponse
    suspend fun updateTimeoutEscalation(request: UpdateTimeoutEscalationRequest): EscalationMutationResponse
    suspend fun acknowledgeTimeoutEscalation(request: AcknowledgeTimeoutEscalationRequest): EscalationMutationResponse
}

/**
 * Account settings API contract for WebUntis & Sync, e-mail notifications,
 * recovery e-mail, and voluntary password changes so AccountSettingsViewModel
 * can be unit-tested without Android Context or sockets.
 */
interface AccountSettingsApi {
    suspend fun getWebUntisStatus(): WebUntisStatusResponse
    suspend fun getWebUntisAccount(): WebUntisAccountResponse
    suspend fun connectWebUntisAccount(
        server: String?,
        school: String?,
        username: String,
        secret: String,
    ): WebUntisConnectResponse
    suspend fun disconnectWebUntisAccount(): SimpleSuccessResponse
    suspend fun setWebUntisAutoSyncCards(enabled: Boolean): WebUntisAutoSyncResponse
    suspend fun getWebUntisOutbox(): WebUntisOutboxResponse
    suspend fun retryAllWebUntisOutbox(): WebUntisOutboxRetryAllResponse
    suspend fun retryWebUntisOutboxItem(id: String): WebUntisOutboxRetryOneResponse
    suspend fun clearFailedWebUntisOutbox(): WebUntisOutboxDeleteResponse
    suspend fun discardWebUntisOutboxItem(id: String): WebUntisOutboxDeleteResponse
    suspend fun getNotificationPreferences(): NotificationPreferencesResponse
    suspend fun saveNotificationPreferences(
        email: String,
        subscriptions: List<NotificationClassSubscription>,
    ): SimpleSuccessResponse
    suspend fun updateRecoveryEmail(email: String?): RecoveryEmailResponse
    suspend fun changePassword(currentPassword: String, newPassword: String): User
}

/**
 * OkHttp CookieJar that persists cookies in SharedPreferences — the Android
 * equivalent of iOS `HTTPCookieStorage.shared` (session-cookie auth like the browser).
 */
internal class PersistentCookieJar(private val prefs: SharedPreferences) : CookieJar {
    private val lock = Any()
    private val store = mutableMapOf<String, Cookie>()

    init {
        synchronized(lock) {
            prefs.getString(KEY_COOKIES, null)?.let { raw ->
                try {
                    Json.decodeFromString<Map<String, String>>(raw).forEach { (k, v) ->
                        v.split("\u0001").let { parts ->
                            if (parts.size >= 4) {
                                store[k] = Cookie.Builder()
                                    .name(parts[0]).value(parts[1])
                                    .domain(parts[2]).path(parts[3])
                                    .expiresAt(parts[4].toLongOrNull() ?: Long.MAX_VALUE)
                                    .apply {
                                        if (parts.size > 5 && parts[5] == "1") secure()
                                        if (parts.size > 6 && parts[6] == "1") httpOnly()
                                    }
                                    .build()
                            }
                        }
                    }
                } catch (_: Exception) { /* corrupt store: start empty */ }
            }
        }
    }

    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        synchronized(lock) {
            for (cookie in cookies) {
                val key = "${url.host}|${cookie.path}|${cookie.name}"
                if (cookie.expiresAt < System.currentTimeMillis()) {
                    store.remove(key)
                } else {
                    store[key] = cookie
                }
            }
            persistLocked()
        }
    }

    override fun loadForRequest(url: HttpUrl): List<Cookie> {
        synchronized(lock) {
            val now = System.currentTimeMillis()
            return store.values.filter { it.expiresAt > now && it.matches(url) }
        }
    }

    fun clearAll() {
        synchronized(lock) {
            store.clear()
            prefs.edit().remove(KEY_COOKIES).apply()
        }
    }

    private fun persistLocked() {
        val map = store.mapValues { (_, c) ->
            listOf(c.name, c.value, c.domain, c.path, c.expiresAt.toString(), if (c.secure) "1" else "0", if (c.httpOnly) "1" else "0")
                .joinToString("\u0001")
        }
        prefs.edit().putString(KEY_COOKIES, Json.encodeToString(map)).apply()
    }

    companion object {
        const val KEY_COOKIES = "smile_cookies_v1"
    }
}

/**
 * Trust manager that validates against the system store first and additionally
 * accepts chains issued by the bundled SMILE Internal Caddy Root CA — but **only
 * for the host of the currently configured server**. For every other host the
 * system trust store alone decides (direct port of iOS `InternalCATrustDelegate`).
 */
private class HostScopedTrustManager(
    system: X509TrustManager,
    internalRootOnly: X509TrustManager,
    private val trustedHostProvider: () -> String?,
) : X509ExtendedTrustManager() {

    private val system = system as X509ExtendedTrustManager
    private val internalRootOnly = internalRootOnly as X509ExtendedTrustManager

    override fun checkClientTrusted(chain: Array<out X509Certificate>, authType: String) =
        system.checkClientTrusted(chain, authType)

    override fun checkClientTrusted(chain: Array<out X509Certificate>, authType: String, socket: Socket) =
        system.checkClientTrusted(chain, authType, socket)

    override fun checkClientTrusted(chain: Array<out X509Certificate>, authType: String, engine: SSLEngine) =
        system.checkClientTrusted(chain, authType, engine)

    override fun checkServerTrusted(chain: Array<out X509Certificate>, authType: String) =
        system.checkServerTrusted(chain, authType)

    // Android's X509ExtendedTrustManager passes a plain java.net.Socket here, and
    // Android's Socket has no getPeerHost() — compare via the peer address instead.
    override fun checkServerTrusted(chain: Array<out X509Certificate>, authType: String, socket: Socket) {
        try {
            system.checkServerTrusted(chain, authType, socket)
        } catch (e: CertificateException) {
            if (isConfiguredServer(socket)) {
                internalRootOnly.checkServerTrusted(chain, authType, socket)
            } else {
                throw e
            }
        }
    }

    override fun checkServerTrusted(chain: Array<out X509Certificate>, authType: String, engine: SSLEngine) {
        try {
            system.checkServerTrusted(chain, authType, engine)
        } catch (e: CertificateException) {
            if (isConfiguredServer(engine.peerHost)) {
                internalRootOnly.checkServerTrusted(chain, authType, engine)
            } else {
                throw e
            }
        }
    }

    override fun getAcceptedIssuers(): Array<X509Certificate> = system.acceptedIssuers

    private fun isConfiguredServer(host: String?): Boolean {
        val trusted = trustedHostProvider()?.lowercase()?.removeSurrounding("[", "]")
        return trusted != null && host?.lowercase()?.removeSurrounding("[", "]") == trusted
    }

    private fun isConfiguredServer(socket: Socket): Boolean {
        val trusted = trustedHostProvider()?.lowercase()?.removeSurrounding("[", "]") ?: return false
        val addr = socket.inetAddress ?: return false
        val hostAddr = addr.hostAddress?.lowercase()
        if (hostAddr == trusted) return true
        return try {
            java.net.InetAddress.getAllByName(trusted).any { it.hostAddress?.lowercase() == hostAddr }
        } catch (_: Exception) {
            false
        }
    }
}

/**
 * REST client for the SMILE server — Android equivalent of the iOS `APIClient`.
 * All endpoints are the same `/api/...` routes the web app uses; auth is
 * session-cookie based. All GETs bypass any cache so the 30-second polling
 * always sees fresh server state.
 */
class ApiClient(private val appContext: Context) : SmileApi, EscalationsApi, AccountSettingsApi {

    companion object {
        const val PREFS_NAME = "smile_prefs"
        const val KEY_SERVER_URL = "smile_server_base_url"
        const val KEY_LAST_USERNAME = "smile_last_username"

        internal fun buildHttpRequest(
            baseUrl: String,
            path: String,
            method: String = "GET",
            bodyJson: String? = null,
            idempotencyKey: String? = null,
        ): Request {
            val base = ServerAddress.normalizeServerURL(baseUrl) ?: throw ApiException.InvalidURL
            return Request.Builder()
                .url("$base/api$path")
                // The 30-second polling in the views must always see fresh server state.
                .cacheControl(CacheControl.FORCE_NETWORK)
                .header("Accept", "application/json")
                .apply {
                    idempotencyKey?.trim()?.takeIf { it.isNotEmpty() }?.let {
                        header("Idempotency-Key", it)
                    }
                    if (bodyJson != null) {
                        header("Content-Type", "application/json")
                        method(method, bodyJson.toRequestBody("application/json".toMediaType()))
                    } else {
                        method(method, null)
                    }
                }
                .build()
        }
    }

    val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
    }

    private val prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val initialServerResolution = ServerAddress.resolvePersistedServerURL(prefs.getString(KEY_SERVER_URL, null))

    var baseURL: String
        get() = _baseURL.value
        private set(value) {
            _baseURL.value = value
            prefs.edit().putString(KEY_SERVER_URL, value).apply()
        }
    private val _baseURL = MutableStateFlow(initialServerResolution.url)

    /** Non-null when a previously persisted server URL (e.g. http:// DDNS) was rejected on startup. */
    val migratedInsecureServerURL = MutableStateFlow(initialServerResolution.rejectedURL)

    /** Last successfully used login name, prefilled on the login form. Not secret. */
    var lastUsername: String?
        get() = prefs.getString(KEY_LAST_USERNAME, null)
        set(value) = prefs.edit().putString(KEY_LAST_USERNAME, value).apply()

    val currentUser = MutableStateFlow<User?>(null)
    val isAuthenticated = MutableStateFlow(false)
    val isDemoMode = MutableStateFlow(false)

    private val demoService = DemoReviewService()
    private val cookieJar = PersistentCookieJar(prefs)
    private val client: OkHttpClient
    private val wsClient: OkHttpClient
    val outbox: OfflineOutboxStore = OfflineOutboxStore.create(appContext)

    init {
        if (initialServerResolution.rejectedURL != null) {
            prefs.edit().putString(KEY_SERVER_URL, initialServerResolution.url).apply()
            cookieJar.clearAll()
        }
        val trustManager = buildTrustManager()
        val sslContext = SSLContext.getInstance("TLS").apply {
            init(null, arrayOf(trustManager), null)
        }
        client = OkHttpClient.Builder()
            .cookieJar(cookieJar)
            .connectTimeout(30, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .writeTimeout(30, TimeUnit.SECONDS)
            .callTimeout(120, TimeUnit.SECONDS)
            .sslSocketFactory(sslContext.socketFactory, trustManager)
            .build()

        wsClient = client.newBuilder()
            .readTimeout(0, TimeUnit.MILLISECONDS)
            .callTimeout(0, TimeUnit.MILLISECONDS)
            .pingInterval(25, TimeUnit.SECONDS)
            .build()

        outbox.setExecutor { entry -> replayOutboxEntry(entry) }
    }

    // MARK: - TLS

    private fun buildTrustManager(): X509TrustManager {
        val systemTm = systemTrustManager()
        val root = loadInternalRootCa() ?: return systemTm
        return HostScopedTrustManager(systemTm, internalRootTrustManager(root)) {
            ServerAddress.hostOf(persistedBaseURL())
        }
    }

    private fun systemTrustManager(): X509TrustManager = trustManagerFor(emptyList())

    private fun internalRootTrustManager(root: X509Certificate): X509TrustManager = trustManagerFor(listOf(root))

    private fun trustManagerFor(extraAnchors: List<X509Certificate>): X509TrustManager {
        val ks = KeyStore.getInstance(KeyStore.getDefaultType()).apply { load(null) }
        extraAnchors.forEachIndexed { i, cert -> ks.setCertificateEntry("anchor$i", cert) }
        val tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply {
            init(ks)
        }
        return tmf.trustManagers.filterIsInstance<X509TrustManager>().first()
    }

    private fun loadInternalRootCa(): X509Certificate? = try {
        appContext.assets.open("smile-internal-ca.cer").use { input ->
            CertificateFactory.getInstance("X.509").generateCertificate(input) as X509Certificate
        }
    } catch (_: Exception) {
        null
    }

    // MARK: - Server address

    private fun persistedBaseURL(): String =
        ServerAddress.resolvePersistedServerURL(prefs.getString(KEY_SERVER_URL, null)).url

    /**
     * Sets and persists a new server address. Changing the server invalidates the
     * current session: the cookies belong to the old host and any cached user no
     * longer applies.
     */
    fun setServerAddress(raw: String) {
        val normalized = ServerAddress.normalizeServerURL(raw) ?: throw ApiException.InvalidURL
        val changed = normalized != baseURL
        baseURL = normalized
        migratedInsecureServerURL.value = null
        if (changed) {
            currentUser.value = null
            isAuthenticated.value = false
            isDemoMode.value = false
            outbox.clear()
            clearCookies()
        }
    }

    fun clearCookies() = cookieJar.clearAll()

    // MARK: - Request plumbing

    private fun makeURL(path: String, baseUrlOverride: String? = null): String {
        val raw = baseUrlOverride?.takeIf { it.isNotBlank() } ?: baseURL
        val base = ServerAddress.normalizeServerURL(raw) ?: throw ApiException.InvalidURL
        return "$base/api$path"
    }

    internal fun buildRequest(
        path: String,
        method: String = "GET",
        bodyJson: String? = null,
        idempotencyKey: String? = null,
        baseUrlOverride: String? = null,
    ): Request {
        val raw = baseUrlOverride?.takeIf { it.isNotBlank() } ?: baseURL
        val resolvedBase = ServerAddress.normalizeServerURL(raw) ?: throw ApiException.InvalidURL
        return buildHttpRequest(
            baseUrl = resolvedBase,
            path = path,
            method = method,
            bodyJson = bodyJson,
            idempotencyKey = idempotencyKey,
        )
    }

    fun webSocketUrl(): String? = buildWebSocketUrl(baseURL)

    fun openWebSocket(listener: WebSocketListener): WebSocket? {
        val url = webSocketUrl() ?: return null
        val request = Request.Builder()
            .url(url)
            .build()
        return wsClient.newWebSocket(request, listener)
    }

    private suspend fun perform(
        path: String,
        method: String = "GET",
        bodyJson: String? = null,
        idempotencyKey: String? = null,
        baseUrlOverride: String? = null,
    ): String {
        val request = buildRequest(path, method, bodyJson, idempotencyKey, baseUrlOverride)

        val response = try {
            withContext(Dispatchers.IO) { client.newCall(request).execute() }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            throw mapNetworkError(e)
        }

        val text = withContext(Dispatchers.IO) { response.body?.string() ?: "" }

        if (response.code in 200..299) return text

        val errPayload = try {
            json.decodeFromString<APIErrorPayload>(text)
        } catch (_: Exception) {
            null
        }
        val message = errPayload?.error ?: "Anfrage fehlgeschlagen (${response.code})"
        val code = errPayload?.code

        if (response.code == 401 && path != "/auth/login" && code != "INVALID_CURRENT_PASSWORD") {
            currentUser.value = null
            isAuthenticated.value = false
            outbox.clear()
            throw ApiException.Unauthorized(message)
        }

        if (response.code == 403 && code == "PASSWORD_CHANGE_REQUIRED") {
            throw ApiException.PasswordChangeRequired
        }

        throw ApiException.ServerError(response.code, message, code)
    }

    private fun mapNetworkError(e: Exception): ApiException.NetworkError {
        return when (e) {
            is SSLException -> ApiException.NetworkError(
                "TLS-Zertifikat des SMILE-Servers nicht vertrauenswürdig. Bitte Server-Adresse prüfen oder Admin kontaktieren."
            )
            is SocketTimeoutException, is UnknownHostException, is ConnectException ->
                ApiException.NetworkError(
                    "SMILE-Server nicht erreichbar. Bitte Schul-WLAN und Netzwerkverbindung prüfen."
                )
            else -> {
                val msg = e.message ?: ""
                if (msg.contains("CLEARTEXT", ignoreCase = true) || e.javaClass.simpleName.contains("CleartextNotPermitted")) {
                    ApiException.NetworkError(
                        "Unverschlüsselte HTTP-Verbindung von Android blockiert. Bitte https:// verwenden."
                    )
                } else {
                    ApiException.NetworkError("Netzwerkfehler: ${e.localizedMessage ?: msg}")
                }
            }
        }
    }

    private suspend inline fun <reified T> request(
        path: String,
        method: String = "GET",
        bodyJson: String? = null,
        idempotencyKey: String? = null,
        baseUrlOverride: String? = null,
    ): T {
        val text = perform(path, method, bodyJson, idempotencyKey, baseUrlOverride)
        return try {
            json.decodeFromString<T>(text)
        } catch (e: Exception) {
            throw ApiException.DecodingError(e.localizedMessage ?: "decode failed")
        }
    }

    private fun jsonBody(builder: kotlinx.serialization.json.JsonObjectBuilder.() -> Unit): String =
        buildJsonObject(builder).toString()

    private suspend fun performNoContent(
        path: String,
        method: String = "POST",
        bodyJson: String? = null,
        idempotencyKey: String? = null,
    ) {
        perform(path, method, bodyJson, idempotencyKey)
    }

    // MARK: - Auth

    suspend fun login(username: String, password: String): User {
        if (DemoReviewService.matchesCredentials(username, password)) {
            demoService.reset()
            isDemoMode.value = true
            currentUser.value = demoService.demoUser
            isAuthenticated.value = true
            return demoService.demoUser
        }
        isDemoMode.value = false
        val res = request<LoginResponse>(
            "/auth/login",
            method = "POST",
            bodyJson = jsonBody {
                put("username", username)
                put("password", password)
            },
        )
        currentUser.value = res.user
        isAuthenticated.value = true
        return res.user
    }

    suspend fun checkSession() {
        if (migratedInsecureServerURL.value != null) {
            return
        }
        if (isDemoMode.value) {
            currentUser.value = demoService.demoUser
            isAuthenticated.value = true
            return
        }
        try {
            val text = perform("/auth/me")
            // /auth/me answers either { user: {...} } or the user object directly.
            val obj = json.parseToJsonElement(text).jsonObject
            val user = if (obj.containsKey("user")) {
                json.decodeFromString<User>(obj["user"]!!.toString())
            } else {
                json.decodeFromString<User>(text)
            }
            currentUser.value = user
            isAuthenticated.value = true
        } catch (error: ApiException) {
            // Only an explicit 401 ends the session. A network or decoding failure
            // (server unreachable, captive portal, …) must NOT sign the teacher out:
            // the session cookie may still be perfectly valid.
            if (error is ApiException.Unauthorized) {
                currentUser.value = null
                isAuthenticated.value = false
            }
        } catch (_: Exception) {
            // Unknown error: keep the current state for the same reason.
        }
    }

    suspend fun logout() {
        if (isDemoMode.value) {
            isDemoMode.value = false
            currentUser.value = null
            isAuthenticated.value = false
            return
        }
        try {
            perform("/auth/logout", method = "POST")
        } catch (_: Exception) { /* best effort */ }
        clearCookies()
        outbox.clear()
        currentUser.value = null
        isAuthenticated.value = false
    }

    override suspend fun changePassword(currentPassword: String, newPassword: String): User {
        if (isDemoMode.value) {
            throw ApiException.ServerError(403, "Im Demo-Modus können keine Änderungen gespeichert werden.", "DEMO_MODE")
        }
        val res = request<PasswordChangeResponse>(
            "/auth/password",
            method = "POST",
            bodyJson = jsonBody {
                put("currentPassword", currentPassword)
                put("newPassword", newPassword)
            },
        )
        val updated = res.user
        if (updated != null) {
            currentUser.value = updated
            return updated
        }
        currentUser.value = currentUser.value?.copy(mustChangePassword = false)
        return currentUser.value!!
    }

    override suspend fun updateRecoveryEmail(email: String?): RecoveryEmailResponse {
        if (isDemoMode.value) {
            throw ApiException.ServerError(403, "Im Demo-Modus können keine Änderungen gespeichert werden.", "DEMO_MODE")
        }
        val trimmed = email?.trim()?.takeIf { it.isNotEmpty() }
        val res = request<RecoveryEmailResponse>(
            "/auth/me/email",
            method = "PUT",
            bodyJson = jsonBody {
                if (trimmed != null) put("email", trimmed) else put("email", JsonNull)
            },
        )
        val updatedUser = res.user
        if (updatedUser != null) {
            currentUser.value = updatedUser
        } else {
            currentUser.value = currentUser.value?.copy(
                email = trimmed,
                hasRecoveryEmail = trimmed != null,
            )
        }
        return res
    }

    suspend fun getPasswordResetStatus(baseUrlOverride: String? = null): PasswordResetStatusResponse {
        return request("/auth/password-reset-status", baseUrlOverride = baseUrlOverride)
    }

    suspend fun requestPasswordReset(
        identifier: String,
        baseUrlOverride: String? = null,
    ): PasswordResetNoticeResponse {
        return request(
            "/auth/forgot-password",
            method = "POST",
            bodyJson = jsonBody {
                put("identifier", identifier.trim())
            },
            baseUrlOverride = baseUrlOverride,
        )
    }

    suspend fun confirmPasswordReset(
        token: String,
        newPassword: String,
        baseUrlOverride: String? = null,
    ): PasswordResetNoticeResponse {
        return request(
            "/auth/reset-password",
            method = "POST",
            bodyJson = jsonBody {
                put("token", token.trim())
                put("newPassword", newPassword)
            },
            baseUrlOverride = baseUrlOverride,
        )
    }

    // MARK: - Timetable & Classes

    override suspend fun getCurrentTimetable(day: Int?, period: Int?): TimetableResponse {
        if (isDemoMode.value) return demoService.getCurrentTimetable()
        val query = buildList {
            if (day != null) add("day=$day")
            if (period != null) add("period=$period")
        }.joinToString("&").let { if (it.isEmpty()) "" else "?$it" }
        return request("/timetable/current$query")
    }

    override suspend fun getClasses(): List<SchoolClass> {
        if (isDemoMode.value) return demoService.getClasses()
        return request("/classes")
    }

    override suspend fun getClassPupils(classId: Int): ClassPupilsResponse {
        if (isDemoMode.value) return demoService.getClassPupils(classId)
        return request("/classes/$classId/pupils")
    }

    override suspend fun getWebUntisAbsences(date: String, classId: Int?): WebUntisAbsencesResponse {
        if (isDemoMode.value) return WebUntisAbsencesResponse()
        val params = buildList {
            if (date.isNotBlank()) add("date=$date")
            if (classId != null) add("classId=$classId")
        }.joinToString("&")
        val suffix = if (params.isEmpty()) "" else "?$params"
        return request("/webuntis/absences$suffix")
    }

    // MARK: - WebUntis Account, Auto-Sync & Outbox

    override suspend fun getWebUntisStatus(): WebUntisStatusResponse {
        if (isDemoMode.value) {
            return WebUntisStatusResponse(connected = false, account = "none")
        }
        return request("/webuntis/status")
    }

    override suspend fun getWebUntisAccount(): WebUntisAccountResponse {
        if (isDemoMode.value) {
            return WebUntisAccountResponse(connected = false, account = null)
        }
        return request("/webuntis/account")
    }

    override suspend fun connectWebUntisAccount(
        server: String?,
        school: String?,
        username: String,
        secret: String,
    ): WebUntisConnectResponse {
        if (isDemoMode.value) {
            throw ApiException.ServerError(403, "Im Demo-Modus können keine Änderungen gespeichert werden.", "DEMO_MODE")
        }
        val body = jsonBody {
            server?.trim()?.takeIf { it.isNotEmpty() }?.let { put("server", it) }
            school?.trim()?.takeIf { it.isNotEmpty() }?.let { put("school", it) }
            put("username", username.trim())
            // Never trim the secret: leading/trailing spaces are legal in passwords.
            put("secret", secret)
        }
        return request("/webuntis/account/connect", method = "POST", bodyJson = body)
    }

    override suspend fun disconnectWebUntisAccount(): SimpleSuccessResponse {
        if (isDemoMode.value) {
            throw ApiException.ServerError(403, "Im Demo-Modus können keine Änderungen gespeichert werden.", "DEMO_MODE")
        }
        return request("/webuntis/account/disconnect", method = "POST", bodyJson = "{}")
    }

    override suspend fun setWebUntisAutoSyncCards(enabled: Boolean): WebUntisAutoSyncResponse {
        if (isDemoMode.value) {
            throw ApiException.ServerError(403, "Im Demo-Modus können keine Änderungen gespeichert werden.", "DEMO_MODE")
        }
        val res = request<WebUntisAutoSyncResponse>(
            "/webuntis/auto-sync-cards",
            method = "PUT",
            bodyJson = jsonBody { put("enabled", enabled) },
        )
        currentUser.value = currentUser.value?.copy(webuntisAutoSyncCards = res.webuntisAutoSyncCards)
        return res
    }

    override suspend fun getWebUntisOutbox(): WebUntisOutboxResponse {
        if (isDemoMode.value) {
            return WebUntisOutboxResponse()
        }
        return request("/webuntis/outbox")
    }

    override suspend fun retryAllWebUntisOutbox(): WebUntisOutboxRetryAllResponse {
        if (isDemoMode.value) {
            throw ApiException.ServerError(403, "Im Demo-Modus können keine Änderungen gespeichert werden.", "DEMO_MODE")
        }
        return request("/webuntis/outbox/retry", method = "POST", bodyJson = "{}")
    }

    override suspend fun retryWebUntisOutboxItem(id: String): WebUntisOutboxRetryOneResponse {
        if (isDemoMode.value) {
            throw ApiException.ServerError(403, "Im Demo-Modus können keine Änderungen gespeichert werden.", "DEMO_MODE")
        }
        return request("/webuntis/outbox/$id/retry", method = "POST", bodyJson = "{}")
    }

    override suspend fun clearFailedWebUntisOutbox(): WebUntisOutboxDeleteResponse {
        if (isDemoMode.value) {
            throw ApiException.ServerError(403, "Im Demo-Modus können keine Änderungen gespeichert werden.", "DEMO_MODE")
        }
        return request("/webuntis/outbox/failed", method = "DELETE")
    }

    override suspend fun discardWebUntisOutboxItem(id: String): WebUntisOutboxDeleteResponse {
        if (isDemoMode.value) {
            throw ApiException.ServerError(403, "Im Demo-Modus können keine Änderungen gespeichert werden.", "DEMO_MODE")
        }
        return request("/webuntis/outbox/$id", method = "DELETE")
    }

    // MARK: - Notification Preferences

    override suspend fun getNotificationPreferences(): NotificationPreferencesResponse {
        if (isDemoMode.value) {
            return NotificationPreferencesResponse(email = "", classes = emptyList())
        }
        return request("/notifications/preferences")
    }

    override suspend fun saveNotificationPreferences(
        email: String,
        subscriptions: List<NotificationClassSubscription>,
    ): SimpleSuccessResponse {
        if (isDemoMode.value) {
            throw ApiException.ServerError(403, "Im Demo-Modus können keine Änderungen gespeichert werden.", "DEMO_MODE")
        }
        val active = subscriptions.filter { it.hasAnyFlag }
        val body = jsonBody {
            put("email", email.trim())
            putJsonArray("subscriptions") {
                for (sub in active) {
                    addJsonObject {
                        put("classId", sub.classId)
                        put("green", sub.green)
                        put("yellow", sub.yellow)
                        put("red", sub.red)
                        put("timeout", sub.timeout)
                        put("cooldown", sub.cooldown)
                        put("weeklyDigest", sub.weeklyDigest)
                    }
                }
            }
        }
        return request("/notifications/preferences", method = "PUT", bodyJson = body)
    }

    // MARK: - Behavior Tags & Cards (Grün, Gelb, Rot)

    override suspend fun getBehaviorTags(targetType: String?): List<BehaviorTag> {
        if (isDemoMode.value) return demoService.getBehaviorTags(targetType)
        val suffix = targetType?.takeIf { it.isNotBlank() }?.let { "?targetType=$it" } ?: ""
        return request<BehaviorTagsResponse>("/behavior-tags$suffix").tags
    }

    override suspend fun getClassCards(classId: Int): List<ClassCardItem> {
        if (isDemoMode.value) return demoService.getClassCards(classId)
        return request("/cards/class/$classId")
    }

    suspend fun issueCard(
        pupilId: Int,
        classId: Int,
        cardType: String,
        note: String?,
        tagId: String? = null,
        retroactiveDate: String? = null,
        retroactivePeriod: Int? = null,
        pupilName: String? = null,
        className: String? = null,
    ) {
        if (isDemoMode.value) {
            demoService.issueCard(pupilId, classId, cardType, note?.trim(), tagId)
            return
        }
        try {
            sendIssueCardRequest(
                pupilId, classId, cardType, note, tagId,
                retroactiveDate, retroactivePeriod,
            )
        } catch (e: ApiException.NetworkError) {
            val cardLabel = when (cardType) {
                "red" -> "Rote Karte"
                "yellow" -> "Gelbe Karte"
                else -> "Grüne Karte"
            }
            outbox.enqueue(
                kind = if (cardType == "red") OutboxMutationKind.RedCard else OutboxMutationKind.Card,
                label = pupilName?.let { "$cardLabel für $it" } ?: "$cardLabel für Schüler #$pupilId",
                path = "/cards",
                classId = classId,
                pupilName = pupilName,
                className = className,
                detail = note?.trim()?.takeIf { it.isNotEmpty() },
                payload = OutboxPayload.IssueCard(
                    pupilId = pupilId,
                    classId = classId,
                    cardType = cardType,
                    note = note?.trim()?.takeIf { it.isNotEmpty() },
                    tagId = tagId?.takeIf { it.isNotBlank() },
                    retroactiveDate = retroactiveDate,
                    retroactivePeriod = retroactivePeriod,
                ),
            )
        }
    }

    private suspend fun sendIssueCardRequest(
        pupilId: Int,
        classId: Int,
        cardType: String,
        note: String?,
        tagId: String? = null,
        retroactiveDate: String? = null,
        retroactivePeriod: Int? = null,
        idempotencyKey: String? = null,
    ) {
        val body = jsonBody {
            put("pupilId", pupilId)
            put("classId", classId)
            put("cardType", cardType)
            note?.trim()?.takeIf { it.isNotEmpty() }?.let { put("note", it) }
            tagId?.trim()?.takeIf { it.isNotEmpty() }?.let { put("tagId", it) }
            if (retroactiveDate != null && retroactivePeriod != null) {
                put("retroactive", true)
                put("retroactiveDate", retroactiveDate)
                put("retroactivePeriod", retroactivePeriod)
            }
        }
        performNoContent("/cards", method = "POST", bodyJson = body, idempotencyKey = idempotencyKey)
    }

    suspend fun issueBulkCards(
        items: List<BulkCardTarget>,
        cardType: String,
        note: String? = null,
        tagId: String? = null,
        retroactiveDate: String? = null,
        retroactivePeriod: Int? = null,
        className: String? = null,
    ): BulkCardsResponse {
        if (cardType != "green" && cardType != "yellow") {
            throw ApiException.ServerError(
                400,
                "Für Sammelvergaben sind nur Grüne oder Gelbe Karten zulässig.",
                "INVALID_BULK_CARD_TYPE",
            )
        }
        if (isDemoMode.value) {
            return demoService.issueBulkCards(items, cardType, note, tagId)
        }
        try {
            return sendIssueBulkCardsRequest(
                items, cardType, note, tagId,
                retroactiveDate, retroactivePeriod,
            )
        } catch (e: ApiException.NetworkError) {
            outbox.enqueue(
                kind = OutboxMutationKind.BulkCard,
                label = "Sammelvergabe (${items.size} Schüler*innen)",
                path = "/cards/bulk",
                classId = items.firstOrNull()?.classId,
                className = className,
                detail = note?.trim()?.takeIf { it.isNotEmpty() },
                payload = OutboxPayload.IssueBulkCards(
                    items = items,
                    cardType = cardType,
                    note = note?.trim()?.takeIf { it.isNotEmpty() },
                    tagId = tagId?.trim()?.takeIf { it.isNotEmpty() },
                    retroactiveDate = retroactiveDate,
                    retroactivePeriod = retroactivePeriod,
                ),
            )
            return BulkCardsResponse(cards = emptyList(), alertTriggered = false, alertPupilIds = emptyList())
        }
    }

    private suspend fun sendIssueBulkCardsRequest(
        items: List<BulkCardTarget>,
        cardType: String,
        note: String?,
        tagId: String? = null,
        retroactiveDate: String? = null,
        retroactivePeriod: Int? = null,
        idempotencyKey: String? = null,
    ): BulkCardsResponse {
        val body = jsonBody {
            putJsonArray("items") {
                items.forEach { target ->
                    addJsonObject {
                        put("pupilId", target.pupilId)
                        put("classId", target.classId)
                    }
                }
            }
            put("cardType", cardType)
            note?.trim()?.takeIf { it.isNotEmpty() }?.let { put("note", it) }
            tagId?.trim()?.takeIf { it.isNotEmpty() }?.let { put("tagId", it) }
            if (retroactiveDate != null && retroactivePeriod != null) {
                put("retroactive", true)
                put("retroactiveDate", retroactiveDate)
                put("retroactivePeriod", retroactivePeriod)
            }
        }
        return request("/cards/bulk", method = "POST", bodyJson = body, idempotencyKey = idempotencyKey)
    }

    suspend fun revokeBulkCards(
        cardIds: List<String>,
        className: String? = null,
    ) {
        if (isDemoMode.value) {
            demoService.revokeBulkCards(cardIds)
            return
        }
        try {
            sendRevokeBulkCardsRequest(cardIds)
        } catch (e: ApiException.NetworkError) {
            outbox.enqueue(
                kind = OutboxMutationKind.BulkCardRevoke,
                label = "Sammelvergabe widerrufen (${cardIds.size} Karten)",
                path = "/cards/bulk-revoke",
                className = className,
                detail = "${cardIds.size} Karten zurückziehen",
                payload = OutboxPayload.RevokeBulkCards(cardIds = cardIds),
            )
        }
    }

    private suspend fun sendRevokeBulkCardsRequest(
        cardIds: List<String>,
        idempotencyKey: String? = null,
    ) {
        val body = jsonBody {
            putJsonArray("cardIds") {
                cardIds.forEach { add(it) }
            }
        }
        performNoContent("/cards/bulk-revoke", method = "POST", bodyJson = body, idempotencyKey = idempotencyKey)
    }

    suspend fun updateCardNote(
        cardId: String,
        note: String?,
        tagId: String? = null,
        includeTagId: Boolean = false,
        pupilName: String? = null,
        className: String? = null,
    ) {
        if (isDemoMode.value) {
            demoService.updateCardNote(cardId, note, tagId, includeTagId)
            return
        }
        try {
            sendUpdateCardNoteRequest(cardId, note, tagId, includeTagId)
        } catch (e: ApiException.NetworkError) {
            outbox.enqueue(
                kind = OutboxMutationKind.CardNoteEdit,
                label = "Kartennotiz aktualisieren",
                path = "/cards/$cardId/note",
                pupilName = pupilName,
                className = className,
                detail = note?.trim()?.takeIf { it.isNotEmpty() },
                payload = OutboxPayload.UpdateCardNote(
                    cardId = cardId,
                    note = note?.trim()?.takeIf { it.isNotEmpty() },
                    tagId = tagId?.takeIf { it.isNotBlank() },
                    includeTagId = includeTagId,
                ),
            )
        }
    }

    private suspend fun sendUpdateCardNoteRequest(
        cardId: String,
        note: String?,
        tagId: String?,
        includeTagId: Boolean,
        idempotencyKey: String? = null,
    ) {
        val cleanNote = note?.trim()?.takeIf { it.isNotEmpty() }
        val body = jsonBody {
            if (cleanNote != null) put("note", cleanNote) else put("note", JsonNull)
            if (includeTagId) {
                val cleanTag = tagId?.takeIf { it.isNotBlank() }
                if (cleanTag != null) put("tagId", cleanTag) else put("tagId", JsonNull)
            }
        }
        performNoContent("/cards/$cardId/note", method = "PUT", bodyJson = body, idempotencyKey = idempotencyKey)
    }

    suspend fun revokeCard(
        cardId: String,
        pupilName: String? = null,
        className: String? = null,
        detail: String? = null,
    ) {
        if (isDemoMode.value) {
            demoService.revokeCard(cardId)
            return
        }
        try {
            sendRevokeCardRequest(cardId)
        } catch (e: ApiException.NetworkError) {
            outbox.enqueue(
                kind = OutboxMutationKind.CardRevoke,
                label = "Karte zurückziehen",
                path = "/cards/$cardId/revoke",
                pupilName = pupilName,
                className = className,
                detail = detail ?: "Karte widerrufen",
                payload = OutboxPayload.RevokeCard(cardId = cardId),
            )
        }
    }

    private suspend fun sendRevokeCardRequest(
        cardId: String,
        idempotencyKey: String? = null,
    ) {
        performNoContent("/cards/$cardId/revoke", method = "POST", idempotencyKey = idempotencyKey)
    }

    // MARK: - Time-Out & Cool-Down (Lernwerkstatt)

    override suspend fun getClassTimeouts(classId: Int): List<TimeoutIncident> {
        if (isDemoMode.value) return demoService.getClassTimeouts(classId)
        return request("/timeouts/class/$classId")
    }

    override suspend fun getActiveTimeouts(): List<TimeoutIncident> {
        if (isDemoMode.value) return demoService.getActiveTimeouts()
        return request("/timeouts/active")
    }

    override suspend fun getTimeoutHistory(): List<TimeoutIncident> {
        if (isDemoMode.value) return demoService.getTimeoutHistory()
        return request("/timeouts/history")
    }

    override suspend fun getTimeoutHistory(
        q: String?,
        from: String?,
        to: String?,
        limit: Int,
        offset: Int,
        includeMeta: Boolean,
    ): TimeoutHistoryPage {
        if (isDemoMode.value) {
            return demoService.getTimeoutHistoryPage(
                q = q,
                from = from,
                to = to,
                limit = limit,
                offset = offset,
            )
        }
        val params = buildList {
            q?.trim()?.takeIf { it.isNotEmpty() }?.let {
                add("q=${java.net.URLEncoder.encode(it, "UTF-8")}")
            }
            from?.trim()?.takeIf { it.isNotEmpty() }?.let { add("from=$it") }
            to?.trim()?.takeIf { it.isNotEmpty() }?.let { add("to=$it") }
            add("limit=$limit")
            add("offset=$offset")
            if (includeMeta) add("includeMeta=true")
        }.joinToString("&")
        return if (includeMeta) {
            request("/timeouts/history?$params")
        } else {
            val rows: List<TimeoutIncident> = request("/timeouts/history?$params")
            TimeoutHistoryPage(
                items = rows,
                total = offset + rows.size,
                limit = limit,
                offset = offset,
                hasMore = false,
            )
        }
    }

    suspend fun sendToTimeout(
        pupilId: Int,
        classId: Int,
        taskAssignment: String,
        tagId: String? = null,
        retroactiveDate: String? = null,
        retroactivePeriod: Int? = null,
        pupilName: String? = null,
        className: String? = null,
    ) {
        if (isDemoMode.value) {
            demoService.sendToTimeout(pupilId, classId, "timeout", taskAssignment, tagId)
            return
        }
        try {
            sendToTimeoutRequest(
                pupilId, classId, taskAssignment, tagId,
                retroactiveDate, retroactivePeriod,
            )
        } catch (e: ApiException.NetworkError) {
            val trimmedTask = taskAssignment.trim()
            outbox.enqueue(
                kind = OutboxMutationKind.Timeout,
                label = pupilName?.let { "Time-Out für $it" } ?: "Time-Out für Schüler #$pupilId",
                path = "/timeouts",
                classId = classId,
                pupilName = pupilName,
                className = className,
                detail = trimmedTask.takeIf { it.isNotEmpty() }?.let { "Aufgabe: $it" },
                payload = OutboxPayload.SendToTimeout(
                    pupilId = pupilId,
                    classId = classId,
                    taskAssignment = trimmedTask,
                    tagId = tagId?.trim()?.takeIf { it.isNotEmpty() },
                    retroactiveDate = retroactiveDate,
                    retroactivePeriod = retroactivePeriod,
                ),
            )
        }
    }

    private suspend fun sendToTimeoutRequest(
        pupilId: Int,
        classId: Int,
        taskAssignment: String,
        tagId: String? = null,
        retroactiveDate: String? = null,
        retroactivePeriod: Int? = null,
        idempotencyKey: String? = null,
    ) {
        val body = jsonBody {
            put("pupilId", pupilId)
            put("classId", classId)
            put("kind", "timeout")
            taskAssignment.trim().takeIf { it.isNotEmpty() }?.let { put("taskAssignment", it) }
            tagId?.trim()?.takeIf { it.isNotEmpty() }?.let { put("tagId", it) }
            if (retroactiveDate != null && retroactivePeriod != null) {
                put("retroactive", true)
                put("retroactiveDate", retroactiveDate)
                put("retroactivePeriod", retroactivePeriod)
            }
        }
        performNoContent("/timeouts", method = "POST", bodyJson = body, idempotencyKey = idempotencyKey)
    }

    suspend fun sendToCooldown(
        pupilId: Int,
        classId: Int,
        note: String?,
        tagId: String? = null,
        pupilName: String? = null,
        className: String? = null,
    ) {
        if (isDemoMode.value) {
            demoService.sendToTimeout(
                pupilId, classId, "cooldown",
                note?.trim() ?: "",
                tagId,
            )
            return
        }
        try {
            sendToCooldownRequest(pupilId, classId, note, tagId)
        } catch (e: ApiException.NetworkError) {
            val trimmedNote = note?.trim()?.takeIf { it.isNotEmpty() }
            outbox.enqueue(
                kind = OutboxMutationKind.Cooldown,
                label = pupilName?.let { "Cool-Down für $it" } ?: "Cool-Down für Schüler #$pupilId",
                path = "/timeouts",
                classId = classId,
                pupilName = pupilName,
                className = className,
                detail = trimmedNote,
                payload = OutboxPayload.SendToCooldown(
                    pupilId = pupilId,
                    classId = classId,
                    note = trimmedNote,
                    tagId = tagId?.trim()?.takeIf { it.isNotEmpty() },
                ),
            )
        }
    }

    private suspend fun sendToCooldownRequest(
        pupilId: Int,
        classId: Int,
        note: String?,
        tagId: String? = null,
        idempotencyKey: String? = null,
    ) {
        val body = jsonBody {
            put("pupilId", pupilId)
            put("classId", classId)
            put("kind", "cooldown")
            note?.trim()?.takeIf { it.isNotEmpty() }?.let { put("taskAssignment", it) }
            tagId?.trim()?.takeIf { it.isNotEmpty() }?.let { put("tagId", it) }
        }
        performNoContent("/timeouts", method = "POST", bodyJson = body, idempotencyKey = idempotencyKey)
    }

    suspend fun resolveTimeout(
        id: String,
        resolutionNote: String?,
        pupilName: String? = null,
        className: String? = null,
    ) {
        if (isDemoMode.value) {
            demoService.resolveTimeout(id, resolutionNote?.trim())
            return
        }
        try {
            sendResolveTimeoutRequest(id, resolutionNote)
        } catch (e: ApiException.NetworkError) {
            val trimmedNote = resolutionNote?.trim()?.takeIf { it.isNotEmpty() }
            outbox.enqueue(
                kind = OutboxMutationKind.TimeoutResolve,
                label = "Time-Out beenden",
                path = "/timeouts/$id/resolve",
                pupilName = pupilName,
                className = className,
                detail = trimmedNote,
                payload = OutboxPayload.ResolveTimeout(id = id, resolutionNote = trimmedNote),
            )
        }
    }

    private suspend fun sendResolveTimeoutRequest(
        id: String,
        resolutionNote: String?,
        idempotencyKey: String? = null,
    ) {
        val body = jsonBody {
            resolutionNote?.trim()?.takeIf { it.isNotEmpty() }?.let { put("resolutionNote", it) }
        }
        performNoContent("/timeouts/$id/resolve", method = "POST", bodyJson = body, idempotencyKey = idempotencyKey)
    }

    suspend fun deleteTimeout(
        id: String,
        pupilName: String? = null,
        className: String? = null,
    ) {
        if (isDemoMode.value) {
            demoService.deleteTimeout(id)
            return
        }
        try {
            sendDeleteTimeoutRequest(id)
        } catch (e: ApiException.NetworkError) {
            outbox.enqueue(
                kind = OutboxMutationKind.TimeoutDelete,
                label = "Time-Out löschen",
                path = "/timeouts/$id",
                pupilName = pupilName,
                className = className,
                payload = OutboxPayload.DeleteTimeout(id = id),
            )
        }
    }

    private suspend fun sendDeleteTimeoutRequest(
        id: String,
        idempotencyKey: String? = null,
    ) {
        performNoContent("/timeouts/$id", method = "DELETE", idempotencyKey = idempotencyKey)
    }

    suspend fun checkInTimeout(
        id: String,
        pupilName: String? = null,
        className: String? = null,
    ) {
        if (isDemoMode.value) {
            demoService.checkInTimeout(id)
            return
        }
        try {
            sendCheckInTimeoutRequest(id)
        } catch (e: ApiException.NetworkError) {
            outbox.enqueue(
                kind = OutboxMutationKind.TimeoutCheckIn,
                label = "Ankunft bestätigen",
                path = "/timeouts/$id/check-in",
                pupilName = pupilName,
                className = className,
                detail = "In Lernwerkstatt angekommen",
                payload = OutboxPayload.CheckInTimeout(id = id),
            )
        }
    }

    private suspend fun sendCheckInTimeoutRequest(
        id: String,
        idempotencyKey: String? = null,
    ) {
        performNoContent("/timeouts/$id/check-in", method = "POST", bodyJson = "{}", idempotencyKey = idempotencyKey)
    }

    suspend fun markTimeoutNoShow(
        id: String,
        resolutionNote: String? = null,
        pupilName: String? = null,
        className: String? = null,
    ) {
        if (isDemoMode.value) {
            demoService.markTimeoutNoShow(id, resolutionNote?.trim())
            return
        }
        try {
            sendMarkTimeoutNoShowRequest(id, resolutionNote)
        } catch (e: ApiException.NetworkError) {
            val trimmedNote = resolutionNote?.trim()?.takeIf { it.isNotEmpty() }
            outbox.enqueue(
                kind = OutboxMutationKind.TimeoutNoShow,
                label = "Nicht erschienen",
                path = "/timeouts/$id/no-show",
                pupilName = pupilName,
                className = className,
                detail = trimmedNote ?: "Nicht in der Lernwerkstatt erschienen",
                payload = OutboxPayload.MarkTimeoutNoShow(id = id, resolutionNote = trimmedNote),
            )
        }
    }

    private suspend fun sendMarkTimeoutNoShowRequest(
        id: String,
        resolutionNote: String? = null,
        idempotencyKey: String? = null,
    ) {
        val body = jsonBody {
            resolutionNote?.trim()?.takeIf { it.isNotEmpty() }?.let { put("resolutionNote", it) }
        }
        performNoContent("/timeouts/$id/no-show", method = "POST", bodyJson = body, idempotencyKey = idempotencyKey)
    }

    // MARK: - Timeout Escalations (Schulleitung)

    override suspend fun getTimeoutEscalations(): TimeoutEscalationsResponse {
        if (isDemoMode.value) return demoService.getTimeoutEscalations()
        return request("/timeouts/escalations")
    }

    override suspend fun updateTimeoutEscalation(
        request: UpdateTimeoutEscalationRequest,
    ): EscalationMutationResponse {
        if (isDemoMode.value) return demoService.updateTimeoutEscalation(request)
        val body = jsonBody {
            put("pupilId", request.pupilId)
            put("milestoneCount", request.milestoneCount)
            request.status?.let { put("status", it.wireValue) }
            if (request.includeContactChannel) {
                val channel = request.contactChannel
                if (channel != null) put("contactChannel", channel.wireValue) else put("contactChannel", JsonNull)
            }
            if (request.includeParentContactedAt) {
                val contacted = request.parentContactedAt?.trim()?.takeIf { it.isNotEmpty() }
                if (contacted != null) put("parentContactedAt", contacted) else put("parentContactedAt", JsonNull)
            }
            request.logContactAttempt?.let { put("logContactAttempt", it) }
            request.contactAttempts?.let { put("contactAttempts", it.coerceIn(0, 100)) }
            if (request.includeScheduledFor) {
                val scheduled = request.scheduledFor?.trim()?.takeIf { it.isNotEmpty() }
                if (scheduled != null) put("scheduledFor", scheduled) else put("scheduledFor", JsonNull)
            }
            if (request.includeNotes) {
                val cleanNotes = request.notes?.trim()?.take(EscalationLimits.MAX_NOTES_LENGTH)?.takeIf { it.isNotEmpty() }
                if (cleanNotes != null) put("notes", cleanNotes) else put("notes", JsonNull)
            }
            if (request.includeReopenReason) {
                val cleanReason = request.reopenReason?.trim()?.take(EscalationLimits.MAX_REOPEN_REASON_LENGTH)?.takeIf { it.isNotEmpty() }
                if (cleanReason != null) put("reopenReason", cleanReason) else put("reopenReason", JsonNull)
            }
        }
        return request("/timeouts/escalations", method = "PATCH", bodyJson = body)
    }

    override suspend fun acknowledgeTimeoutEscalation(
        request: AcknowledgeTimeoutEscalationRequest,
    ): EscalationMutationResponse {
        if (isDemoMode.value) return demoService.acknowledgeTimeoutEscalation(request)
        val body = jsonBody {
            put("pupilId", request.pupilId)
            put("milestoneCount", request.milestoneCount)
            request.notes?.trim()?.take(EscalationLimits.MAX_NOTES_LENGTH)?.takeIf { it.isNotEmpty() }?.let {
                put("notes", it)
            }
            request.contactChannel?.let { put("contactChannel", it.wireValue) }
            request.scheduledFor?.trim()?.takeIf { it.isNotEmpty() }?.let { put("scheduledFor", it) }
            request.parentContactedAt?.trim()?.takeIf { it.isNotEmpty() }?.let { put("parentContactedAt", it) }
        }
        return request("/timeouts/escalations/acknowledge", method = "POST", bodyJson = body)
    }

    // MARK: - Schulstatistik

    override suspend fun getStatistics(classId: String): StatisticsResponse =
        getStatistics(classId, null, null)

    override suspend fun getStatistics(
        classId: String,
        startDate: String?,
        endDate: String?,
    ): StatisticsResponse {
        if (isDemoMode.value) return demoService.getStatistics(classId, startDate, endDate)
        val params = buildList {
            add("classId=$classId")
            add("includeEvaluations=false")
            startDate?.takeIf { it.isNotBlank() }?.let { add("startDate=$it") }
            endDate?.takeIf { it.isNotBlank() }?.let { add("endDate=$it") }
        }.joinToString("&")
        return request("/statistics/overview?$params")
    }

    // MARK: - School-wide Behaviour ("Alle Klassen")

    suspend fun getBehaviorOverview(): BehaviorOverview {
        if (isDemoMode.value) return demoService.getBehaviorOverview()
        return request("/behavior/overview")
    }

    suspend fun getPupilBehaviorProfile(pupilId: Int): PupilBehaviorProfile {
        if (isDemoMode.value) return demoService.getPupilBehaviorProfile(pupilId)
        return request("/pupils/$pupilId/behavior-profile")
    }

    private suspend fun sendSaveProposedRankRequest(
        pupilId: Int,
        classId: Int,
        subjectCode: String,
        rank: String,
        idempotencyKey: String? = null,
    ) {
        performNoContent(
            "/evaluations/status",
            bodyJson = jsonBody {
                put("pupilId", pupilId)
                put("classId", classId)
                put("subjectCode", subjectCode)
                put("proposedStatus", rank)
            },
            idempotencyKey = idempotencyKey,
        )
    }

    private suspend fun sendSubmitEvaluationRequest(
        pupilId: Int,
        classId: Int,
        subjectCode: String,
        rank: String,
        idempotencyKey: String? = null,
    ) {
        performNoContent(
            "/evaluations/submit",
            bodyJson = jsonBody {
                put("pupilId", pupilId)
                put("classId", classId)
                put("subjectCode", subjectCode)
                put("proposedStatus", rank)
            },
            idempotencyKey = idempotencyKey,
        )
    }

    private suspend fun sendReopenEvaluationRequest(
        pupilId: Int,
        classId: Int,
        subjectCode: String,
        idempotencyKey: String? = null,
    ) {
        performNoContent(
            "/evaluations/reopen",
            bodyJson = jsonBody {
                put("pupilId", pupilId)
                put("classId", classId)
                put("subjectCode", subjectCode)
            },
            idempotencyKey = idempotencyKey,
        )
    }

    private suspend fun replayOutboxEntry(entry: OutboxEntry) {
        when (val payload = entry.payload) {
            is OutboxPayload.IssueCard -> sendIssueCardRequest(
                payload.pupilId, payload.classId, payload.cardType, payload.note, payload.tagId,
                payload.retroactiveDate, payload.retroactivePeriod,
                idempotencyKey = entry.id,
            )
            is OutboxPayload.IssueBulkCards -> sendIssueBulkCardsRequest(
                payload.items, payload.cardType, payload.note, payload.tagId,
                payload.retroactiveDate, payload.retroactivePeriod,
                idempotencyKey = entry.id,
            )
            is OutboxPayload.UpdateCardNote -> sendUpdateCardNoteRequest(
                payload.cardId, payload.note, payload.tagId, payload.includeTagId,
                idempotencyKey = entry.id,
            )
            is OutboxPayload.RevokeCard -> sendRevokeCardRequest(
                payload.cardId,
                idempotencyKey = entry.id,
            )
            is OutboxPayload.RevokeBulkCards -> sendRevokeBulkCardsRequest(
                payload.cardIds,
                idempotencyKey = entry.id,
            )
            is OutboxPayload.SendToTimeout -> sendToTimeoutRequest(
                payload.pupilId, payload.classId, payload.taskAssignment, payload.tagId,
                payload.retroactiveDate, payload.retroactivePeriod,
                idempotencyKey = entry.id,
            )
            is OutboxPayload.SendToCooldown -> sendToCooldownRequest(
                payload.pupilId, payload.classId, payload.note, payload.tagId,
                idempotencyKey = entry.id,
            )
            is OutboxPayload.ResolveTimeout -> sendResolveTimeoutRequest(
                payload.id, payload.resolutionNote,
                idempotencyKey = entry.id,
            )
            is OutboxPayload.DeleteTimeout -> sendDeleteTimeoutRequest(
                payload.id,
                idempotencyKey = entry.id,
            )
            is OutboxPayload.CheckInTimeout -> sendCheckInTimeoutRequest(
                payload.id,
                idempotencyKey = entry.id,
            )
            is OutboxPayload.MarkTimeoutNoShow -> sendMarkTimeoutNoShowRequest(
                payload.id, payload.resolutionNote,
                idempotencyKey = entry.id,
            )
            is OutboxPayload.SaveProposedRank -> sendSaveProposedRankRequest(
                payload.pupilId, payload.classId, payload.subjectCode, payload.rank,
                idempotencyKey = entry.id,
            )
            is OutboxPayload.SubmitEvaluation -> sendSubmitEvaluationRequest(
                payload.pupilId, payload.classId, payload.subjectCode, payload.rank,
                idempotencyKey = entry.id,
            )
            is OutboxPayload.ReopenEvaluation -> sendReopenEvaluationRequest(
                payload.pupilId, payload.classId, payload.subjectCode,
                idempotencyKey = entry.id,
            )
        }
    }
    // MARK: - Health (server pre-check from the login form)

    suspend fun checkHealth(): Boolean {
        val base = ServerAddress.normalizeServerURL(baseURL) ?: throw ApiException.InvalidURL
        val request = Request.Builder()
            .url("$base/health")
            .cacheControl(CacheControl.FORCE_NETWORK)
            .header("Accept", "application/json")
            .build()
        val response = try {
            withContext(Dispatchers.IO) { client.newCall(request).execute() }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            throw mapNetworkError(e)
        }
        return response.code in 200..299
    }
}



