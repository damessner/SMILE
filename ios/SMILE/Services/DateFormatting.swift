import Foundation
import os

enum DateFormatting {
    static let viennaTimeZone: TimeZone = TimeZone(identifier: "Europe/Vienna") ?? .current

    private struct Formatters {
        let isoWithFractional: ISO8601DateFormatter
        let isoPlain: ISO8601DateFormatter
        let utcISO: ISO8601DateFormatter
        let shortDateTime: DateFormatter
        let viennaDateTime: DateFormatter
        let viennaDate: DateFormatter
        let timeHHmm: DateFormatter
        let dateKey: DateFormatter

        init() {
            let deATLocale = Locale(identifier: "de_AT")

            let isoWithFractional = ISO8601DateFormatter()
            isoWithFractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            self.isoWithFractional = isoWithFractional

            let isoPlain = ISO8601DateFormatter()
            isoPlain.formatOptions = [.withInternetDateTime]
            self.isoPlain = isoPlain

            let utcISO = ISO8601DateFormatter()
            utcISO.timeZone = TimeZone(secondsFromGMT: 0)
            utcISO.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            self.utcISO = utcISO

            let shortDateTime = DateFormatter()
            shortDateTime.locale = deATLocale
            shortDateTime.dateStyle = .short
            shortDateTime.timeStyle = .short
            self.shortDateTime = shortDateTime

            let viennaDateTime = DateFormatter()
            viennaDateTime.locale = deATLocale
            viennaDateTime.timeZone = DateFormatting.viennaTimeZone
            viennaDateTime.dateFormat = "dd.MM.yyyy, HH:mm"
            self.viennaDateTime = viennaDateTime

            let viennaDate = DateFormatter()
            viennaDate.locale = deATLocale
            viennaDate.timeZone = DateFormatting.viennaTimeZone
            viennaDate.dateFormat = "dd.MM.yyyy"
            self.viennaDate = viennaDate

            let timeHHmm = DateFormatter()
            timeHHmm.locale = deATLocale
            timeHHmm.dateFormat = "HH:mm"
            self.timeHHmm = timeHHmm

            let dateKey = DateFormatter()
            dateKey.calendar = Calendar(identifier: .gregorian)
            dateKey.locale = Locale(identifier: "en_US_POSIX")
            dateKey.dateFormat = "yyyy-MM-dd"
            self.dateKey = dateKey
        }

        func parseISO(_ raw: String?) -> Date? {
            guard let raw, !raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                return nil
            }
            return isoWithFractional.date(from: raw) ?? isoPlain.date(from: raw)
        }
    }

    private static let storage = OSAllocatedUnfairLock(uncheckedState: Formatters())

    static func parseISO(_ raw: String?) -> Date? {
        storage.withLockUnchecked { formatters in
            formatters.parseISO(raw)
        }
    }

    static func toUTCISO(_ date: Date) -> String {
        storage.withLockUnchecked { formatters in
            formatters.utcISO.string(from: date)
        }
    }

    static func formatISO(_ iso: String) -> String {
        storage.withLockUnchecked { formatters in
            if let date = formatters.parseISO(iso) {
                return formatters.shortDateTime.string(from: date)
            }
            return String(iso.prefix(16))
        }
    }

    static func formatViennaDateTime(_ raw: String?) -> String {
        storage.withLockUnchecked { formatters in
            guard let date = formatters.parseISO(raw) else { return "—" }
            return formatters.viennaDateTime.string(from: date)
        }
    }

    static func formatViennaDateTime(_ date: Date) -> String {
        storage.withLockUnchecked { formatters in
            formatters.viennaDateTime.string(from: date)
        }
    }

    static func formatViennaDate(_ raw: String?) -> String {
        storage.withLockUnchecked { formatters in
            guard let date = formatters.parseISO(raw) else { return "—" }
            return formatters.viennaDate.string(from: date)
        }
    }

    static func formatTime(_ date: Date) -> String {
        storage.withLockUnchecked { formatters in
            formatters.timeHHmm.string(from: date)
        }
    }

    static func formatDateKey(_ date: Date) -> String {
        storage.withLockUnchecked { formatters in
            formatters.dateKey.string(from: date)
        }
    }
}
