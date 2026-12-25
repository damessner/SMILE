import Foundation

enum PupilHistoryEntryType: String, CaseIterable, Identifiable, Hashable {
    case green
    case yellow
    case red
    case timeout
    case cooldown

    var id: String { rawValue }

    var label: String {
        switch self {
        case .green: return "Grün"
        case .yellow: return "Gelb"
        case .red: return "Rot"
        case .timeout: return "Time-Out"
        case .cooldown: return "Cool-Down"
        }
    }
}

struct PupilHistoryTagOption: Identifiable, Equatable, Hashable {
    let id: String
    let label: String
}

struct PupilHistoryFilterState: Equatable {
    var types: Set<PupilHistoryEntryType> = []
    var startDate: Date? = nil
    var endDate: Date? = nil
    var tagId: String = ""
    var query: String = ""

    var hasActiveFilters: Bool {
        !types.isEmpty ||
            startDate != nil ||
            endDate != nil ||
            !tagId.isEmpty ||
            !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var activeFilterCount: Int {
        var count = 0
        if !types.isEmpty { count += 1 }
        if startDate != nil { count += 1 }
        if endDate != nil { count += 1 }
        if !tagId.isEmpty { count += 1 }
        if !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { count += 1 }
        return count
    }

    mutating func toggleType(_ type: PupilHistoryEntryType) {
        if types.contains(type) {
            types.remove(type)
        } else {
            types.insert(type)
        }
    }

    mutating func reset() {
        types = []
        startDate = nil
        endDate = nil
        tagId = ""
        query = ""
    }
}

struct FilteredPupilHistory: Equatable {
    let cards: [ClassCardItem]
    let timeouts: [TimeoutIncident]
}

enum PupilHistoryLogic {
    private static let headmasterShortNames: Set<String> = ["SLC", "MED"]

    /// Mirrors server authorization rules in `server/src/routes/pupils.ts:L428-L437`.
    static func canRecordMeasure(user: User?, isReadOnly: Bool, isArchived: Bool) -> Bool {
        guard !isReadOnly, !isArchived else { return false }
        guard let user, user.role != "pupil" else { return false }
        return true
    }

    /// Mirrors server authorization rules in `server/src/routes/pupils.ts:L545-L552`
    /// and `server/src/lib/guards.ts:L94-L103`.
    static func canDeleteMeasure(
        user: User?,
        action: PupilBehaviorActionItem,
        isReadOnly: Bool,
        isArchived: Bool,
        isKv: Bool
    ) -> Bool {
        guard !isReadOnly, !isArchived else { return false }
        guard let user, user.role != "pupil" else { return false }
        let isAdmin = user.role == "admin"
        let shortName = user.teacher?.shortName.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        let isHeadmaster = user.role == "headmaster" ||
            (shortName.map { headmasterShortNames.contains($0) } ?? false)
        let isAuthor: Bool
        if let teacherId = user.teacherId, teacherId > 0, let actionTeacherId = action.teacher_id {
            isAuthor = teacherId == actionTeacherId
        } else {
            isAuthor = false
        }
        return isAuthor || isKv || isHeadmaster || isAdmin
    }

    /// Extracts unique behavior tags present on the pupil's cards and time-outs,
    /// sorted alphabetically in German locale (matching `PupilProfileModal.tsx:L138-L149`).
    static func availableHistoryTags(
        cards: [ClassCardItem],
        timeouts: [TimeoutIncident]
    ) -> [PupilHistoryTagOption] {
        var map: [String: String] = [:]
        for card in cards {
            if let id = card.tag_id, !id.isEmpty, let label = card.tag_label, !label.isEmpty {
                map[id] = label
            }
        }
        for item in timeouts {
            if let id = item.tag_id, !id.isEmpty, let label = item.tag_label, !label.isEmpty {
                map[id] = label
            }
        }
        let deLocale = Locale(identifier: "de")
        return map
            .map { PupilHistoryTagOption(id: $0.key, label: $0.value) }
            .sorted { $0.label.compare($1.label, locale: deLocale) == .orderedAscending }
    }

    /// Filters cards and time-outs consistently with `client/src/components/PupilProfileModal.tsx:L172-L228`.
    static func filterHistory(
        cards: [ClassCardItem],
        timeouts: [TimeoutIncident],
        filter: PupilHistoryFilterState,
        calendar: Calendar = .current
    ) -> FilteredPupilHistory {
        let startBound = filter.startDate.map { calendar.startOfDay(for: $0) }
        let endBound = filter.endDate.flatMap { date -> Date? in
            let start = calendar.startOfDay(for: date)
            return calendar.date(byAdding: DateComponents(day: 1, second: 0), to: start)?.addingTimeInterval(-0.001)
        }
        let q = filter.query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let typeKeys: Set<String>? = filter.types.isEmpty ? nil : Set(filter.types.map(\.rawValue))

        func matchesDate(_ tsStr: String) -> Bool {
            guard startBound != nil || endBound != nil else { return true }
            guard let date = parseISODate(tsStr) else { return true }
            if let startBound, date < startBound { return false }
            if let endBound, date > endBound { return false }
            return true
        }

        let nextCards = cards.filter { c in
            if let typeKeys, !typeKeys.contains(c.card_type) { return false }
            if !matchesDate(c.created_at) { return false }
            if !filter.tagId.isEmpty && c.tag_id != filter.tagId { return false }
            if !q.isEmpty {
                let hay = [
                    c.note ?? "",
                    c.tag_label ?? "",
                    c.teacher_short ?? "",
                    c.teacher_name ?? "",
                    c.card_type
                ].joined(separator: " ").lowercased()
                if !hay.contains(q) { return false }
            }
            return true
        }

        let nextTimeouts = timeouts.filter { ti in
            let entryType = ti.kind == "cooldown" ? "cooldown" : "timeout"
            if let typeKeys, !typeKeys.contains(entryType) { return false }
            if !matchesDate(ti.sent_at) { return false }
            if !filter.tagId.isEmpty && ti.tag_id != filter.tagId { return false }
            if !q.isEmpty {
                let hay = [
                    ti.task_assignment,
                    ti.resolution_note ?? "",
                    ti.tag_label ?? "",
                    ti.sent_by_short ?? "",
                    entryType
                ].joined(separator: " ").lowercased()
                if !hay.contains(q) { return false }
            }
            return true
        }

        return FilteredPupilHistory(cards: nextCards, timeouts: nextTimeouts)
    }

    static func parseISODate(_ iso: String) -> Date? {
        let trimmed = iso.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        let frac = ISO8601DateFormatter()
        frac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = frac.date(from: trimmed) { return d }
        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        return plain.date(from: trimmed)
    }
}
