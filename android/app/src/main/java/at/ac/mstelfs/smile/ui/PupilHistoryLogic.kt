package at.ac.mstelfs.smile.ui

import at.ac.mstelfs.smile.data.ClassCardItem
import at.ac.mstelfs.smile.data.PupilBehaviorActionItem
import at.ac.mstelfs.smile.data.TimeoutIncident
import at.ac.mstelfs.smile.data.User
import java.text.Collator
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeParseException
import java.util.Locale

enum class PupilHistoryEntryType(val apiKey: String, val label: String) {
    Green("green", "Grün"),
    Yellow("yellow", "Gelb"),
    Red("red", "Rot"),
    Timeout("timeout", "Time-Out"),
    Cooldown("cooldown", "Cool-Down"),
}

data class PupilHistoryTagOption(
    val id: String,
    val label: String,
)

data class PupilHistoryFilterState(
    val types: Set<PupilHistoryEntryType> = emptySet(),
    val startDate: LocalDate? = null,
    val endDate: LocalDate? = null,
    val tagId: String = "",
    val query: String = "",
) {
    val hasActiveFilters: Boolean
        get() = types.isNotEmpty() ||
            startDate != null ||
            endDate != null ||
            tagId.isNotEmpty() ||
            query.trim().isNotEmpty()

    val activeFilterCount: Int
        get() {
            var count = 0
            if (types.isNotEmpty()) count += 1
            if (startDate != null) count += 1
            if (endDate != null) count += 1
            if (tagId.isNotEmpty()) count += 1
            if (query.trim().isNotEmpty()) count += 1
            return count
        }

    fun toggleType(type: PupilHistoryEntryType): PupilHistoryFilterState {
        val next = if (type in types) types - type else types + type
        return copy(types = next)
    }

    fun reset(): PupilHistoryFilterState = PupilHistoryFilterState()
}

data class FilteredPupilHistory(
    val cards: List<ClassCardItem>,
    val timeouts: List<TimeoutIncident>,
)

object PupilHistoryLogic {
    private val HEADMASTER_SHORTNAMES = setOf("SLC", "MED")

    /**
     * Mirrors server authorization rules in `server/src/routes/pupils.ts:L428-L437`.
     */
    fun canRecordMeasure(user: User?, isReadOnly: Boolean, isArchived: Boolean): Boolean {
        if (isReadOnly || isArchived) return false
        if (user == null || user.role == "pupil") return false
        return true
    }

    /**
     * Mirrors server authorization rules in `server/src/routes/pupils.ts:L545-L552`
     * and `server/src/lib/guards.ts:L94-L103`.
     */
    fun canDeleteMeasure(
        user: User?,
        action: PupilBehaviorActionItem,
        isReadOnly: Boolean,
        isArchived: Boolean,
        isKv: Boolean,
    ): Boolean {
        if (isReadOnly || isArchived) return false
        if (user == null || user.role == "pupil") return false
        val isAdmin = user.role == "admin"
        val shortName = user.teacher?.shortName?.trim()?.uppercase(Locale.ROOT)
        val isHeadmaster = user.role == "headmaster" ||
            (shortName != null && shortName in HEADMASTER_SHORTNAMES)
        val teacherId = user.teacherId
        val isAuthor = teacherId != null && teacherId > 0 && action.teacherId == teacherId
        return isAuthor || isKv || isHeadmaster || isAdmin
    }

    /**
     * Extracts unique behavior tags present on the pupil's cards and time-outs,
     * sorted alphabetically in German locale (matching `PupilProfileModal.tsx:L138-L149`).
     */
    fun availableHistoryTags(
        cards: List<ClassCardItem>,
        timeouts: List<TimeoutIncident>,
    ): List<PupilHistoryTagOption> {
        val map = linkedMapOf<String, String>()
        for (c in cards) {
            val id = c.tagId
            val label = c.tagLabel
            if (!id.isNullOrBlank() && !label.isNullOrBlank()) {
                map[id] = label
            }
        }
        for (ti in timeouts) {
            val id = ti.tagId
            val label = ti.tagLabel
            if (!id.isNullOrBlank() && !label.isNullOrBlank()) {
                map[id] = label
            }
        }
        val collator = Collator.getInstance(Locale.GERMAN)
        return map.entries
            .map { (id, label) -> PupilHistoryTagOption(id = id, label = label) }
            .sortedWith { a, b -> collator.compare(a.label, b.label) }
    }

    /**
     * Filters cards and time-outs consistently with `client/src/components/PupilProfileModal.tsx:L172-L228`.
     */
    fun filterHistory(
        cards: List<ClassCardItem>,
        timeouts: List<TimeoutIncident>,
        filter: PupilHistoryFilterState,
        zoneId: ZoneId = ZoneId.systemDefault(),
    ): FilteredPupilHistory {
        val startMs = filter.startDate?.atStartOfDay(zoneId)?.toInstant()?.toEpochMilli()
        val endMs = filter.endDate?.plusDays(1)?.atStartOfDay(zoneId)?.toInstant()?.toEpochMilli()?.minus(1L)
        val q = filter.query.trim().lowercase(Locale.ROOT)
        val typeKeys = if (filter.types.isNotEmpty()) filter.types.map { it.apiKey }.toSet() else null

        fun matchesDate(tsStr: String): Boolean {
            if (startMs == null && endMs == null) return true
            val ms = parseTimestampMillis(tsStr) ?: return true
            if (startMs != null && ms < startMs) return false
            if (endMs != null && ms > endMs) return false
            return true
        }

        val nextCards = cards.filter { c ->
            if (typeKeys != null && c.cardType !in typeKeys) return@filter false
            if (!matchesDate(c.createdAt)) return@filter false
            if (filter.tagId.isNotEmpty() && c.tagId != filter.tagId) return@filter false
            if (q.isNotEmpty()) {
                val hay = listOf(
                    c.note.orEmpty(),
                    c.tagLabel.orEmpty(),
                    c.teacherShort.orEmpty(),
                    c.teacherName.orEmpty(),
                    c.cardType,
                ).joinToString(" ").lowercase(Locale.ROOT)
                if (!hay.contains(q)) return@filter false
            }
            true
        }

        val nextTimeouts = timeouts.filter { ti ->
            val entryType = if (ti.kind == "cooldown") "cooldown" else "timeout"
            if (typeKeys != null && entryType !in typeKeys) return@filter false
            if (!matchesDate(ti.sentAt)) return@filter false
            if (filter.tagId.isNotEmpty() && ti.tagId != filter.tagId) return@filter false
            if (q.isNotEmpty()) {
                val hay = listOf(
                    ti.taskAssignment,
                    ti.resolutionNote.orEmpty(),
                    ti.tagLabel.orEmpty(),
                    ti.sentByShort.orEmpty(),
                    entryType,
                ).joinToString(" ").lowercase(Locale.ROOT)
                if (!hay.contains(q)) return@filter false
            }
            true
        }

        return FilteredPupilHistory(cards = nextCards, timeouts = nextTimeouts)
    }

    internal fun parseTimestampMillis(iso: String): Long? {
        val trimmed = iso.trim()
        if (trimmed.isEmpty()) return null
        return try {
            Instant.parse(trimmed).toEpochMilli()
        } catch (_: DateTimeParseException) {
            try {
                OffsetDateTime.parse(trimmed).toInstant().toEpochMilli()
            } catch (_: DateTimeParseException) {
                null
            }
        }
    }
}
