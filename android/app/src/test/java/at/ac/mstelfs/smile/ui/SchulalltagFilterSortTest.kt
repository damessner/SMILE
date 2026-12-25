package at.ac.mstelfs.smile.ui

import at.ac.mstelfs.smile.data.AssessmentRank
import at.ac.mstelfs.smile.data.BehaviorTag
import at.ac.mstelfs.smile.data.ClassCardItem
import at.ac.mstelfs.smile.data.ClassPupilsResponse
import at.ac.mstelfs.smile.data.PupilWithData
import at.ac.mstelfs.smile.data.SchoolClass
import at.ac.mstelfs.smile.data.SmileApi
import at.ac.mstelfs.smile.data.StatisticsResponse
import at.ac.mstelfs.smile.data.TimeoutHistoryPage
import at.ac.mstelfs.smile.data.TimeoutIncident
import at.ac.mstelfs.smile.data.TimetableResponse
import at.ac.mstelfs.smile.data.WebUntisAbsencesResponse
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SchulalltagFilterSortTest {

    private fun makePupil(
        id: Int,
        fullName: String,
        finalRank: String? = null,
        rankDemotionSteps: Int? = null,
    ) = PupilWithData(
        id = id,
        classId = 1,
        fullName = fullName,
        finalRank = finalRank,
        rankDemotionSteps = rankDemotionSteps,
    )

    private fun makeActiveIncident(id: String, pupilId: Int) = TimeoutIncident(
        id = id,
        pupilId = pupilId,
        classId = 1,
        sentAt = "2026-12-11T09:00:00Z",
        taskAssignment = "Aufgabe",
        kind = "timeout",
        status = "active",
    )

    @Test
    fun allSevenSortModesAndGermanAlphabeticalTieBreaking() {
        val anna = makePupil(id = 1, fullName = "Anna Bauer", finalRank = "Geselle")
        val aerger = makePupil(id = 2, fullName = "Ärger Clara", finalRank = "Meister")
        val berta = makePupil(id = 3, fullName = "Berta Gruber", finalRank = "Meister", rankDemotionSteps = 1) // effective Geselle
        val oemer = makePupil(id = 4, fullName = "Ömer Kaya", finalRank = "Lehrling")
        val peter = makePupil(id = 5, fullName = "Peter Moser", finalRank = null) // Ausstehend

        val pupils = listOf(peter, berta, oemer, aerger, anna)
        val summaries = mapOf(
            1 to PupilRowSummary(greenCount = 4, yellowCount = 0, redCount = 0, timeoutCount = 0),
            2 to PupilRowSummary(greenCount = 1, yellowCount = 2, redCount = 0, timeoutCount = 0),
            3 to PupilRowSummary(greenCount = 1, yellowCount = 1, redCount = 2, timeoutCount = 0),
            4 to PupilRowSummary(
                greenCount = 0,
                yellowCount = 1,
                redCount = 1,
                timeoutCount = 2,
                activeIncident = makeActiveIncident("t4", 4),
            ),
            5 to PupilRowSummary(greenCount = 4, yellowCount = 0, redCount = 0, timeoutCount = 1),
        )

        // 1. Name (A–Z) with German umlaut collation: Anna < Ärger < Berta < Ömer < Peter
        assertEquals(
            listOf(1, 2, 3, 4, 5),
            filterAndSortPupils(pupils, summaries, null, "", SchulalltagPupilFilter.All, PupilSortMode.Name).map { it.id },
        )

        // 2. Rank (Meister > Geselle > Lehrling > Ausstehend) with German tie-break
        assertEquals(
            listOf(2, 1, 3, 4, 5),
            filterAndSortPupils(pupils, summaries, null, "", SchulalltagPupilFilter.All, PupilSortMode.Rank).map { it.id },
        )

        // 3. Green cards descending (4: Anna, Peter; 1: Ärger, Berta; 0: Ömer)
        assertEquals(
            listOf(1, 5, 2, 3, 4),
            filterAndSortPupils(pupils, summaries, null, "", SchulalltagPupilFilter.All, PupilSortMode.Green).map { it.id },
        )

        // 4. Yellow cards descending (2: Ärger; 1: Berta, Ömer; 0: Anna, Peter)
        assertEquals(
            listOf(2, 3, 4, 1, 5),
            filterAndSortPupils(pupils, summaries, null, "", SchulalltagPupilFilter.All, PupilSortMode.Yellow).map { it.id },
        )

        // 5. Red cards descending (2: Berta; 1: Ömer; 0: Anna, Ärger, Peter)
        assertEquals(
            listOf(3, 4, 1, 2, 5),
            filterAndSortPupils(pupils, summaries, null, "", SchulalltagPupilFilter.All, PupilSortMode.Red).map { it.id },
        )

        // 6. Time-Outs descending (2: Ömer; 1: Peter; 0: Anna, Ärger, Berta)
        assertEquals(
            listOf(4, 5, 1, 2, 3),
            filterAndSortPupils(pupils, summaries, null, "", SchulalltagPupilFilter.All, PupilSortMode.Timeout).map { it.id },
        )

        // 7. Incidents = yellow + red + timeout (4: Ömer, 3: Berta, 2: Ärger, 1: Peter, 0: Anna)
        assertEquals(
            listOf(4, 3, 2, 5, 1),
            filterAndSortPupils(pupils, summaries, null, "", SchulalltagPupilFilter.All, PupilSortMode.Incidents).map { it.id },
        )
    }

    @Test
    fun flaggedAndLernwerkstattPredicatesAndLiveCounts() {
        val pClean = makePupil(id = 1, fullName = "Clean", finalRank = "Meister")
        val pYellow = makePupil(id = 2, fullName = "Yellow", finalRank = "Geselle")
        val pRed = makePupil(id = 3, fullName = "Red", finalRank = "Lehrling")
        val pActiveLw = makePupil(id = 4, fullName = "Active LW", finalRank = "Meister")
        val pResolvedTimeout = makePupil(id = 5, fullName = "Resolved Timeout", finalRank = null)

        val pupils = listOf(pClean, pYellow, pRed, pActiveLw, pResolvedTimeout)
        val summaries = mapOf(
            1 to PupilRowSummary(greenCount = 3),
            2 to PupilRowSummary(yellowCount = 1),
            3 to PupilRowSummary(redCount = 1),
            4 to PupilRowSummary(timeoutCount = 1, activeIncident = makeActiveIncident("t4", 4)),
            5 to PupilRowSummary(timeoutCount = 2, activeIncident = null),
        )

        assertFalse(isPupilFlagged(summaries.getValue(1)))
        assertTrue(isPupilFlagged(summaries.getValue(2)))
        assertTrue(isPupilFlagged(summaries.getValue(3)))
        assertTrue(isPupilFlagged(summaries.getValue(4)))
        assertFalse(isPupilFlagged(summaries.getValue(5)))

        assertFalse(isPupilInLernwerkstatt(summaries.getValue(2)))
        assertTrue(isPupilInLernwerkstatt(summaries.getValue(4)))
        assertFalse(isPupilInLernwerkstatt(summaries.getValue(5)))

        val counts = computePupilFilterCounts(pupils, summaries, subjectCode = null)
        assertEquals(5, counts.all)
        assertEquals(3, counts.flagged)
        assertEquals(1, counts.lernwerkstatt)
        assertEquals(2, counts.meister)
        assertEquals(1, counts.geselle)
        assertEquals(1, counts.lehrling)

        assertEquals(
            listOf(4, 3, 2),
            filterAndSortPupils(pupils, summaries, null, "", SchulalltagPupilFilter.Flagged, PupilSortMode.Name).map { it.id },
        )
        assertEquals(
            listOf(4),
            filterAndSortPupils(pupils, summaries, null, "", SchulalltagPupilFilter.Lernwerkstatt, PupilSortMode.Name).map { it.id },
        )
    }

    @Test
    fun sortModePersistsAcrossRestartsAndClassSwitchesWhileTransientFiltersReset() = runBlocking {
        val prefs = InMemoryPupilSortPreferences()
        val api = MinimalFakeSmileApi()

        val vm1 = SchulalltagViewModel(api, prefs)
        vm1.ensureInitialLoaded()
        vm1.selectSortMode(PupilSortMode.Incidents)
        vm1.selectFilter(SchulalltagPupilFilter.Flagged)
        vm1.updateSearchQuery("Lukas")

        assertEquals(PupilSortMode.Incidents, vm1.uiState.value.sortMode)
        assertEquals(SchulalltagPupilFilter.Flagged, vm1.uiState.value.selectedFilter)

        // Switching classes clears transient status/rank/search filters but keeps sort mode.
        vm1.selectClass(2)
        assertEquals(PupilSortMode.Incidents, vm1.uiState.value.sortMode)
        assertEquals(SchulalltagPupilFilter.All, vm1.uiState.value.selectedFilter)
        assertEquals(null, vm1.uiState.value.selectedRankFilter)
        assertEquals("", vm1.uiState.value.searchQuery)

        // Simulated app restart reads persisted sort mode from preferences.
        val vm2 = SchulalltagViewModel(api, prefs)
        assertEquals(PupilSortMode.Incidents, vm2.uiState.value.sortMode)
        assertEquals(SchulalltagPupilFilter.All, vm2.uiState.value.selectedFilter)

        // One-tap reset clears search and active filter without touching sort mode.
        vm2.selectFilter(SchulalltagPupilFilter.Meister)
        vm2.updateSearchQuery("Anna")
        assertEquals(AssessmentRank.Meister, vm2.uiState.value.selectedRankFilter)
        vm2.resetFilters()
        assertEquals(SchulalltagPupilFilter.All, vm2.uiState.value.selectedFilter)
        assertEquals(null, vm2.uiState.value.selectedRankFilter)
        assertEquals("", vm2.uiState.value.searchQuery)
        assertEquals(PupilSortMode.Incidents, vm2.uiState.value.sortMode)
    }

    @Test
    fun sortModeStorageKeyRoundTripAndFallback() {
        assertEquals(7, PupilSortMode.entries.size)
        for (mode in PupilSortMode.entries) {
            assertEquals(mode, PupilSortMode.fromStorageKey(mode.storageKey))
        }
        assertEquals(PupilSortMode.Name, PupilSortMode.fromStorageKey("invalid_key"))
        assertEquals(PupilSortMode.Name, PupilSortMode.fromStorageKey(null))
    }

    private class MinimalFakeSmileApi : SmileApi {
        override suspend fun getClasses(): List<SchoolClass> = listOf(
            SchoolClass(id = 1, name = "3a"),
            SchoolClass(id = 2, name = "3b"),
        )

        override suspend fun getCurrentTimetable(day: Int?, period: Int?): TimetableResponse = TimetableResponse(
            isTeacher = true,
            dayOfWeek = 1,
            period = 2,
            isSchoolHours = true,
            weekLessonsCount = 0,
        )

        override suspend fun getClassPupils(classId: Int): ClassPupilsResponse = ClassPupilsResponse(
            pupils = listOf(PupilWithData(id = 100 + classId, classId = classId, fullName = "Max Muster")),
        )

        override suspend fun getClassCards(classId: Int): List<ClassCardItem> = emptyList()
        override suspend fun getClassTimeouts(classId: Int): List<TimeoutIncident> = emptyList()
        override suspend fun getActiveTimeouts(): List<TimeoutIncident> = emptyList()
        override suspend fun getTimeoutHistory(): List<TimeoutIncident> = emptyList()
        override suspend fun getTimeoutHistory(
            q: String?,
            from: String?,
            to: String?,
            limit: Int,
            offset: Int,
            includeMeta: Boolean,
        ): TimeoutHistoryPage = TimeoutHistoryPage(
            items = emptyList(),
            total = 0,
            limit = limit,
            offset = offset,
            hasMore = false,
        )
        override suspend fun getBehaviorTags(targetType: String?): List<BehaviorTag> = emptyList()
        override suspend fun getStatistics(classId: String): StatisticsResponse =
            throw UnsupportedOperationException()
        override suspend fun getWebUntisAbsences(date: String, classId: Int?): WebUntisAbsencesResponse =
            WebUntisAbsencesResponse(absences = emptyList())
    }
}
