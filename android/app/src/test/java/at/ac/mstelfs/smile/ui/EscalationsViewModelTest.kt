package at.ac.mstelfs.smile.ui

import at.ac.mstelfs.smile.data.AcknowledgeTimeoutEscalationRequest
import at.ac.mstelfs.smile.data.ApiException
import at.ac.mstelfs.smile.data.DemoReviewService
import at.ac.mstelfs.smile.data.EscalationContactChannel
import at.ac.mstelfs.smile.data.EscalationLimits
import at.ac.mstelfs.smile.data.EscalationMutationResponse
import at.ac.mstelfs.smile.data.EscalationStatus
import at.ac.mstelfs.smile.data.EscalationsApi
import at.ac.mstelfs.smile.data.TeacherInfo
import at.ac.mstelfs.smile.data.TimeoutEscalationsResponse
import at.ac.mstelfs.smile.data.UpdateTimeoutEscalationRequest
import at.ac.mstelfs.smile.data.User
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDateTime

class EscalationsViewModelTest {

    @Test
    fun isSchoolLeadershipMatchesWebAndServerPredicate() {
        val admin = User(id = "1", username = "admin", role = "admin")
        val med = User(id = "2", username = "med", role = "teacher", teacherId = 2, teacher = TeacherInfo(2, "MED", "Direktion"))
        val slcLowerWhitespace = User(id = "3", username = "slc", role = "teacher", teacherId = 3, teacher = TeacherInfo(3, " slc ", "Stellvertretung"))
        val regularTeacher = User(id = "4", username = "hub", role = "teacher", teacherId = 4, teacher = TeacherInfo(4, "HUB", "Huber"))
        val fakeUsernameTeacher = User(id = "5", username = "MED", role = "teacher", teacherId = 5, teacher = TeacherInfo(5, "MAY", "Mayer"))
        val pupil = User(id = "6", username = "pupil", role = "pupil", teacherId = null, teacher = TeacherInfo(6, "MED", "Not Allowed"))

        assertTrue(admin.isSchoolLeadership)
        assertTrue(med.isSchoolLeadership)
        assertTrue(slcLowerWhitespace.isSchoolLeadership)
        assertFalse(regularTeacher.isSchoolLeadership)
        assertFalse(fakeUsernameTeacher.isSchoolLeadership)
        assertFalse(pupil.isSchoolLeadership)
    }

    @Test
    fun viennaTimezoneFormattingAndUtcConversionRoundTrip() {
        // Winter (CET = UTC+1): 2026-12-18 14:00 Vienna == 2026-12-18T13:00:00Z
        val winterVienna = LocalDateTime.of(2026, 12, 18, 14, 0)
        val winterUtc = viennaLocalDateTimeToUtcIso(winterVienna)
        assertEquals("2026-12-18T13:00:00Z", winterUtc)
        assertEquals("18.12.2026, 14:00", formatViennaDateTime(winterUtc))
        assertEquals("18.12.2026", formatViennaDate(winterUtc))
        assertEquals(winterVienna, utcIsoToViennaLocalDateTime(winterUtc))

        // Summer (CEST = UTC+2): 2026-06-18 14:30 Vienna == 2026-06-18T12:30:00Z
        val summerVienna = LocalDateTime.of(2026, 6, 18, 14, 30)
        val summerUtc = viennaLocalDateTimeToUtcIso(summerVienna)
        assertEquals("2026-06-18T12:30:00Z", summerUtc)
        assertEquals("18.06.2026, 14:30", formatViennaDateTime(summerUtc))
        assertEquals(summerVienna, utcIsoToViennaLocalDateTime(summerUtc))
    }

    @Test
    fun loadDataPopulatesSegmentsAndAutoExpandsFirstOpenAndInProgress() = runBlocking {
        val api = FakeEscalationsApi()
        val vm = EscalationsViewModel(api)

        val count = vm.loadData()

        assertEquals(2, count)
        val state = vm.uiState.value
        assertTrue(state.hasLoaded)
        assertFalse(state.isForbidden)
        assertEquals(1, state.openItems.size)
        assertEquals(1, state.inProgressItems.size)
        assertEquals(1, state.handledEscalations.size)
        assertTrue(state.openItems.first().stableKey in state.expandedKeys)
        assertTrue(state.inProgressItems.first().stableKey in state.expandedKeys)
    }

    @Test
    fun saveProgressAndCompleteAndReopenFlowUpdatesStateAndBadgeCount() = runBlocking {
        val api = FakeEscalationsApi()
        val vm = EscalationsViewModel(api)
        vm.loadData()

        val openItem = vm.uiState.value.openItems.first()
        val followUp = LocalDateTime.of(2026, 12, 18, 14, 0)
        vm.updateDraft(openItem) {
            it.copy(
                contactChannel = EscalationContactChannel.Phone,
                scheduledForVienna = followUp,
                notes = "Mutter telefonisch erreicht",
            )
        }

        val savedOk = vm.saveProgress(openItem, forceCompleted = false)
        assertTrue(savedOk)
        assertEquals(EscalationTab.InProgress, vm.uiState.value.activeTab)
        assertEquals(0, vm.uiState.value.openItems.size)
        assertEquals(2, vm.uiState.value.inProgressItems.size)
        assertEquals(2, vm.uiState.value.totalPendingCount)
        assertEquals("2026-12-18T13:00:00Z", api.lastUpdateRequest?.scheduledFor)
        assertEquals(true, api.lastUpdateRequest?.logContactAttempt)

        // Complete the milestone
        val inProgressItem = vm.uiState.value.inProgressItems.first { it.stableKey == openItem.stableKey }
        val completedOk = vm.saveProgress(inProgressItem, forceCompleted = true)
        assertTrue(completedOk)
        assertEquals(EscalationTab.Completed, vm.uiState.value.activeTab)
        assertEquals(1, vm.uiState.value.totalPendingCount)
        assertEquals(2, vm.uiState.value.handledEscalations.size)

        // Reopen with reason
        val completedItem = vm.uiState.value.handledEscalations.first { it.stableKey == openItem.stableKey }
        vm.updateDraft(completedItem) { it.copy(reopenReason = "Nachholtermin versäumt") }
        val reopenedOk = vm.reopenEscalation(completedItem)
        assertTrue(reopenedOk)
        assertEquals(EscalationTab.Open, vm.uiState.value.activeTab)
        assertEquals(2, vm.uiState.value.totalPendingCount)
        assertEquals(1, vm.uiState.value.openItems.size)
        assertEquals("Nachholtermin versäumt", vm.uiState.value.openItems.first().reopenReason)
    }

    @Test
    fun networkErrorOnSavePreservesDraftInputAndShowsErrorBanner() = runBlocking {
        val api = FakeEscalationsApi()
        val vm = EscalationsViewModel(api)
        vm.loadData()

        val openItem = vm.uiState.value.openItems.first()
        vm.updateDraft(openItem) {
            it.copy(
                contactChannel = EscalationContactChannel.Email,
                notes = "Wichtige Entwurfsnotiz",
            )
        }

        api.nextUpdateError = ApiException.NetworkError("SMILE-Server nicht erreichbar.")
        val ok = vm.saveProgress(openItem)

        assertFalse(ok)
        assertEquals("SMILE-Server nicht erreichbar.", vm.uiState.value.errorMessage)
        val preservedDraft = vm.uiState.value.draftFor(openItem)
        assertEquals(EscalationContactChannel.Email, preservedDraft.contactChannel)
        assertEquals("Wichtige Entwurfsnotiz", preservedDraft.notes)
    }

    @Test
    fun initialLoadFailureShowsErrorLoadStateAcrossAllTabsAndRecoversOnRetry() = runBlocking {
        val api = FakeEscalationsApi().apply {
            nextLoadError = ApiException.NetworkError("SMILE-Server nicht erreichbar.")
        }
        val vm = EscalationsViewModel(api)

        val count = vm.loadData()

        assertNull(count)
        assertFalse(vm.uiState.value.hasLoaded)
        for (tab in EscalationTab.entries) {
            vm.selectTab(tab)
            val loadState = vm.uiState.value.currentLoadState
            assertTrue(
                "Expected LoadState.Error on tab $tab after failed initial load, got $loadState",
                loadState is LoadState.Error,
            )
            assertEquals("SMILE-Server nicht erreichbar.", (loadState as LoadState.Error).message)
            assertFalse(loadState.isForbidden)
        }

        // Retry succeeds and transitions to Loaded on Open tab
        vm.selectTab(EscalationTab.Open)
        val retryCount = vm.loadData()
        assertEquals(2, retryCount)
        assertTrue(vm.uiState.value.hasLoaded)
        assertTrue(vm.uiState.value.currentLoadState is LoadState.Loaded)
    }

    @Test
    fun subsequentRefreshFailurePreservesCachedItemsAndDrafts() = runBlocking {
        val api = FakeEscalationsApi()
        val vm = EscalationsViewModel(api)
        vm.loadData()

        val openItem = vm.uiState.value.openItems.first()
        vm.updateDraft(openItem) {
            it.copy(
                contactChannel = EscalationContactChannel.Phone,
                notes = "Entwurf vor Refresh-Fehler",
            )
        }

        api.nextLoadError = ApiException.NetworkError("Zeitüberschreitung beim Aktualisieren.")
        val count = vm.loadData()

        assertNull(count)
        val state = vm.uiState.value
        assertTrue(state.hasLoaded)
        assertEquals("Zeitüberschreitung beim Aktualisieren.", state.errorMessage)
        assertTrue(state.currentLoadState is LoadState.Loaded)
        assertEquals(1, state.openItems.size)
        assertEquals(1, state.inProgressItems.size)
        assertEquals(1, state.handledEscalations.size)
        val preservedDraft = state.draftFor(openItem)
        assertEquals(EscalationContactChannel.Phone, preservedDraft.contactChannel)
        assertEquals("Entwurf vor Refresh-Fehler", preservedDraft.notes)
    }

    @Test
    fun http403SetsForbiddenFlagAndGermanErrorMessage() = runBlocking {
        val api = FakeEscalationsApi().apply {
            nextLoadError = ApiException.ServerError(
                403,
                "Nur die Schulleitung darf die Eskalationsübersicht einsehen.",
                null,
            )
        }
        val vm = EscalationsViewModel(api)

        val count = vm.loadData()

        assertNull(count)
        assertTrue(vm.uiState.value.isForbidden)
        assertNotNull(vm.uiState.value.errorMessage)
        assertTrue(vm.uiState.value.errorMessage!!.contains("Schulleitung"))
        for (tab in EscalationTab.entries) {
            vm.selectTab(tab)
            val loadState = vm.uiState.value.currentLoadState
            assertTrue(loadState is LoadState.Error)
            assertTrue((loadState as LoadState.Error).isForbidden)
        }
    }

    @Test
    fun draftEnforcesServerLengthLimitsForNotesAndReopenReason() = runBlocking {
        val api = FakeEscalationsApi()
        val vm = EscalationsViewModel(api)
        vm.loadData()

        val item = vm.uiState.value.openItems.first()
        vm.updateDraft(item) {
            it.copy(
                notes = "a".repeat(2500),
                reopenReason = "b".repeat(1500),
            )
        }

        val draft = vm.uiState.value.draftFor(item)
        assertEquals(EscalationLimits.MAX_NOTES_LENGTH, draft.notes.length)
        assertEquals(EscalationLimits.MAX_REOPEN_REASON_LENGTH, draft.reopenReason.length)
    }

    private class FakeEscalationsApi : EscalationsApi {
        private val demo = DemoReviewService()
        var nextLoadError: Exception? = null
        var nextUpdateError: Exception? = null
        var lastUpdateRequest: UpdateTimeoutEscalationRequest? = null

        override suspend fun getTimeoutEscalations(): TimeoutEscalationsResponse {
            nextLoadError?.let { err ->
                nextLoadError = null
                throw err
            }
            return demo.getTimeoutEscalations()
        }

        override suspend fun updateTimeoutEscalation(
            request: UpdateTimeoutEscalationRequest,
        ): EscalationMutationResponse {
            lastUpdateRequest = request
            nextUpdateError?.let { err ->
                nextUpdateError = null
                throw err
            }
            return demo.updateTimeoutEscalation(request)
        }

        override suspend fun acknowledgeTimeoutEscalation(
            request: AcknowledgeTimeoutEscalationRequest,
        ): EscalationMutationResponse {
            return demo.acknowledgeTimeoutEscalation(request)
        }
    }
}
