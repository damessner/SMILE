package at.ac.mstelfs.smile.ui

import at.ac.mstelfs.smile.data.ClassCardItem
import at.ac.mstelfs.smile.data.PupilBehaviorActionItem
import at.ac.mstelfs.smile.data.TeacherInfo
import at.ac.mstelfs.smile.data.TimeoutIncident
import at.ac.mstelfs.smile.data.User
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneOffset

class PupilHistoryLogicTest {

    private val sampleCards = listOf(
        ClassCardItem(
            id = "c-green",
            pupilId = 101,
            classId = 1,
            teacherId = 10,
            teacherShort = "MUE",
            teacherName = "Anna Müller",
            cardType = "green",
            tagId = "tag-help",
            tagLabel = "Hilfsbereit",
            note = "Hat Mitschüler unterstützt",
            createdAt = "2026-04-02T08:30:00Z",
        ),
        ClassCardItem(
            id = "c-yellow",
            pupilId = 101,
            classId = 1,
            teacherId = 11,
            teacherShort = "HUB",
            teacherName = "Stefan Huber",
            cardType = "yellow",
            tagId = "tag-disturb",
            tagLabel = "Unterricht gestört",
            note = "Zwischenrufe im Plenum",
            createdAt = "2026-04-10T10:15:00Z",
        ),
        ClassCardItem(
            id = "c-red",
            pupilId = 101,
            classId = 1,
            teacherId = 12,
            teacherShort = "WAL",
            teacherName = "Lisa Walser",
            cardType = "red",
            tagId = null,
            tagLabel = null,
            note = "Respektloses Verhalten",
            createdAt = "2026-04-18T11:00:00Z",
        ),
    )

    private val sampleTimeouts = listOf(
        TimeoutIncident(
            id = "t-timeout",
            pupilId = 101,
            classId = 1,
            sentByTeacherId = 10,
            sentAt = "2026-04-05T09:00:00Z",
            taskAssignment = "Arbeitsblatt Seite 12",
            tagId = "tag-disturb",
            tagLabel = "Unterricht gestört",
            kind = "timeout",
            status = "resolved",
            sentByShort = "MUE",
            resolutionNote = "Ruhig fertiggestellt",
        ),
        TimeoutIncident(
            id = "t-cooldown",
            pupilId = 101,
            classId = 1,
            sentByTeacherId = 11,
            sentAt = "2026-04-15T13:20:00Z",
            taskAssignment = "Kurze Pause zum Beruhigen",
            tagId = "tag-break",
            tagLabel = "Auszeit benötigt",
            kind = "cooldown",
            status = "resolved",
            sentByShort = "HUB",
            resolutionNote = null,
        ),
    )

    @Test
    fun filterHistoryWithDefaultStateReturnsAllEntries() {
        val result = PupilHistoryLogic.filterHistory(
            cards = sampleCards,
            timeouts = sampleTimeouts,
            filter = PupilHistoryFilterState(),
            zoneId = ZoneOffset.UTC,
        )
        assertEquals(3, result.cards.size)
        assertEquals(2, result.timeouts.size)
    }

    @Test
    fun filterHistorySupportsMultiSelectTypes() {
        val filter = PupilHistoryFilterState(
            types = setOf(PupilHistoryEntryType.Green, PupilHistoryEntryType.Cooldown),
        )
        val result = PupilHistoryLogic.filterHistory(
            cards = sampleCards,
            timeouts = sampleTimeouts,
            filter = filter,
            zoneId = ZoneOffset.UTC,
        )
        assertEquals(listOf("c-green"), result.cards.map { it.id })
        assertEquals(listOf("t-cooldown"), result.timeouts.map { it.id })
    }

    @Test
    fun filterHistoryRespectsInclusiveStartAndEndDates() {
        val filter = PupilHistoryFilterState(
            startDate = LocalDate.of(2026, 4, 5),
            endDate = LocalDate.of(2026, 4, 15),
        )
        val result = PupilHistoryLogic.filterHistory(
            cards = sampleCards,
            timeouts = sampleTimeouts,
            filter = filter,
            zoneId = ZoneOffset.UTC,
        )
        assertEquals(listOf("c-yellow"), result.cards.map { it.id })
        assertEquals(listOf("t-timeout", "t-cooldown"), result.timeouts.map { it.id })
    }

    @Test
    fun filterHistoryFiltersByTagIdAcrossCardsAndTimeouts() {
        val filter = PupilHistoryFilterState(tagId = "tag-disturb")
        val result = PupilHistoryLogic.filterHistory(
            cards = sampleCards,
            timeouts = sampleTimeouts,
            filter = filter,
            zoneId = ZoneOffset.UTC,
        )
        assertEquals(listOf("c-yellow"), result.cards.map { it.id })
        assertEquals(listOf("t-timeout"), result.timeouts.map { it.id })
    }

    @Test
    fun filterHistoryMatchesKeywordCaseInsensitivelyAcrossFields() {
        val byNote = PupilHistoryLogic.filterHistory(
            cards = sampleCards,
            timeouts = sampleTimeouts,
            filter = PupilHistoryFilterState(query = "arbeitsblatt"),
            zoneId = ZoneOffset.UTC,
        )
        assertTrue(byNote.cards.isEmpty())
        assertEquals(listOf("t-timeout"), byNote.timeouts.map { it.id })

        val byTeacherShort = PupilHistoryLogic.filterHistory(
            cards = sampleCards,
            timeouts = sampleTimeouts,
            filter = PupilHistoryFilterState(query = "hub"),
            zoneId = ZoneOffset.UTC,
        )
        assertEquals(listOf("c-yellow"), byTeacherShort.cards.map { it.id })
        assertEquals(listOf("t-cooldown"), byTeacherShort.timeouts.map { it.id })
    }

    @Test
    fun filterStateResetClearsAllActiveFilters() {
        val active = PupilHistoryFilterState(
            types = setOf(PupilHistoryEntryType.Red),
            startDate = LocalDate.of(2026, 4, 1),
            endDate = LocalDate.of(2026, 4, 30),
            tagId = "tag-help",
            query = "test",
        )
        assertTrue(active.hasActiveFilters)
        assertEquals(5, active.activeFilterCount)

        val reset = active.reset()
        assertFalse(reset.hasActiveFilters)
        assertEquals(0, reset.activeFilterCount)
    }

    @Test
    fun availableHistoryTagsDeduplicatesAndSortsAlphabetically() {
        val tags = PupilHistoryLogic.availableHistoryTags(sampleCards, sampleTimeouts)
        assertEquals(
            listOf("Auszeit benötigt", "Hilfsbereit", "Unterricht gestört"),
            tags.map { it.label },
        )
    }

    @Test
    fun canRecordMeasureBlocksReadOnlyArchivedAndPupilRole() {
        val teacher = User(id = "u1", username = "mue", role = "teacher", teacherId = 10)
        val pupil = User(id = "u2", username = "p1", role = "pupil", teacherId = null)

        assertTrue(PupilHistoryLogic.canRecordMeasure(teacher, isReadOnly = false, isArchived = false))
        assertFalse(PupilHistoryLogic.canRecordMeasure(teacher, isReadOnly = true, isArchived = false))
        assertFalse(PupilHistoryLogic.canRecordMeasure(teacher, isReadOnly = false, isArchived = true))
        assertFalse(PupilHistoryLogic.canRecordMeasure(pupil, isReadOnly = false, isArchived = false))
        assertFalse(PupilHistoryLogic.canRecordMeasure(null, isReadOnly = false, isArchived = false))
    }

    @Test
    fun canDeleteMeasureEnforcesAuthorKvHeadmasterAndAdminRules() {
        val action = PupilBehaviorActionItem(
            id = "act-1",
            stageLevel = 2,
            stageTitle = "Stufe 2",
            status = "completed",
            teacherId = 10,
        )
        val author = User(id = "u1", username = "mue", role = "teacher", teacherId = 10, teacher = TeacherInfo(10, "MUE", "Anna Müller"))
        val otherTeacher = User(id = "u2", username = "hub", role = "teacher", teacherId = 11, teacher = TeacherInfo(11, "HUB", "Stefan Huber"))
        val headmasterSlc = User(id = "u3", username = "slc", role = "teacher", teacherId = 20, teacher = TeacherInfo(20, "SLC", "Schulleitung"))
        val headmasterMed = User(id = "u4", username = "med", role = "teacher", teacherId = 21, teacher = TeacherInfo(21, "MED", "Stellvertretung"))
        val admin = User(id = "u5", username = "admin", role = "admin", teacherId = null)
        val pupil = User(id = "u6", username = "pupil", role = "pupil", teacherId = null)

        assertTrue(PupilHistoryLogic.canDeleteMeasure(author, action, isReadOnly = false, isArchived = false, isKv = false))
        assertFalse(PupilHistoryLogic.canDeleteMeasure(otherTeacher, action, isReadOnly = false, isArchived = false, isKv = false))
        assertTrue(PupilHistoryLogic.canDeleteMeasure(otherTeacher, action, isReadOnly = false, isArchived = false, isKv = true))
        assertTrue(PupilHistoryLogic.canDeleteMeasure(headmasterSlc, action, isReadOnly = false, isArchived = false, isKv = false))
        assertTrue(PupilHistoryLogic.canDeleteMeasure(headmasterMed, action, isReadOnly = false, isArchived = false, isKv = false))
        assertTrue(PupilHistoryLogic.canDeleteMeasure(admin, action, isReadOnly = false, isArchived = false, isKv = false))
        assertFalse(PupilHistoryLogic.canDeleteMeasure(pupil, action, isReadOnly = false, isArchived = false, isKv = true))

        // Read-only or archived always blocks deletion
        assertFalse(PupilHistoryLogic.canDeleteMeasure(admin, action, isReadOnly = true, isArchived = false, isKv = true))
        assertFalse(PupilHistoryLogic.canDeleteMeasure(admin, action, isReadOnly = false, isArchived = true, isKv = true))
    }
}
