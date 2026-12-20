package at.ac.mstelfs.smile.ui

import at.ac.mstelfs.smile.data.AccountSettingsApi
import at.ac.mstelfs.smile.data.ApiClient
import at.ac.mstelfs.smile.data.ApiException
import at.ac.mstelfs.smile.data.NotificationClassSubscription
import at.ac.mstelfs.smile.data.NotificationPreferencesResponse
import at.ac.mstelfs.smile.data.RecoveryEmailResponse
import at.ac.mstelfs.smile.data.SimpleSuccessResponse
import at.ac.mstelfs.smile.data.TeacherInfo
import at.ac.mstelfs.smile.data.User
import at.ac.mstelfs.smile.data.WebUntisAccountResponse
import at.ac.mstelfs.smile.data.WebUntisAutoSyncResponse
import at.ac.mstelfs.smile.data.WebUntisConnectResponse
import at.ac.mstelfs.smile.data.WebUntisLinkedAccount
import at.ac.mstelfs.smile.data.WebUntisOutboxDeleteResponse
import at.ac.mstelfs.smile.data.WebUntisOutboxItem
import at.ac.mstelfs.smile.data.WebUntisOutboxResponse
import at.ac.mstelfs.smile.data.WebUntisOutboxRetryAllResponse
import at.ac.mstelfs.smile.data.WebUntisOutboxRetryOneResponse
import at.ac.mstelfs.smile.data.WebUntisStatusResponse
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AccountSettingsViewModelTest {

    private val teacherUser = User(
        id = "u-1",
        username = "berg",
        role = "teacher",
        teacherId = 10,
        teacher = TeacherInfo(10, "BERG", "Anna Berger"),
        email = "a.berger@ms-telfs.at",
        hasRecoveryEmail = true,
        webuntisAutoSyncCards = false,
    )

    private val viewAsUser = teacherUser.copy(viewAs = true, actUsername = "hub")
    private val pupilUser = User(id = "u-p", username = "pupil1", role = "pupil")

    @Test
    fun webUntisConnectDisconnectAndAutoSyncLifecycle() = runBlocking {
        val api = FakeAccountSettingsApi()
        val vm = AccountSettingsViewModel(api)

        vm.loadHubSummary(teacherUser, isDemoMode = false)
        assertFalse(vm.uiState.value.isWebUntisConnected)
        assertEquals("kratos.webuntis.com", vm.uiState.value.connectServer)
        assertEquals("ms-telfs", vm.uiState.value.connectSchool)

        vm.updateConnectUsername("berg")
        vm.updateConnectSecret(" secret-with-space ")
        val connected = vm.connectWebUntis(teacherUser, isDemoMode = false)
        assertTrue(connected)
        assertTrue(vm.uiState.value.isWebUntisConnected)
        assertEquals(" secret-with-space ", api.lastConnectedSecret)
        assertEquals("", vm.uiState.value.connectSecret)
        assertTrue(vm.consumeWebUntisConnectionChanged())
        assertFalse(vm.consumeWebUntisConnectionChanged())

        val synced = vm.setAutoSyncCards(true, teacherUser, isDemoMode = false)
        assertTrue(synced)
        assertTrue(vm.uiState.value.autoSyncCards)

        val disconnected = vm.disconnectWebUntis(teacherUser, isDemoMode = false)
        assertTrue(disconnected)
        assertFalse(vm.uiState.value.isWebUntisConnected)
        assertTrue(vm.consumeWebUntisConnectionChanged())
    }

    @Test
    fun webUntisOutboxRetryAndDiscardOperations() = runBlocking {
        val api = FakeAccountSettingsApi()
        val vm = AccountSettingsViewModel(api)

        vm.loadWebUntis(teacherUser, isDemoMode = false)
        assertEquals(2, vm.uiState.value.webUntisOutbox.failedCount)

        assertTrue(vm.retryOutboxItem("item-1", teacherUser, isDemoMode = false))
        assertEquals(listOf("item-1"), api.retriedItemIds)
        assertEquals(1, vm.uiState.value.webUntisOutbox.failedCount)

        assertTrue(vm.retryAllOutbox(teacherUser, isDemoMode = false))
        assertEquals(1, api.retryAllCalls)

        assertTrue(vm.discardOutboxItem("item-2", teacherUser, isDemoMode = false))
        assertEquals(listOf("item-2"), api.discardedItemIds)

        assertTrue(vm.clearFailedOutbox(teacherUser, isDemoMode = false))
        assertEquals(1, api.clearFailedCalls)
    }

    @Test
    fun notificationPreferencesValidationAndSave() = runBlocking {
        val api = FakeAccountSettingsApi()
        val vm = AccountSettingsViewModel(api)

        vm.loadNotifications(teacherUser, isDemoMode = false)
        assertEquals(2, vm.uiState.value.notificationClasses.size)

        vm.updateNotificationEmail("")
        vm.toggleNotificationFlag(1, NotificationFlagKey.WeeklyDigest, true)
        val blockedEmpty = vm.saveNotifications(teacherUser, isDemoMode = false)
        assertFalse(blockedEmpty)
        assertNotNull(vm.uiState.value.notificationError)
        assertEquals(0, api.savedNotificationsCount)

        vm.updateNotificationEmail("invalid-email")
        val blockedInvalid = vm.saveNotifications(teacherUser, isDemoMode = false)
        assertFalse(blockedInvalid)
        assertEquals(0, api.savedNotificationsCount)

        vm.updateNotificationEmail("a.berger@ms-telfs.at")
        val saved = vm.saveNotifications(teacherUser, isDemoMode = false)
        assertTrue(saved)
        assertEquals(1, api.savedNotificationsCount)
        assertNull(vm.uiState.value.notificationError)
    }

    @Test
    fun recoveryEmailSetUpdateClearAndValidation() = runBlocking {
        val api = FakeAccountSettingsApi()
        val vm = AccountSettingsViewModel(api)

        vm.updateRecoveryEmailDraft("not-an-email")
        assertFalse(vm.saveRecoveryEmail(teacherUser, isDemoMode = false))
        assertNotNull(vm.uiState.value.recoveryEmailError)
        assertEquals(0, api.recoveryEmailUpdates.size)

        vm.updateRecoveryEmailDraft("neu@ms-telfs.at")
        assertTrue(vm.saveRecoveryEmail(teacherUser, isDemoMode = false))
        assertEquals(listOf<String?>("neu@ms-telfs.at"), api.recoveryEmailUpdates)

        assertTrue(vm.clearRecoveryEmail(teacherUser, isDemoMode = false))
        assertEquals(listOf<String?>("neu@ms-telfs.at", null), api.recoveryEmailUpdates)
    }

    @Test
    fun voluntaryPasswordChangeValidationAndServerError() = runBlocking {
        val api = FakeAccountSettingsApi()
        val vm = AccountSettingsViewModel(api)

        vm.updateCurrentPassword("OldPass12345!")
        vm.updateNewPassword("short")
        vm.updateConfirmPassword("short")
        assertFalse(vm.changePassword(teacherUser, isDemoMode = false))
        assertNotNull(vm.uiState.value.passwordError)

        vm.updateNewPassword("NewPass12345!")
        vm.updateConfirmPassword("Different123!")
        assertFalse(vm.changePassword(teacherUser, isDemoMode = false))

        api.passwordChangeError = ApiException.ServerError(401, "Das aktuelle Passwort ist nicht korrekt.", "INVALID_CURRENT_PASSWORD")
        vm.updateConfirmPassword("NewPass12345!")
        assertFalse(vm.changePassword(teacherUser, isDemoMode = false))
        assertEquals("Das aktuelle Passwort ist nicht korrekt.", vm.uiState.value.passwordError)

        api.passwordChangeError = null
        assertTrue(vm.changePassword(teacherUser, isDemoMode = false))
        assertEquals("", vm.uiState.value.currentPassword)
        assertEquals("", vm.uiState.value.newPassword)
        assertNotNull(vm.uiState.value.passwordSuccess)
    }

    @Test
    fun viewAsPupilAndDemoModeBlockMutationsAndForbiddenReads() = runBlocking {
        val api = FakeAccountSettingsApi()
        val vm = AccountSettingsViewModel(api)

        // viewAs must NOT call getWebUntisOutbox and must block mutations
        vm.loadHubSummary(viewAsUser, isDemoMode = false)
        assertEquals(0, api.outboxLoadCalls)
        assertFalse(vm.setAutoSyncCards(true, viewAsUser, isDemoMode = false))
        assertFalse(vm.saveRecoveryEmail(viewAsUser, isDemoMode = false))
        assertFalse(vm.changePassword(viewAsUser, isDemoMode = false))

        // demo mode must NOT make any live network calls
        val demoApi = FakeAccountSettingsApi()
        val demoVm = AccountSettingsViewModel(demoApi)
        demoVm.loadHubSummary(teacherUser, isDemoMode = true)
        assertEquals(0, demoApi.statusLoadCalls)
        assertEquals(0, demoApi.outboxLoadCalls)
        assertFalse(demoVm.setAutoSyncCards(true, teacherUser, isDemoMode = true))
        assertFalse(demoVm.saveNotifications(teacherUser, isDemoMode = true))
        assertFalse(demoVm.saveRecoveryEmail(teacherUser, isDemoMode = true))
        assertFalse(demoVm.changePassword(teacherUser, isDemoMode = true))

        // pupil cannot access staff settings
        assertFalse(AccountSettingsValidation.canAccessStaffSettings(pupilUser))
        assertFalse(vm.setAutoSyncCards(true, pupilUser, isDemoMode = false))
    }

    @Test
    fun buildHttpRequestProducesExpectedPathsAndMethods() {
        val base = "https://172.16.1.11"
        assertEquals("GET", ApiClient.buildHttpRequest(base, "/webuntis/status").method)
        assertEquals("POST", ApiClient.buildHttpRequest(base, "/webuntis/account/disconnect", "POST", "{}").method)
        assertEquals("PUT", ApiClient.buildHttpRequest(base, "/webuntis/auto-sync-cards", "PUT", """{"enabled":true}""").method)
        assertEquals("DELETE", ApiClient.buildHttpRequest(base, "/webuntis/outbox/failed", "DELETE").method)
        assertEquals("PUT", ApiClient.buildHttpRequest(base, "/notifications/preferences", "PUT", """{"email":"","subscriptions":[]}""").method)
        assertEquals("PUT", ApiClient.buildHttpRequest(base, "/auth/me/email", "PUT", """{"email":null}""").method)
    }

    @Test
    fun modelsDeserializeBackendPayloads() {
        val json = Json { ignoreUnknownKeys = true }
        val user = json.decodeFromString<User>(
            """{"id":"1","username":"berg","role":"teacher","email":"a.berger@ms-telfs.at","hasRecoveryEmail":true,"webuntisAutoSyncCards":true}""",
        )
        assertEquals("a.berger@ms-telfs.at", user.email)
        assertEquals(true, user.hasRecoveryEmail)
        assertEquals(true, user.webuntisAutoSyncCards)

        val outbox = json.decodeFromString<WebUntisOutboxResponse>(
            """{"items":[{"id":"uuid-1","kind":"classreg","status":"failed","attempts":3,"maxAttempts":5,"lastError":"Auth failed","pupilName":"Anna","className":"3a","canRetry":true,"deliveryMode":"personal"}],"pendingCount":0,"failedCount":1,"canRetryAny":true,"serviceAccountAvailable":false}""",
        )
        assertEquals(1, outbox.failedCount)
        assertTrue(outbox.items.first().canRetry)
    }

    private class FakeAccountSettingsApi : AccountSettingsApi {
        var connected = false
        var lastConnectedSecret: String? = null
        var statusLoadCalls = 0
        var outboxLoadCalls = 0
        var retryAllCalls = 0
        var clearFailedCalls = 0
        val retriedItemIds = mutableListOf<String>()
        val discardedItemIds = mutableListOf<String>()
        var savedNotificationsCount = 0
        val recoveryEmailUpdates = mutableListOf<String?>()
        var passwordChangeError: Exception? = null

        private val outboxItems = mutableListOf(
            WebUntisOutboxItem(
                id = "item-1",
                kind = "classreg",
                status = "failed",
                attempts = 3,
                maxAttempts = 5,
                lastError = "Timeout",
                pupilName = "Muster Anna",
                className = "3a",
                canRetry = true,
            ),
            WebUntisOutboxItem(
                id = "item-2",
                kind = "classreg",
                status = "failed",
                attempts = 5,
                maxAttempts = 5,
                lastError = "Not connected",
                pupilName = "Beispiel Lukas",
                className = "3b",
                canRetry = false,
            ),
        )

        override suspend fun getWebUntisStatus(): WebUntisStatusResponse {
            statusLoadCalls++
            return WebUntisStatusResponse(
                connected = connected,
                server = "kratos.webuntis.com",
                school = "ms-telfs",
                account = if (connected) "personal" else "none",
                teacherShort = if (connected) "BERG" else null,
            )
        }

        override suspend fun getWebUntisAccount(): WebUntisAccountResponse =
            if (connected) {
                WebUntisAccountResponse(
                    connected = true,
                    account = WebUntisLinkedAccount(
                        username = "berg",
                        teacherShort = "BERG",
                        school = "ms-telfs",
                        server = "kratos.webuntis.com",
                    ),
                )
            } else {
                WebUntisAccountResponse(connected = false, account = null)
            }

        override suspend fun connectWebUntisAccount(
            server: String?,
            school: String?,
            username: String,
            secret: String,
        ): WebUntisConnectResponse {
            lastConnectedSecret = secret
            connected = true
            return WebUntisConnectResponse(success = true, teacherShort = "BERG")
        }

        override suspend fun disconnectWebUntisAccount(): SimpleSuccessResponse {
            connected = false
            return SimpleSuccessResponse(success = true)
        }

        override suspend fun setWebUntisAutoSyncCards(enabled: Boolean): WebUntisAutoSyncResponse =
            WebUntisAutoSyncResponse(success = true, webuntisAutoSyncCards = enabled)

        override suspend fun getWebUntisOutbox(): WebUntisOutboxResponse {
            outboxLoadCalls++
            return WebUntisOutboxResponse(
                items = outboxItems.toList(),
                pendingCount = outboxItems.count { it.status == "pending" || it.status == "processing" },
                failedCount = outboxItems.count { it.status == "failed" },
                canRetryAny = outboxItems.any { it.canRetry },
                serviceAccountAvailable = false,
            )
        }

        override suspend fun retryAllWebUntisOutbox(): WebUntisOutboxRetryAllResponse {
            retryAllCalls++
            return WebUntisOutboxRetryAllResponse(success = true, queued = true, requeued = 1)
        }

        override suspend fun retryWebUntisOutboxItem(id: String): WebUntisOutboxRetryOneResponse {
            retriedItemIds.add(id)
            outboxItems.removeAll { it.id == id }
            return WebUntisOutboxRetryOneResponse(success = true, requeued = 1)
        }

        override suspend fun clearFailedWebUntisOutbox(): WebUntisOutboxDeleteResponse {
            clearFailedCalls++
            val before = outboxItems.size
            outboxItems.removeAll { it.status == "failed" }
            return WebUntisOutboxDeleteResponse(success = true, deleted = before - outboxItems.size)
        }

        override suspend fun discardWebUntisOutboxItem(id: String): WebUntisOutboxDeleteResponse {
            discardedItemIds.add(id)
            val removed = outboxItems.removeAll { it.id == id }
            return WebUntisOutboxDeleteResponse(success = true, deleted = if (removed) 1 else 0)
        }

        override suspend fun getNotificationPreferences(): NotificationPreferencesResponse =
            NotificationPreferencesResponse(
                email = "a.berger@ms-telfs.at",
                classes = listOf(
                    NotificationClassSubscription(classId = 1, className = "3a", green = true),
                    NotificationClassSubscription(classId = 2, className = "3b"),
                ),
            )

        override suspend fun saveNotificationPreferences(
            email: String,
            subscriptions: List<NotificationClassSubscription>,
        ): SimpleSuccessResponse {
            savedNotificationsCount++
            return SimpleSuccessResponse(success = true)
        }

        override suspend fun updateRecoveryEmail(email: String?): RecoveryEmailResponse {
            recoveryEmailUpdates.add(email)
            return RecoveryEmailResponse(
                success = true,
                user = User(id = "u-1", username = "berg", role = "teacher", email = email, hasRecoveryEmail = email != null),
            )
        }

        override suspend fun changePassword(currentPassword: String, newPassword: String): User {
            passwordChangeError?.let { throw it }
            return User(id = "u-1", username = "berg", role = "teacher", mustChangePassword = false)
        }
    }
}
