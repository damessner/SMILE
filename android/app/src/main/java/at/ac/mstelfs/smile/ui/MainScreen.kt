package at.ac.mstelfs.smile.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.HelpOutline
import androidx.compose.material.icons.automirrored.filled.MenuBook
import androidx.compose.material.icons.filled.BarChart
import androidx.compose.material.icons.filled.Cancel
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.CleaningServices
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.CloudSync
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.Face
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.CenterAlignedTopAppBar
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import at.ac.mstelfs.smile.data.ApiClient
import at.ac.mstelfs.smile.data.ApiException
import at.ac.mstelfs.smile.data.CredentialsStore
import at.ac.mstelfs.smile.data.LiveSyncAlert
import at.ac.mstelfs.smile.data.LiveSyncAlertKind
import at.ac.mstelfs.smile.data.LiveSyncClient
import at.ac.mstelfs.smile.data.ReleaseNotesStore
import at.ac.mstelfs.smile.data.ServerAddress
import at.ac.mstelfs.smile.data.TimeoutEscalationsResponse
import at.ac.mstelfs.smile.data.TimeoutIncident
import at.ac.mstelfs.smile.data.User
import at.ac.mstelfs.smile.ui.theme.SmileBackground
import at.ac.mstelfs.smile.ui.theme.SmileSurfaceCard
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

internal enum class AppTab(val label: String, val icon: androidx.compose.ui.graphics.vector.ImageVector) {
    Schulalltag("Schulalltag", Icons.Default.Groups),
    Lernwerkstatt("Lernwerkstatt", Icons.Default.Schedule),
    Statistik("Schulstatistik", Icons.Default.BarChart),
}

internal fun buildSessionKey(user: User, baseURL: String): String =
    "${user.username}|${user.actUsername.orEmpty()}|$baseURL"

internal fun shouldRefreshActiveBadgeOnManualRefresh(selectedTab: AppTab): Boolean =
    selectedTab == AppTab.Statistik

internal fun shouldRefreshActiveTimeoutsOnWebSocketEvent(selectedTab: AppTab): Boolean =
    selectedTab == AppTab.Statistik

internal data class BadgeRefreshResult(
    val activeTimeoutCount: Int? = null,
    val pendingEscalationCount: Int? = null,
    val escalationsForbidden: Boolean = false,
)

internal suspend fun fetchBadgeUpdates(
    includeActiveTimeouts: Boolean,
    canShowEscalations: Boolean,
    fetchActiveTimeouts: suspend () -> List<TimeoutIncident>,
    fetchEscalations: suspend () -> TimeoutEscalationsResponse,
): BadgeRefreshResult = coroutineScope {
    val activeDeferred = if (includeActiveTimeouts) {
        async {
            try {
                fetchActiveTimeouts().size
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
        }
    } else {
        null
    }
    val escalationsDeferred = if (canShowEscalations) {
        async {
            try {
                fetchEscalations().totalPendingCount to false
            } catch (e: CancellationException) {
                throw e
            } catch (e: ApiException.ServerError) {
                if (e.status == 403) 0 to true else null to false
            } catch (_: Exception) {
                null to false
            }
        }
    } else {
        null
    }

    val activeCount = activeDeferred?.await()
    val escalationOutcome = escalationsDeferred?.await()
    BadgeRefreshResult(
        activeTimeoutCount = activeCount,
        pendingEscalationCount = escalationOutcome?.first,
        escalationsForbidden = escalationOutcome?.second ?: false,
    )
}

internal suspend fun runAndroidLifecycleRefreshWave(
    isForegroundResume: Boolean,
    selectedTab: AppTab,
    shouldReconcile: Boolean,
    flushOutbox: suspend () -> Unit,
    refreshSchulalltag: suspend (includeActiveTimeouts: Boolean) -> Unit,
    refreshLernwerkstatt: suspend (activeTimeoutsOverride: (suspend () -> List<TimeoutIncident>?)?) -> Unit,
    reconcileMissedNoShows: suspend () -> List<TimeoutIncident>?,
    refreshEscalationBadge: suspend () -> Unit,
    refreshActiveBadge: suspend () -> Unit,
    onActiveCountUpdated: (Int) -> Unit,
) {
    // Always flush queued offline mutations before reading server state.
    flushOutbox()

    coroutineScope {
        if (shouldReconcile) {
            val reconcileDeferred = async { reconcileMissedNoShows() }
            val escalationsDeferred = async { refreshEscalationBadge() }
            val tabDeferred = if (isForegroundResume) {
                when (selectedTab) {
                    AppTab.Schulalltag -> async { refreshSchulalltag(false) }
                    AppTab.Lernwerkstatt -> async {
                        refreshLernwerkstatt { reconcileDeferred.await() }
                    }
                    AppTab.Statistik -> null
                }
            } else {
                null
            }

            val active = reconcileDeferred.await()
            if (active != null) {
                onActiveCountUpdated(active.size)
            }
            escalationsDeferred.await()
            tabDeferred?.await()
        } else if (isForegroundResume) {
            val tabDeferred = when (selectedTab) {
                AppTab.Schulalltag -> async { refreshSchulalltag(true) }
                AppTab.Lernwerkstatt -> async { refreshLernwerkstatt(null) }
                AppTab.Statistik -> null
            }
            val badgeDeferred = if (selectedTab == AppTab.Statistik) {
                async { refreshActiveBadge() }
            } else {
                async { refreshEscalationBadge() }
            }
            tabDeferred?.await()
            badgeDeferred.await()
        } else {
            if (selectedTab == AppTab.Statistik) {
                refreshActiveBadge()
            } else {
                refreshEscalationBadge()
            }
        }
    }
}

internal suspend fun dispatchMainPollingTick(
    selectedTab: AppTab,
    schulalltagViewModel: SchulalltagViewModel,
    lernwerkstattViewModel: LernwerkstattViewModel,
    refreshActiveBadge: suspend () -> Unit,
) {
    when (selectedTab) {
        AppTab.Schulalltag -> schulalltagViewModel.refreshFromServer()
        AppTab.Lernwerkstatt -> lernwerkstattViewModel.loadData()
        AppTab.Statistik -> refreshActiveBadge()
    }
}

internal suspend fun runLifecycleAwarePolling(
    lifecycle: Lifecycle,
    intervalMs: Long = 30_000L,
    refreshOnForegroundResume: Boolean = true,
    onTick: suspend () -> Unit,
) {
    runForegroundPollingWithGate(
        intervalMs = intervalMs,
        refreshOnForegroundResume = refreshOnForegroundResume,
        repeatWhileForeground = { block ->
            lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED, block)
        },
        onTick = onTick,
    )
}

internal suspend fun runForegroundPollingWithGate(
    intervalMs: Long = 30_000L,
    refreshOnForegroundResume: Boolean = true,
    repeatWhileForeground: suspend (suspend CoroutineScope.() -> Unit) -> Unit,
    onTick: suspend () -> Unit,
) {
    var hasEnteredForegroundOnce = false
    repeatWhileForeground {
        if (hasEnteredForegroundOnce && refreshOnForegroundResume) {
            onTick()
        }
        hasEnteredForegroundOnce = true
        while (isActive) {
            delay(intervalMs)
            if (!isActive) break
            onTick()
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MainScreen(api: ApiClient, user: User) {
    val context = LocalContext.current
    val view = LocalView.current
    val scope = rememberCoroutineScope()
    val viewModelStoreOwner = LocalViewModelStoreOwner.current

    val sessionKey = buildSessionKey(user, api.baseURL)
    val schulalltagViewModel: SchulalltagViewModel = viewModel(
        key = "schulalltag:$sessionKey",
        factory = remember(api) { SchulalltagViewModel.factory(api) },
    )
    val lernwerkstattViewModel: LernwerkstattViewModel = viewModel(
        key = "lernwerkstatt:$sessionKey",
        factory = remember(api) { LernwerkstattViewModel.factory(api) },
    )
    val statisticsViewModel: StatisticsViewModel = viewModel(
        key = "statistics:$sessionKey",
        factory = remember(api) { StatisticsViewModel.factory(api) },
    )
    val escalationsViewModel: EscalationsViewModel = viewModel(
        key = "escalations:$sessionKey",
        factory = remember(api) { EscalationsViewModel.factory(api) },
    )

    var selectedTab by rememberSaveable { mutableStateOf(AppTab.Schulalltag) }
    var activeTimeoutCount by remember { mutableIntStateOf(0) }
    var pendingEscalationCount by remember(sessionKey) { mutableIntStateOf(0) }
    var escalationsForbidden by remember(sessionKey) { mutableStateOf(false) }
    var showEscalationsSheet by remember { mutableStateOf(false) }
    var refreshTrigger by remember { mutableIntStateOf(0) }
    var showAccountSheet by remember { mutableStateOf(false) }
    var showWhatsNew by remember { mutableStateOf(false) }
    var showOutboxSheet by remember { mutableStateOf(false) }
    val outboxSnapshot by api.outbox.snapshot.collectAsState()
    val isDemoMode by api.isDemoMode.collectAsState()
    val canShowEscalations = (user.isSchoolLeadership || isDemoMode) && !escalationsForbidden
    val schulalltagState by schulalltagViewModel.uiState.collectAsState()
    val selectedClassId = schulalltagState.selectedClassId

    val liveSync = remember(api, sessionKey) { LiveSyncClient(api) }
    val currentAlert by liveSync.currentAlert.collectAsState()
    val lifecycleOwner = LocalLifecycleOwner.current

    val onActiveCountChanged: (Int) -> Unit = { activeTimeoutCount = it }

    LaunchedEffect(schulalltagViewModel) {
        schulalltagViewModel.activeTimeoutCountUpdates.collect { count ->
            onActiveCountChanged(count)
        }
    }
    LaunchedEffect(lernwerkstattViewModel) {
        lernwerkstattViewModel.activeTimeoutCountUpdates.collect { count ->
            onActiveCountChanged(count)
        }
    }

    fun applyBadgeResult(result: BadgeRefreshResult) {
        result.activeTimeoutCount?.let { activeTimeoutCount = it }
        if (result.escalationsForbidden) {
            escalationsForbidden = true
            pendingEscalationCount = 0
        } else {
            result.pendingEscalationCount?.let { pendingEscalationCount = it }
        }
    }

    suspend fun refreshEscalationBadge() {
        val result = fetchBadgeUpdates(
            includeActiveTimeouts = false,
            canShowEscalations = (user.isSchoolLeadership || isDemoMode) && !escalationsForbidden,
            fetchActiveTimeouts = { api.getActiveTimeouts() },
            fetchEscalations = { api.getTimeoutEscalations() },
        )
        applyBadgeResult(result)
    }

    suspend fun refreshActiveBadge() {
        val result = fetchBadgeUpdates(
            includeActiveTimeouts = true,
            canShowEscalations = (user.isSchoolLeadership || isDemoMode) && !escalationsForbidden,
            fetchActiveTimeouts = { api.getActiveTimeouts() },
            fetchEscalations = { api.getTimeoutEscalations() },
        )
        applyBadgeResult(result)
    }

    // Keep WebSocket subscribed to the currently viewed class (and room 999).
    LaunchedEffect(liveSync, selectedClassId) {
        liveSync.updateSelectedClass(selectedClassId)
    }

    // Refresh views and badge whenever a live timeout broadcast arrives.
    LaunchedEffect(liveSync) {
        liveSync.timeoutRefreshEvents.collect {
            refreshTrigger++
            if (shouldRefreshActiveTimeoutsOnWebSocketEvent(selectedTab)) {
                refreshActiveBadge()
            } else {
                refreshEscalationBadge()
            }
        }
    }

    // Haptic feedback when a live alert appears.
    LaunchedEffect(currentAlert?.id) {
        val alert = currentAlert ?: return@LaunchedEffect
        when (alert.kind) {
            LiveSyncAlertKind.NO_SHOW -> Haptics.run { view.notify(false) }
            LiveSyncAlertKind.RESOLVED -> Haptics.run { view.notify(true) }
            LiveSyncAlertKind.OVERDUE -> Haptics.run { view.impact(heavy = true) }
        }
    }

    // Connect on foreground, run one coordinated refresh wave, and disconnect cleanly on background / dispose.
    DisposableEffect(lifecycleOwner, liveSync, user) {
        var hasStartedOnce = false
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_START -> {
                    val isForegroundResume = hasStartedOnce
                    hasStartedOnce = true
                    liveSync.start(user, schulalltagViewModel.uiState.value.selectedClassId)
                    scope.launch {
                        runAndroidLifecycleRefreshWave(
                            isForegroundResume = isForegroundResume,
                            selectedTab = selectedTab,
                            shouldReconcile = user.viewAs != true && !api.isDemoMode.value,
                            flushOutbox = { api.outbox.flush() },
                            refreshSchulalltag = { includeActive ->
                                schulalltagViewModel.refreshFromServer(includeActiveTimeouts = includeActive)
                            },
                            refreshLernwerkstatt = { activeOverride ->
                                lernwerkstattViewModel.loadData(activeTimeoutsOverride = activeOverride)
                            },
                            reconcileMissedNoShows = {
                                liveSync.reconcileMissedNoShows(user, schulalltagViewModel.uiState.value.selectedClassId)
                            },
                            refreshEscalationBadge = ::refreshEscalationBadge,
                            refreshActiveBadge = ::refreshActiveBadge,
                            onActiveCountUpdated = { activeTimeoutCount = it },
                        )
                    }
                }
                Lifecycle.Event.ON_STOP -> {
                    liveSync.stop()
                }
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
            liveSync.dispose()
        }
    }

    LaunchedEffect(sessionKey, isDemoMode) {
        if (user.viewAs != true && !ReleaseNotesStore.hasSeen(context, user.username)) {
            ReleaseNotesStore.markSeen(context, user.username)
            showWhatsNew = true
        }
    }

    LaunchedEffect(lifecycleOwner, selectedTab, schulalltagViewModel, lernwerkstattViewModel, api) {
        runLifecycleAwarePolling(
            lifecycle = lifecycleOwner.lifecycle,
            intervalMs = 30_000L,
            refreshOnForegroundResume = false,
            onTick = {
                dispatchMainPollingTick(
                    selectedTab = selectedTab,
                    schulalltagViewModel = schulalltagViewModel,
                    lernwerkstattViewModel = lernwerkstattViewModel,
                    refreshActiveBadge = ::refreshActiveBadge,
                )
            },
        )
    }

    Scaffold(
        containerColor = SmileBackground,
        topBar = {
            CenterAlignedTopAppBar(
                title = { Text(selectedTab.label) },
                colors = TopAppBarDefaults.centerAlignedTopAppBarColors(
                    containerColor = SmileSurfaceCard,
                    titleContentColor = Color.White,
                ),
                navigationIcon = {
                    if (outboxSnapshot.totalCount > 0 || outboxSnapshot.isFlushing) {
                        val hasFailed = outboxSnapshot.failedCount > 0
                        val pillBg = if (hasFailed) {
                            Color(0xFF93000A).copy(alpha = 0.45f)
                        } else {
                            Color(0xFFCA8100).copy(alpha = 0.22f)
                        }
                        val pillTint = if (hasFailed) Color(0xFFFFB4AB) else Color(0xFFFFB95F)
                        val pillText = when {
                            outboxSnapshot.isFlushing -> "Synchronisiere…"
                            hasFailed && outboxSnapshot.pendingCount > 0 ->
                                "${outboxSnapshot.failedCount} fehlgeschl. · ${outboxSnapshot.pendingCount}"
                            hasFailed -> "${outboxSnapshot.failedCount} fehlgeschlagen"
                            else -> "${outboxSnapshot.pendingCount} ausstehend"
                        }
                        Row(
                            modifier = Modifier
                                .padding(start = 8.dp)
                                .clip(CircleShape)
                                .background(pillBg, CircleShape)
                                .clickable { showOutboxSheet = true }
                                .padding(horizontal = 10.dp, vertical = 5.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(5.dp),
                        ) {
                            Icon(
                                if (hasFailed) Icons.Default.ErrorOutline else Icons.Default.CloudSync,
                                contentDescription = "Offline-Warteschlange öffnen",
                                tint = pillTint,
                                modifier = Modifier.padding(0.dp),
                            )
                            Text(
                                pillText,
                                color = pillTint,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                    } else {
                        IconButton(onClick = {
                            refreshTrigger++
                            if (shouldRefreshActiveBadgeOnManualRefresh(selectedTab)) {
                                scope.launch { refreshActiveBadge() }
                            }
                        }) {
                            Icon(Icons.Default.Refresh, contentDescription = "Aktualisieren", tint = Color.White)
                        }
                    }
                },
                actions = {
                    if (canShowEscalations) {
                        Row(
                            modifier = Modifier
                                .padding(end = 6.dp)
                                .clip(CircleShape)
                                .background(Color(0xFF93000A), CircleShape)
                                .clickable { showEscalationsSheet = true }
                                .padding(horizontal = 10.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Text(
                                text = "Mahnungen",
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = Color(0xFFFFDAD6),
                            )
                            if (pendingEscalationCount > 0) {
                                Box(
                                    modifier = Modifier
                                        .background(Color(0xFFFF5451), CircleShape)
                                        .padding(horizontal = 5.dp, vertical = 1.dp),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Text(
                                        text = pendingEscalationCount.toString(),
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.Bold,
                                        color = Color(0xFF5C0008),
                                    )
                                }
                            }
                        }
                    }
                    // Account chip
                    Row(
                        modifier = Modifier
                            .padding(end = 8.dp)
                            .clip(CircleShape)
                            .background(Color(0xFF3B82F6).copy(alpha = 0.25f), CircleShape)
                            .clickable { showAccountSheet = true }
                            .padding(horizontal = 8.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Box(
                            modifier = Modifier
                                .background(Color(0xFF3B82F6).copy(alpha = 0.25f), CircleShape)
                                .padding(4.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                user.shortBadge.take(3),
                                fontSize = 10.sp,
                                fontWeight = FontWeight.Bold,
                                color = Color(0xFF60A5FA),
                            )
                        }
                        Text(user.shortBadge, fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Color.White)
                    }
                },
            )
        },
        bottomBar = {
            NavigationBar(containerColor = SmileSurfaceCard) {
                AppTab.entries.forEach { tab ->
                    if (tab == AppTab.Lernwerkstatt) {
                        NavigationBarItem(
                            selected = selectedTab == tab,
                            onClick = { selectedTab = tab },
                            icon = {
                                BadgedBox(badge = {
                                    if (activeTimeoutCount > 0) Badge { Text(activeTimeoutCount.toString()) }
                                }) {
                                    Icon(tab.icon, contentDescription = tab.label)
                                }
                            },
                            label = { Text(tab.label) },
                        )
                    } else {
                        NavigationBarItem(
                            selected = selectedTab == tab,
                            onClick = { selectedTab = tab },
                            icon = { Icon(tab.icon, contentDescription = tab.label) },
                            label = { Text(tab.label) },
                        )
                    }
                }
            }
        },
    ) { padding ->
        Column(modifier = Modifier.padding(padding)) {
            // "Ansicht als" banner (read-only view-as sessions)
            if (user.viewAs == true) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Color(0xFFFB923C).copy(alpha = 0.30f))
                        .padding(horizontal = 14.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Default.Person, contentDescription = null, tint = Color.White, modifier = Modifier.padding(0.dp))
                    Text(
                        "Ansicht als ${user.actUsername ?: user.username} — schreibgeschützt.",
                        color = Color.White,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }
            // Floating live-sync alert banner (TIMEOUT_NO_SHOW, TIMEOUT_RESOLVED, TIMEOUT_OVERDUE)
            currentAlert?.let { alert ->
                LiveSyncAlertBanner(
                    alert = alert,
                    onDismiss = { liveSync.dismissAlert() },
                )
            }
            val isReadOnly = user.viewAs == true
            when (selectedTab) {
                AppTab.Schulalltag -> SchulalltagScreen(api, user, schulalltagViewModel, refreshTrigger = refreshTrigger)
                AppTab.Lernwerkstatt -> LernwerkstattScreen(api, lernwerkstattViewModel, isReadOnly = isReadOnly, refreshTrigger = refreshTrigger)
                AppTab.Statistik -> StatisticsScreen(statisticsViewModel, refreshTrigger = refreshTrigger)
            }
        }
    }

    if (showEscalationsSheet) {
        ModalBottomSheet(
            onDismissRequest = { showEscalationsSheet = false },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = Color(0xFF152031),
        ) {
            EscalationsSheetContent(
                viewModel = escalationsViewModel,
                isReadOnly = user.viewAs == true,
                readOnlyUsername = user.actUsername ?: user.username,
                onPendingCountChanged = { pendingEscalationCount = it },
                onForbidden = {
                    escalationsForbidden = true
                    pendingEscalationCount = 0
                },
                onDismiss = { showEscalationsSheet = false },
            )
        }
    }

    if (showAccountSheet) {
        ModalBottomSheet(
            onDismissRequest = { showAccountSheet = false },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = SmileSurfaceCard,
        ) {
            AccountSheetContent(
                api = api,
                user = user,
                onDismiss = { showAccountSheet = false },
                onLogout = {
                    scope.launch {
                        liveSync.stop()
                        api.logout()
                        viewModelStoreOwner?.viewModelStore?.clear()
                        showAccountSheet = false
                    }
                },
            )
        }
    }

    if (showWhatsNew) {
        ModalBottomSheet(
            onDismissRequest = { showWhatsNew = false },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = SmileBackground,
        ) {
            WhatsNewContent(onDismiss = { showWhatsNew = false })
        }
    }

    if (showOutboxSheet) {
        ModalBottomSheet(
            onDismissRequest = { showOutboxSheet = false },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = SmileSurfaceCard,
        ) {
            OfflineOutboxSheetContent(
                snapshot = outboxSnapshot,
                onClose = { showOutboxSheet = false },
                onRetryEntry = { id -> scope.launch { api.outbox.retryEntry(id) } },
                onDiscardEntry = { id -> api.outbox.remove(id) },
                onSendAll = { scope.launch { api.outbox.retryAll() } },
                onClearFailed = { api.outbox.clearFailed() },
            )
        }
    }
}

@Composable
private fun AccountSheetContent(
    api: ApiClient,
    user: User,
    onDismiss: () -> Unit,
    onLogout: () -> Unit,
) {
    val context = LocalContext.current
    val view = LocalView.current
    val isDemoMode by api.isDemoMode.collectAsState()
    var showHistory by remember { mutableStateOf(false) }
    var hasSavedCredentials by remember { mutableStateOf(CredentialsStore.hasSavedCredentials(context)) }

    if (showHistory) {
        ReleaseHistoryContent(onBack = { showHistory = false })
        return
    }

    val docsBaseUrl = if (isDemoMode) null else ServerAddress.normalizeServerURL(api.baseURL)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text("Konto", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = Color.White)
        AccountRow("Name", user.displayName)
        AccountRow("Kürzel / Login", user.shortBadge)
        AccountRow("Rolle", roleLabel(user.role))
        AccountRow("Server", if (isDemoMode) "Demo-Modus (Offline)" else api.baseURL)
        AccountRow("App-Version", at.ac.mstelfs.smile.BuildConfig.VERSION_NAME)
        Spacer(modifier = Modifier.padding(vertical = 8.dp))
        androidx.compose.material3.TextButton(onClick = { showHistory = true }) {
            Icon(Icons.Default.Refresh, contentDescription = null)
            Spacer(modifier = Modifier.width(8.dp))
            Text("Versionsverlauf")
        }
        Spacer(modifier = Modifier.padding(vertical = 4.dp))
        Text(
            "Hilfe & Support",
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            color = Color.White.copy(alpha = 0.7f),
            modifier = Modifier.padding(top = 4.dp, bottom = 2.dp),
        )
        if (docsBaseUrl != null) {
            androidx.compose.material3.TextButton(
                onClick = { openExternalUri(context, "$docsBaseUrl/docs/SMILE_Benutzerhandbuch.pdf") },
            ) {
                Icon(Icons.AutoMirrored.Filled.MenuBook, contentDescription = null)
                Spacer(modifier = Modifier.width(8.dp))
                Text("Benutzerhandbuch (PDF)")
            }
            androidx.compose.material3.TextButton(
                onClick = { openExternalUri(context, "$docsBaseUrl/docs/SMILE_Bewertungs_Guide.pdf") },
            ) {
                Icon(Icons.Default.Description, contentDescription = null)
                Spacer(modifier = Modifier.width(8.dp))
                Text("Bewertungs-Guide (PDF)")
            }
            androidx.compose.material3.TextButton(
                onClick = { openExternalUri(context, "$docsBaseUrl/docs/support.html") },
            ) {
                Icon(Icons.AutoMirrored.Filled.HelpOutline, contentDescription = null)
                Spacer(modifier = Modifier.width(8.dp))
                Text("FAQ & Support-Seite")
            }
        }
        androidx.compose.material3.TextButton(
            onClick = { openExternalUri(context, "mailto:smile@ms-telfs.at") },
        ) {
            Icon(Icons.Default.Email, contentDescription = null)
            Spacer(modifier = Modifier.width(8.dp))
            Text("Support per E-Mail (smile@ms-telfs.at)")
        }
        if (hasSavedCredentials) {
            androidx.compose.material3.TextButton(onClick = {
                CredentialsStore.clear(context)
                hasSavedCredentials = false
                Haptics.run { view.notify(false) }
            }) {
                Icon(Icons.Default.Face, contentDescription = null)
                Text("Gespeicherte biometrische Daten löschen")
            }
        }
        androidx.compose.material3.TextButton(onClick = onLogout) {
            Icon(Icons.Default.Cancel, contentDescription = null)
            Text("Abmelden", fontWeight = FontWeight.Bold)
        }
        androidx.compose.material3.TextButton(onClick = onDismiss) {
            Text("Fertig")
        }
    }
}

@Composable
private fun AccountRow(label: String, value: String) {
    Row(modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
        Text(label, color = Color.White.copy(alpha = 0.6f), fontSize = 14.sp, modifier = Modifier.weight(1f))
        Text(value, color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.Medium)
    }
}

private fun openExternalUri(context: Context, uriString: String) {
    try {
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(uriString))
        context.startActivity(intent)
    } catch (_: ActivityNotFoundException) {
        // No browser or mail client available on this device.
    }
}

private fun roleLabel(role: String): String = when (role) {
    "admin" -> "Administrator"
    "head_teacher" -> "Schulleitung"
    "teacher" -> "Lehrperson"
    else -> role
}

@Composable
private fun LiveSyncAlertBanner(
    alert: LiveSyncAlert,
    onDismiss: () -> Unit,
) {
    val containerColor = when (alert.kind) {
        LiveSyncAlertKind.NO_SHOW -> Color(0xFF93000A)
        LiveSyncAlertKind.RESOLVED -> Color(0xFF065F46)
        LiveSyncAlertKind.OVERDUE -> Color(0xFF78350F)
    }
    val borderColor = when (alert.kind) {
        LiveSyncAlertKind.NO_SHOW -> Color(0xFFFFB4AB).copy(alpha = 0.35f)
        LiveSyncAlertKind.RESOLVED -> Color(0xFF6EE7B7).copy(alpha = 0.35f)
        LiveSyncAlertKind.OVERDUE -> Color(0xFFFCD34D).copy(alpha = 0.35f)
    }
    val textColor = when (alert.kind) {
        LiveSyncAlertKind.NO_SHOW -> Color(0xFFFFDAD6)
        LiveSyncAlertKind.RESOLVED -> Color(0xFFD1FAE5)
        LiveSyncAlertKind.OVERDUE -> Color(0xFFFEF3C7)
    }
    val iconColor = when (alert.kind) {
        LiveSyncAlertKind.NO_SHOW -> Color(0xFFFFB4AB)
        LiveSyncAlertKind.RESOLVED -> Color(0xFF34D399)
        LiveSyncAlertKind.OVERDUE -> Color(0xFFFBBF24)
    }
    val icon = when (alert.kind) {
        LiveSyncAlertKind.NO_SHOW -> Icons.Default.Warning
        LiveSyncAlertKind.RESOLVED -> Icons.Default.CheckCircle
        LiveSyncAlertKind.OVERDUE -> Icons.Default.Schedule
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 8.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(containerColor)
            .border(BorderStroke(1.dp, borderColor), RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = iconColor,
            modifier = Modifier
                .padding(top = 2.dp)
                .size(20.dp),
        )
        Text(
            text = buildAnnotatedString {
                withStyle(SpanStyle(fontWeight = FontWeight.Bold)) {
                    append(alert.titlePrefix)
                }
                append(" ")
                append(alert.messageBody)
            },
            color = textColor,
            fontSize = 13.sp,
            lineHeight = 18.sp,
            modifier = Modifier.weight(1f),
        )
        IconButton(
            onClick = onDismiss,
            modifier = Modifier.size(28.dp),
        ) {
            Icon(
                imageVector = Icons.Default.Close,
                contentDescription = "Warnung schließen",
                tint = textColor.copy(alpha = 0.85f),
                modifier = Modifier.size(18.dp),
            )
        }
    }
}
