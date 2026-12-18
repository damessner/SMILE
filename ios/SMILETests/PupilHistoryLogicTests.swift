import XCTest
@testable import SMILE

final class PupilHistoryLogicTests: XCTestCase {

    private var utcCalendar: Calendar {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(secondsFromGMT: 0)!
        return cal
    }

    private func makeUTCDate(year: Int, month: Int, day: Int) -> Date {
        let components = DateComponents(
            calendar: utcCalendar,
            timeZone: TimeZone(secondsFromGMT: 0),
            year: year,
            month: month,
            day: day,
            hour: 12
        )
        return components.date!
    }

    private var sampleCards: [ClassCardItem] {
        [
            ClassCardItem(
                id: "c-green",
                pupil_id: 101,
                class_id: 1,
                teacher_id: 10,
                teacher_short: "MUE",
                teacher_name: "Anna Müller",
                card_type: "green",
                tag_id: "tag-help",
                tag_label: "Hilfsbereit",
                note: "Hat Mitschüler unterstützt",
                created_at: "2026-04-02T08:30:00Z"
            ),
            ClassCardItem(
                id: "c-yellow",
                pupil_id: 101,
                class_id: 1,
                teacher_id: 11,
                teacher_short: "HUB",
                teacher_name: "Stefan Huber",
                card_type: "yellow",
                tag_id: "tag-disturb",
                tag_label: "Unterricht gestört",
                note: "Zwischenrufe im Plenum",
                created_at: "2026-04-10T10:15:00Z"
            ),
            ClassCardItem(
                id: "c-red",
                pupil_id: 101,
                class_id: 1,
                teacher_id: 12,
                teacher_short: "WAL",
                teacher_name: "Lisa Walser",
                card_type: "red",
                tag_id: nil,
                tag_label: nil,
                note: "Respektloses Verhalten",
                created_at: "2026-04-18T11:00:00Z"
            )
        ]
    }

    private var sampleTimeouts: [TimeoutIncident] {
        [
            TimeoutIncident(
                id: "t-timeout",
                pupil_id: 101,
                class_id: 1,
                sent_by_teacher_id: 10,
                sent_at: "2026-04-05T09:00:00Z",
                recorded_at: nil,
                retroactive: nil,
                task_assignment: "Arbeitsblatt Seite 12",
                tag_id: "tag-disturb",
                tag_label: "Unterricht gestört",
                kind: "timeout",
                status: "resolved",
                arrived_at: nil,
                checked_in_by: nil,
                checked_in_by_short: nil,
                pupil_name: nil,
                class_name: nil,
                sent_by_short: "MUE",
                sent_by_name: nil,
                resolved_at: nil,
                resolution_note: "Ruhig fertiggestellt"
            ),
            TimeoutIncident(
                id: "t-cooldown",
                pupil_id: 101,
                class_id: 1,
                sent_by_teacher_id: 11,
                sent_at: "2026-04-15T13:20:00Z",
                recorded_at: nil,
                retroactive: nil,
                task_assignment: "Kurze Pause zum Beruhigen",
                tag_id: "tag-break",
                tag_label: "Auszeit benötigt",
                kind: "cooldown",
                status: "resolved",
                arrived_at: nil,
                checked_in_by: nil,
                checked_in_by_short: nil,
                pupil_name: nil,
                class_name: nil,
                sent_by_short: "HUB",
                sent_by_name: nil,
                resolved_at: nil,
                resolution_note: nil
            )
        ]
    }

    func testDecodesBehaviorProfileStagesAndActionMetadata() throws {
        let json = """
        {
          "pupil": {
            "id": 101,
            "fullName": "Max Mustermann",
            "classId": 1,
            "className": "3a",
            "currentRank": "Geselle"
          },
          "calculation": {
            "currentStage": 2,
            "positiveStage": 0,
            "consequenceStage": 2,
            "stageInfo": {
              "level": 2,
              "title": "Stufe 2 – Gelbe Karte",
              "type": "consequence",
              "description": "Klassenvorstand informiert Eltern",
              "thresholdLabel": "3 Gelbe Karten",
              "defaultGrade": "Zufriedenstellend"
            },
            "behaviorGrade": "Zufriedenstellend",
            "stats": {
              "greenCount": 2,
              "yellowCount": 3,
              "redCount": 0,
              "timeoutCount": 1
            }
          },
          "stages": [
            {
              "level": 1,
              "title": "Stufe 1 – Alles in Ordnung",
              "type": "neutral",
              "description": "Keine Maßnahme",
              "thresholdLabel": "Standard",
              "defaultGrade": "Sehr zufriedenstellend"
            },
            {
              "level": 2,
              "title": "Stufe 2 – Gelbe Karte",
              "type": "consequence",
              "description": "Klassenvorstand informiert Eltern",
              "thresholdLabel": "3 Gelbe Karten",
              "defaultGrade": "Zufriedenstellend"
            }
          ],
          "actions": [
            {
              "id": "act-99",
              "stage_level": 2,
              "stage_title": "Stufe 2 – Gelbe Karte",
              "status": "completed",
              "action_date": "2026-04-12T09:00:00Z",
              "teacher_id": 42,
              "tag_id": "tag-sa-1",
              "tag_label": "Elterngespräch",
              "notes": "Telefonat geführt",
              "teacher_short": "MUE",
              "teacher_name": "Anna Müller",
              "created_at": "2026-04-12T09:00:00Z"
            }
          ]
        }
        """

        let profile = try JSONDecoder().decode(PupilBehaviorProfile.self, from: Data(json.utf8))
        XCTAssertEqual(profile.stages?.count, 2)
        XCTAssertEqual(profile.stages?.last?.level, 2)
        let actions = profile.actions ?? []
        XCTAssertEqual(actions.count, 1)
        XCTAssertEqual(actions.first?.teacher_id, 42)
        XCTAssertEqual(actions.first?.tag_id, "tag-sa-1")
        XCTAssertEqual(actions.first?.tag_label, "Elterngespräch")
    }

    func testFilterHistoryMultiSelectDateRangeTagAndKeyword() {
        let multiType = PupilHistoryLogic.filterHistory(
            cards: sampleCards,
            timeouts: sampleTimeouts,
            filter: PupilHistoryFilterState(types: [.green, .cooldown]),
            calendar: utcCalendar
        )
        XCTAssertEqual(multiType.cards.map(\.id), ["c-green"])
        XCTAssertEqual(multiType.timeouts.map(\.id), ["t-cooldown"])

        let dateFiltered = PupilHistoryLogic.filterHistory(
            cards: sampleCards,
            timeouts: sampleTimeouts,
            filter: PupilHistoryFilterState(
                startDate: makeUTCDate(year: 2026, month: 4, day: 5),
                endDate: makeUTCDate(year: 2026, month: 4, day: 15)
            ),
            calendar: utcCalendar
        )
        XCTAssertEqual(dateFiltered.cards.map(\.id), ["c-yellow"])
        XCTAssertEqual(dateFiltered.timeouts.map(\.id), ["t-timeout", "t-cooldown"])

        let tagFiltered = PupilHistoryLogic.filterHistory(
            cards: sampleCards,
            timeouts: sampleTimeouts,
            filter: PupilHistoryFilterState(tagId: "tag-disturb"),
            calendar: utcCalendar
        )
        XCTAssertEqual(tagFiltered.cards.map(\.id), ["c-yellow"])
        XCTAssertEqual(tagFiltered.timeouts.map(\.id), ["t-timeout"])

        let keywordFiltered = PupilHistoryLogic.filterHistory(
            cards: sampleCards,
            timeouts: sampleTimeouts,
            filter: PupilHistoryFilterState(query: "arbeitsblatt"),
            calendar: utcCalendar
        )
        XCTAssertTrue(keywordFiltered.cards.isEmpty)
        XCTAssertEqual(keywordFiltered.timeouts.map(\.id), ["t-timeout"])
    }

    func testFilterStateResetAndAvailableTags() {
        var filter = PupilHistoryFilterState(
            types: [.red],
            startDate: makeUTCDate(year: 2026, month: 4, day: 1),
            endDate: makeUTCDate(year: 2026, month: 4, day: 30),
            tagId: "tag-help",
            query: "test"
        )
        XCTAssertTrue(filter.hasActiveFilters)
        XCTAssertEqual(filter.activeFilterCount, 5)
        filter.reset()
        XCTAssertFalse(filter.hasActiveFilters)
        XCTAssertEqual(filter.activeFilterCount, 0)

        let tags = PupilHistoryLogic.availableHistoryTags(cards: sampleCards, timeouts: sampleTimeouts)
        XCTAssertEqual(tags.map(\.label), ["Auszeit benötigt", "Hilfsbereit", "Unterricht gestört"])
    }

    func testAuthorizationRulesForRecordAndDeleteMeasure() {
        let action = PupilBehaviorActionItem(
            id: "act-1",
            stage_level: 2,
            stage_title: "Stufe 2",
            status: "completed",
            action_date: "2026-04-12T09:00:00Z",
            teacher_id: 10,
            tag_id: nil,
            tag_label: nil,
            notes: nil,
            teacher_short: "MUE",
            teacher_name: "Anna Müller",
            created_at: "2026-04-12T09:00:00Z"
        )
        let author = User(id: "u1", username: "mue", role: "teacher", teacherId: 10, teacher: TeacherInfo(id: 10, shortName: "MUE", fullName: "Anna Müller"))
        let other = User(id: "u2", username: "hub", role: "teacher", teacherId: 11, teacher: TeacherInfo(id: 11, shortName: "HUB", fullName: "Stefan Huber"))
        let headmaster = User(id: "u3", username: "slc", role: "teacher", teacherId: 20, teacher: TeacherInfo(id: 20, shortName: "SLC", fullName: "Schulleitung"))
        let admin = User(id: "u4", username: "admin", role: "admin", teacherId: nil, teacher: nil)
        let pupil = User(id: "u5", username: "pupil", role: "pupil", teacherId: nil, teacher: nil)

        XCTAssertTrue(PupilHistoryLogic.canRecordMeasure(user: author, isReadOnly: false, isArchived: false))
        XCTAssertFalse(PupilHistoryLogic.canRecordMeasure(user: author, isReadOnly: true, isArchived: false))
        XCTAssertFalse(PupilHistoryLogic.canRecordMeasure(user: author, isReadOnly: false, isArchived: true))
        XCTAssertFalse(PupilHistoryLogic.canRecordMeasure(user: pupil, isReadOnly: false, isArchived: false))

        XCTAssertTrue(PupilHistoryLogic.canDeleteMeasure(user: author, action: action, isReadOnly: false, isArchived: false, isKv: false))
        XCTAssertFalse(PupilHistoryLogic.canDeleteMeasure(user: other, action: action, isReadOnly: false, isArchived: false, isKv: false))
        XCTAssertTrue(PupilHistoryLogic.canDeleteMeasure(user: other, action: action, isReadOnly: false, isArchived: false, isKv: true))
        XCTAssertTrue(PupilHistoryLogic.canDeleteMeasure(user: headmaster, action: action, isReadOnly: false, isArchived: false, isKv: false))
        XCTAssertTrue(PupilHistoryLogic.canDeleteMeasure(user: admin, action: action, isReadOnly: false, isArchived: false, isKv: false))
        XCTAssertFalse(PupilHistoryLogic.canDeleteMeasure(user: admin, action: action, isReadOnly: true, isArchived: false, isKv: true))
        XCTAssertFalse(PupilHistoryLogic.canDeleteMeasure(user: admin, action: action, isReadOnly: false, isArchived: true, isKv: true))
    }

    @MainActor
    func testDemoReviewServiceMeasureMutationsAndStages() {
        let demo = DemoReviewService.shared
        demo.reset()

        let stageTags = demo.getBehaviorTags(targetType: "stage_action")
        XCTAssertFalse(stageTags.isEmpty)

        let before = demo.getPupilBehaviorProfile(pupilId: 101)
        let beforeActions = before.actions ?? []
        XCTAssertFalse((before.stages ?? []).isEmpty)

        demo.savePupilBehaviorAction(
            pupilId: 101,
            stageLevel: 2,
            stageTitle: "Stufe 2 – Gelbe Karte",
            notes: "Gespräch geführt",
            tagId: stageTags.first?.id
        )

        let afterAdd = demo.getPupilBehaviorProfile(pupilId: 101).actions ?? []
        XCTAssertEqual(afterAdd.count, beforeActions.count + 1)
        guard let created = afterAdd.first else {
            XCTFail("Expected created action")
            return
        }
        XCTAssertEqual(created.stage_level, 2)
        XCTAssertEqual(created.tag_id, stageTags.first?.id)
        XCTAssertEqual(created.tag_label, stageTags.first?.label)

        demo.deletePupilBehaviorAction(pupilId: 101, actionId: created.id)
        let afterDelete = demo.getPupilBehaviorProfile(pupilId: 101).actions ?? []
        XCTAssertEqual(afterDelete.count, beforeActions.count)
    }
}
