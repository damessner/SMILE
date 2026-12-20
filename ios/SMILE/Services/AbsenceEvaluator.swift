import Foundation

/// Local active-window evaluation and smart bulk-selection helpers for daily
/// WebUntis absences, matching `client/src/hooks/useClassAbsences.ts`.
enum AbsenceEvaluator {

    private static func formatDateKey(year: Int, month: Int, day: Int) -> String {
        String(format: "%04d-%02d-%02d", year, month, day)
    }

    @inline(__always)
    private static func isAsciiDigit(_ byte: UInt8) -> Bool {
        byte >= 48 && byte <= 57
    }

    static func localDateKey(from date: Date = Date(), calendar: Calendar = .current) -> String {
        let comps = calendar.dateComponents([.year, .month, .day], from: date)
        return formatDateKey(
            year: comps.year ?? 1970,
            month: comps.month ?? 1,
            day: comps.day ?? 1
        )
    }

    private static func normalizeDateKey(_ value: String?) -> String? {
        guard let raw = value?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
            return nil
        }
        let bytes = Array(raw.utf8)
        if bytes.count == 10 {
            if isAsciiDigit(bytes[0]), isAsciiDigit(bytes[1]), isAsciiDigit(bytes[2]), isAsciiDigit(bytes[3]),
               bytes[4] == 45,
               isAsciiDigit(bytes[5]), isAsciiDigit(bytes[6]),
               bytes[7] == 45,
               isAsciiDigit(bytes[8]), isAsciiDigit(bytes[9]) {
                return raw
            }
            return nil
        }
        if bytes.count == 8 {
            if bytes.allSatisfy(isAsciiDigit) {
                let y = raw.prefix(4)
                let mStart = raw.index(raw.startIndex, offsetBy: 4)
                let mEnd = raw.index(mStart, offsetBy: 2)
                let m = raw[mStart..<mEnd]
                let d = raw.suffix(2)
                return "\(y)-\(m)-\(d)"
            }
            return nil
        }
        return nil
    }

    /// Parses WebUntis startTime / endTime values into minutes since midnight (0...1440).
    /// Supports both JSON-RPC padded strings ("0800", "755") and REST strings
    /// ("08:00", "08:00:00", or ISO datetimes like "2026-12-11T08:00:00").
    static func parseAbsenceTimeToMinutes(_ value: String?) -> Int? {
        guard let raw = value?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
            return nil
        }

        let timePart: Substring
        if let tIndex = raw.firstIndex(of: "T") {
            timePart = raw[raw.index(after: tIndex)...]
        } else {
            timePart = raw[...]
        }

        let bytes = Array(timePart.utf8)
        let count = bytes.count
        guard count >= 3 else { return nil }

        // Colon format: ^\d{1,2}:\d{2}(?::\d{2})?
        if isAsciiDigit(bytes[0]) {
            let colonIndex: Int?
            if bytes[1] == 58 { // ':'
                colonIndex = 1
            } else if isAsciiDigit(bytes[1]) && bytes[2] == 58 {
                colonIndex = 2
            } else {
                colonIndex = nil
            }

            if let colonIdx = colonIndex,
               colonIdx + 2 < count,
               isAsciiDigit(bytes[colonIdx + 1]),
               isAsciiDigit(bytes[colonIdx + 2]) {
                let hours = colonIdx == 1
                    ? Int(bytes[0] - 48)
                    : Int(bytes[0] - 48) * 10 + Int(bytes[1] - 48)
                let minutes = Int(bytes[colonIdx + 1] - 48) * 10 + Int(bytes[colonIdx + 2] - 48)
                if hours == 24 && minutes == 0 { return 1440 }
                if (0...23).contains(hours) && (0...59).contains(minutes) {
                    return hours * 60 + minutes
                }
                return nil
            }
        }

        // Compact numeric format: ^\d{3,4}$
        if (count == 3 || count == 4) && bytes.allSatisfy(isAsciiDigit) {
            let hours: Int
            let minutes: Int
            if count == 3 {
                hours = Int(bytes[0] - 48)
                minutes = Int(bytes[1] - 48) * 10 + Int(bytes[2] - 48)
            } else {
                hours = Int(bytes[0] - 48) * 10 + Int(bytes[1] - 48)
                minutes = Int(bytes[2] - 48) * 10 + Int(bytes[3] - 48)
            }
            if hours == 24 && minutes == 0 { return 1440 }
            if (0...23).contains(hours) && (0...59).contains(minutes) {
                return hours * 60 + minutes
            }
            return nil
        }

        return nil
    }

    static func formatMinutesAsClock(_ minutes: Int) -> String {
        let clamped = max(0, min(1440, minutes))
        return String(format: "%02d:%02d", clamped / 60, clamped % 60)
    }

    private struct ActiveWindowBounds {
        let effectiveStart: Int?
        let effectiveEnd: Int?
    }

    /// Evaluates active status and parsed minute bounds in a single pass so
    /// callers never parse `startTime` / `endTime` or query `Calendar` twice.
    private static func evaluateActiveWindow(
        _ absence: WebUntisAbsenceItem,
        todayKey: String,
        nowMinutes: Int
    ) -> ActiveWindowBounds? {
        if let startDate = normalizeDateKey(absence.startDate), todayKey < startDate {
            return nil
        }
        if let endDate = normalizeDateKey(absence.endDate), todayKey > endDate {
            return nil
        }

        let startMin = parseAbsenceTimeToMinutes(absence.startTime)
        let endMin = parseAbsenceTimeToMinutes(absence.endTime)

        // Missing/unparseable timestamps or 00:00-00:00 represent an all-day absence.
        if startMin == nil && endMin == nil {
            return ActiveWindowBounds(effectiveStart: nil, effectiveEnd: nil)
        }
        if startMin == 0 && endMin == 0 {
            return ActiveWindowBounds(effectiveStart: nil, effectiveEnd: nil)
        }

        if let startMin, let endMin {
            if endMin < startMin { return nil }
            guard nowMinutes >= startMin && nowMinutes <= endMin else { return nil }
            return ActiveWindowBounds(effectiveStart: startMin, effectiveEnd: endMin)
        }
        if let startMin {
            guard nowMinutes >= startMin else { return nil }
            return ActiveWindowBounds(effectiveStart: startMin, effectiveEnd: nil)
        }
        if let endMin {
            guard nowMinutes <= endMin else { return nil }
            return ActiveWindowBounds(effectiveStart: nil, effectiveEnd: endMin)
        }
        return nil
    }

    /// Evaluates whether a WebUntis absence record covers the given local date/time.
    static func isAbsenceActive(
        _ absence: WebUntisAbsenceItem,
        at now: Date = Date(),
        calendar: Calendar = .current
    ) -> Bool {
        let comps = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: now)
        let todayKey = formatDateKey(
            year: comps.year ?? 1970,
            month: comps.month ?? 1,
            day: comps.day ?? 1
        )
        let nowMinutes = (comps.hour ?? 0) * 60 + (comps.minute ?? 0)
        return evaluateActiveWindow(absence, todayKey: todayKey, nowMinutes: nowMinutes) != nil
    }

    /// Indexes currently active absences by `studentId` (which equals `pupil.id`).
    /// When a student has multiple overlapping active records, merges their visible
    /// window to the widest active span.
    static func buildActiveAbsenceMap(
        from absences: [WebUntisAbsenceItem],
        at now: Date = Date(),
        calendar: Calendar = .current
    ) -> [Int: ActivePupilAbsence] {
        guard !absences.isEmpty else { return [:] }

        struct Accumulator {
            let absence: WebUntisAbsenceItem
            var startMin: Int?
            var endMin: Int?
            var excused: Bool
            var reason: String?
        }

        let comps = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: now)
        let todayKey = formatDateKey(
            year: comps.year ?? 1970,
            month: comps.month ?? 1,
            day: comps.day ?? 1
        )
        let nowMinutes = (comps.hour ?? 0) * 60 + (comps.minute ?? 0)

        var byStudent: [Int: Accumulator] = [:]

        for item in absences {
            guard let bounds = evaluateActiveWindow(item, todayKey: todayKey, nowMinutes: nowMinutes) else {
                continue
            }

            let effectiveStart = bounds.effectiveStart
            let effectiveEnd = bounds.effectiveEnd
            let trimmedReason = item.reason?.trimmingCharacters(in: .whitespacesAndNewlines)
            let nonEmptyReason = (trimmedReason?.isEmpty == false) ? trimmedReason : nil

            if var existing = byStudent[item.studentId] {
                if let existingStart = existing.startMin, let effectiveStart {
                    existing.startMin = min(existingStart, effectiveStart)
                } else {
                    existing.startMin = existing.startMin ?? effectiveStart
                }
                if let existingEnd = existing.endMin, let effectiveEnd {
                    existing.endMin = max(existingEnd, effectiveEnd)
                } else {
                    existing.endMin = existing.endMin ?? effectiveEnd
                }
                existing.excused = existing.excused || item.excused
                if existing.reason == nil, let nonEmptyReason {
                    existing.reason = nonEmptyReason
                }
                byStudent[item.studentId] = existing
            } else {
                byStudent[item.studentId] = Accumulator(
                    absence: item,
                    startMin: effectiveStart,
                    endMin: effectiveEnd,
                    excused: item.excused,
                    reason: nonEmptyReason
                )
            }
        }

        var result: [Int: ActivePupilAbsence] = [:]
        result.reserveCapacity(byStudent.count)
        for (studentId, entry) in byStudent {
            let timeRangeLabel: String?
            if let startMin = entry.startMin, let endMin = entry.endMin {
                timeRangeLabel = "\(formatMinutesAsClock(startMin))–\(formatMinutesAsClock(endMin))"
            } else if let startMin = entry.startMin {
                timeRangeLabel = "ab \(formatMinutesAsClock(startMin))"
            } else if let endMin = entry.endMin {
                timeRangeLabel = "bis \(formatMinutesAsClock(endMin))"
            } else {
                timeRangeLabel = nil
            }
            result[studentId] = ActivePupilAbsence(
                studentId: studentId,
                absence: entry.absence,
                timeRangeLabel: timeRangeLabel,
                excused: entry.excused,
                reason: entry.reason
            )
        }

        return result
    }

    static func isWebUntisNotConnectedError(_ error: Error) -> Bool {
        if case let APIError.serverError(status, _, code) = error {
            return status == 409 || code == "WEBUNTIS_NOT_CONNECTED"
        }
        return false
    }

    /// Selects present pupils from the currently visible list for `Alle auswählen`,
    /// excluding any pupil in `activeAbsenceIds` up to `maxBulkSelection`.
    static func selectWholeClassPresentIds(
        filteredPupilIds: [Int],
        activeAbsenceIds: Set<Int>,
        maxBulkSelection: Int = 60
    ) -> [Int] {
        Array(filteredPupilIds.filter { !activeAbsenceIds.contains($0) }.prefix(maxBulkSelection))
    }

    /// Returns currently absent pupils from the base filtered roster that were skipped
    /// during whole-class selection and are not yet selected.
    static func computeSkippedAbsentIds(
        baseFilteredPupilIds: [Int],
        activeAbsenceIds: Set<Int>,
        selectedIds: Set<Int>,
        wholeClassSelectionActive: Bool
    ) -> [Int] {
        guard wholeClassSelectionActive else { return [] }
        return baseFilteredPupilIds.filter { activeAbsenceIds.contains($0) && !selectedIds.contains($0) }
    }

    /// Adds skipped absent pupil IDs to the active selection up to `maxBulkSelection`.
    static func includeAbsentIds(
        currentSelected: Set<Int>,
        skippedAbsentIds: [Int],
        maxBulkSelection: Int = 60
    ) -> Set<Int> {
        guard !skippedAbsentIds.isEmpty else { return currentSelected }
        var next = currentSelected
        for id in skippedAbsentIds {
            if next.count >= maxBulkSelection { break }
            next.insert(id)
        }
        return next
    }
}

/// Testable value-type cache for active absence lookups keyed on `(absences, clockTick)`.
/// Mirrors `SchulalltagView`'s `@State` caching lifecycle so unit tests can assert zero
/// evaluator invocations across repeated render/read passes with unchanged inputs.
struct ActiveAbsenceMapCache: Equatable, Sendable {
    typealias Evaluator = ([WebUntisAbsenceItem], Date, Calendar) -> [Int: ActivePupilAbsence]

    private var lastAbsences: [WebUntisAbsenceItem] = []
    private var lastClockTick: Date?
    private(set) var activeAbsenceByPupilId: [Int: ActivePupilAbsence] = [:]

    @discardableResult
    mutating func refresh(
        absences: [WebUntisAbsenceItem],
        at clockTick: Date,
        calendar: Calendar = .current,
        evaluator: Evaluator = { AbsenceEvaluator.buildActiveAbsenceMap(from: $0, at: $1, calendar: $2) }
    ) -> [Int: ActivePupilAbsence] {
        if absences.isEmpty {
            lastAbsences = []
            lastClockTick = clockTick
            activeAbsenceByPupilId = [:]
            return activeAbsenceByPupilId
        }
        if lastClockTick == clockTick && lastAbsences == absences {
            return activeAbsenceByPupilId
        }
        lastAbsences = absences
        lastClockTick = clockTick
        activeAbsenceByPupilId = evaluator(absences, clockTick, calendar)
        return activeAbsenceByPupilId
    }

    mutating func clear() {
        lastAbsences = []
        lastClockTick = nil
        activeAbsenceByPupilId = [:]
    }
}
