package at.ac.mstelfs.smile.data

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.UUID

const val LW_CLASS_ID = 999

enum class LiveSyncAlertKind {
    NO_SHOW,
    RESOLVED,
    OVERDUE,
}

data class LiveSyncAlert(
    val id: String = UUID.randomUUID().toString(),
    val kind: LiveSyncAlertKind,
    val incidentId: String? = null,
    val titlePrefix: String,
    val messageBody: String,
) {
    val fullMessage: String get() = "$titlePrefix $messageBody"
}

enum class LiveSyncRefreshDomain {
    TIMEOUT,
    CARD,
    ESCALATION,
}

data class ParsedLiveSyncRefreshEvent(
    val type: String,
    val domain: LiveSyncRefreshDomain,
    val deduplicationKey: String,
)

data class LiveSyncRouteResult(
    val domain: LiveSyncRefreshDomain,
    val alert: LiveSyncAlert?,
)

data class ParsedTimeoutEvent(
    val type: String,
    val incidentId: String?,
    val classId: Int?,
    val sentByTeacherId: Int?,
    val pupilName: String?,
    val className: String?,
    val resolutionNote: String?,
)

/**
 * Converts a normalized HTTP(S) server base URL into the `/ws` WebSocket endpoint URL.
 */
fun buildWebSocketUrl(baseUrl: String): String? {
    val normalized = ServerAddress.normalizeServerURL(baseUrl) ?: return null
    return when {
        normalized.startsWith("https://") -> "wss://${normalized.removePrefix("https://")}/ws"
        normalized.startsWith("http://") -> "ws://${normalized.removePrefix("http://")}/ws"
        else -> null
    }
}

/**
 * Extracts a reset token from either a raw token string or a pasted SMILE reset URL
 * (`.../#resetToken=...` or `...?resetToken=...`).
 */
fun extractResetToken(rawInput: String): String {
    val trimmed = rawInput.trim()
    if (trimmed.isEmpty()) return ""
    val hashIndex = trimmed.indexOf('#')
    val queryIndex = trimmed.indexOf('?')
    val candidateParams = buildList {
        if (hashIndex >= 0 && hashIndex + 1 < trimmed.length) add(trimmed.substring(hashIndex + 1))
        if (queryIndex >= 0 && queryIndex + 1 < trimmed.length) {
            val end = if (hashIndex > queryIndex) hashIndex else trimmed.length
            add(trimmed.substring(queryIndex + 1, end))
        }
    }
    for (paramString in candidateParams) {
        for (pair in paramString.split('&')) {
            val parts = pair.split('=', limit = 2)
            if (parts.size == 2 && parts[0] == "resetToken") {
                val decoded = try {
                    java.net.URLDecoder.decode(parts[1], "UTF-8").trim()
                } catch (_: Exception) {
                    parts[1].trim()
                }
                if (decoded.isNotEmpty()) return decoded
            }
        }
    }
    return trimmed
}

/**
 * Client-side password policy validation matching `client/src/components/LoginModal.tsx`.
 */
fun validateNewPassword(password: String, confirmPassword: String): String? {
    if (password != confirmPassword) {
        return "Die neuen Passwörter stimmen nicht überein."
    }
    if (password.length < 12) {
        return "Das neue Passwort muss mindestens 12 Zeichen lang sein."
    }
    if (password.toByteArray(Charsets.UTF_8).size > 72) {
        return "Das Passwort ist zu lang (höchstens 72 Byte; Umlaute zählen doppelt)."
    }
    val hasLower = password.any { it in 'a'..'z' }
    val hasUpper = password.any { it in 'A'..'Z' }
    val hasDigit = password.any { it in '0'..'9' }
    if (!hasLower || !hasUpper || !hasDigit) {
        return "Das Passwort muss Groß- und Kleinbuchstaben sowie eine Ziffer enthalten."
    }
    return null
}

object LiveSyncEventParser {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    private val timeoutAlertTypes = setOf(
        "TIMEOUT_NO_SHOW",
        "TIMEOUT_RESOLVED",
        "TIMEOUT_OVERDUE",
    )

    val timeoutRefreshTypes = setOf(
        "TIMEOUT_ISSUED",
        "TIMEOUT_CHECKED_IN",
        "TIMEOUT_RESOLVED",
        "TIMEOUT_NO_SHOW",
        "TIMEOUT_OVERDUE",
        "TIMEOUT_DELETED",
    )

    val cardRefreshTypes = setOf(
        "CARD_ISSUED",
        "CARDS_BULK_ISSUED",
        "CARD_REVOKED",
        "CARDS_BULK_REVOKED",
        "CARD_NOTE_UPDATED",
    )

    val escalationRefreshTypes = setOf(
        "TIMEOUT_ESCALATION_UPDATED",
    )

    fun refreshDomainFor(type: String): LiveSyncRefreshDomain? = when (type) {
        in timeoutRefreshTypes -> LiveSyncRefreshDomain.TIMEOUT
        in cardRefreshTypes -> LiveSyncRefreshDomain.CARD
        in escalationRefreshTypes -> LiveSyncRefreshDomain.ESCALATION
        else -> null
    }

    fun parseType(rawMessage: String): String? {
        return try {
            val root = json.parseToJsonElement(rawMessage).jsonObject
            root["type"].asTrimmedString()
        } catch (_: Exception) {
            null
        }
    }

    fun parseRefreshEvent(rawMessage: String): ParsedLiveSyncRefreshEvent? {
        val root = try {
            json.parseToJsonElement(rawMessage).jsonObject
        } catch (_: Exception) {
            return null
        }
        val type = root["type"].asTrimmedString() ?: return null
        val domain = refreshDomainFor(type) ?: return null
        val key = buildDeduplicationKey(type, domain, root)
        return ParsedLiveSyncRefreshEvent(
            type = type,
            domain = domain,
            deduplicationKey = key,
        )
    }

    private fun buildDeduplicationKey(
        type: String,
        domain: LiveSyncRefreshDomain,
        root: JsonObject,
    ): String = when (domain) {
        LiveSyncRefreshDomain.TIMEOUT -> {
            val incident = root["incident"] as? JsonObject
            val incidentId = incident?.get("id").asTrimmedString()
                ?: root["incidentId"].asTrimmedString()
                ?: root["id"].asTrimmedString()
            if (!incidentId.isNullOrBlank()) {
                "$type|$incidentId"
            } else {
                val classId = root["classId"].asIntOrNull()
                    ?: incident?.get("classId").asIntOrNull()
                    ?: incident?.get("class_id").asIntOrNull()
                val pupilId = root["pupilId"].asIntOrNull()
                    ?: incident?.get("pupilId").asIntOrNull()
                    ?: incident?.get("pupil_id").asIntOrNull()
                val pupilName = root["pupilName"].asTrimmedString()
                    ?: incident?.get("pupilName").asTrimmedString()
                    ?: incident?.get("pupil_name").asTrimmedString()
                val resolutionNote = root["resolutionNote"].asTrimmedString()
                    ?: incident?.get("resolutionNote").asTrimmedString()
                    ?: incident?.get("resolution_note").asTrimmedString()
                "$type|${classId ?: ""}|${pupilId ?: ""}|${pupilName ?: ""}|${resolutionNote ?: ""}"
            }
        }
        LiveSyncRefreshDomain.ESCALATION -> {
            val escalation = root["escalation"] as? JsonObject
            val escalationId = escalation?.get("id").asTrimmedString()
                ?: root["id"].asTrimmedString()
            val pupilId = root["pupilId"].asIntOrNull()
                ?: escalation?.get("pupilId").asIntOrNull()
                ?: escalation?.get("pupil_id").asIntOrNull()
            val milestoneCount = root["milestoneCount"].asIntOrNull()
                ?: escalation?.get("milestoneCount").asIntOrNull()
                ?: escalation?.get("milestone_count").asIntOrNull()
            val status = root["status"].asTrimmedString()
                ?: escalation?.get("status").asTrimmedString()
            val updatedAt = escalation?.get("updatedAt").asTrimmedString()
                ?: escalation?.get("updated_at").asTrimmedString()
                ?: root["updatedAt"].asTrimmedString()
            "$type|${escalationId ?: ""}|${pupilId ?: ""}|${milestoneCount ?: ""}|${status ?: ""}|${updatedAt ?: ""}"
        }
        LiveSyncRefreshDomain.CARD -> {
            val card = root["card"] as? JsonObject
            val classId = root["classId"].asIntOrNull()
                ?: card?.get("classId").asIntOrNull()
                ?: card?.get("class_id").asIntOrNull()
            if (type == "CARDS_BULK_ISSUED" || type == "CARDS_BULK_REVOKED") {
                val ids = (root["cardIds"] as? JsonArray)
                    ?.mapNotNull { it.asTrimmedString() }
                    ?: (root["cards"] as? JsonArray)
                        ?.mapNotNull { (it as? JsonObject)?.get("id").asTrimmedString() }
                    ?: emptyList()
                val joinedIds = ids.sorted().joinToString(",")
                "$type|${classId ?: ""}|$joinedIds"
            } else {
                val cardId = card?.get("id").asTrimmedString()
                    ?: root["cardId"].asTrimmedString()
                    ?: root["id"].asTrimmedString()
                val pupilId = root["pupilId"].asIntOrNull()
                    ?: card?.get("pupilId").asIntOrNull()
                    ?: card?.get("pupil_id").asIntOrNull()
                val updatedAt = card?.get("updatedAt").asTrimmedString()
                    ?: card?.get("updated_at").asTrimmedString()
                val note = card?.get("note").asTrimmedString()
                    ?: root["note"].asTrimmedString()
                "$type|${cardId ?: ""}|${classId ?: ""}|${pupilId ?: ""}|${updatedAt ?: ""}|${note ?: ""}"
            }
        }
    }

    fun parseTimeoutEvent(rawMessage: String): ParsedTimeoutEvent? {
        val root = try {
            json.parseToJsonElement(rawMessage).jsonObject
        } catch (_: Exception) {
            return null
        }
        val type = root["type"].asTrimmedString() ?: return null
        if (type !in timeoutAlertTypes) return null

        val incident = root["incident"] as? JsonObject

        val incidentId = incident?.get("id").asTrimmedString()
            ?: root["incidentId"].asTrimmedString()
            ?: root["id"].asTrimmedString()

        val classId = root["classId"].asIntOrNull()
            ?: incident?.get("classId").asIntOrNull()
            ?: incident?.get("class_id").asIntOrNull()

        val sentByTeacherId = root["sentByTeacherId"].asIntOrNull()
            ?: incident?.get("sentByTeacherId").asIntOrNull()
            ?: incident?.get("sent_by_teacher_id").asIntOrNull()

        val pupilName = root["pupilName"].asTrimmedString()
            ?: incident?.get("pupilName").asTrimmedString()
            ?: incident?.get("pupil_name").asTrimmedString()

        val className = root["className"].asTrimmedString()
            ?: incident?.get("className").asTrimmedString()
            ?: incident?.get("class_name").asTrimmedString()

        val resolutionNote = root["resolutionNote"].asTrimmedString()
            ?: incident?.get("resolutionNote").asTrimmedString()
            ?: incident?.get("resolution_note").asTrimmedString()

        return ParsedTimeoutEvent(
            type = type,
            incidentId = incidentId,
            classId = classId,
            sentByTeacherId = sentByTeacherId,
            pupilName = pupilName,
            className = className,
            resolutionNote = resolutionNote,
        )
    }

    fun toAlertIfTargeted(
        event: ParsedTimeoutEvent,
        currentTeacherId: Int?,
        selectedClassId: Int?,
    ): LiveSyncAlert? {
        val targetsCurrentTeacher = currentTeacherId != null &&
            event.sentByTeacherId != null &&
            event.sentByTeacherId == currentTeacherId
        val targetsActiveClass = selectedClassId != null &&
            event.classId != null &&
            event.classId == selectedClassId

        if (!targetsCurrentTeacher && !targetsActiveClass) return null

        val pupilLabel = buildPupilLabel(event.pupilName, event.className)
        val noteSuffix = if (!event.resolutionNote.isNullOrBlank()) {
            " Notiz: ${event.resolutionNote}"
        } else {
            ""
        }

        return when (event.type) {
            "TIMEOUT_NO_SHOW" -> LiveSyncAlert(
                kind = LiveSyncAlertKind.NO_SHOW,
                incidentId = event.incidentId,
                titlePrefix = "Nicht erschienen:",
                messageBody = "$pupilLabel ist nicht in der Lernwerkstatt angekommen.$noteSuffix",
            )
            "TIMEOUT_RESOLVED" -> LiveSyncAlert(
                kind = LiveSyncAlertKind.RESOLVED,
                incidentId = event.incidentId,
                titlePrefix = "Rückkehr aus der Lernwerkstatt:",
                messageBody = "$pupilLabel ist auf dem Rückweg in die Klasse.$noteSuffix",
            )
            "TIMEOUT_OVERDUE" -> LiveSyncAlert(
                kind = LiveSyncAlertKind.OVERDUE,
                incidentId = event.incidentId,
                titlePrefix = "Überfällig:",
                messageBody = "$pupilLabel ist noch nicht in der Lernwerkstatt angekommen.",
            )
            else -> null
        }
    }

    fun buildPupilLabel(pupilName: String?, className: String?): String {
        val cleanPupil = pupilName?.trim()?.takeIf { it.isNotEmpty() }
        val cleanClass = className?.trim()?.takeIf { it.isNotEmpty() }
        return when {
            cleanPupil != null && cleanClass != null -> "$cleanPupil (Klasse $cleanClass)"
            cleanPupil != null -> cleanPupil
            cleanClass != null -> "Schüler*in (Klasse $cleanClass)"
            else -> "Schüler*in"
        }
    }

    private fun JsonElement?.asTrimmedString(): String? {
        val prim = this as? JsonPrimitive ?: return null
        if (!prim.isString) return null
        return prim.contentOrNull?.trim()?.takeIf { it.isNotEmpty() }
    }

    private fun JsonElement?.asIntOrNull(): Int? {
        val prim = this as? JsonPrimitive ?: return null
        return prim.intOrNull
    }
}

/**
 * Deduplicates identical WebSocket frames that the server broadcasts to both the
 * pupil's class room and room `999` (`LW_CLASS_ID`).
 */
class LiveSyncDeduplicator(
    private val windowMs: Long = 2_000L,
    private val clock: () -> Long = { System.currentTimeMillis() },
) {
    private val seen = mutableMapOf<String, Long>()

    @Synchronized
    fun isDuplicate(key: String): Boolean {
        val now = clock()
        seen.entries.removeAll { (_, expiresAt) -> expiresAt <= now }
        val existing = seen[key]
        if (existing != null && existing > now) {
            return true
        }
        seen[key] = now + windowMs
        return false
    }

    @Synchronized
    fun clear() {
        seen.clear()
    }

    companion object {
        fun keyFor(event: ParsedTimeoutEvent): String {
            return if (!event.incidentId.isNullOrBlank()) {
                "${event.type}|${event.incidentId}"
            } else {
                "${event.type}|${event.classId ?: ""}|${event.pupilName ?: ""}|${event.resolutionNote ?: ""}"
            }
        }

        fun keyFor(event: ParsedLiveSyncRefreshEvent): String = event.deduplicationKey
    }
}

/**
 * Routes incoming WebSocket frames through dual-room deduplication, alert targeting,
 * and domain classification (timeout, card, or escalation).
 */
class LiveSyncMessageRouter(
    private val deduplicator: LiveSyncDeduplicator = LiveSyncDeduplicator(),
    private val reconciler: TimeoutNoShowReconciler = TimeoutNoShowReconciler(),
) {
    fun process(
        rawMessage: String,
        currentTeacherId: Int?,
        selectedClassId: Int?,
    ): LiveSyncRouteResult? {
        val refreshEvent = LiveSyncEventParser.parseRefreshEvent(rawMessage) ?: return null
        if (deduplicator.isDuplicate(LiveSyncDeduplicator.keyFor(refreshEvent))) {
            return null
        }

        val parsed = LiveSyncEventParser.parseTimeoutEvent(rawMessage)
        val alert = if (parsed != null) {
            if (parsed.type == "TIMEOUT_NO_SHOW") {
                reconciler.markLiveNoShowAlerted(parsed.incidentId)
            }
            LiveSyncEventParser.toAlertIfTargeted(
                event = parsed,
                currentTeacherId = currentTeacherId,
                selectedClassId = selectedClassId,
            )
        } else {
            null
        }

        return LiveSyncRouteResult(domain = refreshEvent.domain, alert = alert)
    }
}

/**
 * Tracks last-seen timeout statuses across foreground/background transitions so
 * brief disconnects do not silently drop a `no_show` alert for the sending teacher
 * or active class.
 */
class TimeoutNoShowReconciler {
    private var seeded = false
    private val lastStatusById = mutableMapOf<String, String>()
    private val alertedNoShowIds = mutableSetOf<String>()

    @Synchronized
    fun markLiveNoShowAlerted(incidentId: String?) {
        if (!incidentId.isNullOrBlank()) {
            alertedNoShowIds.add(incidentId)
            lastStatusById[incidentId] = "no_show"
        }
    }

    @Synchronized
    fun reconcile(
        active: List<TimeoutIncident>,
        history: List<TimeoutIncident>,
        currentTeacherId: Int?,
        selectedClassId: Int?,
    ): List<LiveSyncAlert> {
        val combined = active + history
        if (!seeded) {
            for (item in combined) {
                lastStatusById[item.id] = item.status
                if (item.isNoShow) {
                    alertedNoShowIds.add(item.id)
                }
            }
            seeded = true
            return emptyList()
        }

        val alerts = mutableListOf<LiveSyncAlert>()
        for (item in combined) {
            val previous = lastStatusById[item.id]
            lastStatusById[item.id] = item.status

            if (item.isNoShow && previous != "no_show" && !alertedNoShowIds.contains(item.id)) {
                alertedNoShowIds.add(item.id)
                val event = ParsedTimeoutEvent(
                    type = "TIMEOUT_NO_SHOW",
                    incidentId = item.id,
                    classId = item.classId,
                    sentByTeacherId = item.sentByTeacherId,
                    pupilName = item.pupilName,
                    className = item.className,
                    resolutionNote = item.resolutionNote,
                )
                LiveSyncEventParser.toAlertIfTargeted(
                    event = event,
                    currentTeacherId = currentTeacherId,
                    selectedClassId = selectedClassId,
                )?.let { alerts.add(it) }
            }
        }
        return alerts
    }

    @Synchronized
    fun reset() {
        seeded = false
        lastStatusById.clear()
        alertedNoShowIds.clear()
    }
}

/**
 * Native OkHttp WebSocket live-sync manager for Android.
 *
 * Connects to `/ws` with the existing session cookie and internal CA trust store,
 * subscribes to room `999` (`LW_CLASS_ID`) and the currently selected class,
 * skips read-only `viewAs` sessions, deduplicates dual-room broadcasts, and
 * reconnects with exponential backoff on transient network drops.
 */
class LiveSyncClient(
    private val api: ApiClient,
    private val deduplicator: LiveSyncDeduplicator = LiveSyncDeduplicator(),
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val reconciler = TimeoutNoShowReconciler()
    private val router = LiveSyncMessageRouter(deduplicator = deduplicator, reconciler = reconciler)

    private val _currentAlert = MutableStateFlow<LiveSyncAlert?>(null)
    val currentAlert: StateFlow<LiveSyncAlert?> = _currentAlert.asStateFlow()

    private val _timeoutRefreshEvents = MutableSharedFlow<Unit>(extraBufferCapacity = 4)
    val timeoutRefreshEvents: SharedFlow<Unit> = _timeoutRefreshEvents.asSharedFlow()

    private val _cardRefreshEvents = MutableSharedFlow<Unit>(extraBufferCapacity = 4)
    val cardRefreshEvents: SharedFlow<Unit> = _cardRefreshEvents.asSharedFlow()

    private val _escalationRefreshEvents = MutableSharedFlow<Unit>(extraBufferCapacity = 4)
    val escalationRefreshEvents: SharedFlow<Unit> = _escalationRefreshEvents.asSharedFlow()

    private val _isConnected = MutableStateFlow(false)
    val isConnected: StateFlow<Boolean> = _isConnected.asStateFlow()

    private var webSocket: WebSocket? = null
    private var reconnectJob: Job? = null
    private var autoDismissJob: Job? = null
    private var reconnectAttempt = 0
    private var shouldBeConnected = false
    private var currentUser: User? = null
    private var selectedClassId: Int? = null
    private var subscribedClassId: Int? = null

    private val reconnectDelaysMs = longArrayOf(500L, 1_000L, 2_000L, 4_000L, 8_000L, 15_000L)

    fun start(user: User, classId: Int?) {
        currentUser = user
        selectedClassId = classId
        // Read-only "Ansehen als" sessions and offline demo mode must never open /ws.
        if (user.viewAs == true || api.isDemoMode.value) {
            stop()
            return
        }
        shouldBeConnected = true
        if (webSocket == null) {
            openConnection()
        } else {
            syncClassSubscription()
        }
    }

    fun updateSelectedClass(classId: Int?) {
        if (selectedClassId == classId) return
        selectedClassId = classId
        syncClassSubscription()
    }

    fun stop() {
        shouldBeConnected = false
        reconnectJob?.cancel()
        reconnectJob = null
        reconnectAttempt = 0
        subscribedClassId = null
        _isConnected.value = false
        webSocket?.close(1000, "client backgrounded or logged out")
        webSocket = null
    }

    fun dismissAlert() {
        autoDismissJob?.cancel()
        autoDismissJob = null
        _currentAlert.value = null
    }

    fun dispose() {
        stop()
        dismissAlert()
        deduplicator.clear()
        reconciler.reset()
        scope.cancel()
    }

    suspend fun reconcileMissedNoShows(user: User, classId: Int?) {
        if (user.viewAs == true || api.isDemoMode.value) return
        try {
            val active = api.getActiveTimeouts()
            val history = try {
                api.getTimeoutHistory()
            } catch (_: Exception) {
                emptyList()
            }
            val missedAlerts = reconciler.reconcile(
                active = active,
                history = history,
                currentTeacherId = user.teacherId,
                selectedClassId = classId,
            )
            missedAlerts.lastOrNull()?.let { showAlert(it) }
        } catch (_: Exception) {
            // Keep existing state on transient network error
        }
    }

    private fun openConnection() {
        if (!shouldBeConnected) return
        val user = currentUser
        if (user == null || user.viewAs == true || api.isDemoMode.value) return

        reconnectJob?.cancel()
        reconnectJob = null
        webSocket?.cancel()
        webSocket = null

        val socket = api.openWebSocket(object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                if (this@LiveSyncClient.webSocket !== webSocket) {
                    webSocket.close(1000, "stale socket")
                    return
                }
                reconnectAttempt = 0
                _isConnected.value = true
                sendSubscribe(webSocket, LW_CLASS_ID)
                val cid = selectedClassId
                if (cid != null && cid != LW_CLASS_ID) {
                    sendSubscribe(webSocket, cid)
                    subscribedClassId = cid
                } else {
                    subscribedClassId = null
                }
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                if (this@LiveSyncClient.webSocket !== webSocket) return
                handleMessage(text)
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(code, reason)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                if (this@LiveSyncClient.webSocket !== webSocket) return
                this@LiveSyncClient.webSocket = null
                _isConnected.value = false
                subscribedClassId = null
                // 1008 = policy violation (viewAs, unauthenticated, session expired, etc.) -> do not retry.
                if (shouldBeConnected && code != 1000 && code != 1008) {
                    scheduleReconnect()
                }
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                if (this@LiveSyncClient.webSocket !== webSocket) return
                this@LiveSyncClient.webSocket = null
                _isConnected.value = false
                subscribedClassId = null
                val httpStatus = response?.code
                if (shouldBeConnected && httpStatus != 401 && httpStatus != 403) {
                    scheduleReconnect()
                }
            }
        })
        webSocket = socket
    }

    private fun scheduleReconnect() {
        if (!shouldBeConnected || reconnectJob != null) return
        val delayMs = reconnectDelaysMs[reconnectAttempt.coerceAtMost(reconnectDelaysMs.lastIndex)]
        reconnectAttempt += 1
        reconnectJob = scope.launch {
            delay(delayMs)
            reconnectJob = null
            if (shouldBeConnected) {
                openConnection()
            }
        }
    }

    private fun syncClassSubscription() {
        val socket = webSocket ?: return
        if (!_isConnected.value) return
        val previous = subscribedClassId
        val next = selectedClassId
        if (previous == next) return
        if (previous != null && previous != LW_CLASS_ID) {
            sendUnsubscribe(socket, previous)
        }
        if (next != null && next != LW_CLASS_ID) {
            sendSubscribe(socket, next)
            subscribedClassId = next
        } else {
            subscribedClassId = null
        }
    }

    private fun sendSubscribe(socket: WebSocket, classId: Int) {
        val frame = buildJsonObject {
            put("type", "SUBSCRIBE_CLASS")
            putJsonObject("payload") {
                put("classId", classId)
            }
        }.toString()
        socket.send(frame)
    }

    private fun sendUnsubscribe(socket: WebSocket, classId: Int) {
        val frame = buildJsonObject {
            put("type", "UNSUBSCRIBE_CLASS")
            putJsonObject("payload") {
                put("classId", classId)
            }
        }.toString()
        socket.send(frame)
    }

    internal fun handleMessage(text: String) {
        val result = router.process(
            rawMessage = text,
            currentTeacherId = currentUser?.teacherId,
            selectedClassId = selectedClassId,
        ) ?: return

        result.alert?.let { showAlert(it) }

        when (result.domain) {
            LiveSyncRefreshDomain.TIMEOUT -> _timeoutRefreshEvents.tryEmit(Unit)
            LiveSyncRefreshDomain.CARD -> _cardRefreshEvents.tryEmit(Unit)
            LiveSyncRefreshDomain.ESCALATION -> _escalationRefreshEvents.tryEmit(Unit)
        }
    }

    private fun showAlert(alert: LiveSyncAlert) {
        _currentAlert.value = alert
        autoDismissJob?.cancel()
        val dismissAfterMs = if (alert.kind == LiveSyncAlertKind.NO_SHOW) 20_000L else 12_000L
        autoDismissJob = scope.launch {
            delay(dismissAfterMs)
            if (_currentAlert.value?.id == alert.id) {
                _currentAlert.value = null
            }
        }
    }
}
