package at.ac.mstelfs.smile.data

import java.time.LocalDate
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter

/**
 * Local active-window evaluation and smart bulk-selection helpers for daily
 * WebUntis absences, matching `client/src/hooks/useClassAbsences.ts`.
 */
object AbsenceEvaluator {

    private val ISO_DATE_FORMATTER: DateTimeFormatter = DateTimeFormatter.ISO_LOCAL_DATE
    private val ISO_DATE_REGEX = Regex("^\\d{4}-\\d{2}-\\d{2}$")
    private val COMPACT_DATE_REGEX = Regex("^(\\d{4})(\\d{2})(\\d{2})$")
    private val COLON_TIME_REGEX = Regex("^(\\d{1,2}):(\\d{2})(?::\\d{2})?")
    private val DIGITS_TIME_REGEX = Regex("^(\\d{3,4})$")

    fun localDateKey(date: LocalDate = LocalDate.now()): String =
        date.format(ISO_DATE_FORMATTER)

    private fun normalizeDateKey(value: String?): String? {
        val raw = value?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        if (ISO_DATE_REGEX.matches(raw)) return raw
        val compact = COMPACT_DATE_REGEX.matchEntire(raw)
        if (compact != null) {
            return "${compact.groupValues[1]}-${compact.groupValues[2]}-${compact.groupValues[3]}"
        }
        return null
    }

    /**
     * Parses WebUntis startTime / endTime values into minutes since midnight (0..1440).
     * Supports both JSON-RPC padded strings ("0800", "755") and REST strings
     * ("08:00", "08:00:00", or ISO datetimes like "2026-12-11T08:00:00").
     */
    fun parseAbsenceTimeToMinutes(value: String?): Int? {
        val raw = value?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        val tIndex = raw.indexOf('T')
        val timePart = if (tIndex >= 0) raw.substring(tIndex + 1) else raw

        val colonMatch = COLON_TIME_REGEX.find(timePart)
        if (colonMatch != null) {
            val hours = colonMatch.groupValues[1].toIntOrNull() ?: return null
            val minutes = colonMatch.groupValues[2].toIntOrNull() ?: return null
            if (hours == 24 && minutes == 0) return 1440
            if (hours in 0..23 && minutes in 0..59) {
                return hours * 60 + minutes
            }
            return null
        }

        val digitsMatch = DIGITS_TIME_REGEX.matchEntire(timePart)
        if (digitsMatch != null) {
            val padded = digitsMatch.groupValues[1].padStart(4, '0')
            val hours = padded.substring(0, 2).toIntOrNull() ?: return null
            val minutes = padded.substring(2, 4).toIntOrNull() ?: return null
            if (hours == 24 && minutes == 0) return 1440
            if (hours in 0..23 && minutes in 0..59) {
                return hours * 60 + minutes
            }
            return null
        }

        return null
    }

    fun formatMinutesAsClock(minutes: Int): String {
        val clamped = minutes.coerceIn(0, 1440)
        val hh = (clamped / 60).toString().padStart(2, '0')
        val mm = (clamped % 60).toString().padStart(2, '0')
        return "$hh:$mm"
    }

    /**
     * Evaluates whether a WebUntis absence record covers the given local date/time.
     */
    fun isAbsenceActiveAt(
        absence: WebUntisAbsenceItem,
        now: LocalDateTime = LocalDateTime.now(),
    ): Boolean {
        val todayKey = localDateKey(now.toLocalDate())
        val startDate = normalizeDateKey(absence.startDate)
        val endDate = normalizeDateKey(absence.endDate)
        if (startDate != null && todayKey < startDate) return false
        if (endDate != null && todayKey > endDate) return false

        val startMin = parseAbsenceTimeToMinutes(absence.startTime)
        val endMin = parseAbsenceTimeToMinutes(absence.endTime)

        // Missing/unparseable timestamps or 00:00-00:00 represent an all-day absence.
        if (startMin == null && endMin == null) return true
        if (startMin == 0 && endMin == 0) return true

        val nowMinutes = now.hour * 60 + now.minute

        if (startMin != null && endMin != null) {
            if (endMin < startMin) return false
            return nowMinutes in startMin..endMin
        }
        if (startMin != null) return nowMinutes >= startMin
        return nowMinutes <= endMin!!
    }

    private data class MutableAbsenceAccumulator(
        val absence: WebUntisAbsenceItem,
        var startMin: Int?,
        var endMin: Int?,
        var excused: Boolean,
        var reason: String?,
    )

    /**
     * Indexes currently active absences by `studentId` (which equals `pupil.id`).
     * When a student has multiple overlapping active records, merges their visible
     * window to the widest active span.
     */
    fun buildActiveAbsenceMap(
        absences: List<WebUntisAbsenceItem>,
        now: LocalDateTime = LocalDateTime.now(),
    ): Map<Int, ActivePupilAbsence> {
        val byStudent = LinkedHashMap<Int, MutableAbsenceAccumulator>()

        for (item in absences) {
            if (!isAbsenceActiveAt(item, now)) continue

            val startMin = parseAbsenceTimeToMinutes(item.startTime)
            val endMin = parseAbsenceTimeToMinutes(item.endTime)
            val isZeroAllDay = startMin == 0 && endMin == 0
            val effectiveStart = if (isZeroAllDay) null else startMin
            val effectiveEnd = if (isZeroAllDay) null else endMin
            val trimmedReason = item.reason?.trim()?.takeIf { it.isNotEmpty() }

            val existing = byStudent[item.studentId]
            if (existing == null) {
                byStudent[item.studentId] = MutableAbsenceAccumulator(
                    absence = item,
                    startMin = effectiveStart,
                    endMin = effectiveEnd,
                    excused = item.excused,
                    reason = trimmedReason,
                )
            } else {
                existing.startMin = when {
                    existing.startMin != null && effectiveStart != null -> minOf(existing.startMin!!, effectiveStart)
                    else -> existing.startMin ?: effectiveStart
                }
                existing.endMin = when {
                    existing.endMin != null && effectiveEnd != null -> maxOf(existing.endMin!!, effectiveEnd)
                    else -> existing.endMin ?: effectiveEnd
                }
                existing.excused = existing.excused || item.excused
                if (existing.reason == null && trimmedReason != null) {
                    existing.reason = trimmedReason
                }
            }
        }

        val result = LinkedHashMap<Int, ActivePupilAbsence>(byStudent.size)
        for ((studentId, entry) in byStudent) {
            val timeRangeLabel = when {
                entry.startMin != null && entry.endMin != null ->
                    "${formatMinutesAsClock(entry.startMin!!)}–${formatMinutesAsClock(entry.endMin!!)}"
                entry.startMin != null -> "ab ${formatMinutesAsClock(entry.startMin!!)}"
                entry.endMin != null -> "bis ${formatMinutesAsClock(entry.endMin!!)}"
                else -> null
            }
            result[studentId] = ActivePupilAbsence(
                studentId = studentId,
                absence = entry.absence,
                timeRangeLabel = timeRangeLabel,
                excused = entry.excused,
                reason = entry.reason,
            )
        }

        return result
    }

    fun isWebUntisNotConnectedError(error: Throwable): Boolean =
        error is ApiException.ServerError &&
            (error.status == 409 || error.code == "WEBUNTIS_NOT_CONNECTED")

    /**
     * Selects present pupils from the currently visible list for `Alle auswählen`,
     * excluding any pupil in `activeAbsenceIds` up to `maxBulkSelection`.
     */
    fun selectWholeClassPresentIds(
        filteredPupilIds: List<Int>,
        activeAbsenceIds: Set<Int>,
        maxBulkSelection: Int = 60,
    ): List<Int> =
        filteredPupilIds
            .filterNot { it in activeAbsenceIds }
            .take(maxBulkSelection)

    /**
     * Returns currently absent pupils from the base filtered roster that were skipped
     * during whole-class selection and are not yet selected.
     */
    fun computeSkippedAbsentIds(
        baseFilteredPupilIds: List<Int>,
        activeAbsenceIds: Set<Int>,
        selectedIds: Set<Int>,
        wholeClassSelectionActive: Boolean,
    ): List<Int> {
        if (!wholeClassSelectionActive) return emptyList()
        return baseFilteredPupilIds.filter { it in activeAbsenceIds && it !in selectedIds }
    }

    /**
     * Adds skipped absent pupil IDs to the active selection up to `maxBulkSelection`.
     */
    fun includeAbsentIds(
        currentSelected: Set<Int>,
        skippedAbsentIds: List<Int>,
        maxBulkSelection: Int = 60,
    ): Set<Int> {
        if (skippedAbsentIds.isEmpty()) return currentSelected
        val next = LinkedHashSet(currentSelected)
        for (id in skippedAbsentIds) {
            if (next.size >= maxBulkSelection) break
            next.add(id)
        }
        return next
    }
}
