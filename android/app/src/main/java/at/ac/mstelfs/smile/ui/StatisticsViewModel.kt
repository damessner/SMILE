package at.ac.mstelfs.smile.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import at.ac.mstelfs.smile.data.SmileApi
import at.ac.mstelfs.smile.data.StatisticsResponse
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

enum class PupilFilter(val label: String) {
    All("Alle"),
    HasCards("Mit Einträgen"),
    Green("Grün"),
    Yellow("Gelb"),
    Red("Rot"),
    Timeout("Time-Out"),
}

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
)

class StatisticsViewModel(
    private val api: SmileApi,
) : ViewModel() {

    private val _uiState = MutableStateFlow(StatisticsUiState())
    val uiState: StateFlow<StatisticsUiState> = _uiState.asStateFlow()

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
        _uiState.update { it.copy(selectedClassId = classId) }
    }

    fun setDateRange(startDate: String?, endDate: String?) {
        _uiState.update { it.copy(startDate = startDate, endDate = endDate) }
    }

    fun updateSearchQuery(query: String) {
        _uiState.update { it.copy(searchQuery = query) }
    }

    fun selectPupilFilter(filter: PupilFilter) {
        _uiState.update { it.copy(pupilFilter = filter) }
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
