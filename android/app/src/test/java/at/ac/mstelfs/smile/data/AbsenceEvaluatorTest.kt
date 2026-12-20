package at.ac.mstelfs.smile.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDateTime

class AbsenceEvaluatorTest {

    @Test
    fun parseAbsenceTimeSupportsJsonRpcRestAndIsoFormats() {
        assertEquals(480, AbsenceEvaluator.parseAbsenceTimeToMinutes("0800"))
        assertEquals(475, AbsenceEvaluator.parseAbsenceTimeToMinutes("755"))
        assertEquals(480, AbsenceEvaluator.parseAbsenceTimeToMinutes("08:00"))
        assertEquals(480, AbsenceEvaluator.parseAbsenceTimeToMinutes("08:00:00"))
        assertEquals(480, AbsenceEvaluator.parseAbsenceTimeToMinutes("2026-12-17T08:00:00"))
        assertEquals(1440, AbsenceEvaluator.parseAbsenceTimeToMinutes("24:00"))
        assertEquals(1440, AbsenceEvaluator.parseAbsenceTimeToMinutes("2400"))

        assertNull(AbsenceEvaluator.parseAbsenceTimeToMinutes(null))
        assertNull(AbsenceEvaluator.parseAbsenceTimeToMinutes(""))
        assertNull(AbsenceEvaluator.parseAbsenceTimeToMinutes("25:00"))
        assertNull(AbsenceEvaluator.parseAbsenceTimeToMinutes("08:60"))
        assertNull(AbsenceEvaluator.parseAbsenceTimeToMinutes("invalid"))
    }

    @Test
    fun isAbsenceActiveAtHandlesAllDayWindowsAndDateBounds() {
        val now = LocalDateTime.of(2026, 12, 17, 10, 0)

        // Missing times -> all-day
        val missingTimes = WebUntisAbsenceItem(id = 1, studentId = 101)
        assertTrue(AbsenceEvaluator.isAbsenceActiveAt(missingTimes, now))

        // 00:00 - 00:00 -> all-day
        val zeroAllDay = WebUntisAbsenceItem(
            id = 2,
            studentId = 101,
            startDate = "2026-12-17",
            endDate = "2026-12-17",
            startTime = "00:00",
            endTime = "00:00",
        )
        assertTrue(AbsenceEvaluator.isAbsenceActiveAt(zeroAllDay, now))

        // Inside timed window
        val timedActive = WebUntisAbsenceItem(
            id = 3,
            studentId = 101,
            startDate = "2026-12-17",
            endDate = "2026-12-17",
            startTime = "0800",
            endTime = "1200",
        )
        assertTrue(AbsenceEvaluator.isAbsenceActiveAt(timedActive, now))

        // Ended before now
        val endedEarlier = timedActive.copy(endTime = "0959")
        assertFalse(AbsenceEvaluator.isAbsenceActiveAt(endedEarlier, now))

        // Future startDate
        val futureDate = timedActive.copy(startDate = "2026-12-18", endDate = "2026-12-18")
        assertFalse(AbsenceEvaluator.isAbsenceActiveAt(futureDate, now))

        // Compact YYYYMMDD endDate in past
        val pastCompact = timedActive.copy(startDate = "20261215", endDate = "20261216")
        assertFalse(AbsenceEvaluator.isAbsenceActiveAt(pastCompact, now))

        // Inverted window
        val inverted = timedActive.copy(startTime = "13:00", endTime = "09:00")
        assertFalse(AbsenceEvaluator.isAbsenceActiveAt(inverted, now))
    }

    @Test
    fun buildActiveAbsenceMapMergesOverlappingWindowsPerStudent() {
        val now = LocalDateTime.of(2026, 12, 17, 10, 0)
        val absences = listOf(
            WebUntisAbsenceItem(
                id = 1,
                studentId = 101,
                startDate = "2026-12-17",
                endDate = "2026-12-17",
                startTime = "08:00",
                endTime = "10:30",
                excused = false,
                reason = null,
            ),
            WebUntisAbsenceItem(
                id = 2,
                studentId = 101,
                startDate = "2026-12-17",
                endDate = "2026-12-17",
                startTime = "09:30",
                endTime = "12:00",
                excused = true,
                reason = "Arzttermin",
            ),
            // Inactive record for another student
            WebUntisAbsenceItem(
                id = 3,
                studentId = 102,
                startDate = "2026-12-17",
                endDate = "2026-12-17",
                startTime = "13:00",
                endTime = "15:00",
                excused = false,
            ),
            // All-day excused absence for student 103
            WebUntisAbsenceItem(
                id = 4,
                studentId = 103,
                startDate = "2026-12-17",
                endDate = "2026-12-17",
                startTime = "00:00",
                endTime = "00:00",
                excused = true,
            ),
        )

        val map = AbsenceEvaluator.buildActiveAbsenceMap(absences, now)
        assertEquals(setOf(101, 103), map.keys)

        val merged = map[101]!!
        assertEquals("08:00–12:00", merged.timeRangeLabel)
        assertTrue(merged.excused)
        assertEquals("Arzttermin", merged.reason)
        assertEquals("Abwesend · 08:00–12:00 · Entschuldigt", merged.pillLabel)

        val allDay = map[103]!!
        assertNull(allDay.timeRangeLabel)
        assertTrue(allDay.excused)
        assertEquals("Abwesend · Entschuldigt", allDay.pillLabel)
    }

    @Test
    fun wholeClassSelectionExcludesAbsentPupilsAndEnforcesCap() {
        val pupilIds = (1..70).toList()
        val absentIds = setOf(2, 5, 10)

        val selected = AbsenceEvaluator.selectWholeClassPresentIds(
            filteredPupilIds = pupilIds,
            activeAbsenceIds = absentIds,
            maxBulkSelection = 60,
        )

        assertEquals(60, selected.size)
        assertFalse(selected.any { it in absentIds })
        assertEquals(1, selected.first())

        val skipped = AbsenceEvaluator.computeSkippedAbsentIds(
            baseFilteredPupilIds = listOf(1, 2, 3, 4, 5),
            activeAbsenceIds = absentIds,
            selectedIds = setOf(1, 3, 4),
            wholeClassSelectionActive = true,
        )
        assertEquals(listOf(2, 5), skipped)

        val afterInclude = AbsenceEvaluator.includeAbsentIds(
            currentSelected = setOf(1, 3, 4),
            skippedAbsentIds = skipped,
            maxBulkSelection = 4,
        )
        assertEquals(setOf(1, 3, 4, 2), afterInclude)
    }

    @Test
    fun detectsWebUntisNotConnectedErrors() {
        assertTrue(
            AbsenceEvaluator.isWebUntisNotConnectedError(
                ApiException.ServerError(409, "Nicht verbunden", "WEBUNTIS_NOT_CONNECTED"),
            ),
        )
        assertTrue(
            AbsenceEvaluator.isWebUntisNotConnectedError(
                ApiException.ServerError(409, "Conflict", null),
            ),
        )
        assertFalse(
            AbsenceEvaluator.isWebUntisNotConnectedError(
                ApiException.ServerError(500, "Server error", null),
            ),
        )
        assertFalse(
            AbsenceEvaluator.isWebUntisNotConnectedError(
                ApiException.NetworkError("Offline"),
            ),
        )
    }
}
