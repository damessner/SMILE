package at.ac.mstelfs.smile.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import at.ac.mstelfs.smile.data.PupilBehaviorProfile
import at.ac.mstelfs.smile.data.SmileApi
import at.ac.mstelfs.smile.data.StatisticsIncidentItem
import at.ac.mstelfs.smile.data.StatisticsResponse
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

internal const val DRILLDOWN_PAGE_LIMIT = 50
internal const val DRILLDOWN_SEARCH_DEBOUNCE_MS = 200L

enum class PupilFilter(val label: String) {
    All("Alle"),
    HasCards("Mit Einträgen"),
    Green("Grün"),
    Yellow("Gelb"),
    Red("Rot"),
    Timeout("Time-Out"),
}

data class StatisticsDrilldownFilter(
    val title: String,
    val contextChipLabel: String? = null,
    val classIdOverride: String? = null,
    val classNameOverride: String? = null,
    val cardType: String? = null,
    val tagId: String? = null,
    val tagLabel: String? = null,
    val weekday: Int? = null,
    val period: Int? = null,
)

data class StatisticsCsvExportResult(
    val fileName: String,
    val content: String,
    val rowCount: Int,
    val truncated: Boolean,
    val notice: String? = null,
)

data class StatisticsUiState(
    val selectedClassId: String = "all",
    val stats: StatisticsResponse? = null,
    val isLoading: Boolean = false,
    val errorMessage: String? = null,
    val searchQuery: String = "",
    val pupilFilter: PupilFilter = PupilFilter.All,
    val loadedClassId: String? = null,
    val startDate: String? = null,
    val endDate: String? = null,
    val loadedStartDate: String? = null,
    val loadedEndDate: String? = null,
    // Drill-down bottom sheet state
    val drilldownFilter: StatisticsDrilldownFilter? = null,
    val drilldownItems: List<StatisticsIncidentItem> = emptyList(),
    val drilldownTotal: Int = 0,
    val drilldownHasMore: Boolean = false,
    val drilldownLoading: Boolean = false,
    val drilldownLoadingMore: Boolean = false,
    val drilldownError: String? = null,
    val drilldownSearchQuery: String = "",
    val drilldownExporting: Boolean = false,
    val drilldownExportNotice: String? = null,
    val drilldownExportError: String? = null,
    // Pupil behavior profile sheet state
    val selectedPupilId: Int? = null,
    val selectedPupilFallbackName: String? = null,
    val selectedPupilFallbackClassName: String? = null,
    val pupilProfile: PupilBehaviorProfile? = null,
    val pupilProfileLoading: Boolean = false,
    val pupilProfileError: String? = null,
)

class StatisticsViewModel(
    private val api: SmileApi,
    private val scopeOverride: CoroutineScope? = null,
    private val searchDebounceMs: Long = DRILLDOWN_SEARCH_DEBOUNCE_MS,
) : ViewModel() {

    private val workScope: CoroutineScope
        get() = scopeOverride ?: viewModelScope

    private val _uiState = MutableStateFlow(StatisticsUiState())
    val uiState: StateFlow<StatisticsUiState> = _uiState.asStateFlow()

    private var drilldownGeneration: Long = 0L
    private var drilldownJob: Job? = null
    private var drilldownDebounceJob: Job? = null

    private var exportGeneration: Long = 0L
    private var exportJob: Job? = null

    private var pupilProfileGeneration: Long = 0L
    private var pupilProfileJob: Job? = null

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
            _uiState.update { it.copy(errorMessage = e.localizedMessage) }
        } finally {
            _uiState.update { it.copy(isLoading = false) }
        }
    }

    fun selectClass(classId: String) {
        if (_uiState.value.selectedClassId == classId) return
        cancelInFlightDrilldownAndExport()
        _uiState.update {
            it.copy(
                selectedClassId = classId,
                drilldownFilter = null,
                drilldownItems = emptyList(),
                drilldownTotal = 0,
                drilldownHasMore = false,
                drilldownLoading = false,
                drilldownLoadingMore = false,
                drilldownError = null,
                drilldownSearchQuery = "",
                drilldownExporting = false,
                drilldownExportNotice = null,
                drilldownExportError = null,
            )
        }
    }

    fun setDateRange(startDate: String?, endDate: String?) {
        val current = _uiState.value
        if (current.startDate == startDate && current.endDate == endDate) return
        cancelInFlightDrilldownAndExport()
        _uiState.update {
            it.copy(
                startDate = startDate,
                endDate = endDate,
                drilldownFilter = null,
                drilldownItems = emptyList(),
                drilldownTotal = 0,
                drilldownHasMore = false,
                drilldownLoading = false,
                drilldownLoadingMore = false,
                drilldownError = null,
                drilldownSearchQuery = "",
                drilldownExporting = false,
                drilldownExportNotice = null,
                drilldownExportError = null,
            )
        }
    }

    fun updateSearchQuery(query: String) {
        _uiState.update { it.copy(searchQuery = query) }
    }

    fun selectPupilFilter(filter: PupilFilter) {
        _uiState.update { it.copy(pupilFilter = filter) }
    }

    // MARK: - Drill-down bottom sheet

    fun openDrilldown(filter: StatisticsDrilldownFilter) {
        cancelInFlightDrilldownAndExport()
        val generation = drilldownGeneration
        _uiState.update {
            it.copy(
                drilldownFilter = filter,
                drilldownItems = emptyList(),
                drilldownTotal = 0,
                drilldownHasMore = false,
                drilldownLoading = true,
                drilldownLoadingMore = false,
                drilldownError = null,
                drilldownSearchQuery = "",
                drilldownExporting = false,
                drilldownExportNotice = null,
                drilldownExportError = null,
            )
        }
        drilldownJob = workScope.launch {
            fetchDrilldownPage(filter = filter, query = "", offset = 0, append = false, generation = generation)
        }
    }

    fun closeDrilldown() {
        cancelInFlightDrilldownAndExport()
        _uiState.update {
            it.copy(
                drilldownFilter = null,
                drilldownItems = emptyList(),
                drilldownTotal = 0,
                drilldownHasMore = false,
                drilldownLoading = false,
                drilldownLoadingMore = false,
                drilldownError = null,
                drilldownSearchQuery = "",
                drilldownExporting = false,
                drilldownExportNotice = null,
                drilldownExportError = null,
            )
        }
    }

    fun updateDrilldownSearchQuery(query: String) {
        val filter = _uiState.value.drilldownFilter ?: return
        if (_uiState.value.drilldownSearchQuery == query) return
        cancelInFlightExport()
        drilldownDebounceJob?.cancel()
        drilldownJob?.cancel()
        val generation = ++drilldownGeneration
        _uiState.update {
            it.copy(
                drilldownSearchQuery = query,
                drilldownError = null,
                drilldownExporting = false,
                drilldownExportNotice = null,
                drilldownExportError = null,
            )
        }
        drilldownDebounceJob = workScope.launch {
            if (searchDebounceMs > 0L) {
                delay(searchDebounceMs)
            }
            if (generation != drilldownGeneration) return@launch
            _uiState.update { it.copy(drilldownLoading = true, drilldownLoadingMore = false, drilldownError = null) }
            fetchDrilldownPage(filter = filter, query = query, offset = 0, append = false, generation = generation)
        }
    }

    fun retryDrilldown() {
        val state = _uiState.value
        val filter = state.drilldownFilter ?: return
        drilldownDebounceJob?.cancel()
        drilldownJob?.cancel()
        val generation = ++drilldownGeneration
        _uiState.update { it.copy(drilldownLoading = true, drilldownLoadingMore = false, drilldownError = null) }
        drilldownJob = workScope.launch {
            fetchDrilldownPage(
                filter = filter,
                query = state.drilldownSearchQuery,
                offset = 0,
                append = false,
                generation = generation,
            )
        }
    }

    fun loadMoreDrilldown() {
        val state = _uiState.value
        val filter = state.drilldownFilter ?: return
        if (!state.drilldownHasMore || state.drilldownLoading || state.drilldownLoadingMore) return
        val generation = drilldownGeneration
        _uiState.update { it.copy(drilldownLoadingMore = true, drilldownError = null) }
        drilldownJob = workScope.launch {
            fetchDrilldownPage(
                filter = filter,
                query = state.drilldownSearchQuery,
                offset = state.drilldownItems.size,
                append = true,
                generation = generation,
            )
        }
    }

    private suspend fun fetchDrilldownPage(
        filter: StatisticsDrilldownFilter,
        query: String,
        offset: Int,
        append: Boolean,
        generation: Long,
    ) {
        val state = _uiState.value
        val effectiveClassId = filter.classIdOverride ?: state.selectedClassId
        try {
            val res = api.getStatisticsIncidents(
                classId = effectiveClassId,
                startDate = state.startDate,
                endDate = state.endDate,
                cardType = filter.cardType,
                tagId = filter.tagId,
                weekday = filter.weekday,
                period = filter.period,
                q = query.trim().takeIf { it.isNotEmpty() },
                limit = DRILLDOWN_PAGE_LIMIT,
                offset = offset,
            )
            if (generation != drilldownGeneration) return
            _uiState.update { current ->
                val nextItems = if (append) {
                    val seen = current.drilldownItems.mapTo(HashSet()) { it.compositeKey }
                    current.drilldownItems + res.items.filter { seen.add(it.compositeKey) }
                } else {
                    res.items
                }
                current.copy(
                    drilldownItems = nextItems,
                    drilldownTotal = res.total,
                    drilldownHasMore = res.hasMore,
                    drilldownLoading = false,
                    drilldownLoadingMore = false,
                    drilldownError = null,
                )
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (generation != drilldownGeneration) return
            _uiState.update {
                it.copy(
                    drilldownLoading = false,
                    drilldownLoadingMore = false,
                    drilldownError = e.localizedMessage ?: "Die Vorfälle konnten nicht geladen werden.",
                )
            }
        }
    }

    // MARK: - Paginated CSV export (up to 2,000 rows)

    fun exportDrilldownCsv(onReady: (StatisticsCsvExportResult) -> Unit) {
        val state = _uiState.value
        val filter = state.drilldownFilter ?: return
        if (state.drilldownExporting || state.drilldownLoading || state.drilldownTotal == 0) return

        exportJob?.cancel()
        val generation = ++exportGeneration
        _uiState.update {
            it.copy(
                drilldownExporting = true,
                drilldownExportNotice = null,
                drilldownExportError = null,
            )
        }
        exportJob = workScope.launch {
            val result = collectDrilldownCsv(
                filter = filter,
                classId = filter.classIdOverride ?: state.selectedClassId,
                startDate = state.startDate,
                endDate = state.endDate,
                query = state.drilldownSearchQuery,
                initialTotal = state.drilldownTotal,
                generation = generation,
            )
            if (result != null && generation == exportGeneration) {
                onReady(result)
            }
        }
    }

    private suspend fun collectDrilldownCsv(
        filter: StatisticsDrilldownFilter,
        classId: String,
        startDate: String?,
        endDate: String?,
        query: String,
        initialTotal: Int,
        generation: Long,
    ): StatisticsCsvExportResult? {
        try {
            val collected = mutableListOf<StatisticsIncidentItem>()
            val seen = HashSet<String>()
            var offset = 0
            var hasMore = true
            var totalReported = initialTotal

            while (hasMore && collected.size < INCIDENT_CSV_MAX_ROWS) {
                val res = api.getStatisticsIncidents(
                    classId = classId,
                    startDate = startDate,
                    endDate = endDate,
                    cardType = filter.cardType,
                    tagId = filter.tagId,
                    weekday = filter.weekday,
                    period = filter.period,
                    q = query.trim().takeIf { it.isNotEmpty() },
                    limit = INCIDENT_CSV_PAGE_LIMIT,
                    offset = offset,
                )
                if (generation != exportGeneration) return null
                totalReported = res.total
                if (res.items.isEmpty()) break
                res.items.forEach { item ->
                    if (seen.add(item.compositeKey)) {
                        collected.add(item)
                    }
                }
                offset += res.items.size
                hasMore = res.hasMore
            }

            if (generation != exportGeneration) return null

            val truncated = totalReported > INCIDENT_CSV_MAX_ROWS ||
                collected.size > INCIDENT_CSV_MAX_ROWS ||
                (hasMore && collected.size >= INCIDENT_CSV_MAX_ROWS)
            val exportRows = collected.take(INCIDENT_CSV_MAX_ROWS)

            if (exportRows.isEmpty()) {
                _uiState.update {
                    it.copy(
                        drilldownExporting = false,
                        drilldownExportNotice = "Keine Vorfälle für den Export vorhanden.",
                    )
                }
                return null
            }

            val csvContent = buildStatisticsIncidentsCsv(exportRows)
            val fileName = buildStatisticsCsvFilename(
                classId = classId,
                cardType = filter.cardType,
                weekday = filter.weekday,
                period = filter.period,
                tagId = filter.tagId,
                startDate = startDate,
                endDate = endDate,
            )
            val notice = if (truncated) formatCsvTruncationNotice(totalReported) else null
            _uiState.update {
                it.copy(
                    drilldownExporting = false,
                    drilldownExportNotice = notice,
                    drilldownExportError = null,
                )
            }
            return StatisticsCsvExportResult(
                fileName = fileName,
                content = csvContent,
                rowCount = exportRows.size,
                truncated = truncated,
                notice = notice,
            )
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (generation != exportGeneration) return null
            _uiState.update {
                it.copy(
                    drilldownExporting = false,
                    drilldownExportError = e.localizedMessage ?: "Der CSV-Export konnte nicht erstellt werden.",
                )
            }
            return null
        }
    }

    // MARK: - Pupil behavior profile sheet

    fun openPupilProfile(
        pupilId: Int,
        fallbackName: String? = null,
        fallbackClassName: String? = null,
    ) {
        pupilProfileJob?.cancel()
        val generation = ++pupilProfileGeneration
        _uiState.update {
            it.copy(
                selectedPupilId = pupilId,
                selectedPupilFallbackName = fallbackName,
                selectedPupilFallbackClassName = fallbackClassName,
                pupilProfile = null,
                pupilProfileLoading = true,
                pupilProfileError = null,
            )
        }
        pupilProfileJob = workScope.launch {
            fetchPupilProfile(pupilId = pupilId, generation = generation)
        }
    }

    fun retryPupilProfile() {
        val pupilId = _uiState.value.selectedPupilId ?: return
        pupilProfileJob?.cancel()
        val generation = ++pupilProfileGeneration
        _uiState.update { it.copy(pupilProfileLoading = true, pupilProfileError = null) }
        pupilProfileJob = workScope.launch {
            fetchPupilProfile(pupilId = pupilId, generation = generation)
        }
    }

    fun closePupilProfile() {
        pupilProfileJob?.cancel()
        pupilProfileGeneration++
        _uiState.update {
            it.copy(
                selectedPupilId = null,
                selectedPupilFallbackName = null,
                selectedPupilFallbackClassName = null,
                pupilProfile = null,
                pupilProfileLoading = false,
                pupilProfileError = null,
            )
        }
    }

    private suspend fun fetchPupilProfile(pupilId: Int, generation: Long) {
        try {
            val profile = api.getPupilBehaviorProfile(pupilId)
            if (generation != pupilProfileGeneration) return
            _uiState.update {
                it.copy(
                    pupilProfile = profile,
                    pupilProfileLoading = false,
                    pupilProfileError = null,
                )
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (generation != pupilProfileGeneration) return
            _uiState.update {
                it.copy(
                    pupilProfileLoading = false,
                    pupilProfileError = e.localizedMessage ?: "Verhaltensprofil konnte nicht geladen werden.",
                )
            }
        }
    }

    private fun cancelInFlightDrilldownAndExport() {
        drilldownDebounceJob?.cancel()
        drilldownJob?.cancel()
        drilldownGeneration++
        cancelInFlightExport()
    }

    private fun cancelInFlightExport() {
        exportJob?.cancel()
        exportGeneration++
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
