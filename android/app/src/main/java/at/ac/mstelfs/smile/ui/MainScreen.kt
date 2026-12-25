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
import androidx.compose.material.icons.filled.DarkMode
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.Face
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.LightMode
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
import at.ac.mstelfs.smile.data.User
import at.ac.mstelfs.smile.ui.theme.ThemeMode
import at.ac.mstelfs.smile.ui.theme.smileColors
import kotlinx.coroutines.CoroutineScope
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
    onTick: suspend () -> Unit,
) {
    runForegroundPollingWithGate(
        intervalMs = intervalMs,
        repeatWhileForeground = { block ->
            lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED, block)
        },
        onTick = onTick,
    )
}

internal suspend fun runForegroundPollingWithGate(
    intervalMs: Long = 30_000L,
    repeatWhileForeground: suspend (suspend CoroutineScope.() -> Unit) -> Unit,
    onTick: suspend () -> Unit,
) {
    var hasEnteredForegroundOnce = false
    repeatWhileForeground {
        if (hasEnteredForegroundOnce) {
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
fun MainScreen(
    api: ApiClient,
    user: User,
    themeMode: ThemeMode = ThemeMode.SYSTEM,
    isDarkTheme: Boolean = true,
    onThemeModeChange: (ThemeMode) -> Unit = {},
) {
    val colors = MaterialTheme.smileColors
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

    suspend fun refreshActiveBadge() {
        try {
            activeTimeoutCount = api.getActiveTimeouts().size
        } catch (_: Exception) { /* keep old badge on transient errors */ }
        if ((user.isSchoolLeadership || isDemoMode) && !escalationsForbidden) {
            try {
                pendingEscalationCount = api.getTimeoutEscalations().totalPendingCount
            } catch (e: ApiException.ServerError) {
                if (e.status == 403) {
                    escalationsForbidden = true
                    pendingEscalationCount = 0
                }
            } catch (_: Exception) { /* keep old badge on transient errors */ }
        }
    }

    // Keep WebSocket subscribed to the currently viewed class (and room 999).
    LaunchedEffect(liveSync, selectedClassId) {
        liveSync.updateSelectedClass(selectedClassId)
    }

    // Refresh views and badge whenever a live timeout broadcast arrives.
    LaunchedEffect(liveSync) {
        liveSync.timeoutRefreshEvents.collect {
            refreshTrigger++
            refreshActiveBadge()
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

    // Connect on foreground, reconcile missed no-shows, and disconnect cleanly on background / dispose.
    DisposableEffect(lifecycleOwner, liveSync, user) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_START -> {
                    liveSync.start(user, schulalltagViewModel.uiState.value.selectedClassId)
                    scope.launch {
                        api.outbox.flush()
                        refreshActiveBadge()
                        liveSync.reconcileMissedNoShows(user, schulalltagViewModel.uiState.value.selectedClassId)
                    }
                }
                Lifecycle.Event.ON_STOP -> {
                    liveSync.stop()
                }
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        if (lifecycleOwner.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) {
            liveSync.start(user, schulalltagViewModel.uiState.value.selectedClassId)
            scope.launch {
                liveSync.reconcileMissedNoShows(user, schulalltagViewModel.uiState.value.selectedClassId)
            }
        }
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
        containerColor = colors.background,
        topBar = {
            CenterAlignedTopAppBar(
                title = { Text(selectedTab.label) },
                colors = TopAppBarDefaults.centerAlignedTopAppBarColors(
                    containerColor = colors.topBar,
                    titleContentColor = colors.textPrimary,
                ),
                navigationIcon = {
                    if (outboxSnapshot.totalCount > 0 || outboxSnapshot.isFlushing) {
                        val hasFailed = outboxSnapshot.failedCount > 0
                        val pillBg = if (hasFailed) {
                            if (colors.isDark) Color(0xFF93000A).copy(alpha = 0.45f) else colors.red.copy(alpha = 0.12f)
                        } else {
                            if (colors.isDark) Color(0xFFCA8100).copy(alpha = 0.22f) else colors.amber.copy(alpha = 0.14f)
                        }
                        val pillTint = if (hasFailed) {
                            if (colors.isDark) Color(0xFFFFB4AB) else colors.red
                        } else {
                            if (colors.isDark) Color(0xFFFFB95F) else colors.amber
                        }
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
                            Icon(Icons.Default.Refresh, contentDescription = "Aktualisieren", tint = colors.textPrimary)
                        }
                    }
                },
                actions = {
                    if (canShowEscalations) {
                        val escBg = if (colors.isDark) Color(0xFF93000A) else colors.red.copy(alpha = 0.12f)
                        val escText = if (colors.isDark) Color(0xFFFFDAD6) else colors.red
                        Row(
                            modifier = Modifier
                                .padding(end = 6.dp)
                                .clip(CircleShape)
                                .background(escBg, CircleShape)
                                .clickable { showEscalationsSheet = true }
                                .padding(horizontal = 10.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Text(
                                text = "Mahnungen",
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = escText,
                            )
                            if (pendingEscalationCount > 0) {
                                Box(
                                    modifier = Modifier
                                        .background(if (colors.isDark) Color(0xFFFF5451) else colors.red, CircleShape)
                                        .padding(horizontal = 5.dp, vertical = 1.dp),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Text(
                                        text = pendingEscalationCount.toString(),
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.Bold,
                                        color = if (colors.isDark) Color(0xFF5C0008) else Color.White,
                                    )
                                }
                            }
                        }
                    }
                    // Compact theme quick-toggle (sun when dark, moon when light)
                    IconButton(
                        onClick = { onThemeModeChange(ThemeMode.quickToggle(isDarkTheme)) },
                        modifier = Modifier
                            .padding(end = 4.dp)
                            .size(36.dp)
                            .clip(CircleShape)
                            .background(colors.overlaySubtle, CircleShape)
                            .border(1.dp, colors.hairline, CircleShape),
                    ) {
                        Icon(
                            imageVector = if (isDarkTheme) Icons.Default.LightMode else Icons.Default.DarkMode,
                            contentDescription = if (isDarkTheme) "Zum hellen Modus wechseln" else "Zum dunklen Modus wechseln",
                            tint = if (isDarkTheme) colors.amber else colors.textSecondary,
                            modifier = Modifier.size(18.dp),
                        )
                    }
                    // Account chip
                    Row(
                        modifier = Modifier
                            .padding(end = 8.dp)
                            .clip(CircleShape)
                            .background(colors.blue.copy(alpha = if (colors.isDark) 0.25f else 0.12f), CircleShape)
                            .clickable { showAccountSheet = true }
                            .padding(horizontal = 8.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Box(
                            modifier = Modifier
                                .background(colors.blue.copy(alpha = if (colors.isDark) 0.25f else 0.16f), CircleShape)
                                .padding(4.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                user.shortBadge.take(3),
                                fontSize = 10.sp,
                                fontWeight = FontWeight.Bold,
                                color = if (colors.isDark) Color(0xFF60A5FA) else colors.blue,
                            )
                        }
                        Text(user.shortBadge, fontSize = 12.sp, fontWeight = FontWeight.Bold, color = colors.textPrimary)
                    }
                },
            )
        },
        bottomBar = {
            NavigationBar(containerColor = colors.navBar) {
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
                        .background(colors.orange.copy(alpha = if (colors.isDark) 0.30f else 0.14f))
                        .padding(horizontal = 14.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(
                        Icons.Default.Person,
                        contentDescription = null,
                        tint = if (colors.isDark) Color.White else colors.orange,
                        modifier = Modifier.padding(0.dp),
                    )
                    Text(
                        "Ansicht als ${user.actUsername ?: user.username} — schreibgeschützt.",
                        color = if (colors.isDark) Color.White else colors.orange,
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
            containerColor = colors.sheetSurface,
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
            containerColor = colors.surfaceCard,
        ) {
            AccountSheetContent(
                api = api,
                user = user,
                themeMode = themeMode,
                onThemeModeChange = onThemeModeChange,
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
            containerColor = colors.background,
        ) {
            WhatsNewContent(onDismiss = { showWhatsNew = false })
        }
    }

    if (showOutboxSheet) {
        ModalBottomSheet(
            onDismissRequest = { showOutboxSheet = false },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = colors.surfaceCard,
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
    themeMode: ThemeMode,
    onThemeModeChange: (ThemeMode) -> Unit,
    onDismiss: () -> Unit,
    onLogout: () -> Unit,
) {
    val colors = MaterialTheme.smileColors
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
        Text("Konto", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = colors.textPrimary)
        AccountRow("Name", user.displayName)
        AccountRow("Kürzel / Login", user.shortBadge)
        AccountRow("Rolle", roleLabel(user.role))
        AccountRow("Server", if (isDemoMode) "Demo-Modus (Offline)" else api.baseURL)
        AccountRow("App-Version", at.ac.mstelfs.smile.BuildConfig.VERSION_NAME)

        Spacer(modifier = Modifier.padding(vertical = 6.dp))
        Text(
            "Darstellung",
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            color = colors.textSecondary,
            modifier = Modifier.padding(top = 4.dp, bottom = 4.dp),
        )
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(colors.surfaceSubtle, RoundedCornerShape(12.dp))
                .border(1.dp, colors.hairline, RoundedCornerShape(12.dp))
                .padding(4.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            ThemeMode.entries.forEach { mode ->
                val selected = themeMode == mode
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(9.dp))
                        .background(if (selected) colors.surfaceCard else Color.Transparent, RoundedCornerShape(9.dp))
                        .then(
                            if (selected) Modifier.border(1.dp, colors.hairlineStrong, RoundedCornerShape(9.dp))
                            else Modifier
                        )
                        .clickable { onThemeModeChange(mode) }
                        .padding(vertical = 8.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = mode.label,
                        fontSize = 13.sp,
                        fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                        color = if (selected) colors.blue else colors.textSecondary,
                    )
                }
            }
        }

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
            color = colors.textSecondary,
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
    val colors = MaterialTheme.smileColors
    Row(modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
        Text(label, color = colors.textSecondary, fontSize = 14.sp, modifier = Modifier.weight(1f))
        Text(value, color = colors.textPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium)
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
    val colors = MaterialTheme.smileColors
    val containerColor = if (colors.isDark) {
        when (alert.kind) {
            LiveSyncAlertKind.NO_SHOW -> Color(0xFF93000A)
            LiveSyncAlertKind.RESOLVED -> Color(0xFF065F46)
            LiveSyncAlertKind.OVERDUE -> Color(0xFF78350F)
        }
    } else {
        when (alert.kind) {
            LiveSyncAlertKind.NO_SHOW -> Color(0xFFFFE4E6)
            LiveSyncAlertKind.RESOLVED -> Color(0xFFD1FAE5)
            LiveSyncAlertKind.OVERDUE -> Color(0xFFFEF3C7)
        }
    }
    val borderColor = if (colors.isDark) {
        when (alert.kind) {
            LiveSyncAlertKind.NO_SHOW -> Color(0xFFFFB4AB).copy(alpha = 0.35f)
            LiveSyncAlertKind.RESOLVED -> Color(0xFF6EE7B7).copy(alpha = 0.35f)
            LiveSyncAlertKind.OVERDUE -> Color(0xFFFCD34D).copy(alpha = 0.35f)
        }
    } else {
        when (alert.kind) {
            LiveSyncAlertKind.NO_SHOW -> colors.red.copy(alpha = 0.35f)
            LiveSyncAlertKind.RESOLVED -> colors.green.copy(alpha = 0.35f)
            LiveSyncAlertKind.OVERDUE -> colors.amber.copy(alpha = 0.35f)
        }
    }
    val textColor = if (colors.isDark) {
        when (alert.kind) {
            LiveSyncAlertKind.NO_SHOW -> Color(0xFFFFDAD6)
            LiveSyncAlertKind.RESOLVED -> Color(0xFFD1FAE5)
            LiveSyncAlertKind.OVERDUE -> Color(0xFFFEF3C7)
        }
    } else {
        when (alert.kind) {
            LiveSyncAlertKind.NO_SHOW -> Color(0xFF881337)
            LiveSyncAlertKind.RESOLVED -> Color(0xFF065F46)
            LiveSyncAlertKind.OVERDUE -> Color(0xFF78350F)
        }
    }
    val iconColor = if (colors.isDark) {
        when (alert.kind) {
            LiveSyncAlertKind.NO_SHOW -> Color(0xFFFFB4AB)
            LiveSyncAlertKind.RESOLVED -> Color(0xFF34D399)
            LiveSyncAlertKind.OVERDUE -> Color(0xFFFBBF24)
        }
    } else {
        when (alert.kind) {
            LiveSyncAlertKind.NO_SHOW -> colors.red
            LiveSyncAlertKind.RESOLVED -> colors.green
            LiveSyncAlertKind.OVERDUE -> colors.amber
        }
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
