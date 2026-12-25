package at.ac.mstelfs.smile.ui

import at.ac.mstelfs.smile.data.SameDayTimeoutIncident
import at.ac.mstelfs.smile.data.TimeoutIntakeContext
import at.ac.mstelfs.smile.data.TimeoutIntakeLesson
import at.ac.mstelfs.smile.data.TimeoutIntakePupil
import at.ac.mstelfs.smile.data.TimetableResponse
import at.ac.mstelfs.smile.data.User
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

data class SameDayIncidentsPrompt(
    val title: String,
    val message: String,
    val summaryLine: String,
)

private val ISO_DATE_REGEX = Regex("^\\d{4}-\\d{2}-\\d{2}$")
private val DE_AT_TIME_FORMATTER = DateTimeFormatter.ofPattern("HH:mm", Locale("de", "AT"))

/**
 * Mirrors `client/src/components/Schulalltag.tsx` (`onOpenIntake`) and
 * `server/src/routes/timeouts.ts` (`GET /api/timeouts/intake-context`).
 */
fun canOpenLernwerkstattIntake(
    user: User,
    isReadOnly: Boolean,
    timetable: TimetableResponse?,
): Boolean {
    if (isReadOnly || user.viewAs == true || user.role == "pupil") return false
    if (user.isSchoolLeadership || user.schoolWideBehaviour == true) return true
    val lesson = timetable?.currentLesson
    if (timetable?.isSchoolHours == true && lesson != null) {
        if (lesson.classId == 999 || lesson.className == "LW" || lesson.subjectCode == "LW") {
            return true
        }
    }
    return false
}

fun filterIntakePupils(
    pupils: List<TimeoutIntakePupil>,
    query: String,
    limit: Int = 24,
): List<TimeoutIntakePupil> {
    val needle = query.trim().lowercase(Locale.GERMAN)
    if (needle.isEmpty()) return pupils.take(limit)
    val terms = needle.split(Regex("\\s+")).filter { it.isNotEmpty() }
    return pupils
        .filter { pupil ->
            val haystack = "${pupil.fullName} ${pupil.className}".lowercase(Locale.GERMAN)
            terms.all { term -> haystack.contains(term) }
        }
        .take(limit)
}

fun findMatchingIntakeLesson(
    dayLessons: List<TimeoutIntakeLesson>,
    classId: Int,
    period: Int,
): TimeoutIntakeLesson? =
    dayLessons.firstOrNull { it.classId == classId && it.period == period }

fun suggestIntakeTeacherId(
    context: TimeoutIntakeContext,
    pupil: TimeoutIntakePupil,
    period: Int,
    currentTeacherId: Int?,
): Int? {
    val matching = findMatchingIntakeLesson(context.dayLessons, pupil.classId, period)
    if (matching != null && context.teachers.any { it.id == matching.teacherId }) {
        return matching.teacherId
    }
    if (currentTeacherId != null && context.teachers.any { it.id == currentTeacherId }) {
        return currentTeacherId
    }
    return context.teachers.firstOrNull()?.id
}

fun pupilInitials(fullName: String): String {
    val parts = fullName.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
    if (parts.isEmpty()) return "?"
    if (parts.size == 1) return parts[0].take(2).uppercase(Locale.GERMAN)
    return "${parts.first().first()}${parts.last().first()}".uppercase(Locale.GERMAN)
}

/**
 * Mirrors `formatSameDayIncidentsPrompt` in `client/src/components/schulalltag/dateHelpers.ts`.
 */
fun formatSameDayIncidentsPrompt(
    pupilName: String,
    dateStr: String,
    incidents: List<SameDayTimeoutIncident>,
    zoneId: ZoneId = ZoneId.systemDefault(),
): SameDayIncidentsPrompt {
    val formattedDate = if (ISO_DATE_REGEX.matches(dateStr)) {
        dateStr.split("-").reversed().joinToString(".")
    } else {
        dateStr
    }
    val entries = incidents.take(3).map { item ->
        val parsed = parseIso(item.sentAt)
        val timeLabel = parsed?.atZone(zoneId)?.format(DE_AT_TIME_FORMATTER).orEmpty()
        val teacher = item.sentByTeacherShort?.takeIf { it.isNotBlank() }
            ?: item.sentByTeacherName?.takeIf { it.isNotBlank() }
            ?: "Lehrkraft"
        val cleanNote = item.taskAssignment?.trim().orEmpty()
        val note = if (cleanNote.isNotEmpty()) " – „$cleanNote“" else ""
        val prefix = if (timeLabel.isNotEmpty()) "$timeLabel Uhr · " else ""
        "$prefix$teacher$note"
    }
    val extraCount = if (incidents.size > 3) " (+${incidents.size - 3} weitere)" else ""
    val summaryLine = "${entries.joinToString("; ")}$extraCount"
    val detailsSegment = if (summaryLine.isNotEmpty()) " ($summaryLine)" else ""
    return SameDayIncidentsPrompt(
        title = "Schüler*in für diesen Tag bereits gemeldet",
        summaryLine = summaryLine,
        message = "$pupilName ist für den $formattedDate bereits für ein Time-Out gemeldet$detailsSegment. Handelt es sich um denselben Vorfall?",
    )
}
