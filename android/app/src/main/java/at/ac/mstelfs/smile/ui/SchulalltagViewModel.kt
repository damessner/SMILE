package at.ac.mstelfs.smile.ui

import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import at.ac.mstelfs.smile.data.AbsenceEvaluator
import at.ac.mstelfs.smile.data.AssessmentRank
import at.ac.mstelfs.smile.data.BehaviorOverview
import at.ac.mstelfs.smile.data.BehaviorOverviewPupil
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
import java.text.Collator
import java.util.Locale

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

@Immutable
data class BehaviorOverviewClassGroup(
    val classId: Int,
    val className: String,
    val grade: Int,
    val pupils: List<BehaviorOverviewPupil>,
)

fun filterAndGroupBehaviorOverviewPupils(
    pupils: List<BehaviorOverviewPupil>,
    searchQuery: String,
    selectedRankFilter: AssessmentRank?,
): List<BehaviorOverviewClassGroup> {
    val normalized = searchQuery.trim().lowercase(Locale.GERMAN)
    val filtered = pupils.filter { pupil ->
        val matchesRank = selectedRankFilter == null ||
            AssessmentRank.fromValue(pupil.rank) == selectedRankFilter
        if (!matchesRank) return@filter false
        if (normalized.isEmpty()) return@filter true
        pupil.fullName.lowercase(Locale.GERMAN).contains(normalized) ||
            pupil.className.lowercase(Locale.GERMAN).contains(normalized) ||
            "klasse ${pupil.className}".lowercase(Locale.GERMAN).contains(normalized)
    }

    val byClass = LinkedHashMap<Int, MutableList<BehaviorOverviewPupil>>()
    for (pupil in filtered) {
        byClass.getOrPut(pupil.classId) { mutableListOf() }.add(pupil)
    }

    val collator = Collator.getInstance(Locale.GERMAN)
    return byClass.entries
        .map { (classId, groupPupils) ->
            val first = groupPupils.first()
            BehaviorOverviewClassGroup(
                classId = classId,
                className = first.className,
                grade = first.grade,
                pupils = groupPupils,
            )
        }
        .sortedWith(
            compareBy<BehaviorOverviewClassGroup> { it.grade }
                .thenComparator { a, b -> collator.compare(a.className, b.className) },
        )
}

data class SchulalltagUiState(
    val classes: List<SchoolClass> = emptyList(),
    val selectedClassId: Int? = null,
    val isAllClassesMode: Boolean = false,
    val behaviorOverview: BehaviorOverview? = null,
    val isLoadingOverview: Boolean = false,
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
            val nextSelectedClassId = when {
                lessonClassId != null && filteredClasses.any { it.id == lessonClassId } -> lessonClassId
                currentSelected != null && filteredClasses.any { it.id == currentSelected } -> currentSelected
                else -> filteredClasses.firstOrNull()?.id
            }

            _uiState.update { state ->
                state.copy(
                    classes = filteredClasses,
                    timetable = wave1.timetable,
                    behaviorTags = wave1.behaviorTags ?: state.behaviorTags,
                    selectedClassId = nextSelectedClassId,
                )
            }

            // Wave 2: fetch either school-wide overview or class-scoped details concurrently.
            if (_uiState.value.isAllClassesMode) {
                loadBehaviorOverview(includeActiveTimeouts = false)
                _uiState.update { it.copy(hasLoadedInitialData = true) }
            } else if (nextSelectedClassId != null) {
                val wave2 = coroutineScope {
                    val pupilsDeferred = async { api.getClassPupils(nextSelectedClassId) }
                    val cardsDeferred = async { api.getClassCards(nextSelectedClassId) }
                    val timeoutsDeferred = async { api.getClassTimeouts(nextSelectedClassId) }
                    val absencesDeferred = async { fetchAbsences(nextSelectedClassId) }
                    InitialWave2Result(
                        pupils = pupilsDeferred.await().pupils,
                        cards = cardsDeferred.await(),
                        timeouts = timeoutsDeferred.await(),
                        absences = absencesDeferred.await(),
                    )
                }
                val summaries = buildPupilRowSummaries(wave2.cards, wave2.timeouts)
                _uiState.update { state ->
                    if (state.selectedClassId == nextSelectedClassId) {
                        state.copy(
                            pupils = wave2.pupils,
                            classCards = wave2.cards,
                            classTimeouts = wave2.timeouts,
                            absences = wave2.absences.absences,
                            absencesStatus = wave2.absences.status,
                            pupilRowSummaries = summaries,
                            hasLoadedInitialData = true,
                        )
                    } else {
                        state.copy(hasLoadedInitialData = true)
                    }
                }
            } else {
                _uiState.update {
                    it.copy(
                        absences = emptyList(),
                        absencesStatus = ClassAbsencesStatus.Idle,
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
        if (_uiState.value.isAllClassesMode) {
            try {
                val (loadedTimetable, activeTimeouts, overview) = coroutineScope {
                    val timetableDeferred = async { runOptional { api.getCurrentTimetable() } }
                    val activeDeferred = async { runOptional { api.getActiveTimeouts() } }
                    val overviewDeferred = async { api.getBehaviorOverview() }
                    Triple(
                        timetableDeferred.await(),
                        activeDeferred.await(),
                        overviewDeferred.await(),
                    )
                }
                activeTimeouts?.let { _activeTimeoutCountUpdates.tryEmit(it.size) }
                _uiState.update { state ->
                    val updatedTimetable = loadedTimetable ?: state.timetable
                    if (state.isAllClassesMode) {
                        state.copy(
                            timetable = updatedTimetable,
                            behaviorOverview = overview,
                            errorMessage = null,
                        )
                    } else {
                        state.copy(timetable = updatedTimetable)
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _uiState.update { it.copy(errorMessage = e.localizedMessage) }
            }
            return
        }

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
                val cardsDeferred = async { api.getClassCards(classId) }
                val timeoutsDeferred = async { api.getClassTimeouts(classId) }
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
                    )
                } else {
                    state.copy(timetable = updatedTimetable)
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
            _uiState.update { state ->
                if (state.selectedClassId == classId) {
                    state.copy(
                        pupils = result.pupils,
                        classCards = result.cards,
                        classTimeouts = result.timeouts,
                        absences = result.absences.absences,
                        absencesStatus = result.absences.status,
                        pupilRowSummaries = summaries,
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
        if (_uiState.value.selectedClassId == classId && !_uiState.value.isAllClassesMode) return
        _uiState.update {
            it.copy(
                isAllClassesMode = false,
                selectedClassId = classId,
                absences = emptyList(),
                absencesStatus = ClassAbsencesStatus.Loading,
                errorMessage = null,
            )
        }
        loadClassDetails(classId)
    }

    suspend fun selectAllClasses() {
        _uiState.update {
            it.copy(
                isAllClassesMode = true,
                absences = emptyList(),
                absencesStatus = ClassAbsencesStatus.Idle,
                errorMessage = null,
            )
        }
        loadBehaviorOverview()
    }

    suspend fun loadBehaviorOverview(includeActiveTimeouts: Boolean = true) {
        _uiState.update { it.copy(isLoadingOverview = true, errorMessage = null) }
        try {
            val (overview, activeTimeouts) = coroutineScope {
                val overviewDeferred = async { api.getBehaviorOverview() }
                val activeDeferred = if (includeActiveTimeouts) {
                    async { runOptional { api.getActiveTimeouts() } }
                } else {
                    null
                }
                overviewDeferred.await() to activeDeferred?.await()
            }
            activeTimeouts?.let { _activeTimeoutCountUpdates.tryEmit(it.size) }
            _uiState.update { state ->
                if (state.isAllClassesMode) {
                    state.copy(behaviorOverview = overview)
                } else {
                    state
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _uiState.update { it.copy(errorMessage = e.localizedMessage) }
        } finally {
            _uiState.update { it.copy(isLoadingOverview = false) }
        }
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
