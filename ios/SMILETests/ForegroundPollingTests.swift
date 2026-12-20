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

    func testTimeoutLiveRefreshDispatchesActiveTabWithoutDuplicateActiveTimeoutsFetch() async {
        var schulalltagTicks = 0
        var lernwerkstattTicks = 0
        var escalationsBadgeCalls = 0
        var allBadgesCalls = 0

        await MainTabPollingScheduler.dispatchTimeoutLiveRefresh(
            for: .schulalltag,
            onSchulalltag: { schulalltagTicks += 1 },
            onLernwerkstatt: { lernwerkstattTicks += 1 },
            onRefreshEscalationsBadge: { escalationsBadgeCalls += 1 },
            onRefreshAllBadges: { allBadgesCalls += 1 }
        )
        XCTAssertEqual(schulalltagTicks, 1)
        XCTAssertEqual(lernwerkstattTicks, 0)
        XCTAssertEqual(escalationsBadgeCalls, 1)
        XCTAssertEqual(allBadgesCalls, 0)

        await MainTabPollingScheduler.dispatchTimeoutLiveRefresh(
            for: .lernwerkstatt,
            onSchulalltag: { schulalltagTicks += 1 },
            onLernwerkstatt: { lernwerkstattTicks += 1 },
            onRefreshEscalationsBadge: { escalationsBadgeCalls += 1 },
            onRefreshAllBadges: { allBadgesCalls += 1 }
        )
        XCTAssertEqual(schulalltagTicks, 1)
        XCTAssertEqual(lernwerkstattTicks, 1)
        XCTAssertEqual(escalationsBadgeCalls, 2)
        XCTAssertEqual(allBadgesCalls, 0)

        await MainTabPollingScheduler.dispatchTimeoutLiveRefresh(
            for: .statistik,
            onSchulalltag: { schulalltagTicks += 1 },
            onLernwerkstatt: { lernwerkstattTicks += 1 },
            onRefreshEscalationsBadge: { escalationsBadgeCalls += 1 },
            onRefreshAllBadges: { allBadgesCalls += 1 }
        )
        XCTAssertEqual(schulalltagTicks, 1)
        XCTAssertEqual(lernwerkstattTicks, 1)
        XCTAssertEqual(escalationsBadgeCalls, 2)
        XCTAssertEqual(allBadgesCalls, 1)
    }

    func testCardLiveRefreshDispatchesOnlyWhenSchulalltagTabIsActive() {
        var cardTicks = 0

        MainTabPollingScheduler.dispatchCardLiveRefresh(for: .schulalltag) {
            cardTicks += 1
        }
        XCTAssertEqual(cardTicks, 1)

        MainTabPollingScheduler.dispatchCardLiveRefresh(for: .lernwerkstatt) {
            cardTicks += 1
        }
        MainTabPollingScheduler.dispatchCardLiveRefresh(for: .statistik) {
            cardTicks += 1
        }
        XCTAssertEqual(cardTicks, 1)
    }
}
