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
    func testLiveEscalationReloadGuardAndDraftPreservation() {
        XCTAssertTrue(EscalationsSheet.shouldReloadOnLiveUpdate(submittingKey: nil))
        XCTAssertFalse(EscalationsSheet.shouldReloadOnLiveUpdate(submittingKey: "1:3"))

        let demo = DemoReviewService()
        let initial = demo.getTimeoutEscalations()
        let allItems = initial.pendingEscalations + initial.handledEscalations
        guard allItems.count >= 2 else {
            XCTFail("Expected at least two escalation fixtures")
            return
        }

        let editedItem = allItems[0]
        let colleagueItem = allItems[1]
        let unsavedDraft = EscalationDraft(
            contactChannel: .email,
            contactAttempts: 2,
            contactAttemptsModified: true,
            scheduledDate: nil,
            notes: "Ungespeicherter Entwurf",
            reopenReason: ""
        )

        let merged = EscalationsSheet.mergeDrafts(
            existing: [editedItem.stableKey: unsavedDraft],
            items: allItems
        )

        XCTAssertEqual(merged[editedItem.stableKey], unsavedDraft)
        XCTAssertNotNil(merged[colleagueItem.stableKey])
        XCTAssertEqual(merged[colleagueItem.stableKey]?.notes, colleagueItem.notes ?? "")
    }
}
