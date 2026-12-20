import XCTest
@testable import SMILE

@MainActor
final class SchulalltagLoaderTests: XCTestCase {

    private enum MockError: Error {
        case unavailable
    }

    @MainActor
    private final class MockSchulalltagAPI: SchulalltagAPI {
        private let demo = DemoReviewService()
        let delayNanoseconds: UInt64
        var failTimetable = false
        var failActiveTimeouts = false
        var failBehaviorTags = false

        private(set) var classesCalls = 0
        private(set) var timetableCalls = 0
        private(set) var activeTimeoutsCalls = 0
        private(set) var behaviorTagsCalls = 0
        private(set) var classPupilsCalls = 0
        private(set) var classCardsCalls = 0
        private(set) var classTimeoutsCalls = 0
        private(set) var behaviorOverviewCalls = 0

        private var inFlight = 0
        private(set) var maxConcurrentRequests = 0

        init(delayNanoseconds: UInt64 = 50_000_000) {
            self.delayNanoseconds = delayNanoseconds
        }

        var totalCalls: Int {
            classesCalls
                + timetableCalls
                + activeTimeoutsCalls
                + behaviorTagsCalls
                + classPupilsCalls
                + classCardsCalls
                + classTimeoutsCalls
                + behaviorOverviewCalls
        }

        private func simulateRequest<T>(_ work: () throws -> T) async throws -> T {
            inFlight += 1
            if inFlight > maxConcurrentRequests {
                maxConcurrentRequests = inFlight
            }
            defer { inFlight -= 1 }
            if delayNanoseconds > 0 {
                try await Task.sleep(nanoseconds: delayNanoseconds)
            }
            return try work()
        }

        func getClasses() async throws -> [SchoolClass] {
            classesCalls += 1
            return try await simulateRequest { demo.getClasses() }
        }

        func getCurrentTimetable(day: Int?, period: Int?) async throws -> TimetableResponse {
            timetableCalls += 1
            return try await simulateRequest {
                if failTimetable { throw MockError.unavailable }
                return demo.getCurrentTimetable()
            }
        }

        func getActiveTimeouts() async throws -> [TimeoutIncident] {
            activeTimeoutsCalls += 1
            return try await simulateRequest {
                if failActiveTimeouts { throw MockError.unavailable }
                return demo.getActiveTimeouts()
            }
        }

        func getBehaviorTags(targetType: String?) async throws -> [BehaviorTag] {
            behaviorTagsCalls += 1
            return try await simulateRequest {
                if failBehaviorTags { throw MockError.unavailable }
                return demo.getBehaviorTags(targetType: targetType)
            }
        }

        func getClassPupils(classId: Int) async throws -> ClassPupilsResponse {
            classPupilsCalls += 1
            return try await simulateRequest { demo.getClassPupils(classId: classId) }
        }

        func getClassCards(classId: Int) async throws -> [ClassCardItem] {
            classCardsCalls += 1
            return try await simulateRequest { demo.getClassCards(classId: classId) }
        }

        func getClassTimeouts(classId: Int) async throws -> [TimeoutIncident] {
            classTimeoutsCalls += 1
            return try await simulateRequest { demo.getClassTimeouts(classId: classId) }
        }

        func getWebUntisAbsences(date: String, classId: Int?) async throws -> WebUntisAbsencesResponse {
            return try await simulateRequest { WebUntisAbsencesResponse(absences: []) }
        }

        func getBehaviorOverview() async throws -> BehaviorOverview {
            behaviorOverviewCalls += 1
            return try await simulateRequest { demo.getBehaviorOverview() }
        }
    }

    func testInitialLoadCallsActiveTimeoutsOnceAcrossTwoParallelWaves() async throws {
        let api = MockSchulalltagAPI()

        let wave1 = try await SchulalltagLoader.loadWave1(api: api, currentSelectedClassId: nil)
        let selectedClassId = try XCTUnwrap(wave1.nextSelectedClassId)
        let wave2 = try await SchulalltagLoader.loadClassDetails(
            api: api,
            classId: selectedClassId,
            includeActiveTimeouts: false
        )

        XCTAssertEqual(api.classesCalls, 1)
        XCTAssertEqual(api.timetableCalls, 1)
        XCTAssertEqual(api.activeTimeoutsCalls, 1)
        XCTAssertEqual(api.behaviorTagsCalls, 1)
        XCTAssertEqual(api.classPupilsCalls, 1)
        XCTAssertEqual(api.classCardsCalls, 1)
        XCTAssertEqual(api.classTimeoutsCalls, 1)
        XCTAssertEqual(api.totalCalls, 7)
        XCTAssertGreaterThanOrEqual(api.maxConcurrentRequests, 3)

        XCTAssertFalse(wave1.classes.isEmpty)
        XCTAssertFalse(wave1.classes.contains(where: { $0.id == 999 }))
        XCTAssertNotNil(wave1.activeTimeouts)
        XCTAssertNotNil(wave1.behaviorTags)
        XCTAssertFalse(wave2.pupils.isEmpty)
        XCTAssertNil(wave2.activeTimeouts)
    }

    func testRefreshWithSelectedClassRunsFiveRequestsInOneParallelWave() async throws {
        let api = MockSchulalltagAPI()
        let firstClassId = try XCTUnwrap(DemoReviewService().getClasses().first?.id)

        let result = try await SchulalltagLoader.refresh(api: api, selectedClassId: firstClassId)

        XCTAssertEqual(api.classesCalls, 0)
        XCTAssertEqual(api.timetableCalls, 1)
        XCTAssertEqual(api.activeTimeoutsCalls, 1)
        XCTAssertEqual(api.behaviorTagsCalls, 0)
        XCTAssertEqual(api.classPupilsCalls, 1)
        XCTAssertEqual(api.classCardsCalls, 1)
        XCTAssertEqual(api.classTimeoutsCalls, 1)
        XCTAssertEqual(api.totalCalls, 5)
        XCTAssertGreaterThanOrEqual(api.maxConcurrentRequests, 4)

        XCTAssertNotNil(result.timetable)
        XCTAssertNotNil(result.activeTimeouts)
        XCTAssertEqual(result.classId, firstClassId)
        XCTAssertNotNil(result.classDetails)
        XCTAssertNil(result.classDetails?.activeTimeouts)
    }

    func testRefreshWithoutSelectedClassRunsOnlyTimetableAndActiveTimeouts() async throws {
        let api = MockSchulalltagAPI()

        let result = try await SchulalltagLoader.refresh(api: api, selectedClassId: nil)

        XCTAssertEqual(api.timetableCalls, 1)
        XCTAssertEqual(api.activeTimeoutsCalls, 1)
        XCTAssertEqual(api.totalCalls, 2)
        XCTAssertNotNil(result.timetable)
        XCTAssertNotNil(result.activeTimeouts)
        XCTAssertNil(result.classId)
        XCTAssertNil(result.classDetails)
    }

    func testLoadClassDetailsIncludesActiveTimeoutsByDefault() async throws {
        let api = MockSchulalltagAPI()
        let firstClassId = try XCTUnwrap(DemoReviewService().getClasses().first?.id)

        let details = try await SchulalltagLoader.loadClassDetails(api: api, classId: firstClassId)

        XCTAssertEqual(api.classPupilsCalls, 1)
        XCTAssertEqual(api.classCardsCalls, 1)
        XCTAssertEqual(api.classTimeoutsCalls, 1)
        XCTAssertEqual(api.activeTimeoutsCalls, 1)
        XCTAssertEqual(api.totalCalls, 4)
        XCTAssertNotNil(details.activeTimeouts)
    }

    func testOptionalFailuresDoNotAbortWave1OrRefresh() async throws {
        let api = MockSchulalltagAPI(delayNanoseconds: 10_000_000)
        api.failTimetable = true
        api.failActiveTimeouts = true
        api.failBehaviorTags = true

        let wave1 = try await SchulalltagLoader.loadWave1(api: api, currentSelectedClassId: nil)
        XCTAssertNil(wave1.timetable)
        XCTAssertNil(wave1.activeTimeouts)
        XCTAssertNil(wave1.behaviorTags)
        let cid = try XCTUnwrap(wave1.nextSelectedClassId)

        let refreshResult = try await SchulalltagLoader.refresh(api: api, selectedClassId: cid)
        XCTAssertNil(refreshResult.timetable)
        XCTAssertNil(refreshResult.activeTimeouts)
        XCTAssertNotNil(refreshResult.classDetails)
    }

    func testLoadBehaviorOverviewLoadsSchoolWideRosterAndActiveTimeouts() async throws {
        let api = MockSchulalltagAPI(delayNanoseconds: 10_000_000)

        let result = try await SchulalltagLoader.loadBehaviorOverview(api: api)

        XCTAssertEqual(api.behaviorOverviewCalls, 1)
        XCTAssertEqual(api.activeTimeoutsCalls, 1)
        XCTAssertEqual(api.totalCalls, 2)
        XCTAssertTrue(result.overview.schoolWide)
        XCTAssertFalse(result.overview.pupils.isEmpty)
        XCTAssertNotNil(result.activeTimeouts)
    }

    func testFilterAndGroupBehaviorOverviewPupilsMatchesNameClassPrefixAndRank() {
        let pupils = [
            BehaviorOverviewPupil(
                id: 1,
                fullName: "Tobias Müller-Berger",
                classId: 4,
                className: "4a",
                grade: 4,
                rank: "Geselle",
                stage: nil,
                counts: BehaviorOverviewCounts(green: 2, yellow: 0, red: 0, timeout: 0, cooldown: 0),
                activeIncident: nil,
                canRecord: true
            ),
            BehaviorOverviewPupil(
                id: 2,
                fullName: "Hannah Müller",
                classId: 3,
                className: "3b",
                grade: 3,
                rank: "Lehrling",
                stage: nil,
                counts: BehaviorOverviewCounts(green: 0, yellow: 2, red: 1, timeout: 1, cooldown: 0),
                activeIncident: nil,
                canRecord: true
            ),
            BehaviorOverviewPupil(
                id: 3,
                fullName: "Lukas Müller",
                classId: 2,
                className: "2a",
                grade: 2,
                rank: "Meister",
                stage: nil,
                counts: BehaviorOverviewCounts(green: 3, yellow: 1, red: 0, timeout: 0, cooldown: 0),
                activeIncident: nil,
                canRecord: false
            ),
            BehaviorOverviewPupil(
                id: 4,
                fullName: "Anna Gruber",
                classId: 5,
                className: "3a",
                grade: 3,
                rank: "Meister",
                stage: nil,
                counts: BehaviorOverviewCounts(green: 4, yellow: 0, red: 0, timeout: 0, cooldown: 0),
                activeIncident: nil,
                canRecord: true
            )
        ]

        let allGroups = filterAndGroupBehaviorOverviewPupils(
            pupils: pupils,
            searchQuery: "",
            selectedRankFilter: nil
        )
        XCTAssertEqual(allGroups.map(\.className), ["2a", "3a", "3b", "4a"])

        let nameGroups = filterAndGroupBehaviorOverviewPupils(
            pupils: pupils,
            searchQuery: "müll",
            selectedRankFilter: nil
        )
        XCTAssertEqual(nameGroups.map(\.className), ["2a", "3b", "4a"])

        let classPrefixGroups = filterAndGroupBehaviorOverviewPupils(
            pupils: pupils,
            searchQuery: "Klasse 3b",
            selectedRankFilter: nil
        )
        XCTAssertEqual(classPrefixGroups.map(\.className), ["3b"])
        XCTAssertEqual(classPrefixGroups.first?.pupils.map(\.fullName), ["Hannah Müller"])

        let meisterGroups = filterAndGroupBehaviorOverviewPupils(
            pupils: pupils,
            searchQuery: "",
            selectedRankFilter: .meister
        )
        XCTAssertEqual(meisterGroups.map(\.className), ["2a", "3a"])
    }
}
