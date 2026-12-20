package at.ac.mstelfs.smile.data

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TeachingGroupFilterTest {

    private val json = Json { ignoreUnknownKeys = true }

    private fun makePupil(
        id: Int,
        fullName: String,
        assignedTeachers: Map<String, List<Int>>? = null,
        assignedGroups: Map<String, String>? = null,
    ): PupilWithData = PupilWithData(
        id = id,
        classId = 3,
        fullName = fullName,
        assignedTeachers = assignedTeachers,
        assignedGroups = assignedGroups,
    )

    @Test
    fun pupilWithDataDecodesAssignedTeachersAndGroups() {
        val raw = """
            {
              "id": 1,
              "classId": 3,
              "fullName": "Lena Gruber",
              "assignedTeachers": { "E": [10, 12] },
              "assignedGroups": { "E": "E-G1" }
            }
        """.trimIndent()
        val decoded = json.decodeFromString<PupilWithData>(raw)
        assertEquals(listOf(10, 12), decoded.assignedTeachers?.get("E"))
        assertEquals("E-G1", decoded.assignedGroups?.get("E"))

        val legacyRaw = """{"id": 2, "classId": 3, "fullName": "Jonas Hofer"}"""
        val legacyDecoded = json.decodeFromString<PupilWithData>(legacyRaw)
        assertNull(legacyDecoded.assignedTeachers)
        assertNull(legacyDecoded.assignedGroups)
    }

    @Test
    fun splitSubjectDetectionAndStrictSubsetFiltering() {
        val roster = listOf(
            makePupil(1, "Lena Gruber", mapOf("E" to listOf(10), "M" to listOf(10, 20)), mapOf("E" to "E-G1")),
            makePupil(2, "Jonas Hofer", mapOf("E" to listOf(10), "M" to listOf(10, 20)), mapOf("E" to "E-G1")),
            makePupil(3, "Lukas Moser", mapOf("E" to listOf(20), "M" to listOf(10, 20)), mapOf("E" to "E-G2")),
            makePupil(4, "Mia Leitner", mapOf("E" to listOf(20), "M" to listOf(10, 20)), mapOf("E" to "E-G2")),
        )

        assertTrue(TeachingGroupFilter.isSubjectSplit(roster, "E"))
        assertFalse(TeachingGroupFilter.isSubjectSplit(roster, "D"))
        assertFalse(TeachingGroupFilter.isSubjectSplit(roster, null))

        val myScope = TeachingGroupFilter.resolveScope(roster, "E", 10, TeachingGroupFilterMode.MY_GROUP)
        assertTrue(myScope.isSplit)
        assertTrue(myScope.canFilter)
        assertTrue(myScope.isGroupFilterActive)
        assertEquals(2, myScope.myGroupCount)
        assertEquals(4, myScope.totalCount)
        assertEquals(listOf(1, 2), myScope.scopedPupils.map { it.id })

        val allScope = TeachingGroupFilter.resolveScope(roster, "E", 10, TeachingGroupFilterMode.ALL)
        assertTrue(allScope.canFilter)
        assertFalse(allScope.isGroupFilterActive)
        assertEquals(listOf(1, 2, 3, 4), allScope.scopedPupils.map { it.id })
    }

    @Test
    fun fallbackToFullClassForZeroAllOrMissingTeacher() {
        val roster = listOf(
            makePupil(1, "Lena Gruber", mapOf("E" to listOf(10), "M" to listOf(10)), mapOf("E" to "E-G1")),
            makePupil(2, "Lukas Moser", mapOf("E" to listOf(20), "M" to listOf(10)), mapOf("E" to "E-G2")),
        )

        // Substitute teacher (0 assigned pupils)
        val subScope = TeachingGroupFilter.resolveScope(roster, "E", 99, TeachingGroupFilterMode.MY_GROUP)
        assertTrue(subScope.isSplit)
        assertFalse(subScope.canFilter)
        assertFalse(subScope.isGroupFilterActive)
        assertEquals(listOf(1, 2), subScope.scopedPupils.map { it.id })

        // Teacher assigned to all pupils
        val fullScope = TeachingGroupFilter.resolveScope(roster, "M", 10, TeachingGroupFilterMode.MY_GROUP)
        assertFalse(fullScope.canFilter)
        assertEquals(listOf(1, 2), fullScope.scopedPupils.map { it.id })

        // Missing teacherId
        val noTeacherScope = TeachingGroupFilter.resolveScope(roster, "E", null, TeachingGroupFilterMode.MY_GROUP)
        assertFalse(noTeacherScope.canFilter)
        assertEquals(listOf(1, 2), noTeacherScope.scopedPupils.map { it.id })
    }

    @Test
    fun groupSearchAndGroupScopedBulkSelectionSkipsAbsentPupils() {
        val roster = listOf(
            makePupil(1, "Lena Gruber", mapOf("E" to listOf(10)), mapOf("E" to "E-G1")),
            makePupil(2, "Jonas Hofer", mapOf("E" to listOf(10)), mapOf("E" to "E-G1")),
            makePupil(3, "Lukas Moser", mapOf("E" to listOf(20)), mapOf("E" to "E-G2")),
        )

        assertTrue(TeachingGroupFilter.matchesSearch(roster[0], "e-g1", "E"))
        assertFalse(TeachingGroupFilter.matchesSearch(roster[0], "E-G2", "E"))
        assertEquals("E-G2", TeachingGroupFilter.groupLabel(roster[2], "E"))

        val scope = TeachingGroupFilter.resolveScope(roster, "E", 10, TeachingGroupFilterMode.MY_GROUP)
        // Pupil 2 (in E-G1) is absent; pupil 3 (in E-G2) is excluded by teaching-group filter.
        val selectedIds = AbsenceEvaluator.selectWholeClassPresentIds(
            filteredPupilIds = scope.scopedPupils.map { it.id },
            activeAbsenceIds = setOf(2),
            maxBulkSelection = 60,
        )
        assertEquals(listOf(1), selectedIds)

        val skipped = AbsenceEvaluator.computeSkippedAbsentIds(
            baseFilteredPupilIds = scope.scopedPupils.map { it.id },
            activeAbsenceIds = setOf(2, 3),
            selectedIds = selectedIds.toSet(),
            wholeClassSelectionActive = true,
        )
        assertEquals(listOf(2), skipped)
    }
}
