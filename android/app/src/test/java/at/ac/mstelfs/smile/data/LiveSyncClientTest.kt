package at.ac.mstelfs.smile.data

import at.ac.mstelfs.smile.ui.timeoutStatusLabel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.atomic.AtomicInteger
import kotlin.system.measureTimeMillis

class LiveSyncClientTest {

    @Test
    fun buildWebSocketUrl_convertsHttpAndHttpsSchemes() {
        assertEquals("wss://172.16.1.11/ws", buildWebSocketUrl("https://172.16.1.11"))
        assertEquals("wss://smile.schule.intern/ws", buildWebSocketUrl("smile.schule.intern"))
        assertEquals("ws://127.0.0.1:3000/ws", buildWebSocketUrl("http://127.0.0.1:3000"))
        assertNull(buildWebSocketUrl("http://public.example.com"))
    }

    @Test
    fun timeoutStatusLabel_distinguishesNoShowActiveAndResolved() {
        val base = TimeoutIncident(
            id = "t1",
            pupilId = 1,
            classId = 10,
            sentAt = "2026-12-17T09:15:00Z",
            taskAssignment = "Arbeitsauftrag",
            status = "active",
        )
        assertEquals("Aktiv", timeoutStatusLabel(base))
        assertEquals("Erledigt", timeoutStatusLabel(base.copy(status = "resolved")))
        assertEquals("Nicht erschienen", timeoutStatusLabel(base.copy(status = "no_show")))
    }

    @Test
    fun parseTimeoutEvent_andTargetFilter_matchesTeacherOrClass() {
        val frame = """
            {
              "type": "TIMEOUT_NO_SHOW",
              "pupilName": "Lukas M.",
              "className": "2A",
              "incident": {
                "id": "inc-42",
                "classId": 12,
                "sentByTeacherId": 7,
                "resolutionNote": "Nicht erschienen nach 10 Min."
              }
            }
        """.trimIndent()

        val parsed = LiveSyncEventParser.parseTimeoutEvent(frame)
        assertNotNull(parsed)
        assertEquals("inc-42", parsed!!.incidentId)
        assertEquals(12, parsed.classId)
        assertEquals(7, parsed.sentByTeacherId)

        // Matches sending teacher even when viewing a different class
        val teacherAlert = LiveSyncEventParser.toAlertIfTargeted(parsed, currentTeacherId = 7, selectedClassId = 99)
        assertNotNull(teacherAlert)
        assertEquals(LiveSyncAlertKind.NO_SHOW, teacherAlert!!.kind)
        assertEquals(
            "Nicht erschienen: Lukas M. (Klasse 2A) ist nicht in der Lernwerkstatt angekommen. Notiz: Nicht erschienen nach 10 Min.",
            teacherAlert.fullMessage,
        )

        // Matches teacher viewing the affected class
        val classAlert = LiveSyncEventParser.toAlertIfTargeted(parsed, currentTeacherId = 55, selectedClassId = 12)
        assertNotNull(classAlert)

        // Ignored when neither teacher nor active class matches
        val unrelated = LiveSyncEventParser.toAlertIfTargeted(parsed, currentTeacherId = 55, selectedClassId = 99)
        assertNull(unrelated)
    }

    @Test
    fun parseTimeoutEvent_supportsSnakeCaseAndResolvedOverdueCopy() {
        val resolvedFrame = """
            {
              "type": "TIMEOUT_RESOLVED",
              "incident": {
                "id": "inc-99",
                "class_id": 5,
                "sent_by_teacher_id": 3,
                "pupil_name": "Anna K.",
                "class_name": "3B",
                "resolution_note": "Ruhig gearbeitet"
              }
            }
        """.trimIndent()
        val resolvedParsed = LiveSyncEventParser.parseTimeoutEvent(resolvedFrame)!!
        val resolvedAlert = LiveSyncEventParser.toAlertIfTargeted(resolvedParsed, currentTeacherId = 3, selectedClassId = null)!!
        assertEquals(LiveSyncAlertKind.RESOLVED, resolvedAlert.kind)
        assertEquals(
            "Rückkehr aus der Lernwerkstatt: Anna K. (Klasse 3B) ist auf dem Rückweg in die Klasse. Notiz: Ruhig gearbeitet",
            resolvedAlert.fullMessage,
        )

        val overdueFrame = """
            {
              "type": "TIMEOUT_OVERDUE",
              "pupilName": "Max S.",
              "className": "1A",
              "classId": 4,
              "sentByTeacherId": 8
            }
        """.trimIndent()
        val overdueParsed = LiveSyncEventParser.parseTimeoutEvent(overdueFrame)!!
        val overdueAlert = LiveSyncEventParser.toAlertIfTargeted(overdueParsed, currentTeacherId = 8, selectedClassId = null)!!
        assertEquals(LiveSyncAlertKind.OVERDUE, overdueAlert.kind)
        assertEquals(
            "Überfällig: Max S. (Klasse 1A) ist noch nicht in der Lernwerkstatt angekommen.",
            overdueAlert.fullMessage,
        )
    }

    @Test
    fun deduplicator_dropsDuplicateFrameWithinWindowAndAllowsAfterExpiry() {
        var now = 10_000L
        val dedup = LiveSyncDeduplicator(windowMs = 2_000L, clock = { now })
        val event = ParsedTimeoutEvent(
            type = "TIMEOUT_NO_SHOW",
            incidentId = "inc-1",
            classId = 2,
            sentByTeacherId = 3,
            pupilName = "Lukas M.",
            className = "2A",
            resolutionNote = null,
        )
        val key = LiveSyncDeduplicator.keyFor(event)
        assertFalse(dedup.isDuplicate(key))
        now += 500L
        assertTrue(dedup.isDuplicate(key))
        now += 2_000L
        assertFalse(dedup.isDuplicate(key))
    }

    @Test
    fun reconciler_detectsMissedNoShowTransitionAfterForegroundReturn() {
        val reconciler = TimeoutNoShowReconciler()
        val active = TimeoutIncident(
            id = "inc-7",
            pupilId = 11,
            classId = 2,
            sentByTeacherId = 4,
            sentAt = "2026-12-17T09:00:00Z",
            taskAssignment = "Mathe",
            status = "active",
            pupilName = "Lukas M.",
            className = "2A",
        )
        val oldNoShow = active.copy(id = "inc-old", status = "no_show")

        // Initial seed must not emit stale historical alerts
        val initialAlerts = reconciler.reconcile(
            active = listOf(active),
            history = listOf(oldNoShow),
            currentTeacherId = 4,
            selectedClassId = 2,
        )
        assertTrue(initialAlerts.isEmpty())

        // Transition active -> no_show while disconnected must emit alert on foreground reconcile
        val transitioned = active.copy(status = "no_show", resolutionNote = "Nicht erschienen nach 10 Min.")
        val missed = reconciler.reconcile(
            active = emptyList(),
            history = listOf(transitioned, oldNoShow),
            currentTeacherId = 4,
            selectedClassId = 99,
        )
        assertEquals(1, missed.size)
        assertEquals(LiveSyncAlertKind.NO_SHOW, missed.first().kind)
        assertTrue(missed.first().fullMessage.contains("Lukas M."))

        // Subsequent reconcile must not re-alert the same incident
        val duplicate = reconciler.reconcile(
            active = emptyList(),
            history = listOf(transitioned, oldNoShow),
            currentTeacherId = 4,
            selectedClassId = 99,
        )
        assertTrue(duplicate.isEmpty())
    }

    @Test
    fun passwordResetHelpers_extractTokensAndValidatePolicy() {
        assertEquals(
            "abc1234567890def1234",
            extractResetToken("https://smile.schule.intern/#resetToken=abc1234567890def1234"),
        )
        assertEquals(
            "abc1234567890def1234",
            extractResetToken("abc1234567890def1234"),
        )
        assertNotNull(validateNewPassword("Short1", "Short1"))
        assertNotNull(validateNewPassword("alllowercase123", "alllowercase123"))
        assertNotNull(validateNewPassword("ValidPass1234", "Mismatch1234"))
        assertNull(validateNewPassword("ValidPass1234", "ValidPass1234"))
    }

    private class FakeLiveSyncApi(
        private val delayMs: Long = 0L,
        isDemo: Boolean = false,
        var activeItems: List<TimeoutIncident> = emptyList(),
        var historyItems: List<TimeoutIncident> = emptyList(),
        var failActive: Boolean = false,
        var failHistory: Boolean = false,
    ) : LiveSyncApi {
        override val isDemoMode = MutableStateFlow(isDemo)
        val activeCalls = AtomicInteger(0)
        val historyCalls = AtomicInteger(0)
        private val inFlight = AtomicInteger(0)
        val maxConcurrent = AtomicInteger(0)

        private suspend fun <T> trackCall(block: () -> T): T {
            val current = inFlight.incrementAndGet()
            maxConcurrent.accumulateAndGet(current, ::maxOf)
            try {
                if (delayMs > 0L) delay(delayMs)
                return block()
            } finally {
                inFlight.decrementAndGet()
            }
        }

        override fun openWebSocket(listener: WebSocketListener): WebSocket? = null

        override suspend fun getActiveTimeouts(): List<TimeoutIncident> {
            activeCalls.incrementAndGet()
            return trackCall {
                if (failActive) throw RuntimeException("Active timeouts unavailable")
                activeItems
            }
        }

        override suspend fun getTimeoutHistory(): List<TimeoutIncident> {
            historyCalls.incrementAndGet()
            return trackCall {
                if (failHistory) throw RuntimeException("History unavailable")
                historyItems
            }
        }
    }

    @Test
    fun reconcileMissedNoShows_fetchesActiveAndHistoryConcurrently() = runBlocking {
        val activeIncident = TimeoutIncident(
            id = "inc-1",
            pupilId = 10,
            classId = 2,
            sentByTeacherId = 4,
            sentAt = "2026-12-17T09:00:00Z",
            taskAssignment = "Mathe",
            status = "active",
            pupilName = "Lukas M.",
            className = "2A",
        )
        val api = FakeLiveSyncApi(
            delayMs = 100L,
            activeItems = listOf(activeIncident),
            historyItems = emptyList(),
        )
        val client = LiveSyncClient(api)
        val teacher = User(id = "1", username = "hub", role = "teacher", teacherId = 4)

        var returned: List<TimeoutIncident>? = null
        val elapsedMs = measureTimeMillis {
            returned = client.reconcileMissedNoShows(teacher, classId = 2)
        }

        assertEquals(listOf(activeIncident), returned)
        assertEquals(1, api.activeCalls.get())
        assertEquals(1, api.historyCalls.get())
        assertTrue(
            "Expected active and history fetches to overlap concurrently, maxConcurrent=${api.maxConcurrent.get()}",
            api.maxConcurrent.get() >= 2,
        )
        assertTrue(
            "Expected concurrent reconcile (~100ms) instead of sequential (~200ms), elapsed=${elapsedMs}ms",
            elapsedMs < 185L,
        )
        client.dispose()
    }

    @Test
    fun reconcileMissedNoShows_withPrefetchedActiveSkipsActiveRequest() = runBlocking {
        val activeIncident = TimeoutIncident(
            id = "inc-20",
            pupilId = 11,
            classId = 2,
            sentByTeacherId = 4,
            sentAt = "2026-12-17T09:00:00Z",
            taskAssignment = "Deutsch",
            status = "active",
            pupilName = "Lukas M.",
            className = "2A",
        )
        val noShowIncident = activeIncident.copy(status = "no_show", resolutionNote = "Nicht erschienen")
        val api = FakeLiveSyncApi(
            activeItems = listOf(activeIncident),
            historyItems = emptyList(),
        )
        val client = LiveSyncClient(api)
        val teacher = User(id = "1", username = "hub", role = "teacher", teacherId = 4)

        // Seed reconciler with prefetched active timeouts -> 0 getActiveTimeouts calls
        val seeded = client.reconcileMissedNoShows(
            user = teacher,
            classId = 2,
            prefetchedActiveTimeouts = listOf(activeIncident),
        )
        assertEquals(listOf(activeIncident), seeded)
        assertEquals(0, api.activeCalls.get())
        assertEquals(1, api.historyCalls.get())
        assertNull(client.currentAlert.value)

        // Transition active -> no_show with prefetched empty active list -> still detects missed alert
        api.historyItems = listOf(noShowIncident)
        val second = client.reconcileMissedNoShows(
            user = teacher,
            classId = 2,
            prefetchedActiveTimeouts = emptyList(),
        )
        assertEquals(emptyList<TimeoutIncident>(), second)
        assertEquals(0, api.activeCalls.get())
        assertEquals(2, api.historyCalls.get())
        assertEquals(LiveSyncAlertKind.NO_SHOW, client.currentAlert.value?.kind)
        client.dispose()
    }

    @Test
    fun reconcileMissedNoShows_skipsViewAsAndDemoModeAndToleratesHistoryFailure() = runBlocking {
        val activeIncident = TimeoutIncident(
            id = "inc-30",
            pupilId = 12,
            classId = 2,
            sentByTeacherId = 4,
            sentAt = "2026-12-17T09:00:00Z",
            taskAssignment = "Englisch",
            status = "active",
        )
        val api = FakeLiveSyncApi(activeItems = listOf(activeIncident), failHistory = true)
        val client = LiveSyncClient(api)
        val teacher = User(id = "1", username = "hub", role = "teacher", teacherId = 4)

        // viewAs short-circuits with 0 calls
        assertNull(client.reconcileMissedNoShows(teacher.copy(viewAs = true), classId = 2))
        assertEquals(0, api.activeCalls.get())
        assertEquals(0, api.historyCalls.get())

        // demoMode short-circuits with 0 calls
        api.isDemoMode.value = true
        assertNull(client.reconcileMissedNoShows(teacher, classId = 2))
        assertEquals(0, api.activeCalls.get())
        assertEquals(0, api.historyCalls.get())

        // Transient history failure still returns active timeouts
        api.isDemoMode.value = false
        val active = client.reconcileMissedNoShows(teacher, classId = 2)
        assertEquals(listOf(activeIncident), active)
        assertEquals(1, api.activeCalls.get())
        assertEquals(1, api.historyCalls.get())
        client.dispose()
    }
}
