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
    class NetworkError(message: String, val isOfflineOrTransient: Boolean = true) : ApiException(message)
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
    suspend fun getClassCards(classId: Int): List<ClassCardItem>
    suspend fun getClassTimeouts(classId: Int): List<TimeoutIncident>
    suspend fun getActiveTimeouts(): List<TimeoutIncident>
    suspend fun getTimeoutHistory(): List<TimeoutIncident>
    suspend fun getStatistics(classId: String = "all"): StatisticsResponse
    suspend fun getStatistics(classId: String, startDate: String?, endDate: String?): StatisticsResponse =
        getStatistics(classId)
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
class ApiClient(private val appContext: Context) : SmileApi {

    companion object {
        const val PREFS_NAME = "smile_prefs"
        const val KEY_SERVER_URL = "smile_server_base_url"
        const val KEY_LAST_USERNAME = "smile_last_username"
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
            outbox.clear()
            outbox.configureScope(null, null)
            currentUser.value = null
            isAuthenticated.value = false
            isDemoMode.value = false
            clearCookies()
        }
    }

    fun clearCookies() = cookieJar.clearAll()

    // MARK: - Request plumbing

    private fun makeURL(path: String): String {
        val base = ServerAddress.normalizeServerURL(baseURL) ?: throw ApiException.InvalidURL
        return "$base/api$path"
    }

    private suspend fun perform(path: String, method: String = "GET", bodyJson: String? = null): String {
        val request = Request.Builder()
            .url(makeURL(path))
            // The 30-second polling in the views must always see fresh server state.
            .cacheControl(CacheControl.FORCE_NETWORK)
            .header("Accept", "application/json")
            .apply {
                if (bodyJson != null) {
                    header("Content-Type", "application/json")
                    method(method, bodyJson.toRequestBody("application/json".toMediaType()))
                } else {
                    method(method, null)
                }
            }
            .build()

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
            outbox.clear()
            outbox.configureScope(null, null)
            currentUser.value = null
            isAuthenticated.value = false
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
                "TLS-Zertifikat des SMILE-Servers nicht vertrauenswürdig. Bitte Server-Adresse prüfen oder Admin kontaktieren.",
                isOfflineOrTransient = false,
            )
            is SocketTimeoutException, is UnknownHostException, is ConnectException ->
                ApiException.NetworkError(
                    "SMILE-Server nicht erreichbar. Bitte Schul-WLAN und Netzwerkverbindung prüfen.",
                    isOfflineOrTransient = true,
                )
            else -> {
                val msg = e.message ?: ""
                if (msg.contains("CLEARTEXT", ignoreCase = true) || e.javaClass.simpleName.contains("CleartextNotPermitted")) {
                    ApiException.NetworkError(
                        "Unverschlüsselte HTTP-Verbindung von Android blockiert. Bitte https:// verwenden.",
                        isOfflineOrTransient = false,
                    )
                } else {
                    ApiException.NetworkError(
                        "Netzwerkfehler: ${e.localizedMessage ?: msg}",
                        isOfflineOrTransient = true,
                    )
                }
            }
        }
    }

    private suspend inline fun <reified T> request(
        path: String,
        method: String = "GET",
        bodyJson: String? = null,
    ): T {
        val text = perform(path, method, bodyJson)
        return try {
            json.decodeFromString<T>(text)
        } catch (e: Exception) {
            throw ApiException.DecodingError(e.localizedMessage ?: "decode failed")
        }
    }

    private fun jsonBody(builder: kotlinx.serialization.json.JsonObjectBuilder.() -> Unit): String =
        buildJsonObject(builder).toString()

    private suspend fun performNoContent(path: String, method: String = "POST", bodyJson: String? = null) {
        perform(path, method, bodyJson)
    }

    private fun canQueueClassroomWrite(path: String): Boolean {
        val user = currentUser.value ?: return false
        if (isDemoMode.value || user.viewAs == true) return false
        return !OfflineOutboxStore.isDisallowedPath(path)
    }

    private suspend fun executeOrQueueWrite(
        kind: OutboxMutationKind,
        label: String,
        path: String,
        payload: OutboxPayload,
        classId: Int? = null,
        send: suspend () -> Unit,
    ): WriteOutcome {
        val canQueue = canQueueClassroomWrite(path)
        if (canQueue && !outbox.snapshot.value.isOnline) {
            outbox.enqueue(kind = kind, label = label, path = path, payload = payload, classId = classId)
            return WriteOutcome.Queued
        }
        return try {
            send()
            WriteOutcome.Sent
        } catch (e: ApiException.NetworkError) {
            if (canQueue && e.isOfflineOrTransient) {
                outbox.enqueue(kind = kind, label = label, path = path, payload = payload, classId = classId)
                WriteOutcome.Queued
            } else {
                throw e
            }
        }
    }

    // MARK: - Auth

    suspend fun login(username: String, password: String): User {
        if (DemoReviewService.matchesCredentials(username, password)) {
            demoService.reset()
            outbox.configureScope(null, null)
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
        if (res.user.viewAs == true) {
            outbox.configureScope(null, null)
        } else {
            outbox.configureScope(res.user.username, baseURL)
        }
        return res.user
    }

    suspend fun checkSession() {
        if (migratedInsecureServerURL.value != null) {
            return
        }
        if (isDemoMode.value) {
            outbox.configureScope(null, null)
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
            if (user.viewAs == true) {
                outbox.configureScope(null, null)
            } else {
                outbox.configureScope(user.username, baseURL)
            }
        } catch (error: ApiException) {
            // Only an explicit 401 ends the session. A network or decoding failure
            // (server unreachable, captive portal, …) must NOT sign the teacher out:
            // the session cookie may still be perfectly valid.
            if (error is ApiException.Unauthorized) {
                outbox.clear()
                outbox.configureScope(null, null)
                currentUser.value = null
                isAuthenticated.value = false
            }
        } catch (_: Exception) {
            // Unknown error: keep the current state for the same reason.
        }
    }

    suspend fun logout() {
        outbox.clear()
        outbox.configureScope(null, null)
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
        currentUser.value = null
        isAuthenticated.value = false
    }

    suspend fun changePassword(currentPassword: String, newPassword: String): User {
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

    // MARK: - Behavior Tags & Cards (Grün, Gelb, Rot)

    suspend fun getBehaviorTags(targetType: String? = null): List<BehaviorTag> {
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
        pupilName: String? = null,
        retroactiveDate: String? = null,
        retroactivePeriod: Int? = null,
    ): WriteOutcome {
        if (isDemoMode.value) {
            demoService.issueCard(pupilId, classId, cardType, note?.trim(), tagId)
            return WriteOutcome.Sent
        }
        val trimmedNote = note?.trim()?.takeIf { it.isNotEmpty() }
        val cleanTagId = tagId?.trim()?.takeIf { it.isNotEmpty() }
        val cardTitle = when (cardType) {
            "green" -> "Grüne Karte"
            "yellow" -> "Gelbe Karte"
            "red" -> "Rote Karte"
            else -> "Karte"
        }
        val label = if (!pupilName.isNullOrBlank()) "$cardTitle für $pupilName" else "$cardTitle (Schüler #$pupilId)"
        return executeOrQueueWrite(
            kind = OutboxMutationKind.Card,
            label = label,
            path = "/cards",
            classId = classId,
            payload = OutboxPayload.IssueCard(
                pupilId = pupilId,
                classId = classId,
                cardType = cardType,
                note = trimmedNote,
                tagId = cleanTagId,
                retroactiveDate = retroactiveDate,
                retroactivePeriod = retroactivePeriod,
            ),
        ) {
            sendIssueCardRequest(
                pupilId, classId, cardType, trimmedNote, cleanTagId,
                retroactiveDate, retroactivePeriod,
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
        performNoContent("/cards", method = "POST", bodyJson = body)
    }

    suspend fun issueBulkCards(
        items: List<BulkCardTarget>,
        cardType: String,
        note: String? = null,
        tagId: String? = null,
        retroactiveDate: String? = null,
        retroactivePeriod: Int? = null,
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
        val canQueue = canQueueClassroomWrite("/cards/bulk")
        if (canQueue && !outbox.snapshot.value.isOnline) {
            outbox.enqueue(
                kind = OutboxMutationKind.Card,
                label = "Sammelvergabe (${items.size} Schüler*innen)",
                path = "/cards/bulk",
                classId = items.firstOrNull()?.classId,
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
        try {
            return sendIssueBulkCardsRequest(
                items, cardType, note, tagId,
                retroactiveDate, retroactivePeriod,
            )
        } catch (e: ApiException.NetworkError) {
            if (canQueue && e.isOfflineOrTransient) {
                outbox.enqueue(
                    kind = OutboxMutationKind.Card,
                    label = "Sammelvergabe (${items.size} Schüler*innen)",
                    path = "/cards/bulk",
                    classId = items.firstOrNull()?.classId,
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
            throw e
        }
    }

    private suspend fun sendIssueBulkCardsRequest(
        items: List<BulkCardTarget>,
        cardType: String,
        note: String?,
        tagId: String? = null,
        retroactiveDate: String? = null,
        retroactivePeriod: Int? = null,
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
        return request("/cards/bulk", method = "POST", bodyJson = body)
    }

    suspend fun revokeBulkCards(cardIds: List<String>) {
        if (isDemoMode.value) {
            demoService.revokeBulkCards(cardIds)
            return
        }
        val body = jsonBody {
            putJsonArray("cardIds") {
                cardIds.forEach { add(it) }
            }
        }
        performNoContent("/cards/bulk-revoke", method = "POST", bodyJson = body)
    }

    suspend fun updateCardNote(
        cardId: String,
        note: String?,
        tagId: String? = null,
        includeTagId: Boolean = false,
    ): WriteOutcome {
        if (isDemoMode.value) {
            demoService.updateCardNote(cardId, note, tagId, includeTagId)
            return WriteOutcome.Sent
        }
        return executeOrQueueWrite(
            kind = OutboxMutationKind.Note,
            label = "Kartennotiz aktualisieren",
            path = "/cards/$cardId/note",
            payload = OutboxPayload.UpdateCardNote(
                cardId = cardId,
                note = note?.trim()?.takeIf { it.isNotEmpty() },
                tagId = tagId?.takeIf { it.isNotBlank() },
                includeTagId = includeTagId,
            ),
        ) {
            sendUpdateCardNoteRequest(cardId, note, tagId, includeTagId)
        }
    }

    private suspend fun sendUpdateCardNoteRequest(
        cardId: String,
        note: String?,
        tagId: String?,
        includeTagId: Boolean,
    ) {
        val cleanNote = note?.trim()?.takeIf { it.isNotEmpty() }
        val body = jsonBody {
            if (cleanNote != null) put("note", cleanNote) else put("note", JsonNull)
            if (includeTagId) {
                val cleanTag = tagId?.takeIf { it.isNotBlank() }
                if (cleanTag != null) put("tagId", cleanTag) else put("tagId", JsonNull)
            }
        }
        performNoContent("/cards/$cardId/note", method = "PUT", bodyJson = body)
    }

    suspend fun revokeCard(
        cardId: String,
        pupilId: Int? = null,
        pupilName: String? = null,
    ): WriteOutcome {
        if (isDemoMode.value) {
            demoService.revokeCard(cardId)
            return WriteOutcome.Sent
        }
        val label = if (!pupilName.isNullOrBlank()) "Karte widerrufen ($pupilName)" else "Karte widerrufen"
        return executeOrQueueWrite(
            kind = OutboxMutationKind.RevokeCard,
            label = label,
            path = "/cards/$cardId/revoke",
            payload = OutboxPayload.RevokeCard(
                cardId = cardId,
                pupilId = pupilId,
                pupilName = pupilName,
            ),
        ) {
            sendRevokeCardRequest(cardId)
        }
    }

    private suspend fun sendRevokeCardRequest(cardId: String) {
        performNoContent("/cards/$cardId/revoke", method = "POST")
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

    suspend fun sendToTimeout(
        pupilId: Int,
        classId: Int,
        taskAssignment: String,
        tagId: String? = null,
        retroactiveDate: String? = null,
        retroactivePeriod: Int? = null,
        pupilName: String? = null,
    ): WriteOutcome {
        if (isDemoMode.value) {
            demoService.sendToTimeout(pupilId, classId, "timeout", taskAssignment, tagId)
            return WriteOutcome.Sent
        }
        val label = if (!pupilName.isNullOrBlank()) "Time-Out für $pupilName" else "Time-Out senden"
        return executeOrQueueWrite(
            kind = OutboxMutationKind.SendToTimeout,
            label = label,
            path = "/timeouts",
            classId = classId,
            payload = OutboxPayload.SendToTimeout(
                pupilId = pupilId,
                classId = classId,
                taskAssignment = taskAssignment,
                tagId = tagId?.trim()?.takeIf { it.isNotEmpty() },
                retroactiveDate = retroactiveDate,
                retroactivePeriod = retroactivePeriod,
            ),
        ) {
            sendTimeoutRequest(pupilId, classId, taskAssignment, tagId, retroactiveDate, retroactivePeriod)
        }
    }

    private suspend fun sendTimeoutRequest(
        pupilId: Int,
        classId: Int,
        taskAssignment: String,
        tagId: String? = null,
        retroactiveDate: String? = null,
        retroactivePeriod: Int? = null,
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
        performNoContent("/timeouts", method = "POST", bodyJson = body)
    }

    suspend fun sendToCooldown(
        pupilId: Int,
        classId: Int,
        note: String?,
        tagId: String? = null,
        pupilName: String? = null,
    ): WriteOutcome {
        if (isDemoMode.value) {
            demoService.sendToTimeout(
                pupilId, classId, "cooldown",
                note?.trim() ?: "",
                tagId,
            )
            return WriteOutcome.Sent
        }
        val trimmedNote = note?.trim()?.takeIf { it.isNotEmpty() }
        val cleanTagId = tagId?.trim()?.takeIf { it.isNotEmpty() }
        val label = if (!pupilName.isNullOrBlank()) "Cool-Down für $pupilName" else "Cool-Down senden"
        return executeOrQueueWrite(
            kind = OutboxMutationKind.SendToCooldown,
            label = label,
            path = "/timeouts",
            classId = classId,
            payload = OutboxPayload.SendToCooldown(
                pupilId = pupilId,
                classId = classId,
                note = trimmedNote,
                tagId = cleanTagId,
            ),
        ) {
            sendCooldownRequest(pupilId, classId, trimmedNote, cleanTagId)
        }
    }

    private suspend fun sendCooldownRequest(
        pupilId: Int,
        classId: Int,
        note: String?,
        tagId: String? = null,
    ) {
        val body = jsonBody {
            put("pupilId", pupilId)
            put("classId", classId)
            put("kind", "cooldown")
            note?.trim()?.takeIf { it.isNotEmpty() }?.let { put("taskAssignment", it) }
            tagId?.trim()?.takeIf { it.isNotEmpty() }?.let { put("tagId", it) }
        }
        performNoContent("/timeouts", method = "POST", bodyJson = body)
    }

    suspend fun resolveTimeout(
        id: String,
        resolutionNote: String?,
        pupilName: String? = null,
    ): WriteOutcome {
        if (isDemoMode.value) {
            demoService.resolveTimeout(id, resolutionNote?.trim())
            return WriteOutcome.Sent
        }
        val trimmedNote = resolutionNote?.trim()?.takeIf { it.isNotEmpty() }
        val label = if (!pupilName.isNullOrBlank()) "Lernwerkstatt abschließen ($pupilName)" else "Lernwerkstatt abschließen"
        return executeOrQueueWrite(
            kind = OutboxMutationKind.ResolveTimeout,
            label = label,
            path = "/timeouts/$id/resolve",
            payload = OutboxPayload.ResolveTimeout(
                timeoutId = id,
                resolutionNote = trimmedNote,
            ),
        ) {
            sendResolveTimeoutRequest(id, trimmedNote)
        }
    }

    private suspend fun sendResolveTimeoutRequest(id: String, resolutionNote: String?) {
        val body = jsonBody {
            resolutionNote?.trim()?.takeIf { it.isNotEmpty() }?.let { put("resolutionNote", it) }
        }
        performNoContent("/timeouts/$id/resolve", method = "POST", bodyJson = body)
    }

    suspend fun deleteTimeout(id: String) {
        if (isDemoMode.value) {
            demoService.deleteTimeout(id)
            return
        }
        performNoContent("/timeouts/$id", method = "DELETE")
    }

    suspend fun checkInTimeout(id: String) {
        if (isDemoMode.value) {
            demoService.checkInTimeout(id)
            return
        }
        performNoContent("/timeouts/$id/check-in", method = "POST", bodyJson = "{}")
    }

    suspend fun markTimeoutNoShow(id: String, resolutionNote: String? = null) {
        if (isDemoMode.value) {
            demoService.markTimeoutNoShow(id, resolutionNote?.trim())
            return
        }
        val body = jsonBody {
            resolutionNote?.trim()?.takeIf { it.isNotEmpty() }?.let { put("resolutionNote", it) }
        }
        performNoContent("/timeouts/$id/no-show", method = "POST", bodyJson = body)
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

    private suspend fun sendSaveProposedRankRequest(pupilId: Int, classId: Int, subjectCode: String, rank: String) {
        performNoContent(
            "/evaluations/status",
            bodyJson = jsonBody {
                put("pupilId", pupilId)
                put("classId", classId)
                put("subjectCode", subjectCode)
                put("proposedStatus", rank)
            },
        )
    }

    private suspend fun sendSubmitEvaluationRequest(pupilId: Int, classId: Int, subjectCode: String, rank: String) {
        performNoContent(
            "/evaluations/submit",
            bodyJson = jsonBody {
                put("pupilId", pupilId)
                put("classId", classId)
                put("subjectCode", subjectCode)
                put("proposedStatus", rank)
            },
        )
    }

    private suspend fun sendReopenEvaluationRequest(pupilId: Int, classId: Int, subjectCode: String) {
        performNoContent(
            "/evaluations/reopen",
            bodyJson = jsonBody {
                put("pupilId", pupilId)
                put("classId", classId)
                put("subjectCode", subjectCode)
            },
        )
    }

    private suspend fun replayOutboxEntry(entry: OutboxEntry) {
        when (val payload = entry.payload) {
            is OutboxPayload.IssueCard -> sendIssueCardRequest(
                payload.pupilId, payload.classId, payload.cardType, payload.note, payload.tagId,
                payload.retroactiveDate, payload.retroactivePeriod,
            )
            is OutboxPayload.IssueBulkCards -> sendIssueBulkCardsRequest(
                payload.items, payload.cardType, payload.note, payload.tagId,
                payload.retroactiveDate, payload.retroactivePeriod,
            )
            is OutboxPayload.UpdateCardNote -> sendUpdateCardNoteRequest(
                payload.cardId, payload.note, payload.tagId, payload.includeTagId,
            )
            is OutboxPayload.SaveProposedRank -> sendSaveProposedRankRequest(
                payload.pupilId, payload.classId, payload.subjectCode, payload.rank,
            )
            is OutboxPayload.SubmitEvaluation -> sendSubmitEvaluationRequest(
                payload.pupilId, payload.classId, payload.subjectCode, payload.rank,
            )
            is OutboxPayload.ReopenEvaluation -> sendReopenEvaluationRequest(
                payload.pupilId, payload.classId, payload.subjectCode,
            )
            is OutboxPayload.RevokeCard -> sendRevokeCardRequest(payload.cardId)
            is OutboxPayload.SendToTimeout -> sendTimeoutRequest(
                payload.pupilId, payload.classId, payload.taskAssignment,
                payload.tagId, payload.retroactiveDate, payload.retroactivePeriod,
            )
            is OutboxPayload.SendToCooldown -> sendCooldownRequest(
                payload.pupilId, payload.classId, payload.note, payload.tagId,
            )
            is OutboxPayload.ResolveTimeout -> sendResolveTimeoutRequest(
                payload.timeoutId, payload.resolutionNote,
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



