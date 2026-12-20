package at.ac.mstelfs.smile.ui

import at.ac.mstelfs.smile.data.ApiException
import at.ac.mstelfs.smile.data.AssessmentRank
import at.ac.mstelfs.smile.data.BehaviorStageInfo
import at.ac.mstelfs.smile.data.BehaviorStageStats
import at.ac.mstelfs.smile.data.BehaviorTag
import at.ac.mstelfs.smile.data.ClassAbsencesStatus
import at.ac.mstelfs.smile.data.ClassCardItem
import at.ac.mstelfs.smile.data.ClassPupilsResponse
import at.ac.mstelfs.smile.data.PupilBehaviorProfile
import at.ac.mstelfs.smile.data.PupilBehaviorProfileSummary
import at.ac.mstelfs.smile.data.PupilCardStat
import at.ac.mstelfs.smile.data.PupilStageCalculation
import at.ac.mstelfs.smile.data.PupilWithData
import at.ac.mstelfs.smile.data.SchoolClass
import at.ac.mstelfs.smile.data.SmileApi
import at.ac.mstelfs.smile.data.StatClassOption
import at.ac.mstelfs.smile.data.StatisticsIncidentItem
import at.ac.mstelfs.smile.data.StatisticsIncidentsResponse
import at.ac.mstelfs.smile.data.StatisticsResponse
import at.ac.mstelfs.smile.data.TimeoutHistoryPage
import at.ac.mstelfs.smile.data.TimeoutIncident
import at.ac.mstelfs.smile.data.TimetableLesson
import at.ac.mstelfs.smile.data.TimetableResponse
import at.ac.mstelfs.smile.data.User
import at.ac.mstelfs.smile.data.WebUntisAbsenceItem
import at.ac.mstelfs.smile.data.WebUntisAbsencesResponse
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.util.concurrent.atomic.AtomicInteger
import kotlin.system.measureTimeMillis

class TabViewModelsTest {

    // MARK: - SchulalltagViewModel tests

    @Test
    fun schulalltagInitialLoadRunsTwoParallelWavesWithoutDuplicateActiveTimeouts() = runBlocking {
        val delayMs = 120L
        val api = FakeSmileApi(delayMs = delayMs)
        val vm = SchulalltagViewModel(api)
        val emittedBadgeCounts = mutableListOf<Int>()
        val collectorJob = launch(start = CoroutineStart.UNDISPATCHED) {
            vm.activeTimeoutCountUpdates.collect { emittedBadgeCounts.add(it) }
        }

        val elapsedMs = measureTimeMillis {
            vm.ensureInitialLoaded()
        }
        yield()
        collectorJob.cancel()

        // 2 parallel waves of 120ms each (~240ms) — strictly faster than 7 sequential calls (840ms).
        assertTrue(
            "Expected 2 parallel waves (< ${delayMs * 4}ms) but took ${elapsedMs}ms",
            elapsedMs < delayMs * 4,
        )

        // Exact request counts: 8 total (Wave 1 includes getBehaviorTags, Wave 2 includes WebUntis absences), with getActiveTimeouts called only once.
        assertEquals(1, api.classesCalls.get())
        assertEquals(1, api.timetableCalls.get())
        assertEquals(1, api.activeTimeoutsCalls.get())
        assertEquals(1, api.behaviorTagsCalls.get())
        assertEquals(1, api.classPupilsCalls.get())
        assertEquals(1, api.classCardsCalls.get())
        assertEquals(1, api.classTimeoutsCalls.get())
        assertEquals(1, api.webUntisAbsencesCalls.get())
        assertEquals(8, api.totalCalls())

        val state = vm.uiState.value
        assertTrue(state.hasLoadedInitialData)
        assertEquals(2, state.selectedClassId) // Selected from currentLesson.classId
        assertEquals(2, state.classes.size)    // Class 999 filtered out
        assertEquals(2, state.behaviorTags.size)
        assertEquals(1, state.pupils.size)
        assertEquals(1, state.classCards.size)
        assertEquals(1, state.classTimeouts.size)
        assertEquals(ClassAbsencesStatus.Loaded, state.absencesStatus)
        assertEquals(listOf(2), emittedBadgeCounts)
    }

    @Test
    fun schulalltagTabReentryIssuesZeroNetworkCallsAndPreservesFilters() = runBlocking {
        val api = FakeSmileApi(delayMs = 10L)
        val vm = SchulalltagViewModel(api)

        vm.ensureInitialLoaded()
        vm.updateSearchQuery("Max")
        vm.toggleRankFilter(AssessmentRank.Meister)
        val callsAfterInitial = api.totalCalls()

        // Simulates switching away and returning to SchulalltagScreen.
        vm.ensureInitialLoaded()

        assertEquals(callsAfterInitial, api.totalCalls())
        assertEquals(1, api.behaviorTagsCalls.get())
        assertEquals(2, vm.uiState.value.selectedClassId)
        assertEquals("Max", vm.uiState.value.searchQuery)
        assertEquals(AssessmentRank.Meister, vm.uiState.value.selectedRankFilter)
        assertEquals(2, vm.uiState.value.behaviorTags.size)
        assertEquals(1, vm.uiState.value.pupils.size)
    }

    @Test
    fun schulalltagPeriodicRefreshRunsFiveCallsInSingleParallelWave() = runBlocking {
        val delayMs = 120L
        val api = FakeSmileApi(delayMs = delayMs)
        val vm = SchulalltagViewModel(api)
        vm.ensureInitialLoaded()
        api.resetCounters()

        val elapsedMs = measureTimeMillis {
            vm.refreshFromServer()
        }

        // 1 parallel wave of 5 calls (~120ms) — strictly faster than 5 sequential calls (600ms).
        assertTrue(
            "Expected 1 parallel wave (< ${delayMs * 3}ms) but took ${elapsedMs}ms",
            elapsedMs < delayMs * 3,
        )
        assertEquals(0, api.classesCalls.get())
        assertEquals(1, api.timetableCalls.get())
        assertEquals(1, api.activeTimeoutsCalls.get())
        assertEquals(1, api.classPupilsCalls.get())
        assertEquals(1, api.classCardsCalls.get())
        assertEquals(1, api.classTimeoutsCalls.get())
        assertEquals(1, api.webUntisAbsencesCalls.get())
        assertEquals(6, api.totalCalls())
    }

    @Test
    fun schulalltagPostMutationLoadClassDetailsRunsFourCallsInSingleParallelWave() = runBlocking {
        val delayMs = 120L
        val api = FakeSmileApi(delayMs = delayMs)
        val vm = SchulalltagViewModel(api)
        vm.ensureInitialLoaded()
        api.resetCounters()

        val elapsedMs = measureTimeMillis {
            vm.loadClassDetails(2)
        }

        assertTrue(
            "Expected 1 parallel wave (< ${delayMs * 3}ms) but took ${elapsedMs}ms",
            elapsedMs < delayMs * 3,
        )
        assertEquals(1, api.classPupilsCalls.get())
        assertEquals(1, api.classCardsCalls.get())
        assertEquals(1, api.classTimeoutsCalls.get())
        assertEquals(1, api.activeTimeoutsCalls.get())
        assertEquals(1, api.webUntisAbsencesCalls.get())
        assertEquals(5, api.totalCalls())
    }

    @Test
    fun schulalltagOptionalFailuresDoNotCancelSiblingRequests() = runBlocking {
        val api = FakeSmileApi(
            delayMs = 20L,
            failTimetable = true,
            failActiveTimeouts = true,
            failBehaviorTags = true,
        )
        val vm = SchulalltagViewModel(api)

        vm.ensureInitialLoaded()

        val state = vm.uiState.value
        assertNull(state.errorMessage)
        assertTrue(state.hasLoadedInitialData)
        assertNull(state.timetable)
        assertTrue(state.behaviorTags.isEmpty())
        assertEquals(1, state.selectedClassId) // Falls back to first class when timetable fails
        assertEquals(1, state.pupils.size)
        assertEquals(1, state.classCards.size)
        assertEquals(1, state.classTimeouts.size)

        // Periodic refresh also tolerates optional timetable & activeTimeouts failures.
        vm.refreshFromServer()
        assertNull(vm.uiState.value.errorMessage)
        assertEquals(1, vm.uiState.value.pupils.size)
    }

    @Test
    fun schulalltagBehaviorTagsFailureOnReloadPreservesExistingTags() = runBlocking {
        val api = FakeSmileApi(delayMs = 10L)
        val vm = SchulalltagViewModel(api)

        vm.ensureInitialLoaded()
        assertEquals(2, vm.uiState.value.behaviorTags.size)

        api.failBehaviorTags = true
        vm.loadInitialData()

        assertNull(vm.uiState.value.errorMessage)
        assertEquals(2, vm.uiState.value.behaviorTags.size)
    }

    @Test
    fun schulalltagAbsencesFailOpenOn409AndNetworkErrorsAndClearOnClassSwitch() = runBlocking {
        // 409 WEBUNTIS_NOT_CONNECTED -> Disconnected status, roster still loads cleanly
        val disconnectedApi = FakeSmileApi(
            delayMs = 10L,
            absencesError = ApiException.ServerError(409, "Nicht verbunden", "WEBUNTIS_NOT_CONNECTED"),
        )
        val vmDisconnected = SchulalltagViewModel(disconnectedApi)
        vmDisconnected.ensureInitialLoaded()
        assertNull(vmDisconnected.uiState.value.errorMessage)
        assertEquals(1, vmDisconnected.uiState.value.pupils.size)
        assertTrue(vmDisconnected.uiState.value.absences.isEmpty())
        assertEquals(ClassAbsencesStatus.Disconnected, vmDisconnected.uiState.value.absencesStatus)

        // Network/5xx error -> Unavailable status, roster still loads cleanly
        val unavailableApi = FakeSmileApi(
            delayMs = 10L,
            absencesError = ApiException.NetworkError("Timeout"),
        )
        val vmUnavailable = SchulalltagViewModel(unavailableApi)
        vmUnavailable.ensureInitialLoaded()
        assertNull(vmUnavailable.uiState.value.errorMessage)
        assertEquals(1, vmUnavailable.uiState.value.pupils.size)
        assertTrue(vmUnavailable.uiState.value.absences.isEmpty())
        assertEquals(ClassAbsencesStatus.Unavailable, vmUnavailable.uiState.value.absencesStatus)

        // Switching classes clears stale absences and loads the new class's absences
        val classScopedApi = FakeSmileApi(
            delayMs = 10L,
            absencesByClass = mapOf(
                2 to listOf(WebUntisAbsenceItem(id = 1, studentId = 101, startTime = "08:00", endTime = "12:00", excused = true)),
                1 to emptyList(),
            ),
        )
        val vmSwitch = SchulalltagViewModel(classScopedApi)
        vmSwitch.ensureInitialLoaded()
        assertEquals(1, vmSwitch.uiState.value.absences.size)
        assertEquals(ClassAbsencesStatus.Loaded, vmSwitch.uiState.value.absencesStatus)

        vmSwitch.selectClass(1)
        assertEquals(1, vmSwitch.uiState.value.selectedClassId)
        assertTrue(vmSwitch.uiState.value.absences.isEmpty())
        assertEquals(ClassAbsencesStatus.Loaded, vmSwitch.uiState.value.absencesStatus)
    }

    @Test
    fun buildPupilRowSummariesCountsCardsTimeoutsAndKeepsFirstActiveIncident() {
        val cards = listOf(
            ClassCardItem(id = "c1", pupilId = 101, classId = 1, cardType = "green", createdAt = "2026-12-11T08:00:00Z"),
            ClassCardItem(id = "c2", pupilId = 101, classId = 1, cardType = "green", createdAt = "2026-12-11T08:05:00Z"),
            ClassCardItem(id = "c3", pupilId = 101, classId = 1, cardType = "yellow", createdAt = "2026-12-11T08:10:00Z"),
            ClassCardItem(id = "c4", pupilId = 101, classId = 1, cardType = "red", createdAt = "2026-12-11T08:15:00Z"),
            // Cooldown cards in classCards must not increment green/yellow/red counters.
            ClassCardItem(id = "c5", pupilId = 101, classId = 1, cardType = "cooldown", createdAt = "2026-12-11T08:20:00Z"),
            ClassCardItem(id = "c6", pupilId = 102, classId = 1, cardType = "yellow", createdAt = "2026-12-11T08:25:00Z"),
        )
        val firstActive = TimeoutIncident(
            id = "t-active-1",
            pupilId = 101,
            classId = 1,
            sentAt = "2026-12-11T09:00:00Z",
            taskAssignment = "Mathe S. 12",
            kind = "timeout",
            status = "active",
        )
        val secondActive = TimeoutIncident(
            id = "t-active-2",
            pupilId = 101,
            classId = 1,
            sentAt = "2026-12-11T09:10:00Z",
            taskAssignment = "Kurze Pause",
            kind = "cooldown",
            status = "active",
        )
        val timeouts = listOf(
            TimeoutIncident(
                id = "t-resolved",
                pupilId = 101,
                classId = 1,
                sentAt = "2026-12-11T08:30:00Z",
                taskAssignment = "Aufgabe 1",
                kind = "timeout",
                status = "resolved",
            ),
            firstActive,
            secondActive,
            TimeoutIncident(
                id = "t-noshow",
                pupilId = 102,
                classId = 1,
                sentAt = "2026-12-11T09:15:00Z",
                taskAssignment = "Pause",
                kind = "cooldown",
                status = "no_show",
            ),
        )

        val summaries = buildPupilRowSummaries(cards, timeouts)

        val p101 = summaries[101]
        assertNotNull(p101)
        assertEquals(2, p101!!.greenCount)
        assertEquals(1, p101.yellowCount)
        assertEquals(1, p101.redCount)
        assertEquals(2, p101.timeoutCount)
        assertEquals(1, p101.cooldownCount)
        assertEquals(firstActive, p101.activeIncident)

        val p102 = summaries[102]
        assertNotNull(p102)
        assertEquals(0, p102!!.greenCount)
        assertEquals(1, p102.yellowCount)
        assertEquals(0, p102.redCount)
        assertEquals(0, p102.timeoutCount)
        assertEquals(1, p102.cooldownCount)
        assertNull(p102.activeIncident)

        // Pupils without records fall back to PupilRowSummary.EMPTY.
        val missing = summaries[999] ?: PupilRowSummary.EMPTY
        assertEquals(PupilRowSummary.EMPTY, missing)
        assertEquals(0, missing.greenCount)
        assertEquals(0, missing.yellowCount)
        assertEquals(0, missing.redCount)
        assertEquals(0, missing.timeoutCount)
        assertEquals(0, missing.cooldownCount)
        assertNull(missing.activeIncident)

        // Empty inputs return an empty map.
        assertTrue(buildPupilRowSummaries(emptyList(), emptyList()).isEmpty())
    }

    @Test
    fun schulalltagViewModelReplacesRowSummariesAtomicallyOnClassSwitchAndRefresh() = runBlocking {
        val class2Cards = listOf(
            ClassCardItem(id = "c2-1", pupilId = 201, classId = 2, cardType = "green", createdAt = "2026-12-11T08:00:00Z"),
            ClassCardItem(id = "c2-2", pupilId = 201, classId = 2, cardType = "red", createdAt = "2026-12-11T08:05:00Z"),
        )
        val class2Timeouts = listOf(
            TimeoutIncident(
                id = "t2-1",
                pupilId = 201,
                classId = 2,
                sentAt = "2026-12-11T08:10:00Z",
                taskAssignment = "Übung A",
                kind = "timeout",
                status = "active",
            ),
        )
        val class1Cards = listOf(
            ClassCardItem(id = "c1-1", pupilId = 101, classId = 1, cardType = "yellow", createdAt = "2026-12-11T09:00:00Z"),
        )
        val class1Timeouts = listOf(
            TimeoutIncident(
                id = "t1-1",
                pupilId = 101,
                classId = 1,
                sentAt = "2026-12-11T09:05:00Z",
                taskAssignment = "Cool-Down",
                kind = "cooldown",
                status = "active",
            ),
        )

        val api = FakeSmileApi(
            cardsByClass = mutableMapOf(1 to class1Cards, 2 to class2Cards),
            timeoutsByClass = mutableMapOf(1 to class1Timeouts, 2 to class2Timeouts),
        )
        val vm = SchulalltagViewModel(api)

        // Initial load selects class 2 (from timetable currentLesson).
        vm.ensureInitialLoaded()
        assertEquals(2, vm.uiState.value.selectedClassId)
        assertEquals(1, vm.uiState.value.pupilRowSummaries[201]?.greenCount)
        assertEquals(1, vm.uiState.value.pupilRowSummaries[201]?.redCount)
        assertEquals("t2-1", vm.uiState.value.pupilRowSummaries[201]?.activeIncident?.id)
        assertNull(vm.uiState.value.pupilRowSummaries[101])

        // Switching to class 1 replaces the summary map atomically so class 2 counters vanish.
        vm.selectClass(1)
        assertEquals(1, vm.uiState.value.selectedClassId)
        assertNull(vm.uiState.value.pupilRowSummaries[201])
        assertEquals(1, vm.uiState.value.pupilRowSummaries[101]?.yellowCount)
        assertEquals(1, vm.uiState.value.pupilRowSummaries[101]?.cooldownCount)
        assertEquals("t1-1", vm.uiState.value.pupilRowSummaries[101]?.activeIncident?.id)

        // Periodic refresh replaces summaries with fresh server data.
        api.cardsByClass!![1] = emptyList()
        api.timeoutsByClass!![1] = emptyList()
        vm.refreshFromServer()
        assertTrue(vm.uiState.value.pupilRowSummaries.isEmpty())
    }

    @Test
    fun pupilRowSummariesParityAndTimingBenchmarkOn30Pupils500Cards200Timeouts() {
        val pupilIds = (1..30).toList()
        val cardTypes = listOf("green", "yellow", "red", "cooldown")
        val cards = List(500) { idx ->
            ClassCardItem(
                id = "card-$idx",
                pupilId = pupilIds[idx % pupilIds.size],
                classId = 1,
                cardType = cardTypes[idx % cardTypes.size],
                createdAt = "2026-12-11T08:00:00Z",
            )
        }
        val statuses = listOf("resolved", "active", "no_show", "active")
        val kinds = listOf("timeout", "cooldown", null)
        val timeouts = List(200) { idx ->
            TimeoutIncident(
                id = "timeout-$idx",
                pupilId = pupilIds[idx % pupilIds.size],
                classId = 1,
                sentAt = "2026-12-11T09:00:00Z",
                taskAssignment = "Task $idx",
                kind = kinds[idx % kinds.size],
                status = statuses[idx % statuses.size],
            )
        }

        // Verify 100% parity between legacy per-row linear scans and pre-indexed lookup.
        val summaries = buildPupilRowSummaries(cards, timeouts)
        for (pupilId in pupilIds) {
            val expected = PupilRowSummary(
                greenCount = cards.count { it.pupilId == pupilId && it.cardType == "green" },
                yellowCount = cards.count { it.pupilId == pupilId && it.cardType == "yellow" },
                redCount = cards.count { it.pupilId == pupilId && it.cardType == "red" },
                timeoutCount = timeouts.count { it.pupilId == pupilId && !it.isCooldown },
                cooldownCount = timeouts.count { it.pupilId == pupilId && it.isCooldown },
                activeIncident = timeouts.firstOrNull { it.pupilId == pupilId && it.status == "active" },
            )
            assertEquals(expected, summaries[pupilId] ?: PupilRowSummary.EMPTY)
        }

        // Warm up JIT before timing.
        var warmupChecksum = 0
        repeat(20) {
            val indexed = buildPupilRowSummaries(cards, timeouts)
            for (pupilId in pupilIds) {
                val s = indexed[pupilId] ?: PupilRowSummary.EMPTY
                warmupChecksum += s.greenCount + s.yellowCount + s.redCount + s.timeoutCount + s.cooldownCount
            }
            for (pupilId in pupilIds) {
                warmupChecksum += cards.count { it.pupilId == pupilId && it.cardType == "green" }
            }
        }
        assertTrue(warmupChecksum > 0)

        val renderPasses = 300
        var legacyChecksum = 0
        val legacyStartNs = System.nanoTime()
        repeat(renderPasses) {
            for (pupilId in pupilIds) {
                val g = cards.count { it.pupilId == pupilId && it.cardType == "green" }
                val y = cards.count { it.pupilId == pupilId && it.cardType == "yellow" }
                val r = cards.count { it.pupilId == pupilId && it.cardType == "red" }
                val t = timeouts.count { it.pupilId == pupilId && !it.isCooldown }
                val cd = timeouts.count { it.pupilId == pupilId && it.isCooldown }
                val active = timeouts.firstOrNull { it.pupilId == pupilId && it.status == "active" }
                legacyChecksum += g + y + r + t + cd + (if (active != null) 1 else 0)
            }
        }
        val legacyElapsedNs = System.nanoTime() - legacyStartNs

        var indexedChecksum = 0
        val indexedStartNs = System.nanoTime()
        val preIndexed = buildPupilRowSummaries(cards, timeouts)
        repeat(renderPasses) {
            for (pupilId in pupilIds) {
                val s = preIndexed[pupilId] ?: PupilRowSummary.EMPTY
                indexedChecksum += s.greenCount + s.yellowCount + s.redCount + s.timeoutCount + s.cooldownCount +
                    (if (s.activeIncident != null) 1 else 0)
            }
        }
        val indexedElapsedNs = System.nanoTime() - indexedStartNs

        assertEquals(legacyChecksum, indexedChecksum)
        assertTrue(
            "Expected pre-indexed render passes (${indexedElapsedNs}ns) to be faster than linear scans (${legacyElapsedNs}ns)",
            indexedElapsedNs < legacyElapsedNs,
        )
    }

    // MARK: - LernwerkstattViewModel tests

    @Test
    fun lernwerkstattLoadRunsTwoCallsInSingleParallelWaveAndPreservesTabState() = runBlocking {
        val delayMs = 120L
        val api = FakeSmileApi(delayMs = delayMs)
        val vm = LernwerkstattViewModel(api)
        val emittedBadgeCounts = mutableListOf<Int>()
        val collectorJob = launch(start = CoroutineStart.UNDISPATCHED) {
            vm.activeTimeoutCountUpdates.collect { emittedBadgeCounts.add(it) }
        }

        val elapsedMs = measureTimeMillis {
            vm.ensureInitialLoaded()
        }
        yield()
        collectorJob.cancel()

        // 1 parallel wave (~120ms) — strictly faster than 2 sequential calls (240ms).
        assertTrue(
            "Expected 1 parallel wave (< ${(delayMs * 1.75).toLong()}ms) but took ${elapsedMs}ms",
            elapsedMs < (delayMs * 1.75).toLong(),
        )
        assertEquals(1, api.activeTimeoutsCalls.get())
        assertEquals(1, api.timeoutHistoryCalls.get())
        assertEquals(2, vm.uiState.value.activeItems.size)
        assertEquals(1, vm.uiState.value.historyItems.size)
        assertEquals(listOf(2), emittedBadgeCounts)

        // Switch to history segment and simulate tab re-entry -> 0 additional calls.
        vm.setShowHistory(true)
        vm.ensureInitialLoaded()
        assertEquals(1, api.activeTimeoutsCalls.get())
        assertEquals(1, api.timeoutHistoryCalls.get())
        assertTrue(vm.uiState.value.showHistory)

        // Periodic refresh / post-resolve reload also runs in 1 parallel wave.
        api.resetCounters()
        val refreshMs = measureTimeMillis {
            vm.loadData()
        }
        assertTrue(
            "Expected refresh in 1 parallel wave (< ${(delayMs * 1.75).toLong()}ms) but took ${refreshMs}ms",
            refreshMs < (delayMs * 1.75).toLong(),
        )
        assertEquals(1, api.activeTimeoutsCalls.get())
        assertEquals(1, api.timeoutHistoryCalls.get())
    }

    @Test
    fun lernwerkstattOptionalHistoryFailureDoesNotCancelActiveTimeouts() = runBlocking {
        val api = FakeSmileApi(delayMs = 20L, failTimeoutHistory = true)
        val vm = LernwerkstattViewModel(api)

        vm.ensureInitialLoaded()

        val state = vm.uiState.value
        assertNull(state.errorMessage)
        assertEquals(2, state.activeItems.size)
        assertTrue(state.historyItems.isEmpty())
    }

    @Test
    fun lernwerkstattHistoryPaginationFiltersAndDateValidation() = runBlocking {
        val page1 = TimeoutHistoryPage(
            items = listOf(
                TimeoutIncident(
                    id = "h1",
                    pupilId = 101,
                    classId = 2,
                    sentAt = "2026-11-10T09:00:00Z",
                    taskAssignment = "Aufgabe 1",
                    status = "resolved",
                    pupilName = "Lukas Gruber",
                ),
            ),
            total = 2,
            limit = 50,
            offset = 0,
            hasMore = true,
        )
        val page2 = TimeoutHistoryPage(
            items = listOf(
                // Duplicate h1 must be deduplicated
                TimeoutIncident(
                    id = "h1",
                    pupilId = 101,
                    classId = 2,
                    sentAt = "2026-11-10T09:00:00Z",
                    taskAssignment = "Aufgabe 1",
                    status = "resolved",
                    pupilName = "Lukas Gruber",
                ),
                TimeoutIncident(
                    id = "h2",
                    pupilId = 102,
                    classId = 2,
                    sentAt = "2026-11-09T09:00:00Z",
                    taskAssignment = "Aufgabe 2",
                    status = "resolved",
                    pupilName = "Hannah Berger",
                ),
            ),
            total = 2,
            limit = 50,
            offset = 1,
            hasMore = false,
        )
        val api = FakeSmileApi(
            delayMs = 5L,
            historyPageProvider = { offset -> if (offset == 0) page1 else page2 },
        )
        val vm = LernwerkstattViewModel(api)

        vm.ensureInitialLoaded()
        assertEquals(1, vm.uiState.value.historyItems.size)
        assertEquals(2, vm.uiState.value.historyTotal)
        assertTrue(vm.uiState.value.historyHasMore)

        // Load next page and verify deduplication
        vm.loadMoreHistory()
        assertEquals(listOf("h1", "h2"), vm.uiState.value.historyItems.map { it.id })
        assertEquals(false, vm.uiState.value.historyHasMore)
        assertEquals(1, api.lastHistoryOffset)

        // Filter by student name and custom date range
        vm.updateHistorySearchQuery("Lukas")
        vm.updateCustomDateRange("2026-09-01", "2026-12-15")
        assertNull(vm.uiState.value.historyDateError)
        vm.reloadHistory()
        assertEquals("Lukas", api.lastHistoryQuery)
        assertEquals("2026-09-01", api.lastHistoryFrom)
        assertEquals("2026-12-15", api.lastHistoryTo)
        assertEquals(0, api.lastHistoryOffset)

        // Inverted custom date range is rejected inline without issuing a network request
        val callsBeforeInvalid = api.timeoutHistoryCalls.get()
        vm.updateCustomDateRange("2026-12-20", "2026-09-01")
        assertNotNull(vm.uiState.value.historyDateError)
        vm.reloadHistory()
        assertEquals(callsBeforeInvalid, api.timeoutHistoryCalls.get())
    }

    // MARK: - StatisticsViewModel tests

    @Test
    fun statisticsTabReentrySkipsRefetchAndClassChangeTriggersReload() = runBlocking {
        val api = FakeSmileApi(delayMs = 10L)
        val vm = StatisticsViewModel(api)

        vm.ensureLoaded()
        assertEquals(1, api.statisticsCalls.get())
        assertEquals("all", api.lastStatisticsClassId)
        assertNotNull(vm.uiState.value.stats)

        // Preserve filters across tab switch and return -> 0 new calls.
        vm.updateSearchQuery("Anna")
        vm.selectPupilFilter(PupilFilter.Red)
        vm.ensureLoaded()
        assertEquals(1, api.statisticsCalls.get())
        assertEquals("Anna", vm.uiState.value.searchQuery)
        assertEquals(PupilFilter.Red, vm.uiState.value.pupilFilter)

        // Changing selectedClassId triggers a reload on next ensureLoaded().
        vm.selectClass("2")
        vm.ensureLoaded()
        assertEquals(2, api.statisticsCalls.get())
        assertEquals("2", api.lastStatisticsClassId)

        // Returning to tab with class "2" already loaded issues 0 new calls.
        vm.ensureLoaded()
        assertEquals(2, api.statisticsCalls.get())
        assertEquals("2", vm.uiState.value.selectedClassId)
    }

    @Test
    fun statisticsDatePresetAndCustomRangePersistAcrossTabReentry() = runBlocking {
        val api = FakeSmileApi(delayMs = 5L)
        val vm = StatisticsViewModel(api)
        val fixedToday = LocalDate.of(2026, 12, 20)

        vm.selectDatePreset(StatsDatePreset.Last30, today = fixedToday)
        vm.ensureLoaded()
        assertEquals(1, api.statisticsCalls.get())
        assertEquals(StatsDatePreset.Last30, vm.uiState.value.datePreset)
        assertEquals("2026-11-21", api.lastStatisticsStartDate)
        assertEquals("2026-12-20", api.lastStatisticsEndDate)

        // Simulating tab switch away and back: ViewModel keeps preset & skips refetch.
        vm.ensureLoaded()
        assertEquals(1, api.statisticsCalls.get())
        assertEquals(StatsDatePreset.Last30, vm.uiState.value.datePreset)

        // Switching to custom date range persists customStartDate & customEndDate.
        val customStart = LocalDate.of(2026, 10, 1)
        val customEnd = LocalDate.of(2026, 10, 31)
        vm.updateCustomDateRange(customStart, customEnd)
        vm.ensureLoaded()
        assertEquals(2, api.statisticsCalls.get())
        assertEquals(StatsDatePreset.Custom, vm.uiState.value.datePreset)
        assertEquals(customStart, vm.uiState.value.customStartDate)
        assertEquals(customEnd, vm.uiState.value.customEndDate)
        assertEquals("2026-10-01", api.lastStatisticsStartDate)
        assertEquals("2026-10-31", api.lastStatisticsEndDate)

        // Returning to tab again does not reset or refetch.
        vm.ensureLoaded()
        assertEquals(2, api.statisticsCalls.get())
        assertEquals(StatsDatePreset.Custom, vm.uiState.value.datePreset)
    }

    @Test
    fun statisticsCooldownFilterAndPaginationExposeAllPupils() {
        val pupils = (1..160).map { idx ->
            PupilCardStat(
                id = idx,
                fullName = "Schüler $idx",
                classId = 1,
                className = if (idx % 2 == 0) "3a" else "4b",
                grade = 7,
                green = 1,
                yellow = 0,
                red = if (idx % 10 == 0) 1 else 0,
                timeout = 0,
                cooldown = if (idx % 20 == 0) 2 else 0,
                total = if (idx % 20 == 0) 3 else 1,
            )
        }

        val cooldownOnly = filterPupilCardStats(pupils, "", PupilFilter.Cooldown)
        assertEquals(8, cooldownOnly.size)
        assertTrue(cooldownOnly.all { it.cooldown > 0 })

        val vm = StatisticsViewModel(FakeSmileApi())
        assertEquals(100, vm.uiState.value.visiblePupilLimit)
        assertEquals(100, pupils.take(vm.uiState.value.visiblePupilLimit).size)

        vm.loadMorePupils()
        assertEquals(200, vm.uiState.value.visiblePupilLimit)
        assertEquals(160, pupils.take(vm.uiState.value.visiblePupilLimit).size)

        // Changing filter resets pagination back to initial page size.
        vm.selectPupilFilter(PupilFilter.Cooldown)
        assertEquals(100, vm.uiState.value.visiblePupilLimit)
    }

    @Test
    fun statisticsIncidentDrilldownInheritsDateRangePaginatesAndRetries() = runBlocking {
        val page1 = StatisticsIncidentsResponse(
            items = listOf(
                StatisticsIncidentItem(
                    id = "inc-1",
                    source = "timeout",
                    type = "cooldown",
                    pupilId = 101,
                    pupilName = "Lukas Gruber",
                    classId = 1,
                    className = "3a",
                    teacherShort = "HUB",
                    note = "Kurze Pause",
                    timestamp = "2026-12-10T09:15:00Z",
                ),
            ),
            total = 2,
            limit = 50,
            offset = 0,
            hasMore = true,
        )
        val page2 = StatisticsIncidentsResponse(
            items = listOf(
                // Duplicate inc-1 should be deduplicated
                page1.items.first(),
                StatisticsIncidentItem(
                    id = "inc-2",
                    source = "timeout",
                    type = "cooldown",
                    pupilId = 102,
                    pupilName = "Hannah Moser",
                    classId = 1,
                    className = "3a",
                    teacherShort = "MAY",
                    note = "Beruhigung",
                    timestamp = "2026-12-09T10:00:00Z",
                ),
            ),
            total = 2,
            limit = 50,
            offset = 1,
            hasMore = false,
        )
        val api = FakeSmileApi(
            delayMs = 5L,
            incidentsPageProvider = { offset -> if (offset == 0) page1 else page2 },
        )
        val vm = StatisticsViewModel(api)
        vm.updateCustomDateRange(LocalDate.of(2026, 12, 1), LocalDate.of(2026, 12, 20))

        // KPI drill-down passes cardType and inherits active date range
        vm.openIncidentDrilldown(
            title = "Cool-Down",
            subtitle = "Alle Klassen · 2026-12-01 bis 2026-12-20",
            classId = "all",
            cardType = "cooldown",
        )
        assertEquals("all", api.lastIncidentsClassId)
        assertEquals("cooldown", api.lastIncidentsCardType)
        assertEquals("2026-12-01", api.lastIncidentsStartDate)
        assertEquals("2026-12-20", api.lastIncidentsEndDate)
        assertEquals(listOf("inc-1"), vm.uiState.value.incidentDrilldown?.items?.map { it.id })
        assertTrue(vm.uiState.value.incidentDrilldown?.hasMore == true)

        vm.loadMoreIncidents()
        assertEquals(listOf("inc-1", "inc-2"), vm.uiState.value.incidentDrilldown?.items?.map { it.id })
        assertEquals(false, vm.uiState.value.incidentDrilldown?.hasMore)

        // Class row drill-down passes classId and null cardType
        vm.openIncidentDrilldown(
            title = "Klasse 2b",
            subtitle = "2026-12-01 bis 2026-12-20",
            classId = "2",
            cardType = null,
        )
        assertEquals("2", api.lastIncidentsClassId)
        assertNull(api.lastIncidentsCardType)

        // Error and retry
        api.failStatisticsIncidents = true
        vm.retryIncidentDrilldown()
        assertNotNull(vm.uiState.value.incidentDrilldown?.errorMessage)

        api.failStatisticsIncidents = false
        vm.retryIncidentDrilldown()
        assertNull(vm.uiState.value.incidentDrilldown?.errorMessage)
        assertEquals(1, vm.uiState.value.incidentDrilldown?.items?.size)

        vm.closeIncidentDrilldown()
        assertNull(vm.uiState.value.incidentDrilldown)
    }

    @Test
    fun statisticsPupilProfileSheetLoadsAndRetries() = runBlocking {
        val api = FakeSmileApi(delayMs = 5L)
        val vm = StatisticsViewModel(api)
        val pupil = PupilCardStat(
            id = 101,
            fullName = "Lukas Gruber",
            classId = 1,
            className = "3a",
            grade = 7,
            green = 4,
            yellow = 2,
            red = 1,
            timeout = 1,
            cooldown = 2,
            total = 10,
        )

        api.failPupilProfile = true
        vm.openPupilProfile(pupil)
        assertNotNull(vm.uiState.value.pupilProfileSheet?.errorMessage)
        assertNull(vm.uiState.value.pupilProfileSheet?.profile)

        api.failPupilProfile = false
        vm.retryPupilProfile()
        val sheet = vm.uiState.value.pupilProfileSheet
        assertNotNull(sheet)
        assertNull(sheet?.errorMessage)
        assertEquals(101, sheet?.profile?.pupil?.id)
        assertEquals("Lukas Gruber", sheet?.profile?.pupil?.fullName)

        vm.closePupilProfile()
        assertNull(vm.uiState.value.pupilProfileSheet)
    }

    // MARK: - Session key scoping tests

    @Test
    fun sessionKeyChangesAcrossUserViewAsAndServer() {
        val teacherA = User(id = "1", username = "m.huber", role = "teacher")
        val teacherB = User(id = "2", username = "a.berger", role = "teacher")
        val teacherAViewAs = teacherA.copy(viewAs = true, actUsername = "a.berger")

        val keyA = buildSessionKey(teacherA, "https://school-a.example.org")
        val keyASame = buildSessionKey(teacherA, "https://school-a.example.org")
        val keyB = buildSessionKey(teacherB, "https://school-a.example.org")
        val keyViewAs = buildSessionKey(teacherAViewAs, "https://school-a.example.org")
        val keyOtherServer = buildSessionKey(teacherA, "https://school-b.example.org")

        assertEquals(keyA, keyASame)
        assertNotEquals(keyA, keyB)
        assertNotEquals(keyA, keyViewAs)
        assertNotEquals(keyA, keyOtherServer)
    }

    // MARK: - Centralized foreground polling tests

    @Test
    fun mainPollingTickDispatchesSingleActiveTimeoutCallPerTab() = runBlocking {
        val api = FakeSmileApi(delayMs = 0L)
        val schulalltagVm = SchulalltagViewModel(api)
        val lernwerkstattVm = LernwerkstattViewModel(api)
        schulalltagVm.ensureInitialLoaded()
        api.resetCounters()

        var badgeCount = 0
        val badgeJob1 = launch(start = CoroutineStart.UNDISPATCHED) {
            schulalltagVm.activeTimeoutCountUpdates.collect { badgeCount = it }
        }
        val badgeJob2 = launch(start = CoroutineStart.UNDISPATCHED) {
            lernwerkstattVm.activeTimeoutCountUpdates.collect { badgeCount = it }
        }
        suspend fun refreshActiveBadge() {
            badgeCount = api.getActiveTimeouts().size
        }

        // Schulalltag tab: 1 active-timeout request + class/timetable refresh, 0 timeoutHistory calls.
        dispatchMainPollingTick(
            selectedTab = AppTab.Schulalltag,
            schulalltagViewModel = schulalltagVm,
            lernwerkstattViewModel = lernwerkstattVm,
            refreshActiveBadge = ::refreshActiveBadge,
        )
        yield()
        assertEquals(1, api.activeTimeoutsCalls.get())
        assertEquals(1, api.timetableCalls.get())
        assertEquals(1, api.classPupilsCalls.get())
        assertEquals(1, api.classCardsCalls.get())
        assertEquals(1, api.classTimeoutsCalls.get())
        assertEquals(0, api.timeoutHistoryCalls.get())
        assertEquals(2, badgeCount)

        // Lernwerkstatt tab: 1 active-timeout request + history refresh, 0 Schulalltag calls.
        api.resetCounters()
        badgeCount = 0
        dispatchMainPollingTick(
            selectedTab = AppTab.Lernwerkstatt,
            schulalltagViewModel = schulalltagVm,
            lernwerkstattViewModel = lernwerkstattVm,
            refreshActiveBadge = ::refreshActiveBadge,
        )
        yield()
        assertEquals(1, api.activeTimeoutsCalls.get())
        assertEquals(1, api.timeoutHistoryCalls.get())
        assertEquals(0, api.timetableCalls.get())
        assertEquals(0, api.classPupilsCalls.get())
        assertEquals(2, badgeCount)

        // Statistik tab: 1 badge-only active-timeout request, 0 other calls.
        api.resetCounters()
        badgeCount = 0
        dispatchMainPollingTick(
            selectedTab = AppTab.Statistik,
            schulalltagViewModel = schulalltagVm,
            lernwerkstattViewModel = lernwerkstattVm,
            refreshActiveBadge = ::refreshActiveBadge,
        )
        assertEquals(1, api.activeTimeoutsCalls.get())
        assertEquals(1, api.totalCalls())
        assertEquals(2, badgeCount)

        badgeJob1.cancel()
        badgeJob2.cancel()
    }

    @Test
    fun foregroundPollingPausesInBackgroundAndResumesWithFreshTick() = runBlocking {
        val isForeground = MutableStateFlow(true)
        val tickCount = AtomicInteger(0)

        val pollingJob: Job = launch {
            runForegroundPollingWithGate(
                intervalMs = 40L,
                repeatWhileForeground = { block ->
                    isForeground.collectLatest { foreground ->
                        if (foreground) {
                            block()
                        }
                    }
                },
                onTick = { tickCount.incrementAndGet() },
            )
        }

        // First foreground entry waits one interval before ticking (does not duplicate initial load).
        delay(15L)
        assertEquals(0, tickCount.get())

        // After one interval in foreground, exactly 1 tick has fired.
        delay(45L)
        val countBeforeBackground = tickCount.get()
        assertTrue("Expected at least 1 tick in foreground, got $countBeforeBackground", countBeforeBackground >= 1)

        // Move to background: 0 additional ticks across multiple intervals.
        isForeground.value = false
        delay(120L)
        assertEquals(countBeforeBackground, tickCount.get())

        // Return to foreground: immediate fresh tick fires, then periodic ticks resume.
        isForeground.value = true
        delay(15L)
        assertEquals(countBeforeBackground + 1, tickCount.get())

        pollingJob.cancel()
    }

    @Test
    fun manualRefreshOnlyRefreshesBadgeDirectlyOnStatistikTab() {
        assertFalse(shouldRefreshActiveBadgeOnManualRefresh(AppTab.Schulalltag))
        assertFalse(shouldRefreshActiveBadgeOnManualRefresh(AppTab.Lernwerkstatt))
        assertTrue(shouldRefreshActiveBadgeOnManualRefresh(AppTab.Statistik))
    }

    // MARK: - Fake SmileApi

    private class FakeSmileApi(
        private val delayMs: Long = 0L,
        private val failTimetable: Boolean = false,
        private val failActiveTimeouts: Boolean = false,
        private val failTimeoutHistory: Boolean = false,
        private val historyPageProvider: ((Int) -> TimeoutHistoryPage)? = null,
        private val incidentsPageProvider: ((Int) -> StatisticsIncidentsResponse)? = null,
        var failStatisticsIncidents: Boolean = false,
        var failPupilProfile: Boolean = false,
        var failBehaviorTags: Boolean = false,
        private val absencesError: Throwable? = null,
        private val absencesByClass: Map<Int, List<WebUntisAbsenceItem>> = emptyMap(),
        val cardsByClass: MutableMap<Int, List<ClassCardItem>>? = null,
        val timeoutsByClass: MutableMap<Int, List<TimeoutIncident>>? = null,
    ) : SmileApi {
        val classesCalls = AtomicInteger(0)
        val timetableCalls = AtomicInteger(0)
        val activeTimeoutsCalls = AtomicInteger(0)
        val behaviorTagsCalls = AtomicInteger(0)
        val timeoutHistoryCalls = AtomicInteger(0)
        val classPupilsCalls = AtomicInteger(0)
        val classCardsCalls = AtomicInteger(0)
        val classTimeoutsCalls = AtomicInteger(0)
        val webUntisAbsencesCalls = AtomicInteger(0)
        val statisticsCalls = AtomicInteger(0)
        var lastStatisticsClassId: String? = null
        var lastStatisticsStartDate: String? = null
        var lastStatisticsEndDate: String? = null
        var lastIncidentsClassId: String? = null
        var lastIncidentsStartDate: String? = null
        var lastIncidentsEndDate: String? = null
        var lastIncidentsCardType: String? = null
        var lastHistoryQuery: String? = null
        var lastHistoryFrom: String? = null
        var lastHistoryTo: String? = null
        var lastHistoryOffset: Int = 0

        fun totalCalls(): Int =
            classesCalls.get() +
                timetableCalls.get() +
                activeTimeoutsCalls.get() +
                behaviorTagsCalls.get() +
                timeoutHistoryCalls.get() +
                classPupilsCalls.get() +
                classCardsCalls.get() +
                classTimeoutsCalls.get() +
                webUntisAbsencesCalls.get() +
                statisticsCalls.get()

        fun resetCounters() {
            classesCalls.set(0)
            timetableCalls.set(0)
            activeTimeoutsCalls.set(0)
            behaviorTagsCalls.set(0)
            timeoutHistoryCalls.set(0)
            classPupilsCalls.set(0)
            classCardsCalls.set(0)
            classTimeoutsCalls.set(0)
            webUntisAbsencesCalls.set(0)
            statisticsCalls.set(0)
        }

        override suspend fun getClasses(): List<SchoolClass> {
            classesCalls.incrementAndGet()
            if (delayMs > 0) delay(delayMs)
            return listOf(
                SchoolClass(id = 1, name = "1a"),
                SchoolClass(id = 2, name = "2b"),
                SchoolClass(id = 999, name = "Archiv"),
            )
        }

        override suspend fun getCurrentTimetable(day: Int?, period: Int?): TimetableResponse {
            timetableCalls.incrementAndGet()
            if (delayMs > 0) delay(delayMs)
            if (failTimetable) throw RuntimeException("Timetable unavailable")
            return TimetableResponse(
                isTeacher = true,
                dayOfWeek = 1,
                period = 2,
                isSchoolHours = true,
                currentLesson = TimetableLesson(
                    id = 10,
                    classId = 2,
                    className = "2b",
                    teacherId = 1,
                    teacherShort = "HUB",
                    subjectCode = "M",
                    subjectName = "Mathematik",
                    dayOfWeek = 1,
                    period = 2,
                ),
                weekLessonsCount = 20,
            )
        }

        override suspend fun getClassPupils(classId: Int): ClassPupilsResponse {
            classPupilsCalls.incrementAndGet()
            if (delayMs > 0) delay(delayMs)
            return ClassPupilsResponse(
                pupils = listOf(
                    PupilWithData(id = 101, classId = classId, fullName = "Max Mustermann"),
                ),
            )
        }

        override suspend fun getBehaviorTags(targetType: String?): List<BehaviorTag> {
            behaviorTagsCalls.incrementAndGet()
            if (delayMs > 0) delay(delayMs)
            if (failBehaviorTags) throw RuntimeException("Behavior tags unavailable")
            val tags = listOf(
                BehaviorTag(id = "tag-1", targetType = "green", label = "Hilfsbereit"),
                BehaviorTag(id = "tag-2", targetType = "yellow", label = "Unruhig"),
            )
            return if (targetType.isNullOrBlank()) tags else tags.filter { it.targetType == targetType }
        }

        override suspend fun getClassCards(classId: Int): List<ClassCardItem> {
            classCardsCalls.incrementAndGet()
            if (delayMs > 0) delay(delayMs)
            cardsByClass?.get(classId)?.let { return it }
            return listOf(
                ClassCardItem(
                    id = "c1",
                    pupilId = 101,
                    classId = classId,
                    cardType = "green",
                    createdAt = "2026-12-11T09:00:00Z",
                ),
            )
        }

        override suspend fun getClassTimeouts(classId: Int): List<TimeoutIncident> {
            classTimeoutsCalls.incrementAndGet()
            if (delayMs > 0) delay(delayMs)
            timeoutsByClass?.get(classId)?.let { return it }
            return listOf(
                TimeoutIncident(
                    id = "t1",
                    pupilId = 101,
                    classId = classId,
                    sentAt = "2026-12-11T09:05:00Z",
                    taskAssignment = "Buch S. 12",
                    status = "active",
                ),
            )
        }

        override suspend fun getActiveTimeouts(): List<TimeoutIncident> {
            activeTimeoutsCalls.incrementAndGet()
            if (delayMs > 0) delay(delayMs)
            if (failActiveTimeouts) throw RuntimeException("Active timeouts unavailable")
            return listOf(
                TimeoutIncident(
                    id = "t1",
                    pupilId = 101,
                    classId = 2,
                    sentAt = "2026-12-11T09:05:00Z",
                    taskAssignment = "Buch S. 12",
                    status = "active",
                ),
                TimeoutIncident(
                    id = "t2",
                    pupilId = 102,
                    classId = 1,
                    sentAt = "2026-12-11T09:10:00Z",
                    taskAssignment = "Arbeitsblatt",
                    status = "active",
                ),
            )
        }

        override suspend fun getTimeoutHistory(): List<TimeoutIncident> {
            timeoutHistoryCalls.incrementAndGet()
            if (delayMs > 0) delay(delayMs)
            if (failTimeoutHistory) throw RuntimeException("History unavailable")
            return listOf(
                TimeoutIncident(
                    id = "t0",
                    pupilId = 103,
                    classId = 1,
                    sentAt = "2026-12-10T10:00:00Z",
                    taskAssignment = "Aufgabe 3",
                    status = "resolved",
                ),
            )
        }

        override suspend fun getTimeoutHistory(
            q: String?,
            from: String?,
            to: String?,
            limit: Int,
            offset: Int,
            includeMeta: Boolean,
        ): TimeoutHistoryPage {
            lastHistoryQuery = q
            lastHistoryFrom = from
            lastHistoryTo = to
            lastHistoryOffset = offset
            val provider = historyPageProvider
            if (provider != null) {
                timeoutHistoryCalls.incrementAndGet()
                if (delayMs > 0) delay(delayMs)
                if (failTimeoutHistory) throw RuntimeException("History unavailable")
                return provider(offset)
            }
            val items = getTimeoutHistory()
            return TimeoutHistoryPage(
                items = items,
                total = items.size,
                limit = limit,
                offset = offset,
                hasMore = false,
            )
        }

        override suspend fun getWebUntisAbsences(date: String, classId: Int?): WebUntisAbsencesResponse {
            webUntisAbsencesCalls.incrementAndGet()
            if (delayMs > 0) delay(delayMs)
            absencesError?.let { throw it }
            val items = if (classId != null) absencesByClass[classId].orEmpty() else emptyList()
            return WebUntisAbsencesResponse(absences = items)
        }

        override suspend fun getStatistics(classId: String): StatisticsResponse =
            getStatistics(classId, null, null)

        override suspend fun getStatistics(
            classId: String,
            startDate: String?,
            endDate: String?,
        ): StatisticsResponse {
            statisticsCalls.incrementAndGet()
            lastStatisticsClassId = classId
            lastStatisticsStartDate = startDate
            lastStatisticsEndDate = endDate
            if (delayMs > 0) delay(delayMs)
            return StatisticsResponse(
                classes = listOf(
                    StatClassOption(id = 1, name = "1a", grade = 1),
                    StatClassOption(id = 2, name = "2b", grade = 2),
                ),
            )
        }

        override suspend fun getStatisticsIncidents(
            classId: String,
            startDate: String?,
            endDate: String?,
            cardType: String?,
            limit: Int,
            offset: Int,
        ): StatisticsIncidentsResponse {
            lastIncidentsClassId = classId
            lastIncidentsStartDate = startDate
            lastIncidentsEndDate = endDate
            lastIncidentsCardType = cardType
            if (delayMs > 0) delay(delayMs)
            if (failStatisticsIncidents) throw RuntimeException("Incidents unavailable")
            incidentsPageProvider?.let { return it(offset) }
            return StatisticsIncidentsResponse(limit = limit, offset = offset)
        }

        override suspend fun getPupilBehaviorProfile(pupilId: Int): PupilBehaviorProfile {
            if (delayMs > 0) delay(delayMs)
            if (failPupilProfile) throw RuntimeException("Profile unavailable")
            return PupilBehaviorProfile(
                pupil = PupilBehaviorProfileSummary(
                    id = pupilId,
                    fullName = "Lukas Gruber",
                    classId = 1,
                    className = "3a",
                    currentRank = "Geselle",
                ),
                calculation = PupilStageCalculation(
                    currentStage = 1,
                    positiveStage = 1,
                    consequenceStage = 0,
                    stageInfo = BehaviorStageInfo(
                        level = 1,
                        title = "Vorbildlich",
                        type = "positive",
                        description = "Zeigt konstant faires Verhalten.",
                        thresholdLabel = "3+ Grün",
                        defaultGrade = "Sehr zufriedenstellend",
                    ),
                    behaviorGrade = "Sehr zufriedenstellend",
                    stats = BehaviorStageStats(greenCount = 4, yellowCount = 2, redCount = 1, timeoutCount = 1),
                ),
                actions = emptyList(),
            )
        }
    }
}
