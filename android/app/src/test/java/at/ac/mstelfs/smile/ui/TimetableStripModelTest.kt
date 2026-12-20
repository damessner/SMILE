package at.ac.mstelfs.smile.ui

import at.ac.mstelfs.smile.data.SchoolClass
import at.ac.mstelfs.smile.data.TimetableLesson
import at.ac.mstelfs.smile.data.TimetableResponse
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TimetableStripModelTest {

    private fun makeClass(id: Int, name: String, grade: Int = 3) = SchoolClass(
        id = id,
        name = name,
        grade = grade,
    )

    private fun makeLesson(
        id: Int,
        period: Int,
        classId: Int,
        className: String,
        subjectCode: String,
        room: String? = null,
    ) = TimetableLesson(
        id = id,
        classId = classId,
        className = className,
        teacherId = 1,
        teacherShort = "MK",
        subjectCode = subjectCode,
        subjectName = subjectCode,
        room = room,
        dayOfWeek = 2,
        period = period,
    )

    @Test
    fun `returns empty list when timetable is null or todayLessons is empty`() {
        val emptyTimetable = TimetableResponse(
            isTeacher = true,
            dayOfWeek = 6,
            period = 1,
            periodInfo = null,
            isSchoolHours = false,
            currentLesson = null,
            nextLesson = null,
            todayLessons = emptyList(),
            weekLessonsCount = 0,
        )

        assertTrue(buildTimetableStripItems(null, listOf(makeClass(1, "3a")), 1).isEmpty())
        assertTrue(buildTimetableStripItems(emptyTimetable, listOf(makeClass(1, "3a")), 1).isEmpty())
    }

    @Test
    fun `sorts lessons by period, distinguishes all states, and disables LW or missing classes`() {
        val l1 = makeLesson(10, 1, 1, "1b", "M", "R04")
        val l3 = makeLesson(30, 3, 3, "3a", "D", "R12")
        val l4 = makeLesson(40, 4, 3, "3a", "D", "R12")
        val l5 = makeLesson(50, 5, 99, "LW", "LW", null)
        val l6 = makeLesson(60, 6, 404, "4c", "GS", "R02")

        val timetable = TimetableResponse(
            isTeacher = true,
            dayOfWeek = 2,
            period = 3,
            periodInfo = null,
            isSchoolHours = true,
            currentLesson = l3,
            nextLesson = l4,
            todayLessons = listOf(l5, l3, l1, l6, l4),
            weekLessonsCount = 20,
        )

        val items = buildTimetableStripItems(
            timetable = timetable,
            classes = listOf(makeClass(1, "1b", 1), makeClass(3, "3a", 3)),
            selectedClassId = 3,
        )

        assertEquals(listOf(1, 3, 4, 5, 6), items.map { it.lesson.period })

        assertEquals("1. Std · M 1b · R04", items[0].label)
        assertEquals(TimetableChipState.PAST, items[0].state)
        assertTrue(items[0].isSwitchable)
        assertFalse(items[0].isSelected)

        assertEquals("3. Std · D 3a · R12", items[1].label)
        assertEquals(TimetableChipState.ACTIVE, items[1].state)
        assertTrue(items[1].isSelected)
        assertTrue(items[1].isScrollTarget)

        assertEquals("4. Std · D 3a · R12", items[2].label)
        assertEquals(TimetableChipState.NEXT, items[2].state)
        assertTrue(items[2].isSelected)
        assertFalse(items[2].isScrollTarget)

        assertEquals("5. Std · LW", items[3].label)
        assertEquals(TimetableChipState.UPCOMING, items[3].state)
        assertFalse(items[3].isSwitchable)

        assertEquals("6. Std · GS 4c · R02", items[4].label)
        assertEquals(TimetableChipState.UPCOMING, items[4].state)
        assertFalse(items[4].isSwitchable)
    }

    @Test
    fun `keeps strip visible during break when currentLesson is null and targets nextLesson`() {
        val l1 = makeLesson(10, 1, 1, "1b", "M", "R04")
        val l3 = makeLesson(30, 3, 3, "3a", "D", "R12")

        val timetable = TimetableResponse(
            isTeacher = true,
            dayOfWeek = 2,
            period = 2,
            periodInfo = null,
            isSchoolHours = true,
            currentLesson = null,
            nextLesson = l3,
            todayLessons = listOf(l1, l3),
            weekLessonsCount = 16,
        )

        val items = buildTimetableStripItems(
            timetable = timetable,
            classes = listOf(makeClass(1, "1b"), makeClass(3, "3a")),
            selectedClassId = 1,
        )

        assertEquals(2, items.size)
        assertEquals(TimetableChipState.PAST, items[0].state)
        assertEquals(TimetableChipState.NEXT, items[1].state)
        assertTrue(items[1].isScrollTarget)
    }
}
