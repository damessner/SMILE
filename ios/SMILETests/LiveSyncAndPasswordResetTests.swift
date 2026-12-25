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

    func testParseRefreshEventClassifiesTimeoutCardAndEscalationDomains() {
        let timeoutTypes = [
            "TIMEOUT_ISSUED",
            "TIMEOUT_CHECKED_IN",
            "TIMEOUT_RESOLVED",
            "TIMEOUT_NO_SHOW",
            "TIMEOUT_OVERDUE",
            "TIMEOUT_DELETED",
        ]
        for type in timeoutTypes {
            let frame = #"{"type":"\#(type)","incident":{"id":"inc-1","classId":12}}"#
            let parsed = LiveSyncEventParser.parseRefreshEvent(from: frame)
            XCTAssertEqual(parsed?.domain, .timeout, "Expected .timeout for \(type)")
        }

        let cardFrames: [(String, String)] = [
            ("CARD_ISSUED", #"{"type":"CARD_ISSUED","card":{"id":"c-1","classId":12,"pupilId":4}}"#),
            ("CARDS_BULK_ISSUED", #"{"type":"CARDS_BULK_ISSUED","classId":12,"cards":[{"id":"c-1"},{"id":"c-2"}]}"#),
            ("CARD_REVOKED", #"{"type":"CARD_REVOKED","cardId":"c-1","pupilId":4}"#),
            ("CARDS_BULK_REVOKED", #"{"type":"CARDS_BULK_REVOKED","classId":12,"cardIds":["c-1","c-2"]}"#),
            ("CARD_NOTE_UPDATED", #"{"type":"CARD_NOTE_UPDATED","card":{"id":"c-1","classId":12,"note":"Geändert"}}"#),
        ]
        for (type, frame) in cardFrames {
            let parsed = LiveSyncEventParser.parseRefreshEvent(from: frame)
            XCTAssertEqual(parsed?.domain, .card, "Expected .card for \(type)")
        }

        let escalationFrame = #"{"type":"TIMEOUT_ESCALATION_UPDATED","pupilId":7,"milestoneCount":3,"status":"scheduled","escalation":{"id":"esc-1","updatedAt":"2026-12-20T09:00:00Z"}}"#
        let parsedEscalation = LiveSyncEventParser.parseRefreshEvent(from: escalationFrame)
        XCTAssertEqual(parsedEscalation?.domain, .escalation)

        XCTAssertNil(LiveSyncEventParser.parseRefreshEvent(from: #"{"type":"UNKNOWN_EVENT"}"#))
    }

    func testRouterDeduplicatesDualRoomFramesAcrossAllRefreshDomains() {
        var now = Date(timeIntervalSince1970: 1_700_000_000)
        let dedup = LiveSyncDeduplicator(windowSeconds: 2.0, clock: { now })
        let router = LiveSyncMessageRouter(deduplicator: dedup)

        // TIMEOUT_ISSUED sent to both class room and room 999
        let issuedFrame = #"{"type":"TIMEOUT_ISSUED","incident":{"id":"to-10","classId":5,"pupilId":2}}"#
        XCTAssertEqual(router.process(rawMessage: issuedFrame, currentTeacherId: 1, selectedClassId: 5)?.domain, .timeout)
        now = now.addingTimeInterval(0.05)
        XCTAssertNil(router.process(rawMessage: issuedFrame, currentTeacherId: 1, selectedClassId: 5))

        // Different incident ID of same type is not dropped
        let otherIssued = #"{"type":"TIMEOUT_ISSUED","incident":{"id":"to-11","classId":5,"pupilId":3}}"#
        XCTAssertEqual(router.process(rawMessage: otherIssued, currentTeacherId: 1, selectedClassId: 5)?.domain, .timeout)

        // TIMEOUT_ESCALATION_UPDATED sent to both class room and room 999
        let escalationFrame = #"{"type":"TIMEOUT_ESCALATION_UPDATED","pupilId":2,"milestoneCount":3,"status":"contact_pending","escalation":{"id":"esc-2","updatedAt":"2026-12-20T09:00:00Z"}}"#
        XCTAssertEqual(router.process(rawMessage: escalationFrame, currentTeacherId: 1, selectedClassId: 5)?.domain, .escalation)
        now = now.addingTimeInterval(0.05)
        XCTAssertNil(router.process(rawMessage: escalationFrame, currentTeacherId: 1, selectedClassId: 5))

        // CARD_NOTE_UPDATED duplicate within window is dropped, but a new note passes through
        let cardNote1 = #"{"type":"CARD_NOTE_UPDATED","card":{"id":"c-5","classId":5,"pupilId":2,"note":"Erste Notiz"}}"#
        let cardNote2 = #"{"type":"CARD_NOTE_UPDATED","card":{"id":"c-5","classId":5,"pupilId":2,"note":"Zweite Notiz"}}"#
        XCTAssertEqual(router.process(rawMessage: cardNote1, currentTeacherId: 1, selectedClassId: 5)?.domain, .card)
        XCTAssertNil(router.process(rawMessage: cardNote1, currentTeacherId: 1, selectedClassId: 5))
        XCTAssertEqual(router.process(rawMessage: cardNote2, currentTeacherId: 1, selectedClassId: 5)?.domain, .card)
    }

    @MainActor
    func testLiveSyncClientIncrementsOnlyMatchingDomainTickAndDeduplicatesDualRoom() {
        var now = Date(timeIntervalSince1970: 1_700_000_000)
        let dedup = LiveSyncDeduplicator(windowSeconds: 2.0, clock: { now })
        let client = LiveSyncClient(api: APIClient.shared, deduplicator: dedup)

        let timeoutFrame = #"{"type":"TIMEOUT_CHECKED_IN","incident":{"id":"to-55","classId":3}}"#
        client.handleMessage(timeoutFrame)
        now = now.addingTimeInterval(0.05)
        client.handleMessage(timeoutFrame)
        XCTAssertEqual(client.timeoutRefreshTick, 1)
        XCTAssertEqual(client.cardRefreshTick, 0)
        XCTAssertEqual(client.escalationRefreshTick, 0)

        let cardFrame = #"{"type":"CARD_ISSUED","card":{"id":"c-99","classId":3,"pupilId":8}}"#
        client.handleMessage(cardFrame)
        XCTAssertEqual(client.timeoutRefreshTick, 1)
        XCTAssertEqual(client.cardRefreshTick, 1)
        XCTAssertEqual(client.escalationRefreshTick, 0)

        let escalationFrame = #"{"type":"TIMEOUT_ESCALATION_UPDATED","pupilId":8,"milestoneCount":3,"status":"scheduled","escalation":{"id":"esc-9","updatedAt":"2026-12-20T09:10:00Z"}}"#
        client.handleMessage(escalationFrame)
        now = now.addingTimeInterval(0.05)
        client.handleMessage(escalationFrame)
        XCTAssertEqual(client.timeoutRefreshTick, 1)
        XCTAssertEqual(client.cardRefreshTick, 1)
        XCTAssertEqual(client.escalationRefreshTick, 1)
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
