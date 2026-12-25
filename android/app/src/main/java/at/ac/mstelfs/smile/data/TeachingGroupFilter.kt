package at.ac.mstelfs.smile.data

enum class TeachingGroupFilterMode {
    MY_GROUP,
    ALL,
}

data class TeachingGroupScope(
    /** True when at least one pupil in the class has teacher assignments for the active subject. */
    val isSplit: Boolean,
    /** True when the subject is split and the current teacher is assigned a strict subset of pupils. */
    val canFilter: Boolean,
    /** True when filtering is available and the active toggle mode is [TeachingGroupFilterMode.MY_GROUP]. */
    val isGroupFilterActive: Boolean,
    /** Number of pupils assigned to the current teacher for the active subject. */
    val myGroupCount: Int,
    /** Total number of pupils in the class. */
    val totalCount: Int,
    /** Pupils scoped to the active teaching group when active, otherwise the full class. */
    val scopedPupils: List<PupilWithData>,
)

/**
 * Pure helpers for split-subject teaching-group detection, filtering, and search.
 * Mirrors `client/src/lib/teachingGroups.ts` and iOS `TeachingGroupFilter.swift`.
 */
object TeachingGroupFilter {
    /** Returns the trimmed teaching-group label for a pupil in the given subject, or `null`. */
    fun groupLabel(pupil: PupilWithData, subjectCode: String?): String? {
        if (subjectCode.isNullOrEmpty()) return null
        val raw = pupil.assignedGroups?.get(subjectCode) ?: return null
        val trimmed = raw.trim()
        return trimmed.ifEmpty { null }
    }

    /** Detects whether the active subject is split into teaching groups for this class. */
    fun isSubjectSplit(pupils: List<PupilWithData>, subjectCode: String?): Boolean {
        if (subjectCode.isNullOrEmpty()) return false
        return pupils.any { pupil ->
            !pupil.assignedTeachers?.get(subjectCode).isNullOrEmpty()
        }
    }

    /**
     * Resolves teaching-group filtering state and the scoped pupil list for daily views.
     * Falls back to the full class when the subject is not split, the teacher has no
     * `teacherId`, or the teacher's assignment is not a strict subset (`0 < my < total`).
     */
    fun resolveScope(
        pupils: List<PupilWithData>,
        subjectCode: String?,
        teacherId: Int?,
        mode: TeachingGroupFilterMode,
    ): TeachingGroupScope {
        val totalCount = pupils.size
        val isSplit = isSubjectSplit(pupils, subjectCode)

        if (!isSplit || subjectCode.isNullOrEmpty() || teacherId == null) {
            return TeachingGroupScope(
                isSplit = isSplit,
                canFilter = false,
                isGroupFilterActive = false,
                myGroupCount = 0,
                totalCount = totalCount,
                scopedPupils = pupils,
            )
        }

        val myGroupPupils = pupils.filter { pupil ->
            pupil.assignedTeachers?.get(subjectCode)?.contains(teacherId) == true
        }
        val myGroupCount = myGroupPupils.size
        val canFilter = myGroupCount in 1 until totalCount
        val isGroupFilterActive = canFilter && mode == TeachingGroupFilterMode.MY_GROUP

        return TeachingGroupScope(
            isSplit = isSplit,
            canFilter = canFilter,
            isGroupFilterActive = isGroupFilterActive,
            myGroupCount = myGroupCount,
            totalCount = totalCount,
            scopedPupils = if (isGroupFilterActive) myGroupPupils else pupils,
        )
    }

    /** Matches a pupil against a search query by full name or active subject group label. */
    fun matchesSearch(pupil: PupilWithData, query: String, subjectCode: String?): Boolean {
        val trimmed = query.trim()
        if (trimmed.isEmpty()) return true
        if (pupil.fullName.contains(trimmed, ignoreCase = true)) return true
        val label = groupLabel(pupil, subjectCode)
        return label != null && label.contains(trimmed, ignoreCase = true)
    }
}
