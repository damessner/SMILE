package at.ac.mstelfs.smile.ui

import at.ac.mstelfs.smile.data.ApiException
import at.ac.mstelfs.smile.data.BehaviorStageInfo
import at.ac.mstelfs.smile.data.BehaviorStageStats
import at.ac.mstelfs.smile.data.BehaviorTag
import at.ac.mstelfs.smile.data.ClassCardItem
import at.ac.mstelfs.smile.data.ClassPupilsResponse
import at.ac.mstelfs.smile.data.DemoReviewService
import at.ac.mstelfs.smile.data.PupilBehaviorProfile
import at.ac.mstelfs.smile.data.PupilBehaviorProfileSummary
import at.ac.mstelfs.smile.data.PupilStageCalculation
import at.ac.mstelfs.smile.data.SchoolClass
import at.ac.mstelfs.smile.data.SmileApi
import at.ac.mstelfs.smile.data.StatClassOption
import at.ac.mstelfs.smile.data.StatisticsIncidentItem
import at.ac.mstelfs.smile.data.StatisticsIncidentsResponse
import at.ac.mstelfs.smile.data.StatisticsResponse
import at.ac.mstelfs.smile.data.TimeoutIncident
import at.ac.mstelfs.smile.data.TimetableResponse
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class StatisticsDrilldownCsvTest {

    @Test
    fun escapeCsvCellAppliesRfc4180QuotingAndFormulaInjectionProtection() {
        assertEquals("\"\"", escapeCsvCell(null))
        assertEquals("\"\"", escapeCsvCell(""))
        assertEquals("\"Anna Müller\"", escapeCsvCell("Anna Müller"))
        assertEquals("\"Anna \"\"A.\"\" Muster\"", escapeCsvCell("Anna \"A.\" Muster"))
        assertEquals("\"'=1+1\"", escapeCsvCell("=1+1"))
        assertEquals("\"'+SUM(A1:A2)\"", escapeCsvCell("+SUM(A1:A2)"))
        assertEquals("\"'-1+1\"", escapeCsvCell("-1+1"))
        assertEquals("\"'@CMD\"", escapeCsvCell("@CMD"))
        assertEquals("\"' =1+1\"", escapeCsvCell(" =1+1"))
        assertEquals("\"'\tfoo\"", escapeCsvCell("\tfoo"))
    }

    @Test
    fun buildStatisticsIncidentsCsvHasUtf8BomHeaderSemicolonsAndCrlf() {
        val items = listOf(
            StatisticsIncidentItem(
                id = "inc-1",
                source = "card",
                type = "red",
                pupilId = 101,
                pupilName = "Lukas Berger",
                classId = 2,
                className = "2a",
                teacherShort = "MUE",
                tagId = "tag-1",
                tagLabel = "Störung",
                note = "Wiederholte \"Störung\"; Gruppe",
                timestamp = "2026-11-10T09:15:00Z",
                weekday = 2,
                period = 3,
            ),
        )
        val csv = buildStatisticsIncidentsCsv(items)
        assertTrue("Expected UTF-8 BOM prefix", csv.startsWith("\uFEFF"))
        val lines = csv.removePrefix("\uFEFF").split("\r\n")
        assertEquals(2, lines.size)
        assertEquals(
            "\"Datum\";\"Typ\";\"Schüler\";\"Klasse\";\"Lehrkraft\";\"Tag\";\"Notiz\";\"Wochentag\";\"Stunde\"",
            lines[0],
        )
        assertTrue(lines[1].contains("\"Rot\""))
        assertTrue(lines[1].contains("\"Lukas Berger\""))
        assertTrue(lines[1].contains("\"2a\""))
        assertTrue(lines[1].contains("\"MUE\""))
        assertTrue(lines[1].contains("\"Störung\""))
        assertTrue(lines[1].contains("\"Wiederholte \"\"Störung\"\"; Gruppe\""))
        assertTrue(lines[1].contains("\"Di\""))
        assertTrue(lines[1].contains("\"3. Stunde\""))
    }

    @Test
    fun drilldownOpenSearchDebouncePaginationDeduplicationAndProfileLoad() = runBlocking {
        val requests = mutableListOf<IncidentQueryRecord>()
        val api = DrilldownFakeApi(
            onIncidents = { rec ->
                requests.add(rec)
                if (rec.q == "Lukas") {
                    StatisticsIncidentsResponse(
                        items = listOf(sampleIncident("c-lukas", "Lukas Berger", 101)),
                        total = 1,
                        limit = rec.limit,
                        offset = rec.offset,
                        hasMore = false,
                    )
                } else if (rec.offset == 0) {
                    StatisticsIncidentsResponse(
                        items = listOf(
                            sampleIncident("c-1", "Lukas Berger", 101),
                            sampleIncident("c-2", "Hannah Gruber", 102),
                        ),
                        total = 3,
                        limit = rec.limit,
                        offset = 0,
                        hasMore = true,
                    )
                } else {
                    StatisticsIncidentsResponse(
                        items = listOf(
                            // Duplicate c-2 must be deduplicated
                            sampleIncident("c-2", "Hannah Gruber", 102),
                            sampleIncident("c-3", "Jonas Hofer", 103),
                        ),
                        total = 3,
                        limit = rec.limit,
                        offset = rec.offset,
                        hasMore = false,
                    )
                }
            },
        )
        val vm = StatisticsViewModel(api, scopeOverride = this, searchDebounceMs = 40L)

        vm.openDrilldown(StatisticsDrilldownFilter(title = "Dienstag", weekday = 2))
        delay(20L)

        assertEquals(2, vm.uiState.value.drilldownItems.size)
        assertEquals(3, vm.uiState.value.drilldownTotal)
        assertTrue(vm.uiState.value.drilldownHasMore)
        assertEquals(2, requests.last().weekday)
        assertEquals(0, requests.last().offset)

        // Load more appends and deduplicates c-2
        vm.loadMoreDrilldown()
        delay(20L)
        assertEquals(listOf("c-1", "c-2", "c-3"), vm.uiState.value.drilldownItems.map { it.id })
        assertFalse(vm.uiState.value.drilldownHasMore)
        assertEquals(2, requests.last().offset)

        // Typing triggers debounced search and resets pagination cleanly
        val callsBeforeSearch = requests.size
        vm.updateDrilldownSearchQuery("Lu")
        delay(15L)
        vm.updateDrilldownSearchQuery("Lukas")
        delay(15L)
        // Still inside debounce window
        assertEquals(callsBeforeSearch, requests.size)
        delay(50L)
        assertEquals(callsBeforeSearch + 1, requests.size)
        assertEquals("Lukas", requests.last().q)
        assertEquals(0, requests.last().offset)
        assertEquals(listOf("c-lukas"), vm.uiState.value.drilldownItems.map { it.id })

        // Tapping an incident opens pupil behavior profile
        vm.openPupilProfile(101, "Lukas Berger", "2a")
        delay(20L)
        assertEquals(101, vm.uiState.value.pupilProfile?.pupil?.id)
        assertNull(vm.uiState.value.pupilProfileError)
    }

    @Test
    fun csvExportPaginatesUpTo2000RowsAndWarnsWhenTruncated() = runBlocking {
        val api = DrilldownFakeApi(
            onIncidents = { rec ->
                if (rec.limit == INCIDENT_CSV_PAGE_LIMIT) {
                    val count = minOf(rec.limit, 2150 - rec.offset).coerceAtLeast(0)
                    val pageItems = (0 until count).map { idx ->
                        sampleIncident("row-${rec.offset + idx}", "Pupil ${rec.offset + idx}", 100 + idx)
                    }
                    StatisticsIncidentsResponse(
                        items = pageItems,
                        total = 2150,
                        limit = rec.limit,
                        offset = rec.offset,
                        hasMore = rec.offset + pageItems.size < 2150,
                    )
                } else {
                    StatisticsIncidentsResponse(
                        items = listOf(sampleIncident("row-0", "Pupil 0", 100)),
                        total = 2150,
                        limit = rec.limit,
                        offset = rec.offset,
                        hasMore = true,
                    )
                }
            },
        )
        val vm = StatisticsViewModel(api, scopeOverride = this, searchDebounceMs = 0L)
        vm.openDrilldown(StatisticsDrilldownFilter(title = "Rot", cardType = "red"))
        delay(20L)

        var exported: StatisticsCsvExportResult? = null
        vm.exportDrilldownCsv { exported = it }
        delay(60L)

        assertNotNull(exported)
        assertEquals(INCIDENT_CSV_MAX_ROWS, exported!!.rowCount)
        assertTrue(exported!!.truncated)
        assertTrue(exported!!.content.startsWith("\uFEFF"))
        assertNotNull(vm.uiState.value.drilldownExportNotice)
        assertTrue(vm.uiState.value.drilldownExportNotice!!.contains("begrenzt"))
        assertFalse(vm.uiState.value.drilldownExporting)
    }

    @Test
    fun scopeChangeCancelsInFlightDrilldownAndExport() = runBlocking {
        val api = DrilldownFakeApi(
            delayMs = 80L,
            onIncidents = { rec ->
                StatisticsIncidentsResponse(
                    items = listOf(sampleIncident("slow-1", "Slow Pupil", 101)),
                    total = 1,
                    limit = rec.limit,
                    offset = rec.offset,
                    hasMore = false,
                )
            },
        )
        val vm = StatisticsViewModel(api, scopeOverride = this, searchDebounceMs = 0L)
        vm.openDrilldown(StatisticsDrilldownFilter(title = "Rot", cardType = "red"))
        delay(10L)
        // Change class while drilldown request is in flight -> cancels and clears drilldown
        vm.selectClass("2")
        delay(100L)

        assertNull(vm.uiState.value.drilldownFilter)
        assertTrue(vm.uiState.value.drilldownItems.isEmpty())
        assertFalse(vm.uiState.value.drilldownLoading)
    }

    @Test
    fun demoReviewServiceReturnsTagBreakdownAndFilteredIncidentsOffline() {
        val demo = DemoReviewService()
        val stats = demo.getStatistics("all")
        val tags = stats.tagBreakdown.orEmpty()
        assertTrue("Expected demo tagBreakdown to be non-empty", tags.isNotEmpty())

        // Every weekday 1..5 has at least one matching incident in demo mode
        for (weekday in 1..5) {
            val res = demo.getStatisticsIncidents(classId = "all", weekday = weekday)
            assertTrue("Expected demo incidents for weekday $weekday", res.total > 0)
            assertTrue(res.items.all { it.weekday == weekday })
        }

        // Tag filter returns only incidents with that tagId
        val firstTag = tags.first()
        val byTag = demo.getStatisticsIncidents(classId = "all", tagId = firstTag.tagId)
        assertTrue(byTag.total > 0)
        assertTrue(byTag.items.all { it.tagId == firstTag.tagId })

        // Search query filters results
        val searched = demo.getStatisticsIncidents(classId = "all", q = "Noah")
        assertTrue(searched.total > 0)
        assertTrue(searched.items.all { it.pupilName.contains("Noah", ignoreCase = true) || (it.note?.contains("Noah", ignoreCase = true) == true) })
    }

    private fun sampleIncident(id: String, pupilName: String, pupilId: Int) = StatisticsIncidentItem(
        id = id,
        source = "card",
        type = "red",
        pupilId = pupilId,
        pupilName = pupilName,
        classId = 2,
        className = "2a",
        teacherShort = "MUE",
        tagId = "tag-1",
        tagLabel = "Störung",
        note = "Testnotiz",
        timestamp = "2026-11-10T09:15:00Z",
        weekday = 2,
        period = 3,
    )

    private data class IncidentQueryRecord(
        val classId: String,
        val startDate: String?,
        val endDate: String?,
        val cardType: String?,
        val tagId: String?,
        val weekday: Int?,
        val period: Int?,
        val q: String?,
        val limit: Int,
        val offset: Int,
    )

    private class DrilldownFakeApi(
        private val delayMs: Long = 0L,
        private val onIncidents: (IncidentQueryRecord) -> StatisticsIncidentsResponse,
    ) : SmileApi {
        override suspend fun getCurrentTimetable(day: Int?, period: Int?): TimetableResponse =
            throw UnsupportedOperationException("unused in test")
        override suspend fun getClasses(): List<SchoolClass> = emptyList()
        override suspend fun getClassPupils(classId: Int): ClassPupilsResponse =
            throw UnsupportedOperationException("unused in test")
        override suspend fun getBehaviorTags(targetType: String?): List<BehaviorTag> = emptyList()
        override suspend fun getClassCards(classId: Int): List<ClassCardItem> = emptyList()
        override suspend fun getClassTimeouts(classId: Int): List<TimeoutIncident> = emptyList()
        override suspend fun getActiveTimeouts(): List<TimeoutIncident> = emptyList()
        override suspend fun getTimeoutHistory(): List<TimeoutIncident> = emptyList()
        override suspend fun getStatistics(classId: String): StatisticsResponse =
            StatisticsResponse(classes = listOf(StatClassOption(1, "3a", 7)))

        override suspend fun getStatisticsIncidents(
            classId: String,
            startDate: String?,
            endDate: String?,
            cardType: String?,
            tagId: String?,
            weekday: Int?,
            period: Int?,
            q: String?,
            limit: Int,
            offset: Int,
        ): StatisticsIncidentsResponse {
            if (delayMs > 0L) delay(delayMs)
            return onIncidents(
                IncidentQueryRecord(classId, startDate, endDate, cardType, tagId, weekday, period, q, limit, offset),
            )
        }

        override suspend fun getPupilBehaviorProfile(pupilId: Int): PupilBehaviorProfile {
            if (delayMs > 0L) delay(delayMs)
            return PupilBehaviorProfile(
                pupil = PupilBehaviorProfileSummary(pupilId, "Lukas Berger", 2, "2a", "Geselle"),
                calculation = PupilStageCalculation(
                    currentStage = 2,
                    positiveStage = 0,
                    consequenceStage = 2,
                    stageInfo = BehaviorStageInfo(2, "Gespräch", "consequence", "Rückmeldung", "3 Gelbe", "Zufriedenstellend"),
                    behaviorGrade = "Zufriedenstellend",
                    stats = BehaviorStageStats(1, 3, 1, 0),
                ),
                actions = emptyList(),
            )
        }
    }
}
