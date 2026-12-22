import Foundation

struct SameDayIncidentsPrompt: Equatable {
    let title: String
    let message: String
    let confirmButtonLabel: String
    let cancelButtonLabel: String
}

enum LernwerkstattIntakeHelpers {
    /// Mirrors `client/src/components/schulalltag/Schulalltag.tsx` and
    /// `server/src/routes/timeouts.ts` (`canUseLernwerkstattIntake`).
    static func canOpenLernwerkstattIntake(
        user: User?,
        isReadOnly: Bool,
        timetable: TimetableResponse?
    ) -> Bool {
        guard let user, !isReadOnly else { return false }
        if user.viewAs == true { return false }
        if user.isSchoolLeadership { return true }
        if user.schoolWideBehaviour == true { return true }
        if let timetable, timetable.isSchoolHours, let current = timetable.currentLesson {
            let className = current.className.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
            let subjectCode = current.subjectCode.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
            if current.classId == 999 || className == "LW" || subjectCode == "LW" {
                return true
            }
        }
        return false
    }

    static func filterIntakePupils(
        pupils: [TimeoutIntakePupil],
        query: String,
        limit: Int = 40
    ) -> [TimeoutIntakePupil] {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if trimmed.isEmpty {
            return Array(pupils.prefix(limit))
        }
        let tokens = trimmed.split(whereSeparator: { $0.isWhitespace }).map(String.init)
        let matches = pupils.filter { pupil in
            let haystack = "\(pupil.fullName) \(pupil.lastName) \(pupil.firstName) \(pupil.className)".lowercased()
            return tokens.allSatisfy { haystack.contains($0) }
        }
        return Array(matches.prefix(limit))
    }

    static func findMatchingIntakeLesson(
        dayLessons: [TimeoutIntakeLesson],
        classId: Int,
        period: Int
    ) -> TimeoutIntakeLesson? {
        dayLessons.first { $0.classId == classId && $0.period == period }
    }

    static func suggestIntakeTeacherId(
        context: TimeoutIntakeContext?,
        pupil: TimeoutIntakePupil?,
        period: Int,
        currentTeacherId: Int?
    ) -> Int? {
        guard let context else { return currentTeacherId }
        if !context.canSelectSender {
            return context.defaultSenderTeacherId ?? currentTeacherId
        }
        if let pupil,
           let matched = findMatchingIntakeLesson(
               dayLessons: context.dayLessons,
               classId: pupil.classId,
               period: period
           ) {
            return matched.teacherId
        }
        if let currentTeacherId,
           context.teachers.contains(where: { $0.id == currentTeacherId }) {
            return currentTeacherId
        }
        return context.defaultSenderTeacherId ?? context.teachers.first?.id
    }

    static func pupilInitials(_ fullName: String) -> String {
        let parts = fullName
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .split(whereSeparator: { $0.isWhitespace })
        if parts.isEmpty { return "?" }
        if parts.count == 1 {
            return String(parts[0].prefix(2)).uppercased()
        }
        let first = parts.first?.first.map(String.init) ?? ""
        let last = parts.last?.first.map(String.init) ?? ""
        return (first + last).uppercased()
    }

    /// Formats the same-day duplicate Time-Out confirmation dialog copy.
    /// Mirrors `client/src/components/schulalltag/dateHelpers.ts` (`formatSameDayIncidentsPrompt`).
    static func formatSameDayIncidentsPrompt(
        pupilName: String,
        dateStr: String?,
        incidents: [SameDayTimeoutIncident],
        timeZone: TimeZone = TimeZone(identifier: "Europe/Vienna") ?? .current
    ) -> SameDayIncidentsPrompt {
        let displayDate: String
        if let dateStr, dateStr.count >= 10 {
            let parts = dateStr.prefix(10).split(separator: "-")
            if parts.count == 3 {
                displayDate = "\(parts[2]).\(parts[1]).\(parts[0])"
            } else {
                displayDate = dateStr
            }
        } else {
            displayDate = "heute"
        }

        let lines = incidents.map { inc -> String in
            let time = formatSentTime(inc.sentAt, timeZone: timeZone)
            let sender = inc.sentByName ?? inc.sentByShort ?? "Lehrperson"
            let status: String
            switch inc.status {
            case "resolved": status = "erledigt"
            case "no_show": status = "nicht erschienen"
            default: status = "aktiv"
            }
            let detailSource = inc.tagLabel ?? inc.taskAssignment ?? ""
            let detail = detailSource.isEmpty ? "" : " – \(detailSource)"
            return "• \(time) Uhr (\(sender), \(status))\(detail)"
        }

        let header = incidents.count == 1
            ? "Für \(pupilName) existiert am \(displayDate) bereits ein Time-Out-Eintrag:"
            : "Für \(pupilName) existieren am \(displayDate) bereits \(incidents.count) Time-Out-Einträge:"

        let listPart = lines.isEmpty ? "" : "\n\n\(lines.joined(separator: "\n"))"
        let message = "\(header)\(listPart)\n\nHandelt es sich um denselben Vorfall (z. B. bereits durch eine andere Lehrperson eingetragen) oder um einen weiteren, eigenständigen Vorfall?"

        return SameDayIncidentsPrompt(
            title: "Time-Out heute bereits vorhanden",
            message: message,
            confirmButtonLabel: "Nein, weiterer Vorfall, neu eintragen",
            cancelButtonLabel: "Ja, derselbe Vorfall"
        )
    }

    private static func formatSentTime(_ isoString: String, timeZone: TimeZone) -> String {
        let isoWithFrac = ISO8601DateFormatter()
        isoWithFrac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let isoPlain = ISO8601DateFormatter()
        isoPlain.formatOptions = [.withInternetDateTime]

        let parsed = isoWithFrac.date(from: isoString) ?? isoPlain.date(from: isoString)
        guard let date = parsed else { return "--:--" }

        let df = DateFormatter()
        df.locale = Locale(identifier: "de_AT")
        df.timeZone = timeZone
        df.dateFormat = "HH:mm"
        return df.string(from: date)
    }
}
