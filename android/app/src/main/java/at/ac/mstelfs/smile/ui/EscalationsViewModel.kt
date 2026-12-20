package at.ac.mstelfs.smile.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import at.ac.mstelfs.smile.data.ApiException
import at.ac.mstelfs.smile.data.EscalationContactChannel
import at.ac.mstelfs.smile.data.EscalationLimits
import at.ac.mstelfs.smile.data.EscalationStatus
import at.ac.mstelfs.smile.data.EscalationsApi
import at.ac.mstelfs.smile.data.TimeoutEscalationItem
import at.ac.mstelfs.smile.data.UpdateTimeoutEscalationRequest
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import java.time.LocalDateTime
import kotlin.coroutines.cancellation.CancellationException

enum class EscalationTab(val label: String) {
    Open("Offen"),
    InProgress("In Bearbeitung"),
    Completed("Erledigt"),
}

data class EscalationDraft(
    val contactChannel: EscalationContactChannel? = null,
    val contactAttempts: Int = 0,
    val contactAttemptsModified: Boolean = false,
    val scheduledForVienna: LocalDateTime? = null,
    val notes: String = "",
    val reopenReason: String = "",
)

data class EscalationsUiState(
    val pendingEscalations: List<TimeoutEscalationItem> = emptyList(),
    val handledEscalations: List<TimeoutEscalationItem> = emptyList(),
    val totalPendingCount: Int = 0,
    val activeTab: EscalationTab = EscalationTab.Open,
    val expandedKeys: Set<String> = emptySet(),
    val editingCompletedKey: String? = null,
    val reopeningCompletedKey: String? = null,
    val drafts: Map<String, EscalationDraft> = emptyMap(),
    val isLoading: Boolean = false,
    val hasLoaded: Boolean = false,
    val submittingKey: String? = null,
    val errorMessage: String? = null,
    val isForbidden: Boolean = false,
) {
    val openItems: List<TimeoutEscalationItem>
        get() = pendingEscalations.filter { it.resolvedStatus == EscalationStatus.Open }

    val inProgressItems: List<TimeoutEscalationItem>
        get() = pendingEscalations.filter {
            it.resolvedStatus == EscalationStatus.ContactPending ||
                it.resolvedStatus == EscalationStatus.Scheduled
        }

    val currentItems: List<TimeoutEscalationItem>
        get() = when (activeTab) {
            EscalationTab.Open -> openItems
            EscalationTab.InProgress -> inProgressItems
            EscalationTab.Completed -> handledEscalations
        }

    val currentLoadState: LoadState<List<TimeoutEscalationItem>>
        get() = resolveCollectionLoadState(
            items = currentItems,
            isLoading = isLoading,
            hasLoaded = hasLoaded,
            errorMessage = errorMessage,
            isForbidden = isForbidden,
        )

    fun draftFor(item: TimeoutEscalationItem): EscalationDraft =
        drafts[item.stableKey] ?: EscalationDraft(
            contactChannel = item.resolvedContactChannel,
            contactAttempts = item.contactAttempts,
            contactAttemptsModified = false,
            scheduledForVienna = utcIsoToViennaLocalDateTime(item.scheduledFor),
            notes = item.notes.orEmpty(),
            reopenReason = "",
        )
}

class EscalationsViewModel(
    private val api: EscalationsApi,
) : ViewModel() {

    private val _uiState = MutableStateFlow(EscalationsUiState())
    val uiState: StateFlow<EscalationsUiState> = _uiState.asStateFlow()

    suspend fun loadData(resetDraftsForKeys: Set<String> = emptySet()): Int? {
        _uiState.update { it.copy(isLoading = true, errorMessage = null) }
        return try {
            val response = api.getTimeoutEscalations()
            val pending = response.pendingEscalations
            val handled = response.handledEscalations
            val allItems = pending + handled

            _uiState.update { state ->
                val nextDrafts = state.drafts.toMutableMap()
                for (item in allItems) {
                    val key = item.stableKey
                    if (key !in nextDrafts || key in resetDraftsForKeys) {
                        nextDrafts[key] = EscalationDraft(
                            contactChannel = item.resolvedContactChannel,
                            contactAttempts = item.contactAttempts,
                            contactAttemptsModified = false,
                            scheduledForVienna = utcIsoToViennaLocalDateTime(item.scheduledFor),
                            notes = item.notes.orEmpty(),
                            reopenReason = "",
                        )
                    }
                }

                val nextExpanded = if (state.expandedKeys.isEmpty() && !state.hasLoaded) {
                    buildSet {
                        pending.firstOrNull { it.resolvedStatus == EscalationStatus.Open }
                            ?.let { add(it.stableKey) }
                        pending.firstOrNull {
                            it.resolvedStatus == EscalationStatus.ContactPending ||
                                it.resolvedStatus == EscalationStatus.Scheduled
                        }?.let { add(it.stableKey) }
                    }
                } else {
                    state.expandedKeys
                }

                state.copy(
                    pendingEscalations = pending,
                    handledEscalations = handled,
                    totalPendingCount = response.totalPendingCount,
                    expandedKeys = nextExpanded,
                    drafts = nextDrafts,
                    isLoading = false,
                    hasLoaded = true,
                    errorMessage = null,
                    isForbidden = false,
                )
            }
            response.totalPendingCount
        } catch (e: CancellationException) {
            throw e
        } catch (e: ApiException.ServerError) {
            val forbidden = e.status == 403
            val msg = if (forbidden) {
                e.message ?: "Nur die Schulleitung darf die Eskalationsübersicht einsehen."
            } else {
                e.message ?: "Die Time-Out-Eskalationen konnten nicht geladen werden."
            }
            _uiState.update {
                it.copy(
                    isLoading = false,
                    errorMessage = msg,
                    isForbidden = forbidden,
                )
            }
            null
        } catch (e: Exception) {
            _uiState.update {
                it.copy(
                    isLoading = false,
                    errorMessage = e.message
                        ?: "Die Time-Out-Eskalationen konnten nicht geladen werden. Bitte versuchen Sie es erneut.",
                )
            }
            null
        }
    }

    fun selectTab(tab: EscalationTab) {
        _uiState.update { it.copy(activeTab = tab) }
    }

    fun toggleExpanded(item: TimeoutEscalationItem) {
        val key = item.stableKey
        _uiState.update { state ->
            val next = if (key in state.expandedKeys) state.expandedKeys - key else state.expandedKeys + key
            state.copy(expandedKeys = next)
        }
    }

    fun toggleEditingCompleted(item: TimeoutEscalationItem) {
        val key = item.stableKey
        _uiState.update { state ->
            state.copy(
                reopeningCompletedKey = null,
                editingCompletedKey = if (state.editingCompletedKey == key) null else key,
            )
        }
    }

    fun toggleReopeningCompleted(item: TimeoutEscalationItem) {
        val key = item.stableKey
        _uiState.update { state ->
            state.copy(
                editingCompletedKey = null,
                reopeningCompletedKey = if (state.reopeningCompletedKey == key) null else key,
            )
        }
    }

    fun cancelCompletedEditors() {
        _uiState.update { it.copy(editingCompletedKey = null, reopeningCompletedKey = null) }
    }

    fun updateDraft(item: TimeoutEscalationItem, transform: (EscalationDraft) -> EscalationDraft) {
        val key = item.stableKey
        _uiState.update { state ->
            val current = state.draftFor(item)
            val updated = transform(current).let { d ->
                d.copy(
                    contactAttempts = d.contactAttempts.coerceIn(0, 100),
                    notes = d.notes.take(EscalationLimits.MAX_NOTES_LENGTH),
                    reopenReason = d.reopenReason.take(EscalationLimits.MAX_REOPEN_REASON_LENGTH),
                )
            }
            state.copy(drafts = state.drafts + (key to updated))
        }
    }

    suspend fun saveProgress(
        item: TimeoutEscalationItem,
        forceCompleted: Boolean = false,
        preserveCompleted: Boolean = false,
    ): Boolean {
        val key = item.stableKey
        val draft = _uiState.value.draftFor(item)
        val scheduledIso = draft.scheduledForVienna?.let { viennaLocalDateTimeToUtcIso(it) }
        val trimmedNotes = draft.notes.trim().take(EscalationLimits.MAX_NOTES_LENGTH).takeIf { it.isNotEmpty() }

        val nextStatus = when {
            forceCompleted || preserveCompleted -> EscalationStatus.Completed
            scheduledIso != null -> EscalationStatus.Scheduled
            else -> EscalationStatus.ContactPending
        }

        val finalNotes = trimmedNotes ?: if (forceCompleted) {
            "Eltern verständigt & Nachholtermin am Nachmittag abgeschlossen"
        } else {
            null
        }

        val logAttempt = if (!forceCompleted && !preserveCompleted && !draft.contactAttemptsModified) {
            draft.contactChannel != null
        } else {
            null
        }

        val explicitAttempts = if (!forceCompleted && !preserveCompleted && draft.contactAttemptsModified) {
            draft.contactAttempts
        } else {
            null
        }

        _uiState.update { it.copy(submittingKey = key, errorMessage = null) }
        return try {
            api.updateTimeoutEscalation(
                UpdateTimeoutEscalationRequest(
                    pupilId = item.pupilId,
                    milestoneCount = item.milestoneCount,
                    status = nextStatus,
                    contactChannel = draft.contactChannel,
                    includeContactChannel = true,
                    logContactAttempt = logAttempt,
                    contactAttempts = explicitAttempts,
                    scheduledFor = scheduledIso,
                    includeScheduledFor = true,
                    notes = finalNotes,
                    includeNotes = true,
                )
            )
            _uiState.update { it.copy(editingCompletedKey = null) }
            loadData(resetDraftsForKeys = setOf(key))
            _uiState.update { state ->
                val nextTab = when {
                    forceCompleted -> EscalationTab.Completed
                    !preserveCompleted && state.activeTab == EscalationTab.Open -> EscalationTab.InProgress
                    else -> state.activeTab
                }
                state.copy(activeTab = nextTab, submittingKey = null)
            }
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: ApiException.ServerError) {
            _uiState.update {
                it.copy(
                    submittingKey = null,
                    errorMessage = e.message ?: "Fehler beim Speichern der Time-Out-Eskalation.",
                    isForbidden = e.status == 403,
                )
            }
            false
        } catch (e: Exception) {
            _uiState.update {
                it.copy(
                    submittingKey = null,
                    errorMessage = e.message ?: "Fehler beim Speichern der Time-Out-Eskalation.",
                )
            }
            false
        }
    }

    suspend fun reopenEscalation(item: TimeoutEscalationItem): Boolean {
        val key = item.stableKey
        val draft = _uiState.value.draftFor(item)
        val reason = draft.reopenReason.trim().take(EscalationLimits.MAX_REOPEN_REASON_LENGTH).takeIf { it.isNotEmpty() }

        _uiState.update { it.copy(submittingKey = key, errorMessage = null) }
        return try {
            api.updateTimeoutEscalation(
                UpdateTimeoutEscalationRequest(
                    pupilId = item.pupilId,
                    milestoneCount = item.milestoneCount,
                    status = EscalationStatus.Open,
                    reopenReason = reason,
                    includeReopenReason = true,
                )
            )
            _uiState.update { it.copy(reopeningCompletedKey = null, editingCompletedKey = null) }
            loadData(resetDraftsForKeys = setOf(key))
            _uiState.update { state ->
                state.copy(
                    activeTab = EscalationTab.Open,
                    expandedKeys = state.expandedKeys + key,
                    submittingKey = null,
                )
            }
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: ApiException.ServerError) {
            _uiState.update {
                it.copy(
                    submittingKey = null,
                    errorMessage = e.message ?: "Fehler beim Wiederöffnen der Time-Out-Eskalation.",
                    isForbidden = e.status == 403,
                )
            }
            false
        } catch (e: Exception) {
            _uiState.update {
                it.copy(
                    submittingKey = null,
                    errorMessage = e.message ?: "Fehler beim Wiederöffnen der Time-Out-Eskalation.",
                )
            }
            false
        }
    }

    companion object {
        fun factory(api: EscalationsApi): ViewModelProvider.Factory =
            object : ViewModelProvider.Factory {
                @Suppress("UNCHECKED_CAST")
                override fun <T : ViewModel> create(modelClass: Class<T>): T =
                    EscalationsViewModel(api) as T
            }
    }
}
