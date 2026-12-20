import XCTest
@testable import SMILE

final class LiveSyncAndPasswordResetTests: XCTestCase {

    func testMakeWebSocketURLConvertsHttpAndHttps() {
        XCTAssertEqual(
            APIClient.makeWebSocketURL(from: "https://172.16.1.11")?.absoluteString,
            "wss://172.16.1.11/ws"
        )
        XCTAssertEqual(
            APIClient.makeWebSocketURL(from: "smile.schule.intern")?.absoluteString,
            "wss://smile.schule.intern/ws"
        )
        XCTAssertEqual(
            APIClient.makeWebSocketURL(from: "http://127.0.0.1:3000")?.absoluteString,
            "ws://127.0.0.1:3000/ws"
        )
        XCTAssertNil(APIClient.makeWebSocketURL(from: "http://public.example.com"))
    }

    func testTimeoutIncidentStatusBadgeDistinguishesNoShowActiveAndResolved() {
        let active = makeIncident(id: "t1", status: "active")
        let resolved = makeIncident(id: "t2", status: "resolved")
        let noShow = makeIncident(id: "t3", status: "no_show")

        XCTAssertEqual(active.statusBadgeLabel, "Aktiv")
        XCTAssertEqual(resolved.statusBadgeLabel, "Erledigt")
        XCTAssertEqual(noShow.statusBadgeLabel, "Nicht erschienen")
    }

    func testLiveSyncEventParserTargetsSendingTeacherOrActiveClass() {
        let frame = """
        {
          "type": "TIMEOUT_NO_SHOW",
          "pupilName": "Lukas M.",
          "className": "2A",
          "incident": {
            "id": "inc-42",
            "classId": 12,
            "sentByTeacherId": 7,
            "resolutionNote": "Nicht erschienen nach 10 Min."
          }
        }
        """

        let parsed = LiveSyncEventParser.parseTimeoutEvent(from: frame)
        XCTAssertNotNil(parsed)
        XCTAssertEqual(parsed?.incidentId, "inc-42")
        XCTAssertEqual(parsed?.classId, 12)
        XCTAssertEqual(parsed?.sentByTeacherId, 7)

        let teacherAlert = LiveSyncEventParser.toAlertIfTargeted(
            event: parsed!,
            currentTeacherId: 7,
            selectedClassId: 99
        )
        XCTAssertEqual(teacherAlert?.kind, .noShow)
        XCTAssertEqual(
            teacherAlert?.fullMessage,
            "Nicht erschienen: Lukas M. (Klasse 2A) ist nicht in der Lernwerkstatt angekommen. Notiz: Nicht erschienen nach 10 Min."
        )

        let classAlert = LiveSyncEventParser.toAlertIfTargeted(
            event: parsed!,
            currentTeacherId: 55,
            selectedClassId: 12
        )
        XCTAssertNotNil(classAlert)

        let unrelated = LiveSyncEventParser.toAlertIfTargeted(
            event: parsed!,
            currentTeacherId: 55,
            selectedClassId: 99
        )
        XCTAssertNil(unrelated)
    }

    func testDeduplicatorDropsIdenticalFrameWithinWindow() {
        var now = Date(timeIntervalSince1970: 1_700_000_000)
        let dedup = LiveSyncDeduplicator(windowSeconds: 2.0, clock: { now })
        let event = ParsedTimeoutEvent(
            type: "TIMEOUT_NO_SHOW",
            incidentId: "inc-1",
            classId: 2,
            sentByTeacherId: 3,
            pupilName: "Lukas M.",
            className: "2A",
            resolutionNote: nil
        )
        let key = LiveSyncDeduplicator.key(for: event)
        XCTAssertFalse(dedup.isDuplicate(key: key))
        now = now.addingTimeInterval(0.5)
        XCTAssertTrue(dedup.isDuplicate(key: key))
        now = now.addingTimeInterval(2.1)
        XCTAssertFalse(dedup.isDuplicate(key: key))
    }

    func testReconcilerEmitsAlertForMissedNoShowTransitionOnlyOnce() {
        let reconciler = TimeoutNoShowReconciler()
        let active = makeIncident(id: "inc-7", status: "active", classId: 2, sentByTeacherId: 4)
        let oldNoShow = makeIncident(id: "inc-old", status: "no_show", classId: 2, sentByTeacherId: 4)

        let initial = reconciler.reconcile(
            active: [active],
            history: [oldNoShow],
            currentTeacherId: 4,
            selectedClassId: 2
        )
        XCTAssertTrue(initial.isEmpty)

        let transitioned = makeIncident(
            id: "inc-7",
            status: "no_show",
            classId: 2,
            sentByTeacherId: 4,
            resolutionNote: "Nicht erschienen nach 10 Min."
        )
        let missed = reconciler.reconcile(
            active: [],
            history: [transitioned, oldNoShow],
            currentTeacherId: 4,
            selectedClassId: 99
        )
        XCTAssertEqual(missed.count, 1)
        XCTAssertEqual(missed.first?.kind, .noShow)

        let repeated = reconciler.reconcile(
            active: [],
            history: [transitioned, oldNoShow],
            currentTeacherId: 4,
            selectedClassId: 99
        )
        XCTAssertTrue(repeated.isEmpty)
    }

    func testPasswordResetHelpersExtractTokenAndValidatePolicy() {
        XCTAssertEqual(
            PasswordResetHelpers.extractResetToken(from: "https://smile.schule.intern/#resetToken=abc1234567890def1234"),
            "abc1234567890def1234"
        )
        XCTAssertEqual(
            PasswordResetHelpers.extractResetToken(from: "abc1234567890def1234"),
            "abc1234567890def1234"
        )
        XCTAssertNotNil(PasswordResetHelpers.validateNewPassword("Short1", confirmPassword: "Short1"))
        XCTAssertNotNil(PasswordResetHelpers.validateNewPassword("alllowercase123", confirmPassword: "alllowercase123"))
        XCTAssertNotNil(PasswordResetHelpers.validateNewPassword("ValidPass1234", confirmPassword: "Mismatch1234"))
        XCTAssertNil(PasswordResetHelpers.validateNewPassword("ValidPass1234", confirmPassword: "ValidPass1234"))
    }

    private enum FakeLiveSyncError: Error {
        case unavailable
    }

    @MainActor
    private final class FakeLiveSyncAPI: LiveSyncAPI {
        var isDemoMode: Bool
        let delayNanoseconds: UInt64
        var activeItems: [TimeoutIncident]
        var historyItems: [TimeoutIncident]
        var failActive = false
        var failHistory = false

        private(set) var activeCalls = 0
        private(set) var historyCalls = 0
        private var inFlight = 0
        private(set) var maxConcurrent = 0

        init(
            delayNanoseconds: UInt64 = 0,
            isDemoMode: Bool = false,
            activeItems: [TimeoutIncident] = [],
            historyItems: [TimeoutIncident] = []
        ) {
            self.delayNanoseconds = delayNanoseconds
            self.isDemoMode = isDemoMode
            self.activeItems = activeItems
            self.historyItems = historyItems
        }

        private func simulateRequest<T>(_ work: () throws -> T) async throws -> T {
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

        func getActiveTimeouts() async throws -> [TimeoutIncident] {
            activeCalls += 1
            return try await simulateRequest {
                if failActive { throw FakeLiveSyncError.unavailable }
                return activeItems
            }
        }

        func getTimeoutHistory() async throws -> [TimeoutIncident] {
            historyCalls += 1
            return try await simulateRequest {
                if failHistory { throw FakeLiveSyncError.unavailable }
                return historyItems
            }
        }

        func createWebSocketTask() -> URLSessionWebSocketTask? {
            nil
        }
    }

    @MainActor
    func testReconcileMissedNoShowsFetchesActiveAndHistoryConcurrently() async {
        let activeIncident = makeIncident(id: "inc-parallel", status: "active", classId: 2, sentByTeacherId: 4)
        let api = FakeLiveSyncAPI(
            delayNanoseconds: 100_000_000,
            activeItems: [activeIncident],
            historyItems: []
        )
        let client = LiveSyncClient(api: api)
        let teacher = User(id: "1", username: "hub", role: "teacher", teacherId: 4, teacher: nil)

        let start = ContinuousClock.now
        let returned = await client.reconcileMissedNoShows(user: teacher, selectedClassId: 2)
        let elapsed = start.duration(to: .now)

        XCTAssertEqual(returned, [activeIncident])
        XCTAssertEqual(api.activeCalls, 1)
        XCTAssertEqual(api.historyCalls, 1)
        XCTAssertGreaterThanOrEqual(api.maxConcurrent, 2)
        XCTAssertLessThan(elapsed, .milliseconds(185))
    }

    @MainActor
    func testReconcileMissedNoShowsWithPrefetchedActiveSkipsActiveCall() async {
        let activeIncident = makeIncident(id: "inc-prefetch", status: "active", classId: 2, sentByTeacherId: 4)
        let noShowIncident = makeIncident(
            id: "inc-prefetch",
            status: "no_show",
            classId: 2,
            sentByTeacherId: 4,
            resolutionNote: "Nicht erschienen"
        )
        let api = FakeLiveSyncAPI(activeItems: [activeIncident], historyItems: [])
        let client = LiveSyncClient(api: api)
        let teacher = User(id: "1", username: "hub", role: "teacher", teacherId: 4, teacher: nil)

        let seeded = await client.reconcileMissedNoShows(
            user: teacher,
            selectedClassId: 2,
            prefetchedActiveTimeouts: [activeIncident]
        )
        XCTAssertEqual(seeded, [activeIncident])
        XCTAssertEqual(api.activeCalls, 0)
        XCTAssertEqual(api.historyCalls, 1)
        XCTAssertNil(client.currentAlert)

        api.historyItems = [noShowIncident]
        let updated = await client.reconcileMissedNoShows(
            user: teacher,
            selectedClassId: 2,
            prefetchedActiveTimeouts: []
        )
        XCTAssertEqual(updated, [])
        XCTAssertEqual(api.activeCalls, 0)
        XCTAssertEqual(api.historyCalls, 2)
        XCTAssertEqual(client.currentAlert?.kind, .noShow)
    }

    @MainActor
    func testReconcileMissedNoShowsSkipsViewAsAndDemoModeAndToleratesHistoryFailure() async {
        let activeIncident = makeIncident(id: "inc-guard", status: "active", classId: 2, sentByTeacherId: 4)
        let api = FakeLiveSyncAPI(activeItems: [activeIncident])
        api.failHistory = true
        let client = LiveSyncClient(api: api)
        let viewAsUser = User(id: "1", username: "hub", role: "teacher", teacherId: 4, teacher: nil, viewAs: true)
        let teacher = User(id: "1", username: "hub", role: "teacher", teacherId: 4, teacher: nil)

        let viewAsResult = await client.reconcileMissedNoShows(user: viewAsUser, selectedClassId: 2)
        XCTAssertNil(viewAsResult)
        XCTAssertEqual(api.activeCalls, 0)
        XCTAssertEqual(api.historyCalls, 0)

        api.isDemoMode = true
        let demoResult = await client.reconcileMissedNoShows(user: teacher, selectedClassId: 2)
        XCTAssertNil(demoResult)
        XCTAssertEqual(api.activeCalls, 0)
        XCTAssertEqual(api.historyCalls, 0)

        api.isDemoMode = false
        let liveResult = await client.reconcileMissedNoShows(user: teacher, selectedClassId: 2)
        XCTAssertEqual(liveResult, [activeIncident])
        XCTAssertEqual(api.activeCalls, 1)
        XCTAssertEqual(api.historyCalls, 1)
    }

    private func makeIncident(
        id: String,
        status: String,
        classId: Int = 10,
        sentByTeacherId: Int? = 4,
        resolutionNote: String? = nil
    ) -> TimeoutIncident {
        TimeoutIncident(
            id: id,
            pupil_id: 1,
            class_id: classId,
            sent_by_teacher_id: sentByTeacherId,
            sent_at: "2026-12-17T09:15:00Z",
            recorded_at: nil,
            retroactive: nil,
            task_assignment: "Arbeitsauftrag",
            tag_id: nil,
            tag_label: nil,
            kind: "timeout",
            status: status,
            arrived_at: nil,
            checked_in_by: nil,
            checked_in_by_short: nil,
            pupil_name: "Lukas M.",
            class_name: "2A",
            sent_by_short: "MES",
            sent_by_name: nil,
            resolved_at: nil,
            resolution_note: resolutionNote
        )
    }
}
