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

    func testBuildActiveAbsenceMapParityAcrossAllDayCompactDatesInvertedAndOverlappingWindows() throws {
        let (now, calendar) = makeLocalDate(year: 2026, month: 12, day: 17, hour: 10, minute: 0)
        let absences = [
            // All-day absence via missing times
            WebUntisAbsenceItem(
                id: 10,
                studentId: 201,
                startTime: nil,
                endTime: nil,
                startDate: "20261217",
                endDate: "20261217",
                reason: "   ",
                excused: false
            ),
            // All-day absence via 00:00 - 00:00 with compact YYYYMMDD dates
            WebUntisAbsenceItem(
                id: 11,
                studentId: 202,
                startTime: "00:00",
                endTime: "00:00",
                startDate: "20261216",
                endDate: "20261218",
                reason: "Krankheit",
                excused: true
            ),
            // Past compact date -> excluded
            WebUntisAbsenceItem(
                id: 12,
                studentId: 203,
                startTime: "08:00",
                endTime: "12:00",
                startDate: "20261215",
                endDate: "20261216",
                excused: false
            ),
            // Future compact date -> excluded
            WebUntisAbsenceItem(
                id: 13,
                studentId: 204,
                startTime: "08:00",
                endTime: "12:00",
                startDate: "20261218",
                endDate: "20261219",
                excused: false
            ),
            // Inverted window -> excluded
            WebUntisAbsenceItem(
                id: 14,
                studentId: 205,
                startTime: "13:00",
                endTime: "09:00",
                startDate: "2026-12-17",
                endDate: "2026-12-17",
                excused: false
            ),
            // Open-ended start-only window
            WebUntisAbsenceItem(
                id: 15,
                studentId: 206,
                startTime: "0800",
                endTime: nil,
                startDate: "2026-12-17",
                endDate: "2026-12-17",
                excused: false
            ),
            // Open-ended end-only window
            WebUntisAbsenceItem(
                id: 16,
                studentId: 207,
                startTime: nil,
                endTime: "12:00:00",
                startDate: "2026-12-17",
                endDate: "2026-12-17",
                excused: true
            ),
            // Overlapping active records for student 208 (whitespace reason first, real reason second)
            WebUntisAbsenceItem(
                id: 17,
                studentId: 208,
                startTime: "2026-12-17T08:30:00",
                endTime: "2026-12-17T10:15:00",
                startDate: "20261217",
                endDate: "20261217",
                reason: "  ",
                excused: false
            ),
            WebUntisAbsenceItem(
                id: 18,
                studentId: 208,
                startTime: "755",
                endTime: "1145",
                startDate: "2026-12-17",
                endDate: "2026-12-17",
                reason: "  Zahnarzt  ",
                excused: true
            )
        ]

        let map = AbsenceEvaluator.buildActiveAbsenceMap(from: absences, at: now, calendar: calendar)
        XCTAssertEqual(Set(map.keys), Set([201, 202, 206, 207, 208]))

        let missingAllDay = try XCTUnwrap(map[201])
        XCTAssertNil(missingAllDay.timeRangeLabel)
        XCTAssertNil(missingAllDay.reason)
        XCTAssertFalse(missingAllDay.excused)
        XCTAssertEqual(missingAllDay.pillLabel, "Abwesend · Unentschuldigt")

        let zeroAllDay = try XCTUnwrap(map[202])
        XCTAssertNil(zeroAllDay.timeRangeLabel)
        XCTAssertEqual(zeroAllDay.reason, "Krankheit")
        XCTAssertTrue(zeroAllDay.excused)
        XCTAssertEqual(zeroAllDay.pillLabel, "Abwesend · Entschuldigt")

        let startOnly = try XCTUnwrap(map[206])
        XCTAssertEqual(startOnly.timeRangeLabel, "ab 08:00")
        XCTAssertEqual(startOnly.pillLabel, "Abwesend · ab 08:00 · Unentschuldigt")

        let endOnly = try XCTUnwrap(map[207])
        XCTAssertEqual(endOnly.timeRangeLabel, "bis 12:00")
        XCTAssertEqual(endOnly.pillLabel, "Abwesend · bis 12:00 · Entschuldigt")

        let merged = try XCTUnwrap(map[208])
        XCTAssertEqual(merged.timeRangeLabel, "07:55–11:45")
        XCTAssertTrue(merged.excused)
        XCTAssertEqual(merged.reason, "Zahnarzt")
        XCTAssertEqual(merged.pillLabel, "Abwesend · 07:55–11:45 · Entschuldigt")
    }

    func testActiveAbsenceMapCacheAvoidsRecomputationAcrossRepeatedReadPasses() {
        let (tick1, calendar) = makeLocalDate(year: 2026, month: 12, day: 17, hour: 10, minute: 0)
        let (tick2, _) = makeLocalDate(year: 2026, month: 12, day: 17, hour: 10, minute: 31)
        let classAAbsences = [
            WebUntisAbsenceItem(
                id: 1,
                studentId: 101,
                startTime: "08:00",
                endTime: "10:30",
                startDate: "2026-12-17",
                endDate: "2026-12-17",
                excused: true
            ),
            WebUntisAbsenceItem(
                id: 2,
                studentId: 102,
                startTime: "08:00",
                endTime: "12:00",
                startDate: "2026-12-17",
                endDate: "2026-12-17",
                excused: false
            )
        ]

        var evaluatorCalls = 0
        let countingEvaluator: ActiveAbsenceMapCache.Evaluator = { items, date, cal in
            evaluatorCalls += 1
            return AbsenceEvaluator.buildActiveAbsenceMap(from: items, at: date, calendar: cal)
        }

        var cache = ActiveAbsenceMapCache()

        // Initial load evaluates once.
        let initial = cache.refresh(
            absences: classAAbsences,
            at: tick1,
            calendar: calendar,
            evaluator: countingEvaluator
        )
        XCTAssertEqual(evaluatorCalls, 1)
        XCTAssertEqual(Set(initial.keys), Set([101, 102]))

        // Repeated read passes with unchanged absences & clockTick (scroll, search, multi-select)
        // must incur zero additional evaluator calls.
        for pupilId in 101...135 {
            let cached = cache.refresh(
                absences: classAAbsences,
                at: tick1,
                calendar: calendar,
                evaluator: countingEvaluator
            )
            _ = cached[pupilId]
        }
        XCTAssertEqual(
            evaluatorCalls,
            1,
            "Expected zero evaluator recomputations across repeated reads with unchanged inputs"
        )

        // Advancing clockTick recomputes once and expires student 101's 10:30 absence.
        let afterTick = cache.refresh(
            absences: classAAbsences,
            at: tick2,
            calendar: calendar,
            evaluator: countingEvaluator
        )
        XCTAssertEqual(evaluatorCalls, 2)
        XCTAssertEqual(Set(afterTick.keys), Set([102]))

        // Class switch clears cached map immediately without invoking the evaluator.
        cache.clear()
        XCTAssertTrue(cache.activeAbsenceByPupilId.isEmpty)
        XCTAssertEqual(evaluatorCalls, 2)

        // Empty class absences also avoid invoking the evaluator.
        let emptyResult = cache.refresh(
            absences: [],
            at: tick2,
            calendar: calendar,
            evaluator: countingEvaluator
        )
        XCTAssertTrue(emptyResult.isEmpty)
        XCTAssertEqual(evaluatorCalls, 2)
    }

    private func makeBenchmarkDataset() -> (pupilIds: [Int], absences: [WebUntisAbsenceItem], now: Date, calendar: Calendar) {
        let (now, calendar) = makeLocalDate(year: 2026, month: 12, day: 17, hour: 10, minute: 0)
        let pupilIds = Array(1...30)
        let absences: [WebUntisAbsenceItem] = [
            WebUntisAbsenceItem(id: 1, studentId: 1, startTime: "08:00", endTime: "12:00", startDate: "2026-12-17", endDate: "2026-12-17", reason: "Krank", excused: true),
            WebUntisAbsenceItem(id: 2, studentId: 2, startTime: "0800", endTime: "1030", startDate: "20261217", endDate: "20261217", excused: false),
            WebUntisAbsenceItem(id: 3, studentId: 2, startTime: "09:30", endTime: "13:00", startDate: "2026-12-17", endDate: "2026-12-17", reason: "Arzt", excused: true),
            WebUntisAbsenceItem(id: 4, studentId: 3, startTime: "00:00", endTime: "00:00", startDate: "2026-12-17", endDate: "2026-12-17", excused: true),
            WebUntisAbsenceItem(id: 5, studentId: 4, startTime: nil, endTime: nil, startDate: "20261217", endDate: "20261217", excused: false),
            WebUntisAbsenceItem(id: 6, studentId: 5, startTime: "2026-12-17T07:55:00", endTime: "2026-12-17T11:30:00", startDate: "2026-12-17", endDate: "2026-12-17", reason: "Termin", excused: true),
            WebUntisAbsenceItem(id: 7, studentId: 6, startTime: "755", endTime: "0950", startDate: "2026-12-17", endDate: "2026-12-17", excused: false),
            WebUntisAbsenceItem(id: 8, studentId: 7, startTime: "13:00", endTime: "15:00", startDate: "2026-12-17", endDate: "2026-12-17", excused: false),
            WebUntisAbsenceItem(id: 9, studentId: 8, startTime: "08:00", endTime: "12:00", startDate: "2026-12-16", endDate: "2026-12-16", excused: true),
            WebUntisAbsenceItem(id: 10, studentId: 9, startTime: "08:00", endTime: "12:00", startDate: "2026-12-18", endDate: "2026-12-18", excused: false),
            WebUntisAbsenceItem(id: 11, studentId: 10, startTime: "14:00", endTime: "09:00", startDate: "2026-12-17", endDate: "2026-12-17", excused: false),
            WebUntisAbsenceItem(id: 12, studentId: 11, startTime: "09:00", endTime: "11:00", startDate: "2026-12-17", endDate: "2026-12-17", reason: "Sport", excused: true),
            WebUntisAbsenceItem(id: 13, studentId: 12, startTime: "08:15", endTime: "14:00", startDate: "20261217", endDate: "20261217", excused: false),
            WebUntisAbsenceItem(id: 14, studentId: 13, startTime: "08:00:00", endTime: nil, startDate: "2026-12-17", endDate: "2026-12-17", excused: false),
            WebUntisAbsenceItem(id: 15, studentId: 14, startTime: nil, endTime: "12:30:00", startDate: "2026-12-17", endDate: "2026-12-17", excused: true),
            WebUntisAbsenceItem(id: 16, studentId: 15, startTime: "07:55", endTime: "10:00", startDate: "2026-12-17", endDate: "2026-12-17", excused: true),
            WebUntisAbsenceItem(id: 17, studentId: 16, startTime: "10:00", endTime: "16:00", startDate: "2026-12-17", endDate: "2026-12-17", excused: false),
            WebUntisAbsenceItem(id: 18, studentId: 17, startTime: "08:00", endTime: "09:00", startDate: "2026-12-17", endDate: "2026-12-17", excused: false),
            WebUntisAbsenceItem(id: 19, studentId: 18, startTime: "08:00", endTime: "12:00", startDate: "20261217", endDate: "20261218", reason: "Krankheit", excused: true),
            WebUntisAbsenceItem(id: 20, studentId: 18, startTime: "07:30", endTime: "13:30", startDate: "2026-12-17", endDate: "2026-12-17", excused: false)
        ]
        return (pupilIds, absences, now, calendar)
    }

    func testMeasureUncached35BuildRenderPass30Pupils20Absences() {
        let (pupilIds, absences, now, calendar) = makeBenchmarkDataset()
        measure {
            var activeHits = 0
            // Simulates 30 pupilRow reads + 5 header/filter/bulk reads rebuilding the map each time.
            for pass in 0..<35 {
                let map = AbsenceEvaluator.buildActiveAbsenceMap(from: absences, at: now, calendar: calendar)
                let pupilId = pupilIds[pass % pupilIds.count]
                if map[pupilId] != nil {
                    activeHits += 1
                }
            }
            XCTAssertGreaterThan(activeHits, 0)
        }
    }

    func testMeasureCachedSingleBuildRenderPass30Pupils20Absences() {
        let (pupilIds, absences, now, calendar) = makeBenchmarkDataset()
        measure {
            var cache = ActiveAbsenceMapCache()
            var activeHits = 0
            for pass in 0..<35 {
                let map = cache.refresh(absences: absences, at: now, calendar: calendar)
                let pupilId = pupilIds[pass % pupilIds.count]
                if map[pupilId] != nil {
                    activeHits += 1
                }
            }
            XCTAssertGreaterThan(activeHits, 0)
        }
    }
}
