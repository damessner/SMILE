import SwiftUI

enum PupilSortMode: String, CaseIterable, Identifiable, Equatable {
    case name
    case rank
    case green
    case yellow
    case red
    case timeout
    case incidents

    static let storageKey = "smile_schulalltag_sort_mode"

    var id: String { rawValue }

    init(storageValue: String) {
        self = PupilSortMode(rawValue: storageValue) ?? .name
    }

    var label: String {
        switch self {
        case .name: return "Name (A–Z)"
        case .rank: return "Rang (Meister → Lehrling)"
        case .green: return "Grüne Karten (meiste zuerst)"
        case .yellow: return "Gelbe Karten (meiste zuerst)"
        case .red: return "Rote Karten (meiste zuerst)"
        case .timeout: return "Time-Outs (meiste zuerst)"
        case .incidents: return "Gelb/Rot/Time-Out (meiste zuerst)"
        }
    }

    var shortLabel: String {
        switch self {
        case .name: return "Name (A–Z)"
        case .rank: return "Rang"
        case .green: return "Grüne Karten"
        case .yellow: return "Gelbe Karten"
        case .red: return "Rote Karten"
        case .timeout: return "Time-Outs"
        case .incidents: return "Gelb/Rot/Time-Out"
        }
    }
}

enum SchulalltagPupilFilter: String, CaseIterable, Identifiable, Equatable {
    case all
    case flagged
    case lernwerkstatt
    case meister
    case geselle
    case lehrling

    var id: String { rawValue }

    var label: String {
        switch self {
        case .all: return "Alle"
        case .flagged: return "Auffällig"
        case .lernwerkstatt: return "Lernwerkstatt"
        case .meister: return "Meister"
        case .geselle: return "Geselle"
        case .lehrling: return "Lehrling"
        }
    }

    var assessmentRank: AssessmentRank? {
        switch self {
        case .meister: return .meister
        case .geselle: return .geselle
        case .lehrling: return .lehrling
        case .all, .flagged, .lernwerkstatt: return nil
        }
    }

    var dotColor: Color? {
        switch self {
        case .all: return nil
        case .flagged: return Color(red: 1.0, green: 0.73, blue: 0.37) // Amber
        case .lernwerkstatt: return Color(red: 0.96, green: 0.35, blue: 0.35) // Red
        case .meister: return AssessmentRank.meister.color
        case .geselle: return AssessmentRank.geselle.color
        case .lehrling: return AssessmentRank.lehrling.color
        }
    }
}

struct PupilFilterCounts: Equatable {
    let all: Int
    let flagged: Int
    let lernwerkstatt: Int
    let meister: Int
    let geselle: Int
    let lehrling: Int

    func count(for filter: SchulalltagPupilFilter) -> Int {
        switch filter {
        case .all: return all
        case .flagged: return flagged
        case .lernwerkstatt: return lernwerkstatt
        case .meister: return meister
        case .geselle: return geselle
        case .lehrling: return lehrling
        }
    }
}

func isPupilFlagged(summary: PupilRowSummary) -> Bool {
    summary.yellowCount > 0 || summary.redCount > 0 || summary.activeIncident != nil
}

func isPupilInLernwerkstatt(summary: PupilRowSummary) -> Bool {
    summary.activeIncident != nil
}

func pupilIncidentScore(summary: PupilRowSummary) -> Int {
    summary.yellowCount + summary.redCount + summary.timeoutCount
}

func rankSortWeight(_ rank: AssessmentRank) -> Int {
    switch rank {
    case .meister: return 3
    case .geselle: return 2
    case .lehrling: return 1
    case .ausstehend: return 0
    }
}

func compareGermanNames(_ lhs: String, _ rhs: String) -> ComparisonResult {
    lhs.compare(
        rhs,
        options: [.caseInsensitive, .diacriticInsensitive],
        locale: Locale(identifier: "de")
    )
}

func computePupilFilterCounts(
    pupils: [PupilWithData],
    rowSummaries: [Int: PupilRowSummary],
    subjectCode: String?
) -> PupilFilterCounts {
    var flagged = 0
    var lernwerkstatt = 0
    var meister = 0
    var geselle = 0
    var lehrling = 0

    for pupil in pupils {
        let summary = rowSummaries[pupil.id] ?? .empty
        if isPupilFlagged(summary: summary) {
            flagged += 1
        }
        if isPupilInLernwerkstatt(summary: summary) {
            lernwerkstatt += 1
        }
        switch pupil.effectiveRank(forSubject: subjectCode) {
        case .meister: meister += 1
        case .geselle: geselle += 1
        case .lehrling: lehrling += 1
        case .ausstehend: break
        }
    }

    return PupilFilterCounts(
        all: pupils.count,
        flagged: flagged,
        lernwerkstatt: lernwerkstatt,
        meister: meister,
        geselle: geselle,
        lehrling: lehrling
    )
}

func filterAndSortPupils(
    pupils: [PupilWithData],
    rowSummaries: [Int: PupilRowSummary],
    subjectCode: String?,
    searchQuery: String,
    filter: SchulalltagPupilFilter,
    sortMode: PupilSortMode
) -> [PupilWithData] {
    let trimmedQuery = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)

    let filtered = pupils.filter { pupil in
        let matchesSearch = trimmedQuery.isEmpty || pupil.fullName.localizedCaseInsensitiveContains(trimmedQuery)
        guard matchesSearch else { return false }

        let summary = rowSummaries[pupil.id] ?? .empty
        switch filter {
        case .all:
            return true
        case .flagged:
            return isPupilFlagged(summary: summary)
        case .lernwerkstatt:
            return isPupilInLernwerkstatt(summary: summary)
        case .meister:
            return pupil.effectiveRank(forSubject: subjectCode) == .meister
        case .geselle:
            return pupil.effectiveRank(forSubject: subjectCode) == .geselle
        case .lehrling:
            return pupil.effectiveRank(forSubject: subjectCode) == .lehrling
        }
    }

    return filtered.sorted { lhs, rhs in
        let lhsSummary = rowSummaries[lhs.id] ?? .empty
        let rhsSummary = rowSummaries[rhs.id] ?? .empty

        let primaryDifference: Int
        switch sortMode {
        case .name:
            primaryDifference = 0
        case .rank:
            primaryDifference =
                rankSortWeight(rhs.effectiveRank(forSubject: subjectCode)) -
                rankSortWeight(lhs.effectiveRank(forSubject: subjectCode))
        case .green:
            primaryDifference = rhsSummary.greenCount - lhsSummary.greenCount
        case .yellow:
            primaryDifference = rhsSummary.yellowCount - lhsSummary.yellowCount
        case .red:
            primaryDifference = rhsSummary.redCount - lhsSummary.redCount
        case .timeout:
            primaryDifference = rhsSummary.timeoutCount - lhsSummary.timeoutCount
        case .incidents:
            primaryDifference = pupilIncidentScore(summary: rhsSummary) - pupilIncidentScore(summary: lhsSummary)
        }

        if primaryDifference != 0 {
            return primaryDifference < 0
        }

        let nameOrder = compareGermanNames(lhs.fullName, rhs.fullName)
        if nameOrder != .orderedSame {
            return nameOrder == .orderedAscending
        }
        return lhs.id < rhs.id
    }
}
