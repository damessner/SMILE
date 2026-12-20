import Foundation

enum TeachingGroupFilterMode: String, Equatable, CaseIterable {
    case myGroup
    case all
}

struct TeachingGroupScope: Equatable {
    /// True when at least one pupil in the class has teacher assignments for the active subject.
    let isSplit: Bool
    /// True when the subject is split and the current teacher is assigned a strict subset of pupils.
    let canFilter: Bool
    /// True when filtering is available and the active toggle mode is `.myGroup`.
    let isGroupFilterActive: Bool
    /// Number of pupils assigned to the current teacher for the active subject.
    let myGroupCount: Int
    /// Total number of pupils in the class.
    let totalCount: Int
    /// Pupils scoped to the active teaching group when active, otherwise the full class.
    let scopedPupils: [PupilWithData]
}

/// Pure helpers for split-subject teaching-group detection, filtering, and search.
/// Mirrors `client/src/lib/teachingGroups.ts` and Android `TeachingGroupFilter.kt`.
enum TeachingGroupFilter {
    /// Returns the trimmed teaching-group label for a pupil in the given subject, or `nil`.
    static func groupLabel(for pupil: PupilWithData, subjectCode: String?) -> String? {
        guard let code = subjectCode, !code.isEmpty,
              let raw = pupil.assignedGroups?[code] else {
            return nil
        }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    /// Detects whether the active subject is split into teaching groups for this class.
    static func isSubjectSplit(pupils: [PupilWithData], subjectCode: String?) -> Bool {
        guard let code = subjectCode, !code.isEmpty else { return false }
        return pupils.contains { pupil in
            guard let assigned = pupil.assignedTeachers?[code] else { return false }
            return !assigned.isEmpty
        }
    }

    /// Resolves teaching-group filtering state and the scoped pupil list for daily views.
    /// Falls back to the full class when the subject is not split, the teacher has no
    /// `teacherId`, or the teacher's assignment is not a strict subset (`0 < my < total`).
    static func resolveScope(
        pupils: [PupilWithData],
        subjectCode: String?,
        teacherId: Int?,
        mode: TeachingGroupFilterMode
    ) -> TeachingGroupScope {
        let totalCount = pupils.count
        let isSplit = isSubjectSplit(pupils: pupils, subjectCode: subjectCode)

        guard isSplit, let code = subjectCode, !code.isEmpty, let tid = teacherId else {
            return TeachingGroupScope(
                isSplit: isSplit,
                canFilter: false,
                isGroupFilterActive: false,
                myGroupCount: 0,
                totalCount: totalCount,
                scopedPupils: pupils
            )
        }

        let myGroupPupils = pupils.filter { pupil in
            pupil.assignedTeachers?[code]?.contains(tid) == true
        }
        let myGroupCount = myGroupPupils.count
        let canFilter = myGroupCount > 0 && myGroupCount < totalCount
        let isGroupFilterActive = canFilter && mode == .myGroup

        return TeachingGroupScope(
            isSplit: isSplit,
            canFilter: canFilter,
            isGroupFilterActive: isGroupFilterActive,
            myGroupCount: myGroupCount,
            totalCount: totalCount,
            scopedPupils: isGroupFilterActive ? myGroupPupils : pupils
        )
    }

    /// Matches a pupil against a search query by full name or active subject group label.
    static func matchesSearch(pupil: PupilWithData, query: String, subjectCode: String?) -> Bool {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return true }
        if pupil.fullName.localizedCaseInsensitiveContains(trimmed) { return true }
        if let label = groupLabel(for: pupil, subjectCode: subjectCode),
           label.localizedCaseInsensitiveContains(trimmed) {
            return true
        }
        return false
    }
}
