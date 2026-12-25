package at.ac.mstelfs.smile.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import at.ac.mstelfs.smile.data.AccountSettingsApi
import at.ac.mstelfs.smile.data.NotificationClassSubscription
import at.ac.mstelfs.smile.data.User
import at.ac.mstelfs.smile.data.WebUntisAccountResponse
import at.ac.mstelfs.smile.data.WebUntisOutboxResponse
import at.ac.mstelfs.smile.data.WebUntisStatusResponse
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlin.coroutines.cancellation.CancellationException

enum class AccountDestination {
    Hub,
    WebUntis,
    Notifications,
    RecoveryEmail,
    ChangePassword,
    ReleaseHistory,
}

enum class NotificationFlagKey {
    Green,
    Yellow,
    Red,
    Timeout,
    Cooldown,
    WeeklyDigest,
}

object AccountSettingsValidation {
    private val EMAIL_REGEX = Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$")

    fun isValidEmail(raw: String): Boolean {
        val trimmed = raw.trim()
        return trimmed.isNotEmpty() && trimmed.length <= 254 && EMAIL_REGEX.matches(trimmed)
    }

    fun validateNotificationSave(
        email: String,
        classes: List<NotificationClassSubscription>,
    ): String? {
        val trimmed = email.trim()
        val hasActive = classes.any { it.hasAnyFlag }
        if (trimmed.isNotEmpty() && !isValidEmail(trimmed)) {
            return "Bitte eine gültige E-Mail-Adresse eingeben."
        }
        if (hasActive && trimmed.isEmpty()) {
            return "Bitte eine gültige E-Mail-Adresse für die Benachrichtigungen angeben."
        }
        return null
    }

    fun validateRecoveryEmail(raw: String): String? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return null
        return if (isValidEmail(trimmed)) null else "Bitte eine gültige E-Mail-Adresse eingeben."
    }

    fun validatePasswordChange(
        currentPassword: String,
        newPassword: String,
        confirmPassword: String,
    ): String? {
        if (currentPassword.isEmpty()) {
            return "Bitte geben Sie Ihr aktuelles Passwort an."
        }
        if (newPassword.length < 12) {
            return "Das neue Passwort muss mindestens 12 Zeichen lang sein."
        }
        if (newPassword != confirmPassword) {
            return "Die neuen Passwörter stimmen nicht überein."
        }
        if (newPassword == currentPassword) {
            return "Das neue Passwort muss sich vom bisherigen unterscheiden."
        }
        return null
    }

    fun canAccessStaffSettings(user: User): Boolean = user.role != "pupil"

    fun canMutateAccountSettings(user: User, isDemoMode: Boolean): Boolean =
        !isDemoMode && user.viewAs != true

    fun canMutateStaffSettings(user: User, isDemoMode: Boolean): Boolean =
        canAccessStaffSettings(user) && canMutateAccountSettings(user, isDemoMode)
}

data class AccountSettingsUiState(
    // WebUntis & Sync
    val isLoadingWebUntis: Boolean = false,
    val webUntisStatus: WebUntisStatusResponse? = null,
    val webUntisAccount: WebUntisAccountResponse? = null,
    val webUntisOutbox: WebUntisOutboxResponse = WebUntisOutboxResponse(),
    val autoSyncCards: Boolean = false,
    val isSavingAutoSync: Boolean = false,
    val connectServer: String = "",
    val connectSchool: String = "",
    val connectUsername: String = "",
    val connectSecret: String = "",
    val isConnectingWebUntis: Boolean = false,
    val isDisconnectingWebUntis: Boolean = false,
    val isMutatingOutbox: Boolean = false,
    val mutatingOutboxItemId: String? = null,
    val webUntisError: String? = null,
    val webUntisSuccess: String? = null,
    val webUntisConnectionChanged: Boolean = false,

    // E-Mail Notifications
    val isLoadingNotifications: Boolean = false,
    val notificationEmail: String = "",
    val notificationClasses: List<NotificationClassSubscription> = emptyList(),
    val isSavingNotifications: Boolean = false,
    val notificationError: String? = null,
    val notificationSuccess: String? = null,
    val notificationsLoaded: Boolean = false,

    // Recovery E-Mail
    val recoveryEmailDraft: String = "",
    val isSavingRecoveryEmail: Boolean = false,
    val recoveryEmailError: String? = null,
    val recoveryEmailSuccess: String? = null,

    // Voluntary Password Change
    val currentPassword: String = "",
    val newPassword: String = "",
    val confirmPassword: String = "",
    val isSavingPassword: Boolean = false,
    val passwordError: String? = null,
    val passwordSuccess: String? = null,
) {
    val activeNotificationClassCount: Int
        get() = notificationClasses.count { it.hasAnyFlag }

    val hasWeeklyDigestActive: Boolean
        get() = notificationClasses.any { it.weeklyDigest }

    val webUntisSummaryText: String
        get() {
            val linked = webUntisAccount?.takeIf { it.connected }?.account
            if (linked != null) {
                val parts = listOfNotNull(
                    linked.school?.takeIf { it.isNotBlank() },
                    linked.teacherShort?.takeIf { it.isNotBlank() } ?: linked.username.takeIf { it.isNotBlank() },
                )
                return if (parts.isNotEmpty()) "Verbunden (${parts.joinToString(" · ")})" else "Verbunden"
            }
            val status = webUntisStatus
            if (status?.connected == true) {
                if (status.account == "service") {
                    val schoolPart = status.school?.takeIf { it.isNotBlank() }?.let { " ($it)" } ?: ""
                    return "Dienstkonto aktiv$schoolPart"
                }
                val parts = listOfNotNull(
                    status.school?.takeIf { it.isNotBlank() },
                    status.teacherShort?.takeIf { it.isNotBlank() },
                )
                return if (parts.isNotEmpty()) "Verbunden (${parts.joinToString(" · ")})" else "Verbunden"
            }
            return "Nicht verbunden"
        }

    val isWebUntisConnected: Boolean
        get() = webUntisAccount?.connected == true || webUntisStatus?.connected == true
}

class AccountSettingsViewModel(
    private val api: AccountSettingsApi,
) : ViewModel() {

    private val _uiState = MutableStateFlow(AccountSettingsUiState())
    val uiState: StateFlow<AccountSettingsUiState> = _uiState.asStateFlow()

    fun syncUserMetadata(user: User) {
        _uiState.update { current ->
            current.copy(
                autoSyncCards = user.webuntisAutoSyncCards ?: current.autoSyncCards,
                recoveryEmailDraft = if (current.recoveryEmailDraft.isEmpty() && !user.email.isNullOrBlank()) {
                    user.email
                } else {
                    current.recoveryEmailDraft
                },
            )
        }
    }

    fun resetRecoveryEmailDraft(user: User) {
        _uiState.update {
            it.copy(
                recoveryEmailDraft = user.email.orEmpty(),
                recoveryEmailError = null,
                recoveryEmailSuccess = null,
            )
        }
    }

    fun clearPasswordForm() {
        _uiState.update {
            it.copy(
                currentPassword = "",
                newPassword = "",
                confirmPassword = "",
                passwordError = null,
                passwordSuccess = null,
            )
        }
    }

    fun consumeWebUntisConnectionChanged(): Boolean {
        val changed = _uiState.value.webUntisConnectionChanged
        if (changed) {
            _uiState.update { it.copy(webUntisConnectionChanged = false) }
        }
        return changed
    }

    suspend fun loadHubSummary(user: User, isDemoMode: Boolean) {
        syncUserMetadata(user)
        if (!AccountSettingsValidation.canAccessStaffSettings(user)) return
        if (isDemoMode) {
            _uiState.update {
                it.copy(
                    isLoadingWebUntis = false,
                    isLoadingNotifications = false,
                    webUntisStatus = WebUntisStatusResponse(connected = false, account = "none"),
                    webUntisAccount = WebUntisAccountResponse(connected = false, account = null),
                    webUntisOutbox = WebUntisOutboxResponse(),
                )
            }
            return
        }
        loadWebUntis(user, isDemoMode = false)
        loadNotifications(user, isDemoMode = false)
    }

    suspend fun loadWebUntis(user: User, isDemoMode: Boolean) {
        if (!AccountSettingsValidation.canAccessStaffSettings(user)) return
        if (isDemoMode) {
            _uiState.update {
                it.copy(
                    isLoadingWebUntis = false,
                    webUntisStatus = WebUntisStatusResponse(connected = false, account = "none"),
                    webUntisAccount = WebUntisAccountResponse(connected = false, account = null),
                    webUntisOutbox = WebUntisOutboxResponse(),
                    webUntisError = null,
                )
            }
            return
        }
        _uiState.update { it.copy(isLoadingWebUntis = true, webUntisError = null) }
        try {
            val status = api.getWebUntisStatus()
            val account = api.getWebUntisAccount()
            val outbox = if (user.viewAs == true) {
                WebUntisOutboxResponse()
            } else {
                try {
                    api.getWebUntisOutbox()
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    _uiState.value.webUntisOutbox
                }
            }
            _uiState.update { current ->
                current.copy(
                    isLoadingWebUntis = false,
                    webUntisStatus = status,
                    webUntisAccount = account,
                    webUntisOutbox = outbox,
                    connectServer = current.connectServer.ifBlank {
                        account.account?.server ?: status.server.orEmpty()
                    },
                    connectSchool = current.connectSchool.ifBlank {
                        account.account?.school ?: status.school.orEmpty()
                    },
                    connectUsername = current.connectUsername.ifBlank {
                        account.account?.username.orEmpty()
                    },
                    webUntisError = null,
                )
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _uiState.update {
                it.copy(
                    isLoadingWebUntis = false,
                    webUntisError = e.localizedMessage ?: "WebUntis-Status konnte nicht geladen werden.",
                )
            }
        }
    }

    fun updateConnectServer(value: String) = _uiState.update { it.copy(connectServer = value, webUntisError = null) }
    fun updateConnectSchool(value: String) = _uiState.update { it.copy(connectSchool = value, webUntisError = null) }
    fun updateConnectUsername(value: String) = _uiState.update { it.copy(connectUsername = value, webUntisError = null) }
    fun updateConnectSecret(value: String) = _uiState.update { it.copy(connectSecret = value, webUntisError = null) }

    suspend fun connectWebUntis(user: User, isDemoMode: Boolean): Boolean {
        if (!AccountSettingsValidation.canMutateStaffSettings(user, isDemoMode)) {
            _uiState.update {
                it.copy(
                    webUntisError = readOnlyOrDemoMessage(user, isDemoMode),
                    webUntisSuccess = null,
                )
            }
            return false
        }
        val state = _uiState.value
        if (state.connectUsername.trim().isEmpty() || state.connectSecret.isEmpty()) {
            _uiState.update {
                it.copy(
                    webUntisError = "Bitte WebUntis-Benutzername und Passwort eingeben.",
                    webUntisSuccess = null,
                )
            }
            return false
        }
        _uiState.update {
            it.copy(isConnectingWebUntis = true, webUntisError = null, webUntisSuccess = null)
        }
        return try {
            val res = api.connectWebUntisAccount(
                server = state.connectServer.trim().takeIf { it.isNotEmpty() },
                school = state.connectSchool.trim().takeIf { it.isNotEmpty() },
                username = state.connectUsername.trim(),
                secret = state.connectSecret,
            )
            val label = res.teacherShort?.takeIf { it.isNotBlank() } ?: state.connectUsername.trim()
            _uiState.update {
                it.copy(
                    isConnectingWebUntis = false,
                    connectSecret = "",
                    webUntisSuccess = "WebUntis-Konto ($label) erfolgreich verbunden.",
                    webUntisConnectionChanged = true,
                )
            }
            loadWebUntis(user, isDemoMode = false)
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _uiState.update {
                it.copy(
                    isConnectingWebUntis = false,
                    webUntisError = e.localizedMessage ?: "Verbindung zu WebUntis fehlgeschlagen.",
                )
            }
            false
        }
    }

    suspend fun disconnectWebUntis(user: User, isDemoMode: Boolean): Boolean {
        if (!AccountSettingsValidation.canMutateStaffSettings(user, isDemoMode)) {
            _uiState.update {
                it.copy(
                    webUntisError = readOnlyOrDemoMessage(user, isDemoMode),
                    webUntisSuccess = null,
                )
            }
            return false
        }
        _uiState.update {
            it.copy(isDisconnectingWebUntis = true, webUntisError = null, webUntisSuccess = null)
        }
        return try {
            api.disconnectWebUntisAccount()
            _uiState.update {
                it.copy(
                    isDisconnectingWebUntis = false,
                    webUntisSuccess = "WebUntis-Verbindung getrennt.",
                    webUntisConnectionChanged = true,
                )
            }
            loadWebUntis(user, isDemoMode = false)
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _uiState.update {
                it.copy(
                    isDisconnectingWebUntis = false,
                    webUntisError = e.localizedMessage ?: "Verbindung konnte nicht getrennt werden.",
                )
            }
            false
        }
    }

    suspend fun setAutoSyncCards(enabled: Boolean, user: User, isDemoMode: Boolean): Boolean {
        if (!AccountSettingsValidation.canMutateStaffSettings(user, isDemoMode)) {
            _uiState.update {
                it.copy(
                    webUntisError = readOnlyOrDemoMessage(user, isDemoMode),
                    webUntisSuccess = null,
                )
            }
            return false
        }
        val previous = _uiState.value.autoSyncCards
        _uiState.update {
            it.copy(autoSyncCards = enabled, isSavingAutoSync = true, webUntisError = null, webUntisSuccess = null)
        }
        return try {
            val res = api.setWebUntisAutoSyncCards(enabled)
            _uiState.update {
                it.copy(
                    autoSyncCards = res.webuntisAutoSyncCards,
                    isSavingAutoSync = false,
                )
            }
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _uiState.update {
                it.copy(
                    autoSyncCards = previous,
                    isSavingAutoSync = false,
                    webUntisError = e.localizedMessage ?: "Einstellung konnte nicht gespeichert werden.",
                )
            }
            false
        }
    }

    suspend fun retryAllOutbox(user: User, isDemoMode: Boolean): Boolean {
        if (!AccountSettingsValidation.canMutateStaffSettings(user, isDemoMode)) {
            _uiState.update { it.copy(webUntisError = readOnlyOrDemoMessage(user, isDemoMode)) }
            return false
        }
        _uiState.update { it.copy(isMutatingOutbox = true, webUntisError = null, webUntisSuccess = null) }
        return try {
            val res = api.retryAllWebUntisOutbox()
            val outbox = api.getWebUntisOutbox()
            val msg = if (res.requeued > 0) {
                "${res.requeued} Einträge erneut in die Warteschlange gestellt."
            } else {
                "Keine fehlgeschlagenen Einträge zum erneuten Senden vorhanden."
            }
            _uiState.update {
                it.copy(
                    isMutatingOutbox = false,
                    webUntisOutbox = outbox,
                    webUntisSuccess = msg,
                )
            }
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _uiState.update {
                it.copy(
                    isMutatingOutbox = false,
                    webUntisError = e.localizedMessage ?: "Erneutes Senden fehlgeschlagen.",
                )
            }
            false
        }
    }

    suspend fun retryOutboxItem(id: String, user: User, isDemoMode: Boolean): Boolean {
        if (!AccountSettingsValidation.canMutateStaffSettings(user, isDemoMode)) {
            _uiState.update { it.copy(webUntisError = readOnlyOrDemoMessage(user, isDemoMode)) }
            return false
        }
        _uiState.update { it.copy(mutatingOutboxItemId = id, webUntisError = null, webUntisSuccess = null) }
        return try {
            api.retryWebUntisOutboxItem(id)
            val outbox = api.getWebUntisOutbox()
            _uiState.update {
                it.copy(
                    mutatingOutboxItemId = null,
                    webUntisOutbox = outbox,
                    webUntisSuccess = "Eintrag wurde erneut verarbeitet.",
                )
            }
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _uiState.update {
                it.copy(
                    mutatingOutboxItemId = null,
                    webUntisError = e.localizedMessage ?: "Eintrag konnte nicht erneut gesendet werden.",
                )
            }
            false
        }
    }

    suspend fun clearFailedOutbox(user: User, isDemoMode: Boolean): Boolean {
        if (!AccountSettingsValidation.canMutateStaffSettings(user, isDemoMode)) {
            _uiState.update { it.copy(webUntisError = readOnlyOrDemoMessage(user, isDemoMode)) }
            return false
        }
        _uiState.update { it.copy(isMutatingOutbox = true, webUntisError = null, webUntisSuccess = null) }
        return try {
            val res = api.clearFailedWebUntisOutbox()
            val outbox = api.getWebUntisOutbox()
            _uiState.update {
                it.copy(
                    isMutatingOutbox = false,
                    webUntisOutbox = outbox,
                    webUntisSuccess = "${res.deleted} fehlgeschlagene Einträge verworfen.",
                )
            }
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _uiState.update {
                it.copy(
                    isMutatingOutbox = false,
                    webUntisError = e.localizedMessage ?: "Einträge konnten nicht verworfen werden.",
                )
            }
            false
        }
    }

    suspend fun discardOutboxItem(id: String, user: User, isDemoMode: Boolean): Boolean {
        if (!AccountSettingsValidation.canMutateStaffSettings(user, isDemoMode)) {
            _uiState.update { it.copy(webUntisError = readOnlyOrDemoMessage(user, isDemoMode)) }
            return false
        }
        _uiState.update { it.copy(mutatingOutboxItemId = id, webUntisError = null, webUntisSuccess = null) }
        return try {
            api.discardWebUntisOutboxItem(id)
            val outbox = api.getWebUntisOutbox()
            _uiState.update {
                it.copy(
                    mutatingOutboxItemId = null,
                    webUntisOutbox = outbox,
                    webUntisSuccess = "Eintrag verworfen.",
                )
            }
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _uiState.update {
                it.copy(
                    mutatingOutboxItemId = null,
                    webUntisError = e.localizedMessage ?: "Eintrag konnte nicht verworfen werden.",
                )
            }
            false
        }
    }

    // MARK: - E-Mail Notifications

    suspend fun loadNotifications(user: User, isDemoMode: Boolean) {
        if (!AccountSettingsValidation.canAccessStaffSettings(user)) return
        if (isDemoMode) {
            _uiState.update {
                it.copy(
                    isLoadingNotifications = false,
                    notificationsLoaded = true,
                    notificationError = null,
                )
            }
            return
        }
        _uiState.update { it.copy(isLoadingNotifications = true, notificationError = null) }
        try {
            val prefs = api.getNotificationPreferences()
            _uiState.update {
                it.copy(
                    isLoadingNotifications = false,
                    notificationEmail = prefs.email,
                    notificationClasses = prefs.classes,
                    notificationsLoaded = true,
                    notificationError = null,
                )
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _uiState.update {
                it.copy(
                    isLoadingNotifications = false,
                    notificationError = e.localizedMessage ?: "Benachrichtigungen konnten nicht geladen werden.",
                )
            }
        }
    }

    fun updateNotificationEmail(value: String) {
        _uiState.update {
            it.copy(notificationEmail = value, notificationError = null, notificationSuccess = null)
        }
    }

    fun toggleNotificationFlag(classId: Int, key: NotificationFlagKey, value: Boolean) {
        _uiState.update { current ->
            val updated = current.notificationClasses.map { row ->
                if (row.classId != classId) {
                    row
                } else {
                    when (key) {
                        NotificationFlagKey.Green -> row.copy(green = value)
                        NotificationFlagKey.Yellow -> row.copy(yellow = value)
                        NotificationFlagKey.Red -> row.copy(red = value)
                        NotificationFlagKey.Timeout -> row.copy(timeout = value)
                        NotificationFlagKey.Cooldown -> row.copy(cooldown = value)
                        NotificationFlagKey.WeeklyDigest -> row.copy(weeklyDigest = value)
                    }
                }
            }
            current.copy(
                notificationClasses = updated,
                notificationError = null,
                notificationSuccess = null,
            )
        }
    }

    suspend fun saveNotifications(user: User, isDemoMode: Boolean): Boolean {
        if (!AccountSettingsValidation.canMutateStaffSettings(user, isDemoMode)) {
            _uiState.update {
                it.copy(
                    notificationError = readOnlyOrDemoMessage(user, isDemoMode),
                    notificationSuccess = null,
                )
            }
            return false
        }
        val state = _uiState.value
        val validationError = AccountSettingsValidation.validateNotificationSave(
            email = state.notificationEmail,
            classes = state.notificationClasses,
        )
        if (validationError != null) {
            _uiState.update { it.copy(notificationError = validationError, notificationSuccess = null) }
            return false
        }
        _uiState.update {
            it.copy(isSavingNotifications = true, notificationError = null, notificationSuccess = null)
        }
        return try {
            val activeCount = state.notificationClasses.count { it.hasAnyFlag }
            api.saveNotificationPreferences(state.notificationEmail.trim(), state.notificationClasses)
            _uiState.update {
                it.copy(
                    isSavingNotifications = false,
                    notificationEmail = state.notificationEmail.trim(),
                    notificationSuccess = if (activeCount > 0) {
                        "Benachrichtigungen für $activeCount Klasse(n) gespeichert."
                    } else {
                        "Benachrichtigungen entfernt."
                    },
                )
            }
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _uiState.update {
                it.copy(
                    isSavingNotifications = false,
                    notificationError = e.localizedMessage ?: "Benachrichtigungen konnten nicht gespeichert werden.",
                )
            }
            false
        }
    }

    // MARK: - Recovery E-Mail

    fun updateRecoveryEmailDraft(value: String) {
        _uiState.update {
            it.copy(recoveryEmailDraft = value, recoveryEmailError = null, recoveryEmailSuccess = null)
        }
    }

    suspend fun saveRecoveryEmail(user: User, isDemoMode: Boolean): Boolean {
        if (!AccountSettingsValidation.canMutateStaffSettings(user, isDemoMode)) {
            _uiState.update {
                it.copy(
                    recoveryEmailError = readOnlyOrDemoMessage(user, isDemoMode),
                    recoveryEmailSuccess = null,
                )
            }
            return false
        }
        val trimmed = _uiState.value.recoveryEmailDraft.trim()
        val validationError = AccountSettingsValidation.validateRecoveryEmail(trimmed)
        if (validationError != null) {
            _uiState.update { it.copy(recoveryEmailError = validationError, recoveryEmailSuccess = null) }
            return false
        }
        _uiState.update {
            it.copy(isSavingRecoveryEmail = true, recoveryEmailError = null, recoveryEmailSuccess = null)
        }
        return try {
            val res = api.updateRecoveryEmail(trimmed.takeIf { it.isNotEmpty() })
            val persisted = res.user?.email ?: trimmed.takeIf { it.isNotEmpty() }
            _uiState.update {
                it.copy(
                    isSavingRecoveryEmail = false,
                    recoveryEmailDraft = persisted.orEmpty(),
                    recoveryEmailSuccess = if (persisted != null) {
                        "Wiederherstellungs-E-Mail gespeichert."
                    } else {
                        "Wiederherstellungs-E-Mail entfernt."
                    },
                )
            }
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _uiState.update {
                it.copy(
                    isSavingRecoveryEmail = false,
                    recoveryEmailError = e.localizedMessage ?: "Wiederherstellungs-E-Mail konnte nicht gespeichert werden.",
                )
            }
            false
        }
    }

    suspend fun clearRecoveryEmail(user: User, isDemoMode: Boolean): Boolean {
        _uiState.update { it.copy(recoveryEmailDraft = "") }
        return saveRecoveryEmail(user, isDemoMode)
    }

    // MARK: - Voluntary Password Change

    fun updateCurrentPassword(value: String) = _uiState.update {
        it.copy(currentPassword = value, passwordError = null, passwordSuccess = null)
    }

    fun updateNewPassword(value: String) = _uiState.update {
        it.copy(newPassword = value, passwordError = null, passwordSuccess = null)
    }

    fun updateConfirmPassword(value: String) = _uiState.update {
        it.copy(confirmPassword = value, passwordError = null, passwordSuccess = null)
    }

    suspend fun changePassword(user: User, isDemoMode: Boolean): Boolean {
        if (!AccountSettingsValidation.canMutateAccountSettings(user, isDemoMode)) {
            _uiState.update {
                it.copy(
                    passwordError = readOnlyOrDemoMessage(user, isDemoMode),
                    passwordSuccess = null,
                )
            }
            return false
        }
        val state = _uiState.value
        val validationError = AccountSettingsValidation.validatePasswordChange(
            currentPassword = state.currentPassword,
            newPassword = state.newPassword,
            confirmPassword = state.confirmPassword,
        )
        if (validationError != null) {
            _uiState.update { it.copy(passwordError = validationError, passwordSuccess = null) }
            return false
        }
        _uiState.update {
            it.copy(isSavingPassword = true, passwordError = null, passwordSuccess = null)
        }
        return try {
            api.changePassword(state.currentPassword, state.newPassword)
            _uiState.update {
                it.copy(
                    isSavingPassword = false,
                    currentPassword = "",
                    newPassword = "",
                    confirmPassword = "",
                    passwordSuccess = "Passwort wurde erfolgreich geändert.",
                )
            }
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _uiState.update {
                it.copy(
                    isSavingPassword = false,
                    passwordError = e.localizedMessage ?: "Passwort konnte nicht geändert werden.",
                )
            }
            false
        }
    }

    private fun readOnlyOrDemoMessage(user: User, isDemoMode: Boolean): String = when {
        isDemoMode -> "Im Demo-Modus können keine Änderungen gespeichert werden."
        user.viewAs == true -> "Ansicht als Lehrkraft ist schreibgeschützt."
        user.role == "pupil" -> "Diese Einstellung steht für Schülerkonten nicht zur Verfügung."
        else -> "Aktion derzeit nicht erlaubt."
    }

    companion object {
        fun factory(api: AccountSettingsApi): ViewModelProvider.Factory =
            object : ViewModelProvider.Factory {
                @Suppress("UNCHECKED_CAST")
                override fun <T : ViewModel> create(modelClass: Class<T>): T =
                    AccountSettingsViewModel(api) as T
            }
    }
}
