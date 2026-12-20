package at.ac.mstelfs.smile.data

import at.ac.mstelfs.smile.ui.timeoutStatusLabel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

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
}
