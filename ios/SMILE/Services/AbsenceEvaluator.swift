import Foundation

/// Local active-window evaluation and smart bulk-selection helpers for daily
/// WebUntis absences, matching `client/src/hooks/useClassAbsences.ts`.
enum AbsenceEvaluator {

    static func localDateKey(from date: Date = Date(), calendar: Calendar = .current) -> String {
        let comps = calendar.dateComponents([.year, .month, .day], from: date)
        let year = comps.year ?? 1970
        let month = comps.month ?? 1
        let day = comps.day ?? 1
        return String(format: "%04d-%02d-%02d", year, month, day)
    }

    private static func normalizeDateKey(_ value: String?) -> String? {
        guard let raw = value?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
            return nil
        }
        if raw.count == 10,
           raw.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil {
            return raw
        }
        if raw.count == 8,
           raw.range(of: #"^\d{8}$"#, options: .regularExpression) != nil {
            let y = raw.prefix(4)
            let mStart = raw.index(raw.startIndex, offsetBy: 4)
            let mEnd = raw.index(mStart, offsetBy: 2)
            let m = raw[mStart..<mEnd]
            let d = raw.suffix(2)
            return "\(y)-\(m)-\(d)"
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

        let timePart: String
        if let tIndex = raw.firstIndex(of: "T") {
            timePart = String(raw[raw.index(after: tIndex)...])
        } else {
            timePart = raw
        }

        if let colonRange = timePart.range(of: #"^\d{1,2}:\d{2}(?::\d{2})?"#, options: .regularExpression) {
            let matched = String(timePart[colonRange])
            let parts = matched.split(separator: ":")
            guard parts.count >= 2,
                  let hours = Int(parts[0]),
                  let minutes = Int(parts[1]) else {
                return nil
            }
            if hours == 24 && minutes == 0 { return 1440 }
            if (0...23).contains(hours) && (0...59).contains(minutes) {
                return hours * 60 + minutes
            }
            return nil
        }

        if timePart.range(of: #"^\d{3,4}$"#, options: .regularExpression) != nil {
            let padded = timePart.count == 3 ? "0\(timePart)" : timePart
            guard let hours = Int(padded.prefix(2)),
                  let minutes = Int(padded.suffix(2)) else {
                return nil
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

    /// Evaluates whether a WebUntis absence record covers the given local date/time.
    static func isAbsenceActive(
        _ absence: WebUntisAbsenceItem,
        at now: Date = Date(),
        calendar: Calendar = .current
    ) -> Bool {
        let todayKey = localDateKey(from: now, calendar: calendar)
        if let startDate = normalizeDateKey(absence.startDate), todayKey < startDate {
            return false
        }
        if let endDate = normalizeDateKey(absence.endDate), todayKey > endDate {
            return false
        }

        let startMin = parseAbsenceTimeToMinutes(absence.startTime)
        let endMin = parseAbsenceTimeToMinutes(absence.endTime)

        // Missing/unparseable timestamps or 00:00-00:00 represent an all-day absence.
        if startMin == nil && endMin == nil { return true }
        if startMin == 0 && endMin == 0 { return true }

        let comps = calendar.dateComponents([.hour, .minute], from: now)
        let nowMinutes = (comps.hour ?? 0) * 60 + (comps.minute ?? 0)

        if let startMin, let endMin {
            if endMin < startMin { return false }
            return nowMinutes >= startMin && nowMinutes <= endMin
        }
        if let startMin {
            return nowMinutes >= startMin
        }
        if let endMin {
            return nowMinutes <= endMin
        }
        return false
    }

    /// Indexes currently active absences by `studentId` (which equals `pupil.id`).
    /// When a student has multiple overlapping active records, merges their visible
    /// window to the widest active span.
    static func buildActiveAbsenceMap(
        from absences: [WebUntisAbsenceItem],
        at now: Date = Date(),
        calendar: Calendar = .current
    ) -> [Int: ActivePupilAbsence] {
        struct Accumulator {
            let absence: WebUntisAbsenceItem
            var startMin: Int?
            var endMin: Int?
            var excused: Bool
            var reason: String?
        }

        var byStudent: [Int: Accumulator] = [:]

        for item in absences {
            guard isAbsenceActive(item, at: now, calendar: calendar) else { continue }

            let startMin = parseAbsenceTimeToMinutes(item.startTime)
            let endMin = parseAbsenceTimeToMinutes(item.endTime)
            let isZeroAllDay = startMin == 0 && endMin == 0
            let effectiveStart = isZeroAllDay ? nil : startMin
            let effectiveEnd = isZeroAllDay ? nil : endMin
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
        if case let APIError.serverError(status, _, code, _) = error {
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
