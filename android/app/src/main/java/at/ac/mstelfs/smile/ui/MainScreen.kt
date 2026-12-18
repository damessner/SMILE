package at.ac.mstelfs.smile.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.BarChart
import androidx.compose.material.icons.filled.Cancel
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.CleaningServices
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.CloudSync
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
import at.ac.mstelfs.smile.data.CredentialsStore
import at.ac.mstelfs.smile.data.LiveSyncAlert
import at.ac.mstelfs.smile.data.LiveSyncAlertKind
import at.ac.mstelfs.smile.data.LiveSyncClient
import at.ac.mstelfs.smile.data.ReleaseNotesStore
import at.ac.mstelfs.smile.data.User
import at.ac.mstelfs.smile.ui.theme.SmileBackground
import at.ac.mstelfs.smile.ui.theme.SmileSurfaceCard
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

private enum class AppTab(val label: String, val icon: androidx.compose.ui.graphics.vector.ImageVector) {
    Schulalltag("Schulalltag", Icons.Default.Groups),
    Lernwerkstatt("Lernwerkstatt", Icons.Default.Schedule),
    Statistik("Schulstatistik", Icons.Default.BarChart),
}

internal fun buildSessionKey(user: User, baseURL: String): String =
    "${user.username}|${user.actUsername.orEmpty()}|$baseURL"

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

    var selectedTab by rememberSaveable { mutableStateOf(AppTab.Schulalltag) }
    var activeTimeoutCount by remember { mutableIntStateOf(0) }
    var refreshTrigger by remember { mutableIntStateOf(0) }
    var showAccountSheet by remember { mutableStateOf(false) }
    var showWhatsNew by remember { mutableStateOf(false) }
    val outboxSnapshot by api.outbox.snapshot.collectAsState()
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

    LaunchedEffect(Unit) {
        if (user.viewAs != true && !ReleaseNotesStore.hasSeen(context, user.username)) {
            ReleaseNotesStore.markSeen(context, user.username)
            showWhatsNew = true
        }
        refreshActiveBadge()
        while (isActive) {
            delay(30_000)
            if (!isActive) break
            refreshActiveBadge()
        }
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
                    if (outboxSnapshot.pendingCount > 0) {
                        Row(
                            modifier = Modifier
                                .padding(start = 8.dp)
                                .background(Color(0xFFCA8100).copy(alpha = 0.22f), CircleShape)
                                .clickable { scope.launch { api.outbox.flush() } }
                                .padding(horizontal = 10.dp, vertical = 5.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(5.dp),
                        ) {
                            Icon(
                                Icons.Default.CloudSync,
                                contentDescription = "Ausstehende Synchronisation",
                                tint = Color(0xFFFFB95F),
                                modifier = Modifier.padding(0.dp),
                            )
                            Text(
                                if (outboxSnapshot.isFlushing) "Synchronisiere…"
                                else "${outboxSnapshot.pendingCount} ausstehend",
                                color = Color(0xFFFFB95F),
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                    } else {
                        IconButton(onClick = {
                            refreshTrigger++
                            scope.launch { refreshActiveBadge() }
                        }) {
                            Icon(Icons.Default.Refresh, contentDescription = "Aktualisieren", tint = Color.White)
                        }
                    }
                },
                actions = {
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
    var showHistory by remember { mutableStateOf(false) }
    var hasSavedCredentials by remember { mutableStateOf(CredentialsStore.hasSavedCredentials(context)) }

    if (showHistory) {
        ReleaseHistoryContent(onBack = { showHistory = false })
        return
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text("Konto", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = Color.White)
        AccountRow("Name", user.displayName)
        AccountRow("Kürzel / Login", user.shortBadge)
        AccountRow("Rolle", roleLabel(user.role))
        AccountRow("Server", if (api.isDemoMode.value) "Demo-Modus (Offline)" else api.baseURL)
        AccountRow("App-Version", at.ac.mstelfs.smile.BuildConfig.VERSION_NAME)
        androidx.compose.foundation.layout.Spacer(modifier = Modifier.padding(vertical = 8.dp))
        androidx.compose.material3.TextButton(onClick = { showHistory = true }) {
            Icon(Icons.Default.Refresh, contentDescription = null)
            Text("Versionsverlauf")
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
