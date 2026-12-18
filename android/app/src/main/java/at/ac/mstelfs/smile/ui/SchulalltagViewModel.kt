package at.ac.mstelfs.smile.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import at.ac.mstelfs.smile.data.AssessmentRank
import at.ac.mstelfs.smile.data.ClassCardItem
import at.ac.mstelfs.smile.data.PupilWithData
import at.ac.mstelfs.smile.data.SchoolClass
import at.ac.mstelfs.smile.data.SmileApi
import at.ac.mstelfs.smile.data.TimeoutEscalationsResponse
import at.ac.mstelfs.smile.data.TimeoutIncident
import at.ac.mstelfs.smile.data.TimetableResponse
import at.ac.mstelfs.smile.data.YellowCardAlert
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

data class SchulalltagUiState(
    val classes: List<SchoolClass> = emptyList(),
    val selectedClassId: Int? = null,
    val pupils: List<PupilWithData> = emptyList(),
    val classCards: List<ClassCardItem> = emptyList(),
    val classTimeouts: List<TimeoutIncident> = emptyList(),
    val timetable: TimetableResponse? = null,
    val yellowAlerts: List<YellowCardAlert> = emptyList(),
    val escalations: TimeoutEscalationsResponse? = null,
    val searchQuery: String = "",
    val selectedRankFilter: AssessmentRank? = null,
    val isLoading: Boolean = false,
    val errorMessage: String? = null,
    val hasLoadedInitialData: Boolean = false,
)

class SchulalltagViewModel(
    private val api: SmileApi,
) : ViewModel() {

    private val _uiState = MutableStateFlow(SchulalltagUiState())
    val uiState: StateFlow<SchulalltagUiState> = _uiState.asStateFlow()

    private val _activeTimeoutCountUpdates = MutableSharedFlow<Int>(extraBufferCapacity = 1)
    val activeTimeoutCountUpdates: SharedFlow<Int> = _activeTimeoutCountUpdates.asSharedFlow()

    private var initialLoadInProgress = false

    suspend fun ensureInitialLoaded() {
        if (_uiState.value.hasLoadedInitialData || initialLoadInProgress) return
        loadInitialData()
    }

    suspend fun loadInitialData() {
        initialLoadInProgress = true
        _uiState.update { it.copy(isLoading = true, errorMessage = null) }
        try {
            // Wave 1: fetch classes, timetable (optional), active timeouts (optional), and yellow-card alerts (optional) concurrently.
            val (loadedClasses, loadedTimetable, activeTimeouts, loadedAlerts) = coroutineScope {
                val classesDeferred = async { api.getClasses() }
                val timetableDeferred = async { runOptional { api.getCurrentTimetable() } }
                val activeDeferred = async { runOptional { api.getActiveTimeouts() } }
                val alertsDeferred = async { runOptional { api.getYellowCardAlerts() } }
                InitialWaveResult(
                    classes = classesDeferred.await(),
                    timetable = timetableDeferred.await(),
                    activeTimeouts = activeDeferred.await(),
                    yellowAlerts = alertsDeferred.await(),
                )
            }

            val filteredClasses = loadedClasses
                .filter { it.id != 999 }
                .sortedByDescending { it.isKv == true }
            activeTimeouts?.let { _activeTimeoutCountUpdates.tryEmit(it.size) }
            val loadedEscalations = if (filteredClasses.any { it.isKv == true }) {
                runOptional { api.getTimeoutEscalations() }
            } else {
                null
            }

            val currentSelected = _uiState.value.selectedClassId
            val lessonClassId = loadedTimetable?.currentLesson?.classId
            val nextSelectedClassId = when {
                lessonClassId != null && filteredClasses.any { it.id == lessonClassId } -> lessonClassId
                currentSelected != null && filteredClasses.any { it.id == currentSelected } -> currentSelected
                else -> filteredClasses.firstOrNull()?.id
            }

            _uiState.update {
                it.copy(
                    classes = filteredClasses,
                    timetable = loadedTimetable,
                    yellowAlerts = loadedAlerts ?: it.yellowAlerts,
                    escalations = loadedEscalations ?: it.escalations,
                    selectedClassId = nextSelectedClassId,
                )
            }

            // Wave 2: fetch class-scoped details concurrently without repeating getActiveTimeouts.
            if (nextSelectedClassId != null) {
                val (pData, cData, tData) = coroutineScope {
                    val pupilsDeferred = async { api.getClassPupils(nextSelectedClassId) }
                    val cardsDeferred = async { api.getClassCards(nextSelectedClassId) }
                    val timeoutsDeferred = async { api.getClassTimeouts(nextSelectedClassId) }
                    Triple(pupilsDeferred.await(), cardsDeferred.await(), timeoutsDeferred.await())
                }
                _uiState.update { state ->
                    if (state.selectedClassId == nextSelectedClassId) {
                        state.copy(
                            pupils = pData.pupils,
                            classCards = cData,
                            classTimeouts = tData,
                            hasLoadedInitialData = true,
                        )
                    } else {
                        state.copy(hasLoadedInitialData = true)
                    }
                }
            } else {
                _uiState.update { it.copy(hasLoadedInitialData = true) }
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

    /**
     * Periodic refresh: runs timetable, active timeouts, and the selected class's
     * pupils, cards, and timeouts in a single parallel wave (5 concurrent calls).
     */
    suspend fun refreshFromServer() {
        val classId = _uiState.value.selectedClassId
        if (classId == null) {
            try {
                val (loadedTimetable, activeTimeouts) = coroutineScope {
                    val timetableDeferred = async { runOptional { api.getCurrentTimetable() } }
                    val activeDeferred = async { runOptional { api.getActiveTimeouts() } }
                    timetableDeferred.await() to activeDeferred.await()
                }
                if (loadedTimetable != null) {
                    _uiState.update { it.copy(timetable = loadedTimetable) }
                }
                activeTimeouts?.let { _activeTimeoutCountUpdates.tryEmit(it.size) }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Keep existing state on transient errors
            }
            return
        }

        try {
            val hasKvClass = _uiState.value.classes.any { it.isKv == true }
            val result = coroutineScope {
                val timetableDeferred = async { runOptional { api.getCurrentTimetable() } }
                val activeDeferred = async { runOptional { api.getActiveTimeouts() } }
                val alertsDeferred = async { runOptional { api.getYellowCardAlerts() } }
                val escalationsDeferred = async {
                    if (hasKvClass) runOptional { api.getTimeoutEscalations() } else null
                }
                val pupilsDeferred = async { api.getClassPupils(classId) }
                val cardsDeferred = async { api.getClassCards(classId) }
                val timeoutsDeferred = async { api.getClassTimeouts(classId) }
                RefreshWaveResult(
                    timetable = timetableDeferred.await(),
                    activeTimeouts = activeDeferred.await(),
                    yellowAlerts = alertsDeferred.await(),
                    escalations = escalationsDeferred.await(),
                    pupils = pupilsDeferred.await().pupils,
                    cards = cardsDeferred.await(),
                    timeouts = timeoutsDeferred.await(),
                )
            }

            result.activeTimeouts?.let { _activeTimeoutCountUpdates.tryEmit(it.size) }
            _uiState.update { state ->
                val updatedTimetable = result.timetable ?: state.timetable
                val updatedAlerts = result.yellowAlerts ?: state.yellowAlerts
                val updatedEscalations = result.escalations ?: state.escalations
                if (state.selectedClassId == classId) {
                    state.copy(
                        timetable = updatedTimetable,
                        yellowAlerts = updatedAlerts,
                        escalations = updatedEscalations,
                        pupils = result.pupils,
                        classCards = result.cards,
                        classTimeouts = result.timeouts,
                    )
                } else {
                    state.copy(
                        timetable = updatedTimetable,
                        yellowAlerts = updatedAlerts,
                        escalations = updatedEscalations,
                    )
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _uiState.update { it.copy(errorMessage = e.localizedMessage) }
        }
    }

    /**
     * Post-mutation or class-change reload: runs pupils, cards, class timeouts,
     * and active timeouts (optional) concurrently in a single parallel wave.
     */
    suspend fun loadClassDetails(classId: Int) {
        try {
            val result = coroutineScope {
                val pupilsDeferred = async { api.getClassPupils(classId) }
                val cardsDeferred = async { api.getClassCards(classId) }
                val timeoutsDeferred = async { api.getClassTimeouts(classId) }
                val activeDeferred = async { runOptional { api.getActiveTimeouts() } }
                ClassDetailsResult(
                    pupils = pupilsDeferred.await().pupils,
                    cards = cardsDeferred.await(),
                    timeouts = timeoutsDeferred.await(),
                    activeTimeouts = activeDeferred.await(),
                )
            }
            result.activeTimeouts?.let { _activeTimeoutCountUpdates.tryEmit(it.size) }
            _uiState.update { state ->
                if (state.selectedClassId == classId) {
                    state.copy(
                        pupils = result.pupils,
                        classCards = result.cards,
                        classTimeouts = result.timeouts,
                    )
                } else {
                    state
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _uiState.update { it.copy(errorMessage = e.localizedMessage) }
        }
    }

    suspend fun selectClass(classId: Int) {
        if (_uiState.value.selectedClassId == classId) return
        _uiState.update { it.copy(selectedClassId = classId) }
        loadClassDetails(classId)
    }

    fun updateSearchQuery(query: String) {
        _uiState.update { it.copy(searchQuery = query) }
    }

    fun clearRankFilter() {
        _uiState.update { it.copy(selectedRankFilter = null) }
    }

    fun toggleRankFilter(rank: AssessmentRank) {
        _uiState.update { state ->
            state.copy(selectedRankFilter = if (state.selectedRankFilter == rank) null else rank)
        }
    }

    private suspend inline fun <T> runOptional(block: () -> T): T? =
        try {
            block()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        }

    private data class InitialWaveResult(
        val classes: List<SchoolClass>,
        val timetable: TimetableResponse?,
        val activeTimeouts: List<TimeoutIncident>?,
        val yellowAlerts: List<YellowCardAlert>?,
    )

    private data class RefreshWaveResult(
        val timetable: TimetableResponse?,
        val activeTimeouts: List<TimeoutIncident>?,
        val yellowAlerts: List<YellowCardAlert>?,
        val escalations: TimeoutEscalationsResponse?,
        val pupils: List<PupilWithData>,
        val cards: List<ClassCardItem>,
        val timeouts: List<TimeoutIncident>,
    )

    private data class ClassDetailsResult(
        val pupils: List<PupilWithData>,
        val cards: List<ClassCardItem>,
        val timeouts: List<TimeoutIncident>,
        val activeTimeouts: List<TimeoutIncident>?,
    )

    companion object {
        fun factory(api: SmileApi): ViewModelProvider.Factory = object : ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T : ViewModel> create(modelClass: Class<T>): T {
                return SchulalltagViewModel(api) as T
            }
        }
    }
}
