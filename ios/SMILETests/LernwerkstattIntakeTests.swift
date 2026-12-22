import XCTest
@testable import SMILE

final class LernwerkstattIntakeTests: XCTestCase {

    func testDecodeAPIErrorPayloadWithExistingIncidents() throws {
        let json = """
        {
          "error": "Für diesen Schüler existiert heute bereits ein Time-Out.",
          "code": "TIMEOUT_SAME_DAY_EXISTS",
          "existingIncidents": [
            {
              "id": "to-1",
              "kind": "timeout",
              "status": "active",
              "sentAt": "2026-04-20T07:15:00.000Z",
              "sentByShort": "HUB",
              "sentByName": "Anna Huber",
              "tagLabel": "Unterrichtsstörung",
              "taskAssignment": "Seite 42 Nr. 1"
            }
          ]
        }
        """
        let data = try XCTUnwrap(json.data(using: .utf8))
        let payload = try JSONDecoder().decode(APIErrorPayload.self, from: data)
        XCTAssertEqual(payload.code, "TIMEOUT_SAME_DAY_EXISTS")
        XCTAssertEqual(payload.existingIncidents?.count, 1)
        XCTAssertEqual(payload.existingIncidents?.first?.id, "to-1")
        XCTAssertEqual(payload.existingIncidents?.first?.sentByShort, "HUB")
        XCTAssertEqual(payload.existingIncidents?.first?.tagLabel, "Unterrichtsstörung")
    }

    func testFormatSameDayIncidentsPromptSingleAndMultiple() {
        let vienna = TimeZone(identifier: "Europe/Vienna")!
        let inc1 = SameDayTimeoutIncident(
            id: "to-1",
            kind: "timeout",
            status: "active",
            sentAt: "2026-04-20T07:15:00.000Z",
            sentByShort: "HUB",
            sentByName: "Anna Huber",
            tagLabel: "Unterrichtsstörung",
            taskAssignment: "Buch S. 42"
        )

        let single = LernwerkstattIntakeHelpers.formatSameDayIncidentsPrompt(
            pupilName: "Max Mustermann",
            dateStr: "2026-04-20",
            incidents: [inc1],
            timeZone: vienna
        )
        XCTAssertEqual(single.title, "Time-Out heute bereits vorhanden")
        XCTAssertTrue(single.message.contains("20.04.2026"))
        XCTAssertTrue(single.message.contains("09:15 Uhr"))
        XCTAssertTrue(single.message.contains("Anna Huber, aktiv"))
        XCTAssertTrue(single.message.contains("Unterrichtsstörung"))
        XCTAssertEqual(single.cancelButtonLabel, "Ja, derselbe Vorfall")
        XCTAssertEqual(single.confirmButtonLabel, "Nein, weiterer Vorfall, neu eintragen")

        let inc2 = SameDayTimeoutIncident(
            id: "to-2",
            kind: "timeout",
            status: "resolved",
            sentAt: "2026-04-20T09:05:00.000Z",
            sentByShort: "MUE",
            sentByName: nil,
            tagLabel: nil,
            taskAssignment: "Arbeitsblatt"
        )
        let multiple = LernwerkstattIntakeHelpers.formatSameDayIncidentsPrompt(
            pupilName: "Max Mustermann",
            dateStr: "2026-04-20",
            incidents: [inc1, inc2],
            timeZone: vienna
        )
        XCTAssertTrue(multiple.message.contains("bereits 2 Time-Out-Einträge"))
        XCTAssertTrue(multiple.message.contains("11:05 Uhr (MUE, erledigt) – Arbeitsblatt"))
    }

    func testCanOpenLernwerkstattIntakeRoleGating() {
        let regularTeacher = User(
            id: "u1",
            username: "hub",
            role: "teacher",
            teacherId: 2,
            teacher: TeacherInfo(id: 2, shortName: "HUB", fullName: "Anna Huber"),
            mustChangePassword: false,
            viewAs: false,
            actUsername: nil,
            schoolWideBehaviour: false
        )
        let leadershipTeacher = User(
            id: "u2",
            username: "slc",
            role: "teacher",
            teacherId: 1,
            teacher: TeacherInfo(id: 1, shortName: "SLC", fullName: "Schulleitung"),
            mustChangePassword: false,
            viewAs: false,
            actUsername: nil,
            schoolWideBehaviour: false
        )
        let schoolWideTeacher = User(
            id: "u3",
            username: "lw",
            role: "teacher",
            teacherId: 3,
            teacher: TeacherInfo(id: 3, shortName: "LW1", fullName: "LW Leitung"),
            mustChangePassword: false,
            viewAs: false,
            actUsername: nil,
            schoolWideBehaviour: true
        )
        let lwLesson = TimetableLesson(
            id: 10,
            classId: 999,
            className: "LW",
            teacherId: 2,
            teacherShort: "HUB",
            subjectCode: "LW",
            subjectName: "Lernwerkstatt",
            room: "LW1",
            dayOfWeek: 1,
            period: 3
        )
        let activeLwTimetable = TimetableResponse(
            isTeacher: true,
            dayOfWeek: 1,
            period: 3,
            periodInfo: nil,
            isSchoolHours: true,
            currentLesson: lwLesson,
            nextLesson: nil,
            todayLessons: [lwLesson],
            weekLessonsCount: 20
        )

        XCTAssertFalse(LernwerkstattIntakeHelpers.canOpenLernwerkstattIntake(user: regularTeacher, isReadOnly: false, timetable: nil))
        XCTAssertTrue(LernwerkstattIntakeHelpers.canOpenLernwerkstattIntake(user: leadershipTeacher, isReadOnly: false, timetable: nil))
        XCTAssertTrue(LernwerkstattIntakeHelpers.canOpenLernwerkstattIntake(user: schoolWideTeacher, isReadOnly: false, timetable: nil))
        XCTAssertTrue(LernwerkstattIntakeHelpers.canOpenLernwerkstattIntake(user: regularTeacher, isReadOnly: false, timetable: activeLwTimetable))
        XCTAssertFalse(LernwerkstattIntakeHelpers.canOpenLernwerkstattIntake(user: leadershipTeacher, isReadOnly: true, timetable: activeLwTimetable))
    }

    func testSuggestIntakeTeacherAndFilterPupils() {
        let p1 = TimeoutIntakePupil(id: 1, firstName: "Max", lastName: "Mustermann", fullName: "Max Mustermann", classId: 10, className: "3a", grade: 3)
        let p2 = TimeoutIntakePupil(id: 2, firstName: "Anna", lastName: "Berger", fullName: "Anna Berger", classId: 11, className: "4b", grade: 4)
        let t1 = TimeoutIntakeTeacher(id: 1, shortName: "MES", fullName: "Demo Lehrperson")
        let t2 = TimeoutIntakeTeacher(id: 2, shortName: "HUB", fullName: "Anna Huber")
        let lesson = TimeoutIntakeLesson(
            classId: 10,
            className: "3a",
            teacherId: 2,
            teacherShort: "HUB",
            teacherName: "Anna Huber",
            subjectCode: "D",
            subjectName: "Deutsch",
            period: 3,
            room: "R204"
        )
        let ctx = TimeoutIntakeContext(
            date: "2026-04-20",
            dayOfWeek: 1,
            currentPeriod: 3,
            isSchoolHours: true,
            canSelectSender: true,
            defaultSenderTeacherId: 1,
            pupils: [p1, p2],
            teachers: [t1, t2],
            dayLessons: [lesson]
        )

        XCTAssertEqual(LernwerkstattIntakeHelpers.suggestIntakeTeacherId(context: ctx, pupil: p1, period: 3, currentTeacherId: 1), 2)
        XCTAssertEqual(LernwerkstattIntakeHelpers.suggestIntakeTeacherId(context: ctx, pupil: p2, period: 3, currentTeacherId: 1), 1)
        XCTAssertEqual(LernwerkstattIntakeHelpers.filterIntakePupils(pupils: [p1, p2], query: "3a max").map(\.id), [1])
        XCTAssertEqual(LernwerkstattIntakeHelpers.pupilInitials("Max Mustermann"), "MM")
    }
}
