package at.ac.mstelfs.smile.ui

import android.content.Context
import androidx.compose.runtime.Immutable
import at.ac.mstelfs.smile.data.ApiClient
import at.ac.mstelfs.smile.data.AssessmentRank
import at.ac.mstelfs.smile.data.PupilWithData
import java.text.Collator
import java.util.Locale

enum class PupilSortMode(
    val storageKey: String,
    val label: String,
    val shortLabel: String,
) {
    Name("name", "Name (A–Z)", "Name (A–Z)"),
    Rank("rank", "Rang (Meister → Lehrling)", "Rang"),
    Green("green", "Grüne Karten (meiste zuerst)", "Grüne Karten"),
    Yellow("yellow", "Gelbe Karten (meiste zuerst)", "Gelbe Karten"),
    Red("red", "Rote Karten (meiste zuerst)", "Rote Karten"),
    Timeout("timeout", "Time-Outs (meiste zuerst)", "Time-Outs"),
    Incidents("incidents", "Gelb/Rot/Time-Out (meiste zuerst)", "Gelb/Rot/Time-Out");

    companion object {
        const val PREF_KEY = "schulalltag_pupil_sort_mode"

        fun fromStorageKey(key: String?): PupilSortMode =
            entries.firstOrNull { it.storageKey == key } ?: Name
    }
}

enum class SchulalltagPupilFilter(
    val label: String,
    val assessmentRank: AssessmentRank? = null,
) {
    All("Alle"),
    Flagged("Auffällig"),
    Lernwerkstatt("Lernwerkstatt"),
    Meister("Meister", AssessmentRank.Meister),
    Geselle("Geselle", AssessmentRank.Geselle),
    Lehrling("Lehrling", AssessmentRank.Lehrling);

    companion object {
        fun fromRank(rank: AssessmentRank?): SchulalltagPupilFilter = when (rank) {
            AssessmentRank.Meister -> Meister
            AssessmentRank.Geselle -> Geselle
            AssessmentRank.Lehrling -> Lehrling
            AssessmentRank.Ausstehend, null -> All
        }
    }
}

@Immutable
data class PupilFilterCounts(
    val all: Int = 0,
    val flagged: Int = 0,
    val lernwerkstatt: Int = 0,
    val meister: Int = 0,
    val geselle: Int = 0,
    val lehrling: Int = 0,
) {
    fun countFor(filter: SchulalltagPupilFilter): Int = when (filter) {
        SchulalltagPupilFilter.All -> all
        SchulalltagPupilFilter.Flagged -> flagged
        SchulalltagPupilFilter.Lernwerkstatt -> lernwerkstatt
        SchulalltagPupilFilter.Meister -> meister
        SchulalltagPupilFilter.Geselle -> geselle
        SchulalltagPupilFilter.Lehrling -> lehrling
    }
}

interface PupilSortPreferences {
    fun loadSortMode(): PupilSortMode
    fun saveSortMode(mode: PupilSortMode)
}

class InMemoryPupilSortPreferences(
    initialMode: PupilSortMode = PupilSortMode.Name,
) : PupilSortPreferences {
    private var current: PupilSortMode = initialMode

    override fun loadSortMode(): PupilSortMode = current

    override fun saveSortMode(mode: PupilSortMode) {
        current = mode
    }
}

class SharedPreferencesPupilSortPreferences(
    context: Context,
) : PupilSortPreferences {
    private val prefs = context.applicationContext.getSharedPreferences(
        ApiClient.PREFS_NAME,
        Context.MODE_PRIVATE,
    )

    override fun loadSortMode(): PupilSortMode =
        PupilSortMode.fromStorageKey(prefs.getString(PupilSortMode.PREF_KEY, null))

    override fun saveSortMode(mode: PupilSortMode) {
        prefs.edit().putString(PupilSortMode.PREF_KEY, mode.storageKey).apply()
    }
}

fun isPupilFlagged(summary: PupilRowSummary): Boolean =
    summary.yellowCount > 0 || summary.redCount > 0 || summary.activeIncident != null

fun isPupilInLernwerkstatt(summary: PupilRowSummary): Boolean =
    summary.activeIncident != null

fun pupilIncidentScore(summary: PupilRowSummary): Int =
    summary.yellowCount + summary.redCount + summary.timeoutCount

fun rankSortWeight(rank: AssessmentRank): Int = when (rank) {
    AssessmentRank.Meister -> 3
    AssessmentRank.Geselle -> 2
    AssessmentRank.Lehrling -> 1
    AssessmentRank.Ausstehend -> 0
}

fun computePupilFilterCounts(
    pupils: List<PupilWithData>,
    rowSummaries: Map<Int, PupilRowSummary>,
    subjectCode: String?,
): PupilFilterCounts {
    var flagged = 0
    var lernwerkstatt = 0
    var meister = 0
    var geselle = 0
    var lehrling = 0

    for (pupil in pupils) {
        val summary = rowSummaries[pupil.id] ?: PupilRowSummary.EMPTY
        if (isPupilFlagged(summary)) flagged++
        if (isPupilInLernwerkstatt(summary)) lernwerkstatt++
        when (pupil.effectiveRank(subjectCode)) {
            AssessmentRank.Meister -> meister++
            AssessmentRank.Geselle -> geselle++
            AssessmentRank.Lehrling -> lehrling++
            AssessmentRank.Ausstehend -> Unit
        }
    }

    return PupilFilterCounts(
        all = pupils.size,
        flagged = flagged,
        lernwerkstatt = lernwerkstatt,
        meister = meister,
        geselle = geselle,
        lehrling = lehrling,
    )
}

fun filterAndSortPupils(
    pupils: List<PupilWithData>,
    rowSummaries: Map<Int, PupilRowSummary>,
    subjectCode: String?,
    searchQuery: String,
    filter: SchulalltagPupilFilter,
    sortMode: PupilSortMode,
): List<PupilWithData> {
    val trimmedQuery = searchQuery.trim()
    val filtered = pupils.filter { pupil ->
        val matchesSearch = trimmedQuery.isEmpty() ||
            pupil.fullName.contains(trimmedQuery, ignoreCase = true)
        if (!matchesSearch) return@filter false

        val summary = rowSummaries[pupil.id] ?: PupilRowSummary.EMPTY
        when (filter) {
            SchulalltagPupilFilter.All -> true
            SchulalltagPupilFilter.Flagged -> isPupilFlagged(summary)
            SchulalltagPupilFilter.Lernwerkstatt -> isPupilInLernwerkstatt(summary)
            SchulalltagPupilFilter.Meister -> pupil.effectiveRank(subjectCode) == AssessmentRank.Meister
            SchulalltagPupilFilter.Geselle -> pupil.effectiveRank(subjectCode) == AssessmentRank.Geselle
            SchulalltagPupilFilter.Lehrling -> pupil.effectiveRank(subjectCode) == AssessmentRank.Lehrling
        }
    }

    val germanCollator = Collator.getInstance(Locale.GERMAN).apply {
        strength = Collator.PRIMARY
    }

    return filtered.sortedWith { lhs, rhs ->
        val lhsSummary = rowSummaries[lhs.id] ?: PupilRowSummary.EMPTY
        val rhsSummary = rowSummaries[rhs.id] ?: PupilRowSummary.EMPTY

        val primaryDiff = when (sortMode) {
            PupilSortMode.Name -> 0
            PupilSortMode.Rank ->
                rankSortWeight(rhs.effectiveRank(subjectCode)) -
                    rankSortWeight(lhs.effectiveRank(subjectCode))
            PupilSortMode.Green -> rhsSummary.greenCount - lhsSummary.greenCount
            PupilSortMode.Yellow -> rhsSummary.yellowCount - lhsSummary.yellowCount
            PupilSortMode.Red -> rhsSummary.redCount - lhsSummary.redCount
            PupilSortMode.Timeout -> rhsSummary.timeoutCount - lhsSummary.timeoutCount
            PupilSortMode.Incidents ->
                pupilIncidentScore(rhsSummary) - pupilIncidentScore(lhsSummary)
        }

        if (primaryDiff != 0) {
            primaryDiff
        } else {
            val nameCmp = germanCollator.compare(lhs.fullName, rhs.fullName)
            if (nameCmp != 0) nameCmp else lhs.id.compareTo(rhs.id)
        }
    }
}
