import XCTest
@testable import SMILE

final class AbsenceEvaluatorTests: XCTestCase {

    private func makeLocalDate(year: Int, month: Int, day: Int, hour: Int, minute: Int) -> (Date, Calendar) {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Europe/Vienna") ?? .current
        let components = DateComponents(
            calendar: calendar,
            timeZone: calendar.timeZone,
            year: year,
            month: month,
            day: day,
            hour: hour,
            minute: minute
        )
        let date = calendar.date(from: components)!
        return (date, calendar)
    }

    func testParseAbsenceTimeSupportsJsonRpcRestAndIsoFormats() {
        XCTAssertEqual(AbsenceEvaluator.parseAbsenceTimeToMinutes("0800"), 480)
        XCTAssertEqual(AbsenceEvaluator.parseAbsenceTimeToMinutes("755"), 475)
        XCTAssertEqual(AbsenceEvaluator.parseAbsenceTimeToMinutes("08:00"), 480)
        XCTAssertEqual(AbsenceEvaluator.parseAbsenceTimeToMinutes("08:00:00"), 480)
        XCTAssertEqual(AbsenceEvaluator.parseAbsenceTimeToMinutes("2026-12-17T08:00:00"), 480)
        XCTAssertEqual(AbsenceEvaluator.parseAbsenceTimeToMinutes("24:00"), 1440)
        XCTAssertEqual(AbsenceEvaluator.parseAbsenceTimeToMinutes("2400"), 1440)

        XCTAssertNil(AbsenceEvaluator.parseAbsenceTimeToMinutes(nil))
        XCTAssertNil(AbsenceEvaluator.parseAbsenceTimeToMinutes(""))
        XCTAssertNil(AbsenceEvaluator.parseAbsenceTimeToMinutes("25:00"))
        XCTAssertNil(AbsenceEvaluator.parseAbsenceTimeToMinutes("08:60"))
        XCTAssertNil(AbsenceEvaluator.parseAbsenceTimeToMinutes("invalid"))
    }

    func testIsAbsenceActiveHandlesAllDayWindowsAndDateBounds() {
        let (now, calendar) = makeLocalDate(year: 2026, month: 12, day: 17, hour: 10, minute: 0)

        // Missing times -> all-day
        let missingTimes = WebUntisAbsenceItem(id: 1, studentId: 101)
        XCTAssertTrue(AbsenceEvaluator.isAbsenceActive(missingTimes, at: now, calendar: calendar))

        // 00:00-00:00 -> all-day
        let zeroAllDay = WebUntisAbsenceItem(
            id: 2,
            studentId: 101,
            startTime: "00:00",
            endTime: "00:00",
            startDate: "2026-12-17",
            endDate: "2026-12-17"
        )
        XCTAssertTrue(AbsenceEvaluator.isAbsenceActive(zeroAllDay, at: now, calendar: calendar))

        // Inside timed window
        let timedActive = WebUntisAbsenceItem(
            id: 3,
            studentId: 101,
            startTime: "0800",
            endTime: "1200",
            startDate: "2026-12-17",
            endDate: "2026-12-17"
        )
        XCTAssertTrue(AbsenceEvaluator.isAbsenceActive(timedActive, at: now, calendar: calendar))

        // Ended earlier
        let endedEarlier = WebUntisAbsenceItem(
            id: 4,
            studentId: 101,
            startTime: "0800",
            endTime: "0959",
            startDate: "2026-12-17",
            endDate: "2026-12-17"
        )
        XCTAssertFalse(AbsenceEvaluator.isAbsenceActive(endedEarlier, at: now, calendar: calendar))

        // Future startDate
        let futureDate = WebUntisAbsenceItem(
            id: 5,
            studentId: 101,
            startTime: "0800",
            endTime: "1200",
            startDate: "2026-12-18",
            endDate: "2026-12-18"
        )
        XCTAssertFalse(AbsenceEvaluator.isAbsenceActive(futureDate, at: now, calendar: calendar))

        // Compact YYYYMMDD endDate in past
        let pastCompact = WebUntisAbsenceItem(
            id: 6,
            studentId: 101,
            startTime: "0800",
            endTime: "1200",
            startDate: "20261215",
            endDate: "20261216"
        )
        XCTAssertFalse(AbsenceEvaluator.isAbsenceActive(pastCompact, at: now, calendar: calendar))

        // Inverted window
        let inverted = WebUntisAbsenceItem(
            id: 7,
            studentId: 101,
            startTime: "13:00",
            endTime: "09:00",
            startDate: "2026-12-17",
            endDate: "2026-12-17"
        )
        XCTAssertFalse(AbsenceEvaluator.isAbsenceActive(inverted, at: now, calendar: calendar))
    }

    func testBuildActiveAbsenceMapMergesOverlappingWindowsPerStudent() throws {
        let (now, calendar) = makeLocalDate(year: 2026, month: 12, day: 17, hour: 10, minute: 0)
        let absences = [
            WebUntisAbsenceItem(
                id: 1,
                studentId: 101,
                startTime: "08:00",
                endTime: "10:30",
                startDate: "2026-12-17",
                endDate: "2026-12-17",
                reason: nil,
                excused: false
            ),
            WebUntisAbsenceItem(
                id: 2,
                studentId: 101,
                startTime: "09:30",
                endTime: "12:00",
                startDate: "2026-12-17",
                endDate: "2026-12-17",
                reason: "Arzttermin",
                excused: true
            ),
            // Inactive record for student 102
            WebUntisAbsenceItem(
                id: 3,
                studentId: 102,
                startTime: "13:00",
                endTime: "15:00",
                startDate: "2026-12-17",
                endDate: "2026-12-17",
                excused: false
            ),
            // All-day excused absence for student 103
            WebUntisAbsenceItem(
                id: 4,
                studentId: 103,
                startTime: "00:00",
                endTime: "00:00",
                startDate: "2026-12-17",
                endDate: "2026-12-17",
                excused: true
            )
        ]

        let map = AbsenceEvaluator.buildActiveAbsenceMap(from: absences, at: now, calendar: calendar)
        XCTAssertEqual(Set(map.keys), Set([101, 103]))

        let merged = try XCTUnwrap(map[101])
        XCTAssertEqual(merged.timeRangeLabel, "08:00–12:00")
        XCTAssertTrue(merged.excused)
        XCTAssertEqual(merged.reason, "Arzttermin")
        XCTAssertEqual(merged.pillLabel, "Abwesend · 08:00–12:00 · Entschuldigt")

        let allDay = try XCTUnwrap(map[103])
        XCTAssertNil(allDay.timeRangeLabel)
        XCTAssertTrue(allDay.excused)
        XCTAssertEqual(allDay.pillLabel, "Abwesend · Entschuldigt")
    }

    func testWholeClassSelectionExcludesAbsentPupilsAndEnforcesCap() {
        let pupilIds = Array(1...70)
        let absentIds: Set<Int> = [2, 5, 10]

        let selected = AbsenceEvaluator.selectWholeClassPresentIds(
            filteredPupilIds: pupilIds,
            activeAbsenceIds: absentIds,
            maxBulkSelection: 60
        )

        XCTAssertEqual(selected.count, 60)
        XCTAssertFalse(selected.contains(where: { absentIds.contains($0) }))
        XCTAssertEqual(selected.first, 1)

        let skipped = AbsenceEvaluator.computeSkippedAbsentIds(
            baseFilteredPupilIds: [1, 2, 3, 4, 5],
            activeAbsenceIds: absentIds,
            selectedIds: [1, 3, 4],
            wholeClassSelectionActive: true
        )
        XCTAssertEqual(skipped, [2, 5])

        let afterInclude = AbsenceEvaluator.includeAbsentIds(
            currentSelected: [1, 3, 4],
            skippedAbsentIds: skipped,
            maxBulkSelection: 4
        )
        XCTAssertEqual(afterInclude, [1, 3, 4, 2])
    }

    func testDetectsWebUntisNotConnectedErrors() {
        XCTAssertTrue(
            AbsenceEvaluator.isWebUntisNotConnectedError(
                APIError.serverError(status: 409, message: "Nicht verbunden", code: "WEBUNTIS_NOT_CONNECTED")
            )
        )
        XCTAssertTrue(
            AbsenceEvaluator.isWebUntisNotConnectedError(
                APIError.serverError(status: 409, message: "Conflict", code: nil)
            )
        )
        XCTAssertFalse(
            AbsenceEvaluator.isWebUntisNotConnectedError(
                APIError.serverError(status: 500, message: "Server error", code: nil)
            )
        )
        XCTAssertFalse(
            AbsenceEvaluator.isWebUntisNotConnectedError(
                APIError.invalidURL
            )
        )
    }
}
