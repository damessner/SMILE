import XCTest
@testable import SMILE

final class EscalationsTests: XCTestCase {

    func testIsSchoolLeadershipMatchesWebAndServerPredicate() {
        let admin = User(
            id: "1", username: "admin", role: "admin",
            teacherId: nil, teacher: nil
        )
        let med = User(
            id: "2", username: "med", role: "teacher",
            teacherId: 2, teacher: TeacherInfo(id: 2, shortName: "MED", fullName: "Direktion")
        )
        let slcLowerWhitespace = User(
            id: "3", username: "slc", role: "teacher",
            teacherId: 3, teacher: TeacherInfo(id: 3, shortName: " slc ", fullName: "Stellvertretung")
        )
        let regularTeacher = User(
            id: "4", username: "hub", role: "teacher",
            teacherId: 4, teacher: TeacherInfo(id: 4, shortName: "HUB", fullName: "Huber")
        )
        let fakeUsernameTeacher = User(
            id: "5", username: "MED", role: "teacher",
            teacherId: 5, teacher: TeacherInfo(id: 5, shortName: "MAY", fullName: "Mayer")
        )
        let pupil = User(
            id: "6", username: "pupil", role: "pupil",
            teacherId: nil, teacher: TeacherInfo(id: 6, shortName: "MED", fullName: "Pupil")
        )

        XCTAssertTrue(admin.isSchoolLeadership)
        XCTAssertTrue(med.isSchoolLeadership)
        XCTAssertTrue(slcLowerWhitespace.isSchoolLeadership)
        XCTAssertFalse(regularTeacher.isSchoolLeadership)
        XCTAssertFalse(fakeUsernameTeacher.isSchoolLeadership)
        XCTAssertFalse(pupil.isSchoolLeadership)
    }

    func testViennaDateFormattingAndUTCRoundTrip() {
        // Winter (CET = UTC+1): 2026-12-18T13:00:00.000Z == 18.12.2026, 14:00 Vienna
        let winterISO = "2026-12-18T13:00:00.000Z"
        XCTAssertEqual(EscalationDateHelper.formatViennaDateTime(winterISO), "18.12.2026, 14:00")
        XCTAssertEqual(EscalationDateHelper.formatViennaDate(winterISO), "18.12.2026")

        let parsedWinter = EscalationDateHelper.parseISO(winterISO)
        XCTAssertNotNil(parsedWinter)
        XCTAssertEqual(EscalationDateHelper.toUTCISO(parsedWinter!), winterISO)

        // Summer (CEST = UTC+2): 2026-06-18T12:30:00.000Z == 18.06.2026, 14:30 Vienna
        let summerISO = "2026-06-18T12:30:00.000Z"
        XCTAssertEqual(EscalationDateHelper.formatViennaDateTime(summerISO), "18.06.2026, 14:30")
    }

    @MainActor
    func testDemoReviewServiceEscalationsLifecycle() throws {
        let demo = DemoReviewService()
        let initial = demo.getTimeoutEscalations()
        XCTAssertEqual(initial.totalPendingCount, 2)
        XCTAssertEqual(initial.pendingEscalations.count, 2)
        XCTAssertEqual(initial.handledEscalations.count, 1)

        guard let openItem = initial.pendingEscalations.first(where: { $0.resolvedStatus == .open }) else {
            XCTFail("Expected an open escalation fixture")
            return
        }

        _ = try demo.updateTimeoutEscalation(
            UpdateTimeoutEscalationRequest(
                pupilId: openItem.pupilId,
                milestoneCount: openItem.milestoneCount,
                status: .scheduled,
                contactChannel: .phone,
                includeContactChannel: true,
                logContactAttempt: true,
                scheduledFor: "2026-12-18T13:00:00.000Z",
                includeScheduledFor: true,
                notes: "Mutter angerufen",
                includeNotes: true
            )
        )

        let afterSchedule = demo.getTimeoutEscalations()
        XCTAssertEqual(afterSchedule.totalPendingCount, 2)
        let updated = afterSchedule.pendingEscalations.first { $0.stableKey == openItem.stableKey }
        XCTAssertEqual(updated?.resolvedStatus, .scheduled)
        XCTAssertEqual(updated?.resolvedAttempts, 1)
        XCTAssertEqual(updated?.notes, "Mutter angerufen")

        _ = try demo.acknowledgeTimeoutEscalation(
            AcknowledgeTimeoutEscalationRequest(
                pupilId: openItem.pupilId,
                milestoneCount: openItem.milestoneCount,
                notes: "Nachholtermin erledigt",
                contactChannel: .phone
            )
        )

        let afterComplete = demo.getTimeoutEscalations()
        XCTAssertEqual(afterComplete.totalPendingCount, 1)
        XCTAssertEqual(afterComplete.handledEscalations.count, 2)

        _ = try demo.updateTimeoutEscalation(
            UpdateTimeoutEscalationRequest(
                pupilId: openItem.pupilId,
                milestoneCount: openItem.milestoneCount,
                status: .open,
                reopenReason: "Termin versäumt",
                includeReopenReason: true
            )
        )

        let afterReopen = demo.getTimeoutEscalations()
        XCTAssertEqual(afterReopen.totalPendingCount, 2)
        let reopened = afterReopen.pendingEscalations.first { $0.stableKey == openItem.stableKey }
        XCTAssertEqual(reopened?.resolvedStatus, .open)
        XCTAssertEqual(reopened?.reopenReason, "Termin versäumt")
    }

    @MainActor
    private final class MockEscalationsAPI: EscalationsAPI {
        private let demo = DemoReviewService()
        var nextLoadError: Error?

        func getTimeoutEscalations() async throws -> TimeoutEscalationsResponse {
            if let error = nextLoadError {
                nextLoadError = nil
                throw error
            }
            return demo.getTimeoutEscalations()
        }

        @discardableResult
        func updateTimeoutEscalation(
            _ payload: UpdateTimeoutEscalationRequest
        ) async throws -> EscalationMutationResponse {
            try demo.updateTimeoutEscalation(payload)
        }
    }

    @MainActor
    func testInitialLoadFailureShowsErrorLoadStateAcrossAllTabsAndRecoversOnRetry() async {
        let api = MockEscalationsAPI()
        api.nextLoadError = APIError.serverError(
            status: 500,
            message: "SMILE-Server nicht erreichbar.",
            code: nil
        )
        let store = EscalationsStore()

        let count = await store.loadData(api: api)

        XCTAssertNil(count)
        XCTAssertFalse(store.hasLoaded)
        for tab in EscalationSheetTab.allCases {
            store.activeTab = tab
            if case .error(let message, let isForbidden) = store.currentLoadState {
                XCTAssertEqual(message, "SMILE-Server nicht erreichbar.")
                XCTAssertFalse(isForbidden)
            } else {
                XCTFail("Expected .error load state on tab \(tab), got \(store.currentLoadState)")
            }
        }

        // Retry recovers cleanly to .loaded
        store.activeTab = .open
        let retryCount = await store.loadData(api: api)
        XCTAssertEqual(retryCount, 2)
        XCTAssertTrue(store.hasLoaded)
        if case .loaded(let items) = store.currentLoadState {
            XCTAssertEqual(items.count, 1)
        } else {
            XCTFail("Expected .loaded after retry, got \(store.currentLoadState)")
        }
    }

    @MainActor
    func testHTTP403SetsForbiddenErrorStateAcrossAllTabs() async {
        let api = MockEscalationsAPI()
        api.nextLoadError = APIError.serverError(
            status: 403,
            message: "Nur die Schulleitung darf die Eskalationsübersicht einsehen.",
            code: "FORBIDDEN"
        )
        let store = EscalationsStore()

        let count = await store.loadData(api: api)

        XCTAssertNil(count)
        XCTAssertTrue(store.isForbidden)
        XCTAssertFalse(store.hasLoaded)
        for tab in EscalationSheetTab.allCases {
            store.activeTab = tab
            if case .error(let message, let isForbidden) = store.currentLoadState {
                XCTAssertTrue(message.contains("Schulleitung"))
                XCTAssertTrue(isForbidden)
            } else {
                XCTFail("Expected forbidden .error load state on tab \(tab), got \(store.currentLoadState)")
            }
        }
    }

    @MainActor
    func testSubsequentRefreshFailurePreservesCachedItemsAndDrafts() async throws {
        let api = MockEscalationsAPI()
        let store = EscalationsStore()

        await store.loadData(api: api)
        let openItem = try XCTUnwrap(store.openItems.first)
        store.updateDraft(for: openItem) { draft in
            draft.contactChannel = .phone
            draft.notes = "Entwurf vor Refresh-Fehler"
        }

        api.nextLoadError = APIError.serverError(
            status: 503,
            message: "Zeitüberschreitung beim Aktualisieren.",
            code: nil
        )
        let count = await store.loadData(api: api)

        XCTAssertNil(count)
        XCTAssertTrue(store.hasLoaded)
        XCTAssertEqual(store.errorMessage, "Zeitüberschreitung beim Aktualisieren.")
        XCTAssertEqual(store.openItems.count, 1)
        XCTAssertEqual(store.inProgressItems.count, 1)
        XCTAssertEqual(store.handledEscalations.count, 1)
        if case .loaded(let items) = store.currentLoadState {
            XCTAssertEqual(items.count, 1)
        } else {
            XCTFail("Expected .loaded state to stay visible during refresh error, got \(store.currentLoadState)")
        }

        let preservedDraft = store.draftFor(openItem)
        XCTAssertEqual(preservedDraft.contactChannel, .phone)
        XCTAssertEqual(preservedDraft.notes, "Entwurf vor Refresh-Fehler")
    }
}
