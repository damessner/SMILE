package at.ac.mstelfs.smile.ui

import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import at.ac.mstelfs.smile.data.AbsenceEvaluator
import at.ac.mstelfs.smile.data.ApiException
import at.ac.mstelfs.smile.data.AssessmentRank
import at.ac.mstelfs.smile.data.BehaviorTag
import at.ac.mstelfs.smile.data.ClassAbsencesStatus
import at.ac.mstelfs.smile.data.ClassCardItem
import at.ac.mstelfs.smile.data.PupilWithData
import at.ac.mstelfs.smile.data.SchoolClass
import at.ac.mstelfs.smile.data.SmileApi
import at.ac.mstelfs.smile.data.TimeoutIncident
import at.ac.mstelfs.smile.data.TimetableResponse
import at.ac.mstelfs.smile.data.WebUntisAbsenceItem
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

@Immutable
data class PupilRowSummary(
    val greenCount: Int = 0,
    val yellowCount: Int = 0,
    val redCount: Int = 0,
    val timeoutCount: Int = 0,
    val cooldownCount: Int = 0,
    val activeIncident: TimeoutIncident? = null,
) {
    companion object {
        val EMPTY = PupilRowSummary()
    }
}

fun buildPupilRowSummaries(
    cards: List<ClassCardItem>,
    timeouts: List<TimeoutIncident>,
): Map<Int, PupilRowSummary> {
    if (cards.isEmpty() && timeouts.isEmpty()) return emptyMap()

    class MutableSummary {
        var greenCount: Int = 0
        var yellowCount: Int = 0
        var redCount: Int = 0
        var timeoutCount: Int = 0
        var cooldownCount: Int = 0
        var activeIncident: TimeoutIncident? = null

        fun toImmutable(): PupilRowSummary = PupilRowSummary(
            greenCount = greenCount,
            yellowCount = yellowCount,
            redCount = redCount,
            timeoutCount = timeoutCount,
            cooldownCount = cooldownCount,
            activeIncident = activeIncident,
        )
    }

    val acc = HashMap<Int, MutableSummary>()

    for (card in cards) {
        when (card.cardType) {
            "green" -> acc.getOrPut(card.pupilId) { MutableSummary() }.greenCount++
            "yellow" -> acc.getOrPut(card.pupilId) { MutableSummary() }.yellowCount++
            "red" -> acc.getOrPut(card.pupilId) { MutableSummary() }.redCount++
        }
    }

    for (incident in timeouts) {
        val entry = acc.getOrPut(incident.pupilId) { MutableSummary() }
        if (incident.isCooldown) {
            entry.cooldownCount++
        } else {
            entry.timeoutCount++
        }
        if (incident.status == "active" && entry.activeIncident == null) {
            entry.activeIncident = incident
        }
    }

    val result = HashMap<Int, PupilRowSummary>(acc.size)
    for ((pupilId, mutable) in acc) {
        result[pupilId] = mutable.toImmutable()
    }
    return result
}

data class SchulalltagUiState(
    val classes: List<SchoolClass> = emptyList(),
    val selectedClassId: Int? = null,
    val pupils: List<PupilWithData> = emptyList(),
    val classCards: List<ClassCardItem> = emptyList(),
    val classTimeouts: List<TimeoutIncident> = emptyList(),
    val behaviorTags: List<BehaviorTag> = emptyList(),
    val absences: List<WebUntisAbsenceItem> = emptyList(),
    val absencesStatus: ClassAbsencesStatus = ClassAbsencesStatus.Idle,
    val pupilRowSummaries: Map<Int, PupilRowSummary> = emptyMap(),
    val timetable: TimetableResponse? = null,
    val searchQuery: String = "",
    val selectedRankFilter: AssessmentRank? = null,
    val isLoading: Boolean = false,
    val errorMessage: String? = null,
    val isOfflineClassUnavailable: Boolean = false,
    val cachedClassIds: Set<Int> = emptySet(),
    val lastCachedClassId: Int? = null,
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
            // Wave 1: fetch classes, timetable (optional), active timeouts (optional), and behavior tags (optional) concurrently.
            val wave1 = coroutineScope {
                val classesDeferred = async { api.getClasses() }
                val timetableDeferred = async { runOptional { api.getCurrentTimetable() } }
                val activeDeferred = async { runOptional { api.getActiveTimeouts() } }
                val tagsDeferred = async { runOptional { api.getBehaviorTags() } }
                InitialWaveResult(
                    classes = classesDeferred.await(),
                    timetable = timetableDeferred.await(),
                    activeTimeouts = activeDeferred.await(),
                    behaviorTags = tagsDeferred.await(),
                )
            }

            val filteredClasses = wave1.classes.filter { it.id != 999 }
            wave1.activeTimeouts?.let { _activeTimeoutCountUpdates.tryEmit(it.size) }

            val currentSelected = _uiState.value.selectedClassId
            val lessonClassId = wave1.timetable?.currentLesson?.classId
            val cachedIds = api.cachedClassIds()
            val lastCachedId = api.lastCachedClassId()
            val nextSelectedClassId = when {
                lessonClassId != null && filteredClasses.any { it.id == lessonClassId } -> lessonClassId
                currentSelected != null && filteredClasses.any { it.id == currentSelected } -> currentSelected
                lastCachedId != null && filteredClasses.any { it.id == lastCachedId } -> lastCachedId
                else -> filteredClasses.firstOrNull()?.id
            }

            _uiState.update { state ->
                val classChanged = state.selectedClassId != nextSelectedClassId
                state.copy(
                    classes = filteredClasses,
                    timetable = wave1.timetable,
                    behaviorTags = wave1.behaviorTags ?: state.behaviorTags,
                    selectedClassId = nextSelectedClassId,
                    pupils = if (classChanged) emptyList() else state.pupils,
                    classCards = if (classChanged) emptyList() else state.classCards,
                    classTimeouts = if (classChanged) emptyList() else state.classTimeouts,
                    pupilRowSummaries = if (classChanged) emptyMap() else state.pupilRowSummaries,
                    isOfflineClassUnavailable = false,
                    cachedClassIds = cachedIds,
                    lastCachedClassId = lastCachedId,
                )
            }

            // Wave 2: fetch class-scoped details concurrently without repeating getActiveTimeouts.
            if (nextSelectedClassId != null) {
                try {
                    val wave2 = coroutineScope {
                        val pupilsDeferred = async { api.getClassPupils(nextSelectedClassId) }
                        val cardsDeferred = async { runOptionalOnNetworkError { api.getClassCards(nextSelectedClassId) } ?: emptyList() }
                        val timeoutsDeferred = async { runOptionalOnNetworkError { api.getClassTimeouts(nextSelectedClassId) } ?: emptyList() }
                        val absencesDeferred = async { fetchAbsences(nextSelectedClassId) }
                        InitialWave2Result(
                            pupils = pupilsDeferred.await().pupils,
                            cards = cardsDeferred.await(),
                            timeouts = timeoutsDeferred.await(),
                            absences = absencesDeferred.await(),
                        )
                    }
                    val summaries = buildPupilRowSummaries(wave2.cards, wave2.timeouts)
                    val updatedCachedIds = api.cachedClassIds()
                    val updatedLastCachedId = api.lastCachedClassId()
                    _uiState.update { state ->
                        if (state.selectedClassId == nextSelectedClassId) {
                            state.copy(
                                pupils = wave2.pupils,
                                classCards = wave2.cards,
                                classTimeouts = wave2.timeouts,
                                absences = wave2.absences.absences,
                                absencesStatus = wave2.absences.status,
                                pupilRowSummaries = summaries,
                                isOfflineClassUnavailable = false,
                                cachedClassIds = updatedCachedIds,
                                lastCachedClassId = updatedLastCachedId,
                                hasLoadedInitialData = true,
                            )
                        } else {
                            state.copy(hasLoadedInitialData = true)
                        }
                    }
                } catch (_: ApiException.NetworkError) {
                    val updatedCachedIds = api.cachedClassIds()
                    val updatedLastCachedId = api.lastCachedClassId()
                    _uiState.update { state ->
                        if (state.selectedClassId == nextSelectedClassId) {
                            state.copy(
                                pupils = emptyList(),
                                classCards = emptyList(),
                                classTimeouts = emptyList(),
                                pupilRowSummaries = emptyMap(),
                                absences = emptyList(),
                                absencesStatus = ClassAbsencesStatus.Unavailable,
                                isOfflineClassUnavailable = true,
                                errorMessage = null,
                                cachedClassIds = updatedCachedIds,
                                lastCachedClassId = updatedLastCachedId,
                                hasLoadedInitialData = true,
                            )
                        } else {
                            state.copy(hasLoadedInitialData = true)
                        }
                    }
                }
            } else {
                _uiState.update {
                    it.copy(
                        absences = emptyList(),
                        absencesStatus = ClassAbsencesStatus.Idle,
                        isOfflineClassUnavailable = false,
                        hasLoadedInitialData = true,
                    )
                }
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
            val result = coroutineScope {
                val timetableDeferred = async { runOptional { api.getCurrentTimetable() } }
                val activeDeferred = async { runOptional { api.getActiveTimeouts() } }
                val pupilsDeferred = async { api.getClassPupils(classId) }
                val cardsDeferred = async { runOptionalOnNetworkError { api.getClassCards(classId) } ?: emptyList() }
                val timeoutsDeferred = async { runOptionalOnNetworkError { api.getClassTimeouts(classId) } ?: emptyList() }
                val absencesDeferred = async { fetchAbsences(classId) }
                RefreshWaveResult(
                    timetable = timetableDeferred.await(),
                    activeTimeouts = activeDeferred.await(),
                    pupils = pupilsDeferred.await().pupils,
                    cards = cardsDeferred.await(),
                    timeouts = timeoutsDeferred.await(),
                    absences = absencesDeferred.await(),
                )
            }

            result.activeTimeouts?.let { _activeTimeoutCountUpdates.tryEmit(it.size) }
            val summaries = buildPupilRowSummaries(result.cards, result.timeouts)
            val updatedCachedIds = api.cachedClassIds()
            val updatedLastCachedId = api.lastCachedClassId()
            _uiState.update { state ->
                val updatedTimetable = result.timetable ?: state.timetable
                if (state.selectedClassId == classId) {
                    state.copy(
                        timetable = updatedTimetable,
                        pupils = result.pupils,
                        classCards = result.cards,
                        classTimeouts = result.timeouts,
                        absences = result.absences.absences,
                        absencesStatus = result.absences.status,
                        pupilRowSummaries = summaries,
                        isOfflineClassUnavailable = false,
                        errorMessage = null,
                        cachedClassIds = updatedCachedIds,
                        lastCachedClassId = updatedLastCachedId,
                    )
                } else {
                    state.copy(timetable = updatedTimetable)
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: ApiException.NetworkError) {
            val updatedCachedIds = api.cachedClassIds()
            val updatedLastCachedId = api.lastCachedClassId()
            _uiState.update { state ->
                if (state.selectedClassId == classId && state.pupils.isEmpty()) {
                    state.copy(
                        isOfflineClassUnavailable = true,
                        errorMessage = null,
                        cachedClassIds = updatedCachedIds,
                        lastCachedClassId = updatedLastCachedId,
                    )
                } else {
                    state.copy(
                        cachedClassIds = updatedCachedIds,
                        lastCachedClassId = updatedLastCachedId,
                    )
                }
            }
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
                val cardsDeferred = async { runOptionalOnNetworkError { api.getClassCards(classId) } ?: emptyList() }
                val timeoutsDeferred = async { runOptionalOnNetworkError { api.getClassTimeouts(classId) } ?: emptyList() }
                val activeDeferred = async { runOptional { api.getActiveTimeouts() } }
                val absencesDeferred = async { fetchAbsences(classId) }
                ClassDetailsResult(
                    pupils = pupilsDeferred.await().pupils,
                    cards = cardsDeferred.await(),
                    timeouts = timeoutsDeferred.await(),
                    activeTimeouts = activeDeferred.await(),
                    absences = absencesDeferred.await(),
                )
            }
            result.activeTimeouts?.let { _activeTimeoutCountUpdates.tryEmit(it.size) }
            val summaries = buildPupilRowSummaries(result.cards, result.timeouts)
            val updatedCachedIds = api.cachedClassIds()
            val updatedLastCachedId = api.lastCachedClassId()
            _uiState.update { state ->
                if (state.selectedClassId == classId) {
                    state.copy(
                        pupils = result.pupils,
                        classCards = result.cards,
                        classTimeouts = result.timeouts,
                        absences = result.absences.absences,
                        absencesStatus = result.absences.status,
                        pupilRowSummaries = summaries,
                        isOfflineClassUnavailable = false,
                        errorMessage = null,
                        cachedClassIds = updatedCachedIds,
                        lastCachedClassId = updatedLastCachedId,
                    )
                } else {
                    state
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: ApiException.NetworkError) {
            val updatedCachedIds = api.cachedClassIds()
            val updatedLastCachedId = api.lastCachedClassId()
            _uiState.update { state ->
                if (state.selectedClassId == classId) {
                    state.copy(
                        isOfflineClassUnavailable = state.pupils.isEmpty(),
                        errorMessage = null,
                        cachedClassIds = updatedCachedIds,
                        lastCachedClassId = updatedLastCachedId,
                    )
                } else {
                    state
                }
            }
        } catch (e: Exception) {
            _uiState.update { it.copy(errorMessage = e.localizedMessage) }
        } finally {
            _uiState.update { it.copy(isLoading = false) }
        }
    }

    suspend fun selectClass(classId: Int) {
        if (_uiState.value.selectedClassId == classId) return
        _uiState.update {
            it.copy(
                selectedClassId = classId,
                pupils = emptyList(),
                classCards = emptyList(),
                classTimeouts = emptyList(),
                pupilRowSummaries = emptyMap(),
                absences = emptyList(),
                absencesStatus = ClassAbsencesStatus.Loading,
                isOfflineClassUnavailable = false,
                errorMessage = null,
                isLoading = true,
            )
        }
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

    private suspend inline fun <T> runOptionalOnNetworkError(block: () -> T): T? =
        try {
            block()
        } catch (e: CancellationException) {
            throw e
        } catch (_: ApiException.NetworkError) {
            null
        }

    private data class InitialWaveResult(
        val classes: List<SchoolClass>,
        val timetable: TimetableResponse?,
        val activeTimeouts: List<TimeoutIncident>?,
        val behaviorTags: List<BehaviorTag>?,
    )

    private suspend fun fetchAbsences(classId: Int): AbsencesResult =
        try {
            val response = api.getWebUntisAbsences(AbsenceEvaluator.localDateKey(), classId)
            AbsencesResult(response.absences, ClassAbsencesStatus.Loaded)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            val status = if (AbsenceEvaluator.isWebUntisNotConnectedError(e)) {
                ClassAbsencesStatus.Disconnected
            } else {
                ClassAbsencesStatus.Unavailable
            }
            AbsencesResult(emptyList(), status)
        }

    private data class AbsencesResult(
        val absences: List<WebUntisAbsenceItem>,
        val status: ClassAbsencesStatus,
    )

    private data class InitialWave2Result(
        val pupils: List<PupilWithData>,
        val cards: List<ClassCardItem>,
        val timeouts: List<TimeoutIncident>,
        val absences: AbsencesResult,
    )

    private data class RefreshWaveResult(
        val timetable: TimetableResponse?,
        val activeTimeouts: List<TimeoutIncident>?,
        val pupils: List<PupilWithData>,
        val cards: List<ClassCardItem>,
        val timeouts: List<TimeoutIncident>,
        val absences: AbsencesResult,
    )

    private data class ClassDetailsResult(
        val pupils: List<PupilWithData>,
        val cards: List<ClassCardItem>,
        val timeouts: List<TimeoutIncident>,
        val activeTimeouts: List<TimeoutIncident>?,
        val absences: AbsencesResult,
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
