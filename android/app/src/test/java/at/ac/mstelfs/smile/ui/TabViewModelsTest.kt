package at.ac.mstelfs.smile.ui

import at.ac.mstelfs.smile.data.AssessmentRank
import at.ac.mstelfs.smile.data.ClassCardItem
import at.ac.mstelfs.smile.data.ClassPupilsResponse
import at.ac.mstelfs.smile.data.PupilWithData
import at.ac.mstelfs.smile.data.SchoolClass
import at.ac.mstelfs.smile.data.SmileApi
import at.ac.mstelfs.smile.data.StatClassOption
import at.ac.mstelfs.smile.data.StatisticsResponse
import at.ac.mstelfs.smile.data.TimeoutIncident
import at.ac.mstelfs.smile.data.TimetableLesson
import at.ac.mstelfs.smile.data.TimetableResponse
import at.ac.mstelfs.smile.data.User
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

        // 2 parallel waves of 120ms each (~240ms) — strictly faster than 6 sequential calls (720ms).
        assertTrue(
            "Expected 2 parallel waves (< ${delayMs * 4}ms) but took ${elapsedMs}ms",
            elapsedMs < delayMs * 4,
        )

        // Exact request counts: 6 total, with getActiveTimeouts called only once (no Wave-2 duplicate).
        assertEquals(1, api.classesCalls.get())
        assertEquals(1, api.timetableCalls.get())
        assertEquals(1, api.activeTimeoutsCalls.get())
        assertEquals(1, api.classPupilsCalls.get())
        assertEquals(1, api.classCardsCalls.get())
        assertEquals(1, api.classTimeoutsCalls.get())
        assertEquals(6, api.totalCalls())

        val state = vm.uiState.value
        assertTrue(state.hasLoadedInitialData)
        assertEquals(2, state.selectedClassId) // Selected from currentLesson.classId
        assertEquals(2, state.classes.size)    // Class 999 filtered out
        assertEquals(1, state.pupils.size)
        assertEquals(1, state.classCards.size)
        assertEquals(1, state.classTimeouts.size)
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
        assertEquals(2, vm.uiState.value.selectedClassId)
        assertEquals("Max", vm.uiState.value.searchQuery)
        assertEquals(AssessmentRank.Meister, vm.uiState.value.selectedRankFilter)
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
        assertEquals(5, api.totalCalls())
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
        assertEquals(4, api.totalCalls())
    }

    @Test
    fun schulalltagOptionalFailuresDoNotCancelSiblingRequests() = runBlocking {
        val api = FakeSmileApi(
            delayMs = 20L,
            failTimetable = true,
            failActiveTimeouts = true,
        )
        val vm = SchulalltagViewModel(api)

        vm.ensureInitialLoaded()

        val state = vm.uiState.value
        assertNull(state.errorMessage)
        assertTrue(state.hasLoadedInitialData)
        assertNull(state.timetable)
        assertEquals(1, state.selectedClassId) // Falls back to first class when timetable fails
        assertEquals(1, state.pupils.size)
        assertEquals(1, state.classCards.size)
        assertEquals(1, state.classTimeouts.size)

        // Periodic refresh also tolerates optional timetable & activeTimeouts failures.
        vm.refreshFromServer()
        assertNull(vm.uiState.value.errorMessage)
        assertEquals(1, vm.uiState.value.pupils.size)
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
    ) : SmileApi {
        val classesCalls = AtomicInteger(0)
        val timetableCalls = AtomicInteger(0)
        val activeTimeoutsCalls = AtomicInteger(0)
        val timeoutHistoryCalls = AtomicInteger(0)
        val classPupilsCalls = AtomicInteger(0)
        val classCardsCalls = AtomicInteger(0)
        val classTimeoutsCalls = AtomicInteger(0)
        val statisticsCalls = AtomicInteger(0)
        var lastStatisticsClassId: String? = null

        fun totalCalls(): Int =
            classesCalls.get() +
                timetableCalls.get() +
                activeTimeoutsCalls.get() +
                timeoutHistoryCalls.get() +
                classPupilsCalls.get() +
                classCardsCalls.get() +
                classTimeoutsCalls.get() +
                statisticsCalls.get()

        fun resetCounters() {
            classesCalls.set(0)
            timetableCalls.set(0)
            activeTimeoutsCalls.set(0)
            timeoutHistoryCalls.set(0)
            classPupilsCalls.set(0)
            classCardsCalls.set(0)
            classTimeoutsCalls.set(0)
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

        override suspend fun getClassCards(classId: Int): List<ClassCardItem> {
            classCardsCalls.incrementAndGet()
            if (delayMs > 0) delay(delayMs)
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

        override suspend fun getStatistics(classId: String): StatisticsResponse {
            statisticsCalls.incrementAndGet()
            lastStatisticsClassId = classId
            if (delayMs > 0) delay(delayMs)
            return StatisticsResponse(
                classes = listOf(
                    StatClassOption(id = 1, name = "1a", grade = 1),
                    StatClassOption(id = 2, name = "2b", grade = 2),
                ),
            )
        }
    }
}
