package at.ac.mstelfs.smile.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import at.ac.mstelfs.smile.data.SmileApi
import at.ac.mstelfs.smile.data.TimeoutIncident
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

data class LernwerkstattUiState(
    val activeItems: List<TimeoutIncident> = emptyList(),
    val historyItems: List<TimeoutIncident> = emptyList(),
    val showHistory: Boolean = false,
    val isLoading: Boolean = false,
    val errorMessage: String? = null,
    val hasLoadedInitialData: Boolean = false,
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

    /**
     * Fetches active timeouts and timeout history concurrently in a single parallel wave.
     * Timeout history errors are caught inside its async block so active items still load.
     */
    suspend fun loadData() {
        initialLoadInProgress = true
        _uiState.update { it.copy(isLoading = true, errorMessage = null) }
        try {
            val (active, history) = coroutineScope {
                val activeDeferred = async { api.getActiveTimeouts() }
                val historyDeferred = async {
                    try {
                        api.getTimeoutHistory()
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        emptyList()
                    }
                }
                activeDeferred.await() to historyDeferred.await()
            }
            _activeTimeoutCountUpdates.tryEmit(active.size)
            _uiState.update {
                it.copy(
                    activeItems = active,
                    historyItems = history,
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

    companion object {
        fun factory(api: SmileApi): ViewModelProvider.Factory = object : ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T : ViewModel> create(modelClass: Class<T>): T {
                return LernwerkstattViewModel(api) as T
            }
        }
    }
}
