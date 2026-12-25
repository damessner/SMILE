package at.ac.mstelfs.smile.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import at.ac.mstelfs.smile.data.PupilBehaviorProfile
import at.ac.mstelfs.smile.data.PupilCardStat
import at.ac.mstelfs.smile.data.SmileApi
import at.ac.mstelfs.smile.data.StatisticsIncidentItem
import at.ac.mstelfs.smile.data.StatisticsResponse
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.temporal.TemporalAdjusters
import java.util.concurrent.atomic.AtomicLong

const val DEFAULT_PUPIL_PAGE_SIZE = 100
const val DEFAULT_INCIDENT_PAGE_SIZE = 50

enum class StatsDatePreset(val label: String) {
    All("Gesamt"),
    Week("Diese Woche"),
    Last30("Letzte 30 Tage"),
    SchoolYear("Schuljahr"),
    Custom("Benutzerdefiniert"),
}

enum class PupilFilter(val label: String) {
    All("Alle"),
    HasCards("Mit Einträgen"),
    Green("Grün"),
    Yellow("Gelb"),
    Red("Rot"),
    Timeout("Time-Out"),
    Cooldown("Cool-Down"),
}

internal val statsIsoDateFormatter: DateTimeFormatter = DateTimeFormatter.ISO_LOCAL_DATE

fun computePresetBounds(
    preset: StatsDatePreset,
    today: LocalDate = LocalDate.now(),
): Pair<LocalDate?, LocalDate?> = when (preset) {
    StatsDatePreset.All -> null to null
    StatsDatePreset.Week -> today.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY)) to today
    StatsDatePreset.Last30 -> today.minusDays(29) to today
    StatsDatePreset.SchoolYear -> {
        val startYear = if (today.monthValue >= 9) today.year else today.year - 1
        LocalDate.of(startYear, 9, 1) to today
    }
    StatsDatePreset.Custom -> today.minusDays(29) to today
}

fun filterPupilCardStats(
    pupils: List<PupilCardStat>,
    searchQuery: String,
    pupilFilter: PupilFilter,
): List<PupilCardStat> = pupils.filter { p ->
    val matchesSearch = searchQuery.isEmpty() ||
        p.fullName.contains(searchQuery, ignoreCase = true) ||
        p.className.contains(searchQuery, ignoreCase = true)
    if (!matchesSearch) return@filter false
    when (pupilFilter) {
        PupilFilter.All -> true
        PupilFilter.HasCards -> p.total > 0
        PupilFilter.Green -> p.green > 0
        PupilFilter.Yellow -> p.yellow > 0
        PupilFilter.Red -> p.red > 0
        PupilFilter.Timeout -> p.timeout > 0
        PupilFilter.Cooldown -> p.cooldown > 0
    }
}

data class IncidentDrilldownState(
    val title: String,
    val subtitle: String,
    val classId: String,
    val cardType: String? = null,
    val startDate: String? = null,
    val endDate: String? = null,
    val items: List<StatisticsIncidentItem> = emptyList(),
    val total: Int = 0,
    val hasMore: Boolean = false,
    val isLoading: Boolean = false,
    val isLoadingMore: Boolean = false,
    val errorMessage: String? = null,
)

data class PupilProfileSheetState(
    val pupil: PupilCardStat,
    val profile: PupilBehaviorProfile? = null,
    val isLoading: Boolean = false,
    val errorMessage: String? = null,
)

data class StatisticsUiState(
    val selectedClassId: String = "all",
    val stats: StatisticsResponse? = null,
    val isLoading: Boolean = false,
    val errorMessage: String? = null,
    val searchQuery: String = "",
    val pupilFilter: PupilFilter = PupilFilter.All,
    val datePreset: StatsDatePreset = StatsDatePreset.All,
    val customStartDate: LocalDate = LocalDate.now().minusDays(29),
    val customEndDate: LocalDate = LocalDate.now(),
    val visiblePupilLimit: Int = DEFAULT_PUPIL_PAGE_SIZE,
    val loadedClassId: String? = null,
    val startDate: String? = null,
    val endDate: String? = null,
    val loadedStartDate: String? = null,
    val loadedEndDate: String? = null,
    val incidentDrilldown: IncidentDrilldownState? = null,
    val pupilProfileSheet: PupilProfileSheetState? = null,
)

class StatisticsViewModel(
    private val api: SmileApi,
) : ViewModel() {

    private val _uiState = MutableStateFlow(StatisticsUiState())
    val uiState: StateFlow<StatisticsUiState> = _uiState.asStateFlow()

    private val incidentRequestSeq = AtomicLong(0L)
    private val profileRequestSeq = AtomicLong(0L)

    suspend fun ensureLoaded() {
        val current = _uiState.value
        if (
            current.loadedClassId == current.selectedClassId &&
            current.loadedStartDate == current.startDate &&
            current.loadedEndDate == current.endDate &&
            current.stats != null
        ) {
            return
        }
        loadStatistics(current.selectedClassId, current.startDate, current.endDate)
    }

    suspend fun loadStatistics(
        classId: String = _uiState.value.selectedClassId,
        startDate: String? = _uiState.value.startDate,
        endDate: String? = _uiState.value.endDate,
    ) {
        _uiState.update { it.copy(isLoading = true, errorMessage = null) }
        try {
            val loaded = api.getStatistics(classId, startDate, endDate)
            _uiState.update { state ->
                if (
                    state.selectedClassId == classId &&
                    state.startDate == startDate &&
                    state.endDate == endDate
                ) {
                    state.copy(
                        stats = loaded,
                        loadedClassId = classId,
                        loadedStartDate = startDate,
                        loadedEndDate = endDate,
                    )
                } else {
                    state
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _uiState.update { it.copy(errorMessage = e.localizedMessage ?: "Fehler beim Laden der Statistik.") }
        } finally {
            _uiState.update { it.copy(isLoading = false) }
        }
    }

    fun selectClass(classId: String) {
        _uiState.update {
            it.copy(
                selectedClassId = classId,
                visiblePupilLimit = DEFAULT_PUPIL_PAGE_SIZE,
            )
        }
    }

    fun selectDatePreset(preset: StatsDatePreset, today: LocalDate = LocalDate.now()) {
        _uiState.update { state ->
            val (start, end) = when (preset) {
                StatsDatePreset.All -> null to null
                StatsDatePreset.Custom -> state.customStartDate.format(statsIsoDateFormatter) to state.customEndDate.format(statsIsoDateFormatter)
                else -> {
                    val (s, e) = computePresetBounds(preset, today)
                    s?.format(statsIsoDateFormatter) to e?.format(statsIsoDateFormatter)
                }
            }
            state.copy(
                datePreset = preset,
                startDate = start,
                endDate = end,
                visiblePupilLimit = DEFAULT_PUPIL_PAGE_SIZE,
            )
        }
    }

    fun updateCustomDateRange(start: LocalDate, end: LocalDate) {
        val normalizedStart = if (start.isAfter(end)) end else start
        val normalizedEnd = if (end.isBefore(start)) start else end
        _uiState.update { state ->
            state.copy(
                datePreset = StatsDatePreset.Custom,
                customStartDate = normalizedStart,
                customEndDate = normalizedEnd,
                startDate = normalizedStart.format(statsIsoDateFormatter),
                endDate = normalizedEnd.format(statsIsoDateFormatter),
                visiblePupilLimit = DEFAULT_PUPIL_PAGE_SIZE,
            )
        }
    }

    fun setDateRange(startDate: String?, endDate: String?) {
        _uiState.update { it.copy(startDate = startDate, endDate = endDate) }
    }

    fun updateSearchQuery(query: String) {
        _uiState.update {
            it.copy(
                searchQuery = query,
                visiblePupilLimit = DEFAULT_PUPIL_PAGE_SIZE,
            )
        }
    }

    fun selectPupilFilter(filter: PupilFilter) {
        _uiState.update {
            it.copy(
                pupilFilter = filter,
                visiblePupilLimit = DEFAULT_PUPIL_PAGE_SIZE,
            )
        }
    }

    fun loadMorePupils(pageSize: Int = DEFAULT_PUPIL_PAGE_SIZE) {
        _uiState.update { it.copy(visiblePupilLimit = it.visiblePupilLimit + pageSize) }
    }

    suspend fun openIncidentDrilldown(
        title: String,
        subtitle: String,
        classId: String,
        cardType: String? = null,
    ) {
        val state = _uiState.value
        val requestId = incidentRequestSeq.incrementAndGet()
        val startDate = state.startDate
        val endDate = state.endDate
        _uiState.update {
            it.copy(
                incidentDrilldown = IncidentDrilldownState(
                    title = title,
                    subtitle = subtitle,
                    classId = classId,
                    cardType = cardType,
                    startDate = startDate,
                    endDate = endDate,
                    isLoading = true,
                ),
            )
        }
        try {
            val page = api.getStatisticsIncidents(
                classId = classId,
                startDate = startDate,
                endDate = endDate,
                cardType = cardType,
                limit = DEFAULT_INCIDENT_PAGE_SIZE,
                offset = 0,
            )
            if (incidentRequestSeq.get() != requestId) return
            _uiState.update { current ->
                val active = current.incidentDrilldown ?: return@update current
                current.copy(
                    incidentDrilldown = active.copy(
                        items = page.items,
                        total = page.total,
                        hasMore = page.hasMore,
                        isLoading = false,
                        errorMessage = null,
                    ),
                )
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (incidentRequestSeq.get() != requestId) return
            _uiState.update { current ->
                val active = current.incidentDrilldown ?: return@update current
                current.copy(
                    incidentDrilldown = active.copy(
                        isLoading = false,
                        errorMessage = e.localizedMessage ?: "Vorfälle konnten nicht geladen werden.",
                    ),
                )
            }
        }
    }

    suspend fun retryIncidentDrilldown() {
        val active = _uiState.value.incidentDrilldown ?: return
        openIncidentDrilldown(
            title = active.title,
            subtitle = active.subtitle,
            classId = active.classId,
            cardType = active.cardType,
        )
    }

    suspend fun loadMoreIncidents() {
        val active = _uiState.value.incidentDrilldown ?: return
        if (active.isLoading || active.isLoadingMore || !active.hasMore) return
        val requestId = incidentRequestSeq.get()
        _uiState.update { current ->
            val sheet = current.incidentDrilldown ?: return@update current
            current.copy(incidentDrilldown = sheet.copy(isLoadingMore = true, errorMessage = null))
        }
        try {
            val page = api.getStatisticsIncidents(
                classId = active.classId,
                startDate = active.startDate,
                endDate = active.endDate,
                cardType = active.cardType,
                limit = DEFAULT_INCIDENT_PAGE_SIZE,
                offset = active.items.size,
            )
            if (incidentRequestSeq.get() != requestId) return
            _uiState.update { current ->
                val sheet = current.incidentDrilldown ?: return@update current
                val existingKeys = sheet.items.map { "${it.source}:${it.id}" }.toSet()
                val merged = sheet.items + page.items.filter { "${it.source}:${it.id}" !in existingKeys }
                current.copy(
                    incidentDrilldown = sheet.copy(
                        items = merged,
                        total = page.total,
                        hasMore = page.hasMore,
                        isLoadingMore = false,
                        errorMessage = null,
                    ),
                )
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (incidentRequestSeq.get() != requestId) return
            _uiState.update { current ->
                val sheet = current.incidentDrilldown ?: return@update current
                current.copy(
                    incidentDrilldown = sheet.copy(
                        isLoadingMore = false,
                        errorMessage = e.localizedMessage ?: "Weitere Vorfälle konnten nicht geladen werden.",
                    ),
                )
            }
        }
    }

    fun closeIncidentDrilldown() {
        incidentRequestSeq.incrementAndGet()
        _uiState.update { it.copy(incidentDrilldown = null) }
    }

    suspend fun openPupilProfile(pupil: PupilCardStat) {
        val requestId = profileRequestSeq.incrementAndGet()
        _uiState.update {
            it.copy(
                pupilProfileSheet = PupilProfileSheetState(
                    pupil = pupil,
                    isLoading = true,
                ),
            )
        }
        try {
            val loaded = api.getPupilBehaviorProfile(pupil.id)
            if (profileRequestSeq.get() != requestId) return
            _uiState.update { current ->
                val active = current.pupilProfileSheet ?: return@update current
                current.copy(
                    pupilProfileSheet = active.copy(
                        profile = loaded,
                        isLoading = false,
                        errorMessage = null,
                    ),
                )
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (profileRequestSeq.get() != requestId) return
            _uiState.update { current ->
                val active = current.pupilProfileSheet ?: return@update current
                current.copy(
                    pupilProfileSheet = active.copy(
                        isLoading = false,
                        errorMessage = e.localizedMessage ?: "Schülerprofil konnte nicht geladen werden.",
                    ),
                )
            }
        }
    }

    suspend fun retryPupilProfile() {
        val active = _uiState.value.pupilProfileSheet ?: return
        openPupilProfile(active.pupil)
    }

    fun closePupilProfile() {
        profileRequestSeq.incrementAndGet()
        _uiState.update { it.copy(pupilProfileSheet = null) }
    }

    companion object {
        fun factory(api: SmileApi): ViewModelProvider.Factory = object : ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T : ViewModel> create(modelClass: Class<T>): T {
                return StatisticsViewModel(api) as T
            }
        }
    }
}
