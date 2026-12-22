import Foundation

enum StatisticsCSVBuilder {
    static let pageLimit = 200
    static let maxRows = 2000

    private static let viennaTimeZone = TimeZone(identifier: "Europe/Vienna") ?? .current
    private static let deATLocale = Locale(identifier: "de_AT")

    static let weekdayShortMap: [Int: String] = [
        1: "Mo",
        2: "Di",
        3: "Mi",
        4: "Do",
        5: "Fr"
    ]

    static let weekdayFullMap: [Int: String] = [
        1: "Montag",
        2: "Dienstag",
        3: "Mittwoch",
        4: "Donnerstag",
        5: "Freitag"
    ]

    static func incidentTypeLabel(_ type: String) -> String {
        switch type {
        case "green": return "Grün"
        case "yellow": return "Gelb"
        case "red": return "Rot"
        case "timeout": return "Time-Out"
        case "cooldown": return "Cool-Down"
        case "stage_action": return "Maßnahme"
        default: return type
        }
    }

    static func parseISO(_ raw: String) -> Date? {
        let withFrac = ISO8601DateFormatter()
        withFrac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = withFrac.date(from: raw) {
            return date
        }
        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        return plain.date(from: raw)
    }

    static func formatCSVTimestamp(_ iso: String) -> String {
        guard let date = parseISO(iso) else { return iso }
        let fmt = DateFormatter()
        fmt.locale = deATLocale
        fmt.timeZone = viennaTimeZone
        fmt.dateFormat = "dd.MM.yyyy HH:mm"
        return fmt.string(from: date)
    }

    static func formatRowTimestamp(_ iso: String, weekday: Int?, period: Int?) -> String {
        let date = parseISO(iso)
        let timePart: String
        if let date {
            let hhmmFmt = DateFormatter()
            hhmmFmt.locale = deATLocale
            hhmmFmt.timeZone = viennaTimeZone
            hhmmFmt.dateFormat = "HH:mm"
            let hhmm = hhmmFmt.string(from: date)
            if let weekday, let shortDay = weekdayShortMap[weekday] {
                timePart = "\(shortDay), \(hhmm)"
            } else {
                let fullFmt = DateFormatter()
                fullFmt.locale = deATLocale
                fullFmt.timeZone = viennaTimeZone
                fullFmt.dateFormat = "EE, HH:mm"
                timePart = fullFmt.string(from: date).replacingOccurrences(of: ".,", with: ",")
            }
        } else {
            timePart = String(iso.prefix(16))
        }
        if let period {
            return "\(timePart) · \(period). Std"
        }
        return timePart
    }

    /// Escapes a CSV cell using RFC-4180 quoting and neutralizes spreadsheet formula injection
    /// (`=`, `+`, `-`, `@`, `\t`, `\r` at start or after leading whitespace), matching SMILE Web.
    static func escapeCell(_ value: String?) -> String {
        guard let value else { return "\"\"" }
        let triggers: Set<Character> = ["=", "+", "-", "@", "\t", "\r"]
        let rawStartsWithTrigger = value.first.map { triggers.contains($0) } ?? false
        let trimmedStart = value.drop(while: { $0.isWhitespace })
        let trimmedStartsWithTrigger = trimmedStart.first.map { triggers.contains($0) } ?? false
        let safe = (rawStartsWithTrigger || trimmedStartsWithTrigger) ? "'\(value)" : value
        let escaped = safe.replacingOccurrences(of: "\"", with: "\"\"")
        return "\"\(escaped)\""
    }

    /// Builds an RFC-4180 CSV string prefixed with UTF-8 BOM (`\u{FEFF}`), semicolon delimiter,
    /// and CRLF (`\r\n`) row separators matching `SchoolStatistics.tsx`.
    static func buildCSV(items: [StatisticsIncidentItem]) -> String {
        let header = [
            "Datum",
            "Typ",
            "Schüler",
            "Klasse",
            "Lehrkraft",
            "Tag",
            "Notiz",
            "Wochentag",
            "Stunde"
        ]
        var lines: [String] = []
        lines.reserveCapacity(items.count + 1)
        lines.append(header.map { escapeCell($0) }.joined(separator: ";"))

        for item in items {
            let weekdayLabel: String
            if let wd = item.weekday {
                weekdayLabel = weekdayShortMap[wd] ?? String(wd)
            } else {
                weekdayLabel = ""
            }
            let periodLabel = item.period.map { "\($0). Stunde" } ?? ""
            let row: [String?] = [
                formatCSVTimestamp(item.timestamp),
                incidentTypeLabel(item.type),
                item.pupilName,
                item.className,
                item.teacherShort ?? "",
                item.tagLabel ?? "",
                item.note ?? "",
                weekdayLabel,
                periodLabel
            ]
            lines.append(row.map { escapeCell($0) }.joined(separator: ";"))
        }

        return "\u{FEFF}" + lines.joined(separator: "\r\n")
    }

    static func buildFilename(
        classId: String,
        cardType: String?,
        weekday: Int?,
        period: Int?,
        tagId: String?,
        startDate: String?,
        endDate: String?
    ) -> String {
        var filterParts: [String] = []
        if let cardType, !cardType.isEmpty { filterParts.append(sanitizeSegment(cardType)) }
        if let weekday { filterParts.append("tag\(weekday)") }
        if let period { filterParts.append("std\(period)") }
        if let tagId, !tagId.isEmpty { filterParts.append("tag-\(sanitizeSegment(tagId))") }
        let filterSuffix = filterParts.isEmpty ? "" : "_\(filterParts.joined(separator: "_"))"

        let rangeSuffix: String
        if let startDate, !startDate.isEmpty, let endDate, !endDate.isEmpty {
            rangeSuffix = "_\(startDate)_\(endDate)"
        } else if let startDate, !startDate.isEmpty {
            rangeSuffix = "_ab_\(startDate)"
        } else if let endDate, !endDate.isEmpty {
            rangeSuffix = "_bis_\(endDate)"
        } else {
            rangeSuffix = ""
        }

        return "schulstatistik_vorfaelle_\(sanitizeSegment(classId))\(filterSuffix)\(rangeSuffix).csv"
    }

    static func truncationNotice(totalReported: Int, maxRows: Int = maxRows) -> String {
        let formatter = NumberFormatter()
        formatter.locale = deATLocale
        formatter.numberStyle = .decimal
        let capLabel = formatter.string(from: NSNumber(value: maxRows)) ?? String(maxRows)
        if totalReported > maxRows {
            let totalLabel = formatter.string(from: NSNumber(value: totalReported)) ?? String(totalReported)
            return "Export auf \(capLabel) von \(totalLabel) Vorfällen begrenzt."
        }
        return "Export auf \(capLabel) Vorfälle begrenzt."
    }

    private static func sanitizeSegment(_ raw: String) -> String {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "_-"))
        return String(raw.unicodeScalars.map { allowed.contains($0) ? Character($0) : "_" })
    }
}
