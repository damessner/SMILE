import XCTest
@testable import SMILE

@MainActor
final class ForegroundPollingTests: XCTestCase {

    @MainActor
    private final class TickCounter {
        var count = 0
    }

    @MainActor
    private final class RefreshSpy {
        var timetableCalls = 0
        var activeTimeoutsCalls = 0
        var classDetailsCalls = 0
        var loadedClassId: Int?
        var loadedTimetable: TimetableResponse?
        var reportedBadgeCounts: [Int] = []
    }

    func testPollingDispatchesSingleTickPerTab() async {
        var schulalltagTicks = 0
        var lernwerkstattTicks = 0
        var statistikTicks = 0

        await MainTabPollingScheduler.dispatchTick(
            for: .schulalltag,
            onSchulalltag: { schulalltagTicks += 1 },
            onLernwerkstatt: { lernwerkstattTicks += 1 },
            onStatistik: { statistikTicks += 1 }
        )
        XCTAssertEqual(schulalltagTicks, 1)
        XCTAssertEqual(lernwerkstattTicks, 0)
        XCTAssertEqual(statistikTicks, 0)

        await MainTabPollingScheduler.dispatchTick(
            for: .lernwerkstatt,
            onSchulalltag: { schulalltagTicks += 1 },
            onLernwerkstatt: { lernwerkstattTicks += 1 },
            onStatistik: { statistikTicks += 1 }
        )
        XCTAssertEqual(schulalltagTicks, 1)
        XCTAssertEqual(lernwerkstattTicks, 1)
        XCTAssertEqual(statistikTicks, 0)

        await MainTabPollingScheduler.dispatchTick(
            for: .statistik,
            onSchulalltag: { schulalltagTicks += 1 },
            onLernwerkstatt: { lernwerkstattTicks += 1 },
            onStatistik: { statistikTicks += 1 }
        )
        XCTAssertEqual(schulalltagTicks, 1)
        XCTAssertEqual(lernwerkstattTicks, 1)
        XCTAssertEqual(statistikTicks, 1)
    }

    func testPollingEmitsZeroRequestsWhenBackgrounded() async {
        var sleepCalls = 0
        var tickCalls = 0

        await MainTabPollingScheduler.runPollingLoop(
            isActive: false,
            selectedTab: .schulalltag,
            sleep: { sleepCalls += 1 },
            onTick: { _ in tickCalls += 1 }
        )

        XCTAssertEqual(sleepCalls, 0)
        XCTAssertEqual(tickCalls, 0)
    }

    func testSwitchingAwayFromLernwerkstattStopsLernwerkstattPollingImmediately() async {
        let counter = TickCounter()

        let pollingTask = Task { @MainActor in
            await MainTabPollingScheduler.runPollingLoop(
                isActive: true,
                selectedTab: .lernwerkstatt,
                sleep: {
                    try? await Task.sleep(nanoseconds: 20_000_000)
                },
                onTick: { tab in
                    if tab == .lernwerkstatt {
                        counter.count += 1
                    }
                }
            )
        }

        // Wait for at least one tick while Lernwerkstatt is selected.
        try? await Task.sleep(nanoseconds: 55_000_000)
        pollingTask.cancel()
        await pollingTask.value

        let ticksAtSwitch = counter.count
        XCTAssertGreaterThanOrEqual(ticksAtSwitch, 1)

        // After cancelling (switching away from Lernwerkstatt), 0 further ticks occur.
        try? await Task.sleep(nanoseconds: 65_000_000)
        XCTAssertEqual(counter.count, ticksAtSwitch)
    }

    func testSchulalltagPeriodicRefreshCallsActiveTimeoutsExactlyOnce() async {
        let demo = DemoReviewService()
        let activeTimeouts = demo.getActiveTimeouts()
        let sampleTimetable = TimetableResponse(
            isTeacher: true,
            dayOfWeek: 1,
            period: 2,
            periodInfo: nil,
            isSchoolHours: true,
            currentLesson: nil,
            nextLesson: nil,
            todayLessons: [],
            weekLessonsCount: 10
        )
        let spy = RefreshSpy()

        await SchulalltagView.performServerRefresh(
            selectedClassId: 2,
            fetchTimetable: {
                spy.timetableCalls += 1
                return sampleTimetable
            },
            fetchActiveTimeouts: {
                spy.activeTimeoutsCalls += 1
                return activeTimeouts
            },
            loadClassDetailsWithoutActiveTimeouts: { cid in
                spy.classDetailsCalls += 1
                spy.loadedClassId = cid
            },
            onTimetableLoaded: { tt in
                spy.loadedTimetable = tt
            },
            onActiveCountChanged: { count in
                spy.reportedBadgeCounts.append(count)
            }
        )

        XCTAssertEqual(spy.timetableCalls, 1)
        XCTAssertEqual(spy.activeTimeoutsCalls, 1)
        XCTAssertEqual(spy.classDetailsCalls, 1)
        XCTAssertEqual(spy.loadedClassId, 2)
        XCTAssertEqual(spy.loadedTimetable?.weekLessonsCount, 10)
        XCTAssertEqual(spy.reportedBadgeCounts, [activeTimeouts.count])
    }

    private enum BadgeMockError: Error {
        case network
    }

    @MainActor
    private final class ConcurrencySpy {
        var activeCalls = 0
        var historyCalls = 0
        var escalationCalls = 0
        var tabRefreshCalls: [MainTabView.AppTab] = []
        var events: [String] = []
        var inFlight = 0
        var maxConcurrent = 0

        func runTimed<T>(delayNanoseconds: UInt64, _ work: () throws -> T) async throws -> T {
            inFlight += 1
            if inFlight > maxConcurrent {
                maxConcurrent = inFlight
            }
            defer { inFlight -= 1 }
            if delayNanoseconds > 0 {
                try await Task.sleep(nanoseconds: delayNanoseconds)
            }
            return try work()
        }
    }

    func testFetchBadgeUpdatesRunsActiveAndEscalationsConcurrently() async {
        let demo = DemoReviewService()
        let activeTimeouts = demo.getActiveTimeouts()
        let spy = ConcurrencySpy()

        let start = ContinuousClock.now
        let result = await MainTabLifecycleCoordinator.fetchBadgeUpdates(
            includeActiveTimeouts: true,
            canShowEscalations: true,
            fetchActiveTimeouts: {
                spy.activeCalls += 1
                return try await spy.runTimed(delayNanoseconds: 100_000_000) { activeTimeouts }
            },
            fetchEscalations: {
                spy.escalationCalls += 1
                return try await spy.runTimed(delayNanoseconds: 100_000_000) {
                    TimeoutEscalationsResponse(pendingEscalations: [], handledEscalations: [], totalPendingCount: 3)
                }
            }
        )
        let elapsed = start.duration(to: .now)

        XCTAssertEqual(result, BadgeRefreshResult(activeTimeoutCount: activeTimeouts.count, pendingEscalationCount: 3, escalationsForbidden: false))
        XCTAssertEqual(spy.activeCalls, 1)
        XCTAssertEqual(spy.escalationCalls, 1)
        XCTAssertEqual(spy.maxConcurrent, 2)
        XCTAssertLessThan(elapsed, .milliseconds(185))
    }

    func testFetchBadgeUpdatesSupportsEscalationsOnly403AndTransientErrors() async {
        let demo = DemoReviewService()
        let activeTimeouts = demo.getActiveTimeouts()
        let spy = ConcurrencySpy()

        let escalationsOnly = await MainTabLifecycleCoordinator.fetchBadgeUpdates(
            includeActiveTimeouts: false,
            canShowEscalations: true,
            fetchActiveTimeouts: {
                spy.activeCalls += 1
                return activeTimeouts
            },
            fetchEscalations: {
                spy.escalationCalls += 1
                return TimeoutEscalationsResponse(pendingEscalations: [], handledEscalations: [], totalPendingCount: 4)
            }
        )
        XCTAssertEqual(escalationsOnly, BadgeRefreshResult(activeTimeoutCount: nil, pendingEscalationCount: 4, escalationsForbidden: false))
        XCTAssertEqual(spy.activeCalls, 0)
        XCTAssertEqual(spy.escalationCalls, 1)

        let forbidden = await MainTabLifecycleCoordinator.fetchBadgeUpdates(
            includeActiveTimeouts: true,
            canShowEscalations: true,
            fetchActiveTimeouts: { activeTimeouts },
            fetchEscalations: { throw APIError.serverError(status: 403, message: "Forbidden", code: nil) }
        )
        XCTAssertEqual(forbidden, BadgeRefreshResult(activeTimeoutCount: activeTimeouts.count, pendingEscalationCount: 0, escalationsForbidden: true))

        let transient = await MainTabLifecycleCoordinator.fetchBadgeUpdates(
            includeActiveTimeouts: true,
            canShowEscalations: true,
            fetchActiveTimeouts: { activeTimeouts },
            fetchEscalations: { throw BadgeMockError.network }
        )
        XCTAssertEqual(transient, BadgeRefreshResult(activeTimeoutCount: activeTimeouts.count, pendingEscalationCount: nil, escalationsForbidden: false))
    }

    func testStartupWaveFlushesOutboxFirstThenRunsReconcileAndEscalationsConcurrently() async {
        let demo = DemoReviewService()
        let activeTimeouts = demo.getActiveTimeouts()
        let spy = ConcurrencySpy()
        var updatedBadgeCount: Int?

        let start = ContinuousClock.now
        await MainTabLifecycleCoordinator.runStartupWave(
            selectedTab: .schulalltag,
            shouldReconcile: true,
            flushOutbox: {
                spy.events.append("flush_start")
                try? await Task.sleep(nanoseconds: 40_000_000)
                spy.events.append("flush_done")
            },
            reconcileMissedNoShows: {
                spy.events.append("reconcile_start")
                spy.activeCalls += 1
                spy.historyCalls += 1
                return try? await spy.runTimed(delayNanoseconds: 100_000_000) { activeTimeouts }
            },
            refreshEscalations: {
                spy.events.append("escalations_start")
                spy.escalationCalls += 1
                _ = try? await spy.runTimed(delayNanoseconds: 100_000_000) { () }
            },
            refreshActiveBadge: {
                XCTFail("Startup reconcile should supply active timeout count without calling refreshActiveBadge")
            },
            onActiveCountUpdated: { count in
                updatedBadgeCount = count
            }
        )
        let elapsed = start.duration(to: .now)

        XCTAssertEqual(Array(spy.events.prefix(2)), ["flush_start", "flush_done"])
        XCTAssertEqual(spy.activeCalls, 1)
        XCTAssertEqual(spy.historyCalls, 1)
        XCTAssertEqual(spy.escalationCalls, 1)
        XCTAssertEqual(spy.maxConcurrent, 2)
        XCTAssertEqual(updatedBadgeCount, activeTimeouts.count)
        XCTAssertLessThan(elapsed, .milliseconds(230))
    }

    func testForegroundResumeWaveRunsTabReconcileAndEscalationsInOneWave() async {
        let demo = DemoReviewService()
        let activeTimeouts = demo.getActiveTimeouts()
        let spy = ConcurrencySpy()
        var updatedBadgeCount: Int?

        let start = ContinuousClock.now
        await MainTabLifecycleCoordinator.runForegroundResumeWave(
            selectedTab: .statistik,
            shouldReconcile: true,
            flushOutbox: {
                spy.events.append("flush_start")
                try? await Task.sleep(nanoseconds: 30_000_000)
                spy.events.append("flush_done")
                return false
            },
            dispatchTabRefresh: { tab in
                spy.tabRefreshCalls.append(tab)
            },
            reconcileMissedNoShows: {
                spy.events.append("reconcile_start")
                spy.activeCalls += 1
                spy.historyCalls += 1
                return try? await spy.runTimed(delayNanoseconds: 100_000_000) { activeTimeouts }
            },
            refreshEscalations: {
                spy.events.append("escalations_start")
                spy.escalationCalls += 1
                _ = try? await spy.runTimed(delayNanoseconds: 100_000_000) { () }
            },
            refreshActiveBadge: {
                XCTFail("Statistik foreground resume should reuse reconciler active timeouts")
            },
            onActiveCountUpdated: { count in
                updatedBadgeCount = count
            }
        )
        let elapsed = start.duration(to: .now)

        XCTAssertEqual(Array(spy.events.prefix(2)), ["flush_start", "flush_done"])
        XCTAssertTrue(spy.tabRefreshCalls.isEmpty)
        XCTAssertEqual(spy.activeCalls, 1)
        XCTAssertEqual(spy.historyCalls, 1)
        XCTAssertEqual(spy.escalationCalls, 1)
        XCTAssertEqual(spy.maxConcurrent, 2)
        XCTAssertEqual(updatedBadgeCount, activeTimeouts.count)
        XCTAssertLessThan(elapsed, .milliseconds(230))

        // Schulalltag skips tab refresh when outbox flushed (SchulalltagView already reloads on lastFlushedAt)
        let flushSpy = ConcurrencySpy()
        await MainTabLifecycleCoordinator.runForegroundResumeWave(
            selectedTab: .schulalltag,
            shouldReconcile: true,
            flushOutbox: { true },
            dispatchTabRefresh: { tab in flushSpy.tabRefreshCalls.append(tab) },
            reconcileMissedNoShows: { activeTimeouts },
            refreshEscalations: {},
            refreshActiveBadge: {},
            onActiveCountUpdated: { _ in }
        )
        XCTAssertTrue(flushSpy.tabRefreshCalls.isEmpty)
    }
}
