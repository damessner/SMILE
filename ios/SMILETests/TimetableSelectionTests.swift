import XCTest
@testable import SMILE

final class TimetableSelectionTests: XCTestCase {

    private let classes = [
        SchoolClass(id: 1, name: "1a", grade: 1, headTeacher1: nil, headTeacher2: nil, canAccessRaster: true, canRate: true, isKv: false, mySubjects: nil),
        SchoolClass(id: 2, name: "2b", grade: 2, headTeacher1: nil, headTeacher2: nil, canAccessRaster: true, canRate: true, isKv: false, mySubjects: nil),
        SchoolClass(id: 3, name: "3a", grade: 3, headTeacher1: nil, headTeacher2: nil, canAccessRaster: true, canRate: true, isKv: false, mySubjects: nil),
    ]

    private func makeLesson(id: Int, classId: Int, className: String, period: Int) -> TimetableLesson {
        TimetableLesson(
            id: id,
            classId: classId,
            className: className,
            teacherId: 7,
            teacherShort: "HUB",
            subjectCode: "D",
            subjectName: "Deutsch",
            room: "204",
            dayOfWeek: 2,
            period: period
        )
    }

    func testPrefersCurrentLessonOverNextLesson() {
        let current = makeLesson(id: 10, classId: 3, className: "3a", period: 3)
        let next = makeLesson(id: 11, classId: 2, className: "2b", period: 4)
        let timetable = TimetableResponse(
            isTeacher: true,
            dayOfWeek: 2,
            period: 3,
            periodInfo: nil,
            isSchoolHours: true,
            currentLesson: current,
            nextLesson: next,
            todayLessons: [current, next],
            weekLessonsCount: 20
        )

        let resolved = TimetableResponse.resolveInitialClassId(
            classes: classes,
            timetable: timetable,
            currentSelectedClassId: nil
        )
        XCTAssertEqual(resolved, 3)
    }

    func testSelectsNextLessonDuringFreePeriod() {
        let next = makeLesson(id: 11, classId: 2, className: "2b", period: 4)
        let timetable = TimetableResponse(
            isTeacher: true,
            dayOfWeek: 2,
            period: 3,
            periodInfo: nil,
            isSchoolHours: true,
            currentLesson: nil,
            nextLesson: next,
            todayLessons: [next],
            weekLessonsCount: 20
        )

        let resolved = TimetableResponse.resolveInitialClassId(
            classes: classes,
            timetable: timetable,
            currentSelectedClassId: nil
        )
        XCTAssertEqual(resolved, 2)
    }

    func testFallsBackToFirstClassWhenNoLessonMatches() {
        let timetable = TimetableResponse(
            isTeacher: true,
            dayOfWeek: 2,
            period: 6,
            periodInfo: nil,
            isSchoolHours: true,
            currentLesson: nil,
            nextLesson: nil,
            todayLessons: [],
            weekLessonsCount: 20
        )

        let resolved = TimetableResponse.resolveInitialClassId(
            classes: classes,
            timetable: timetable,
            currentSelectedClassId: nil
        )
        XCTAssertEqual(resolved, 1)
    }
}
