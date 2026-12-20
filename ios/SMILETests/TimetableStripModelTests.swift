import XCTest
@testable import SMILE

final class TimetableStripModelTests: XCTestCase {

    private func makeClass(id: Int, name: String, grade: Int = 3) -> SchoolClass {
        SchoolClass(
            id: id,
            name: name,
            grade: grade,
            headTeacher1: nil,
            headTeacher2: nil,
            canAccessRaster: true,
            canRate: true,
            isKv: false,
            mySubjects: nil
        )
    }

    private func makeLesson(
        id: Int,
        period: Int,
        classId: Int,
        className: String,
        subjectCode: String,
        room: String? = nil
    ) -> TimetableLesson {
        TimetableLesson(
            id: id,
            classId: classId,
            className: className,
            teacherId: 1,
            teacherShort: "MK",
            subjectCode: subjectCode,
            subjectName: subjectCode,
            room: room,
            dayOfWeek: 2,
            period: period
        )
    }

    func testEmptyTodayLessonsReturnsEmptyStrip() {
        let timetable = TimetableResponse(
            isTeacher: true,
            dayOfWeek: 6,
            period: 1,
            periodInfo: nil,
            isSchoolHours: false,
            currentLesson: nil,
            nextLesson: nil,
            todayLessons: [],
            weekLessonsCount: 0
        )

        let items = buildTimetableStripItems(
            timetable: timetable,
            classes: [makeClass(id: 1, name: "3a")],
            selectedClassId: 1
        )
        XCTAssertTrue(items.isEmpty)
        XCTAssertTrue(buildTimetableStripItems(timetable: nil, classes: [], selectedClassId: nil).isEmpty)
    }

    func testBuildsSortedChipsWithAllFourStatesAndHandlesNonSwitchableLessons() {
        let l1 = makeLesson(id: 10, period: 1, classId: 1, className: "1b", subjectCode: "M", room: "R04")
        let l3 = makeLesson(id: 30, period: 3, classId: 3, className: "3a", subjectCode: "D", room: "R12")
        let l4 = makeLesson(id: 40, period: 4, classId: 3, className: "3a", subjectCode: "D", room: "R12")
        let l5 = makeLesson(id: 50, period: 5, classId: 99, className: "LW", subjectCode: "LW", room: nil)
        let l6 = makeLesson(id: 60, period: 6, classId: 404, className: "4c", subjectCode: "GS", room: "R02")

        let timetable = TimetableResponse(
            isTeacher: true,
            dayOfWeek: 2,
            period: 3,
            periodInfo: nil,
            isSchoolHours: true,
            currentLesson: l3,
            nextLesson: l4,
            todayLessons: [l5, l3, l1, l6, l4],
            weekLessonsCount: 20
        )

        let classes = [
            makeClass(id: 1, name: "1b", grade: 1),
            makeClass(id: 3, name: "3a", grade: 3),
        ]

        let items = buildTimetableStripItems(
            timetable: timetable,
            classes: classes,
            selectedClassId: 3
        )

        XCTAssertEqual(items.map(\.lesson.period), [1, 3, 4, 5, 6])
        XCTAssertEqual(items[0].label, "1. Std · M 1b · R04")
        XCTAssertEqual(items[0].state, .past)
        XCTAssertTrue(items[0].isSwitchable)
        XCTAssertFalse(items[0].isSelected)

        XCTAssertEqual(items[1].label, "3. Std · D 3a · R12")
        XCTAssertEqual(items[1].state, .active)
        XCTAssertTrue(items[1].isSelected)
        XCTAssertTrue(items[1].isScrollTarget)

        XCTAssertEqual(items[2].label, "4. Std · D 3a · R12")
        XCTAssertEqual(items[2].state, .next)
        XCTAssertTrue(items[2].isSelected)
        XCTAssertFalse(items[2].isScrollTarget)

        XCTAssertEqual(items[3].label, "5. Std · LW")
        XCTAssertEqual(items[3].state, .upcoming)
        XCTAssertFalse(items[3].isSwitchable)

        XCTAssertEqual(items[4].label, "6. Std · GS 4c · R02")
        XCTAssertEqual(items[4].state, .upcoming)
        XCTAssertFalse(items[4].isSwitchable)
    }

    func testBreakWithNilCurrentLessonHighlightsAndScrollsToNextLesson() {
        let l1 = makeLesson(id: 10, period: 1, classId: 1, className: "1b", subjectCode: "M", room: "R04")
        let l3 = makeLesson(id: 30, period: 3, classId: 3, className: "3a", subjectCode: "D", room: "R12")

        let timetable = TimetableResponse(
            isTeacher: true,
            dayOfWeek: 2,
            period: 2,
            periodInfo: nil,
            isSchoolHours: true,
            currentLesson: nil,
            nextLesson: l3,
            todayLessons: [l1, l3],
            weekLessonsCount: 16
        )

        let items = buildTimetableStripItems(
            timetable: timetable,
            classes: [makeClass(id: 1, name: "1b"), makeClass(id: 3, name: "3a")],
            selectedClassId: 1
        )

        XCTAssertEqual(items.count, 2)
        XCTAssertEqual(items[0].state, .past)
        XCTAssertEqual(items[1].state, .next)
        XCTAssertTrue(items[1].isScrollTarget)
    }
}
