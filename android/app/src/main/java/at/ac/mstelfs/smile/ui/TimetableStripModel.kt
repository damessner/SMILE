package at.ac.mstelfs.smile.ui

import at.ac.mstelfs.smile.data.SchoolClass
import at.ac.mstelfs.smile.data.TimetableLesson
import at.ac.mstelfs.smile.data.TimetableResponse

enum class TimetableChipState {
    ACTIVE,
    NEXT,
    PAST,
    UPCOMING,
}

data class TimetableChipItem(
    val lesson: TimetableLesson,
    val label: String,
    val state: TimetableChipState,
    val isSwitchable: Boolean,
    val isSelected: Boolean,
    val isScrollTarget: Boolean,
)

fun formatTimetableChipLabel(lesson: TimetableLesson): String {
    val subject = lesson.subjectCode.trim()
    val className = lesson.className.trim()
    val subjectAndClass = if (
        subject.isNotEmpty() &&
        className.isNotEmpty() &&
        subject.equals(className, ignoreCase = true)
    ) {
        className
    } else {
        listOf(subject, className).filter { it.isNotEmpty() }.joinToString(" ")
    }
    val parts = mutableListOf("${lesson.period}. Std")
    if (subjectAndClass.isNotEmpty()) {
        parts.add(subjectAndClass)
    }
    val room = lesson.room?.trim().orEmpty()
    if (room.isNotEmpty()) {
        parts.add(room)
    }
    return parts.joinToString(" · ")
}

fun buildTimetableStripItems(
    timetable: TimetableResponse?,
    classes: List<SchoolClass>,
    selectedClassId: Int?,
): List<TimetableChipItem> {
    if (timetable == null || timetable.todayLessons.isEmpty()) {
        return emptyList()
    }

    val sortedLessons = timetable.todayLessons.sortedWith(
        compareBy<TimetableLesson> { it.period }.thenBy { it.id },
    )

    val switchableClassIds = classes
        .filter { it.name.trim().uppercase() != "LW" }
        .map { it.id }
        .toSet()

    val activeId = timetable.currentLesson?.id
    val nextId = timetable.nextLesson?.id
    val scrollTargetId = activeId ?: nextId

    return sortedLessons.map { lesson ->
        val state = when {
            activeId != null && lesson.id == activeId -> TimetableChipState.ACTIVE
            nextId != null && lesson.id == nextId -> TimetableChipState.NEXT
            lesson.period < timetable.period -> TimetableChipState.PAST
            else -> TimetableChipState.UPCOMING
        }

        val normalizedClassName = lesson.className.trim().uppercase()
        val isSwitchable = normalizedClassName != "LW" && lesson.classId in switchableClassIds
        val isSelected = isSwitchable && selectedClassId == lesson.classId

        TimetableChipItem(
            lesson = lesson,
            label = formatTimetableChipLabel(lesson),
            state = state,
            isSwitchable = isSwitchable,
            isSelected = isSelected,
            isScrollTarget = scrollTargetId != null && lesson.id == scrollTargetId,
        )
    }
}
