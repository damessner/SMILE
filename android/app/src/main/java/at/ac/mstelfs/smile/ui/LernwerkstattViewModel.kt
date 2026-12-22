package at.ac.mstelfs.smile.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import at.ac.mstelfs.smile.data.BehaviorTag
import at.ac.mstelfs.smile.data.SameDayTimeoutIncident
import at.ac.mstelfs.smile.data.SmileApi
import at.ac.mstelfs.smile.data.TimeoutHistoryPage
import at.ac.mstelfs.smile.data.TimeoutIncident
import at.ac.mstelfs.smile.data.TimeoutIntakeContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import java.time.LocalDate
import java.time.format.DateTimeFormatter

enum class HistoryDatePreset(val label: String) {
    HOURS_48("48 Stunden"),
    DAYS_7("7 Tage"),
    DAYS_30("30 Tage"),
    SCHOOL_YEAR("Schuljahr"),
    CUSTOM("Benutzerdefiniert"),
}

fun computeHistoryDateFrom(
    preset: HistoryDatePreset,
    today: LocalDate = LocalDate.now(),
): String? = when (preset) {
    HistoryDatePreset.HOURS_48, HistoryDatePreset.CUSTOM -> null
    HistoryDatePreset.DAYS_7 -> today.minusDays(7).format(DateTimeFormatter.ISO_LOCAL_DATE)
    HistoryDatePreset.DAYS_30 -> today.minusDays(30).format(DateTimeFormatter.ISO_LOCAL_DATE)
    HistoryDatePreset.SCHOOL_YEAR -> {
        val startYear = if (today.monthValue >= 9) today.year else today.year - 1
        LocalDate.of(startYear, 9, 1).format(DateTimeFormatter.ISO_LOCAL_DATE)
    }
}

data class LernwerkstattUiState(
    val activeItems: List<TimeoutIncident> = emptyList(),
    val historyItems: List<TimeoutIncident> = emptyList(),
    val historyTotal: Int = 0,
    val historyHasMore: Boolean = false,
    val isLoadingHistory: Boolean = false,
    val isLoadingMoreHistory: Boolean = false,
    val historySearchQuery: String = "",
    val historyDatePreset: HistoryDatePreset = HistoryDatePreset.HOURS_48,
    val historyCustomFrom: String = "",
    val historyCustomTo: String = "",
    val historyDateError: String? = null,
    val showHistory: Boolean = false,
    val isLoading: Boolean = false,
    val errorMessage: String? = null,
    val hasLoadedInitialData: Boolean = false,
    val intakeContext: TimeoutIntakeContext? = null,
    val isLoadingIntakeContext: Boolean = false,
    val intakeContextError: String? = null,
    val intakeBehaviorTags: List<BehaviorTag> = emptyList(),
    val sameDayIncidents: List<SameDayTimeoutIncident> = emptyList(),
    val isCheckingSameDay: Boolean = false,
)

class LernwerkstattViewModel(
    private val api: SmileApi,
) : ViewModel() {

    private val _uiState = MutableStateFlow(LernwerkstattUiState())
    val uiState: StateFlow<LernwerkstattUiState> = _uiState.asStateFlow()

    private val _activeTimeoutCountUpdates = MutableSharedFlow<Int>(extraBufferCapacity = 1)
    val activeTimeoutCountUpdates: SharedFlow<Int> = _activeTimeoutCountUpdates.asSharedFlow()

    private var initialLoadInProgress = false

    suspend fun ensureInitialLoaded() {
        if (_uiState.value.hasLoadedInitialData || initialLoadInProgress) return
        loadData()
    }

    private fun resolveHistoryDateBounds(state: LernwerkstattUiState): Pair<String?, String?> {
        return if (state.historyDatePreset == HistoryDatePreset.CUSTOM) {
            state.historyCustomFrom.takeIf { it.isNotBlank() } to
                state.historyCustomTo.takeIf { it.isNotBlank() }
        } else {
            computeHistoryDateFrom(state.historyDatePreset) to null
        }
    }

    private fun validateDateBounds(
        preset: HistoryDatePreset,
        from: String,
        to: String,
    ): String? {
        if (preset == HistoryDatePreset.CUSTOM && from.isNotBlank() && to.isNotBlank() && from > to) {
            return "Das Startdatum darf nicht nach dem Enddatum liegen."
        }
        return null
    }

    /**
     * Fetches active timeouts and timeout history concurrently in a single parallel wave.
     * Timeout history errors are caught inside its async block so active items still load.
     */
    suspend fun loadData() {
        initialLoadInProgress = true
        _uiState.update { it.copy(isLoading = true, errorMessage = null) }
        val snapshot = _uiState.value
        val (from, to) = resolveHistoryDateBounds(snapshot)
        val hasDateError = snapshot.historyDateError != null
        try {
            val (active, historyPage) = coroutineScope {
                val activeDeferred = async { api.getActiveTimeouts() }
                val historyDeferred = async {
                    if (hasDateError) {
                        TimeoutHistoryPage(
                            items = snapshot.historyItems,
                            total = snapshot.historyTotal,
                            limit = PAGE_SIZE,
                            offset = 0,
                            hasMore = snapshot.historyHasMore,
                        )
                    } else {
                        try {
                            api.getTimeoutHistory(
                                q = snapshot.historySearchQuery.trim().takeIf { it.isNotEmpty() },
                                from = from,
                                to = to,
                                limit = PAGE_SIZE,
                                offset = 0,
                                includeMeta = true,
                            )
                        } catch (e: CancellationException) {
                            throw e
                        } catch (_: Exception) {
                            TimeoutHistoryPage()
                        }
                    }
                }
                activeDeferred.await() to historyDeferred.await()
            }
            _activeTimeoutCountUpdates.tryEmit(active.size)
            _uiState.update {
                it.copy(
                    activeItems = active,
                    historyItems = historyPage.items,
                    historyTotal = historyPage.total,
                    historyHasMore = historyPage.hasMore,
                    hasLoadedInitialData = true,
                )
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _uiState.update { it.copy(errorMessage = e.localizedMessage) }
        } finally {
            initialLoadInProgress = false
            _uiState.update { it.copy(isLoading = false) }
        }
    }

    fun setShowHistory(showHistory: Boolean) {
        _uiState.update { it.copy(showHistory = showHistory) }
    }

    fun updateHistorySearchQuery(query: String) {
        _uiState.update { it.copy(historySearchQuery = query) }
    }

    fun selectHistoryDatePreset(
        preset: HistoryDatePreset,
        today: LocalDate = LocalDate.now(),
    ) {
        _uiState.update { current ->
            val nextFrom =
                if (preset == HistoryDatePreset.CUSTOM && current.historyCustomFrom.isBlank()) {
                    today.minusDays(30).format(DateTimeFormatter.ISO_LOCAL_DATE)
                } else {
                    current.historyCustomFrom
                }
            val nextTo =
                if (preset == HistoryDatePreset.CUSTOM && current.historyCustomTo.isBlank()) {
                    today.format(DateTimeFormatter.ISO_LOCAL_DATE)
                } else {
                    current.historyCustomTo
                }
            current.copy(
                historyDatePreset = preset,
                historyCustomFrom = nextFrom,
                historyCustomTo = nextTo,
                historyDateError = validateDateBounds(preset, nextFrom, nextTo),
            )
        }
    }

    fun updateCustomDateRange(from: String, to: String) {
        _uiState.update { current ->
            current.copy(
                historyDatePreset = HistoryDatePreset.CUSTOM,
                historyCustomFrom = from,
                historyCustomTo = to,
                historyDateError = validateDateBounds(HistoryDatePreset.CUSTOM, from, to),
            )
        }
    }

    suspend fun reloadHistory() {
        val state = _uiState.value
        if (state.historyDateError != null) return
        val (from, to) = resolveHistoryDateBounds(state)
        _uiState.update { it.copy(isLoadingHistory = true, errorMessage = null) }
        try {
            val page = api.getTimeoutHistory(
                q = state.historySearchQuery.trim().takeIf { it.isNotEmpty() },
                from = from,
                to = to,
                limit = PAGE_SIZE,
                offset = 0,
                includeMeta = true,
            )
            _uiState.update {
                it.copy(
                    historyItems = page.items,
                    historyTotal = page.total,
                    historyHasMore = page.hasMore,
                )
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _uiState.update { it.copy(errorMessage = e.localizedMessage) }
        } finally {
            _uiState.update { it.copy(isLoadingHistory = false) }
        }
    }

    suspend fun loadMoreHistory() {
        val state = _uiState.value
        if (state.isLoadingMoreHistory || !state.historyHasMore || state.historyDateError != null) {
            return
        }
        val (from, to) = resolveHistoryDateBounds(state)
        val nextOffset = state.historyItems.size
        _uiState.update { it.copy(isLoadingMoreHistory = true, errorMessage = null) }
        try {
            val page = api.getTimeoutHistory(
                q = state.historySearchQuery.trim().takeIf { it.isNotEmpty() },
                from = from,
                to = to,
                limit = PAGE_SIZE,
                offset = nextOffset,
                includeMeta = true,
            )
            _uiState.update { current ->
                val seen = current.historyItems.mapTo(HashSet()) { it.id }
                val merged = buildList {
                    addAll(current.historyItems)
                    for (item in page.items) {
                        if (seen.add(item.id)) add(item)
                    }
                }
                current.copy(
                    historyItems = merged,
                    historyTotal = page.total,
                    historyHasMore = page.hasMore,
                )
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _uiState.update { it.copy(errorMessage = e.localizedMessage) }
        } finally {
            _uiState.update { it.copy(isLoadingMoreHistory = false) }
        }
    }

    suspend fun loadIntakeContext(existingBehaviorTags: List<BehaviorTag> = emptyList()) {
        _uiState.update {
            it.copy(
                isLoadingIntakeContext = true,
                intakeContextError = null,
                intakeBehaviorTags = existingBehaviorTags.ifEmpty { it.intakeBehaviorTags },
            )
        }
        try {
            val (context, tags) = coroutineScope {
                val contextDeferred = async { api.getTimeoutIntakeContext() }
                val tagsDeferred = async {
                    if (existingBehaviorTags.isNotEmpty()) {
                        existingBehaviorTags
                    } else {
                        try {
                            api.getBehaviorTags()
                        } catch (e: CancellationException) {
                            throw e
                        } catch (_: Exception) {
                            _uiState.value.intakeBehaviorTags
                        }
                    }
                }
                contextDeferred.await() to tagsDeferred.await()
            }
            _uiState.update {
                it.copy(
                    intakeContext = context,
                    intakeBehaviorTags = tags,
                    intakeContextError = null,
                )
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _uiState.update {
                it.copy(
                    intakeContextError = e.localizedMessage
                        ?: "Lernwerkstatt-Kontext konnte nicht geladen werden.",
                )
            }
        } finally {
            _uiState.update { it.copy(isLoadingIntakeContext = false) }
        }
    }

    suspend fun checkPupilDayTimeouts(pupilId: Int, date: String?) {
        _uiState.update { it.copy(isCheckingSameDay = true) }
        try {
            val res = api.getPupilDayTimeouts(pupilId = pupilId, date = date)
            _uiState.update { it.copy(sameDayIncidents = res.incidents) }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            _uiState.update { it.copy(sameDayIncidents = emptyList()) }
        } finally {
            _uiState.update { it.copy(isCheckingSameDay = false) }
        }
    }

    fun updateSameDayIncidents(incidents: List<SameDayTimeoutIncident>) {
        _uiState.update { it.copy(sameDayIncidents = incidents) }
    }

    fun clearSameDayIncidents() {
        _uiState.update { it.copy(sameDayIncidents = emptyList(), isCheckingSameDay = false) }
    }

    fun clearIntakeError() {
        _uiState.update { it.copy(intakeContextError = null) }
    }

    companion object {
        const val PAGE_SIZE = 50

        fun factory(api: SmileApi): ViewModelProvider.Factory = object : ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T : ViewModel> create(modelClass: Class<T>): T {
                return LernwerkstattViewModel(api) as T
            }
        }
    }
}
