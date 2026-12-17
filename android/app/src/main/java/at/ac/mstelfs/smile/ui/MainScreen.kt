package at.ac.mstelfs.smile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.BarChart
import androidx.compose.material.icons.filled.Cancel
import androidx.compose.material.icons.filled.CleaningServices
import androidx.compose.material.icons.filled.CloudOff
import androidx.compose.material.icons.filled.CloudSync
import androidx.compose.material.icons.filled.Face
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Sync
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material.icons.filled.Wifi
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CenterAlignedTopAppBar
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import at.ac.mstelfs.smile.data.ApiClient
import at.ac.mstelfs.smile.data.CredentialsStore
import at.ac.mstelfs.smile.data.OutboxPayload
import at.ac.mstelfs.smile.data.OutboxSnapshot
import at.ac.mstelfs.smile.data.ReleaseNotesStore
import at.ac.mstelfs.smile.data.User
import at.ac.mstelfs.smile.ui.theme.SmileBackground
import at.ac.mstelfs.smile.ui.theme.SmileSurfaceCard
import at.ac.mstelfs.smile.ui.theme.SmileSurfaceRow
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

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
    var showOutboxSheet by remember { mutableStateOf(false) }

    val outboxSnapshot by api.outbox.snapshot.collectAsState()
    val isDemoMode by api.isDemoMode.collectAsState()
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

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                scope.launch {
                    api.outbox.flush()
                    refreshActiveBadge()
                }
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    LaunchedEffect(outboxSnapshot.syncRevision) {
        if (outboxSnapshot.syncRevision > 0) {
            refreshActiveBadge()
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
            val isReadOnly = user.viewAs == true
            val showOutboxBanner = !isDemoMode && !isReadOnly &&
                (!outboxSnapshot.isOnline || outboxSnapshot.pendingCount > 0 || outboxSnapshot.failedCount > 0)
            if (showOutboxBanner) {
                OfflineSyncBanner(
                    state = outboxSnapshot,
                    onOpenDetails = { showOutboxSheet = true },
                    onFlushNow = { scope.launch { api.outbox.flush() } },
                )
            }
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
                state = outboxSnapshot,
                onFlushNow = { scope.launch { api.outbox.flush() } },
                onDiscardPending = { id -> api.outbox.remove(id) },
                onDiscardFailed = { id -> api.outbox.discardFailed(id) },
                onClearFailed = { api.outbox.clearFailed() },
                onDismiss = { showOutboxSheet = false },
            )
        }
    }
}

@Composable
private fun OfflineSyncBanner(
    state: OutboxSnapshot,
    onOpenDetails: () -> Unit,
    onFlushNow: () -> Unit,
) {
    val amber = Color(0xFFF7BE1D)
    val isErrorOnly = state.isOnline && state.pendingCount == 0 && state.failedCount > 0
    val accent = if (isErrorOnly) Color(0xFFF87171) else amber

    val pendingWord = if (state.pendingCount == 1) "ausstehende Aktion" else "ausstehende Aktionen"
    val failedWord = if (state.failedCount == 1) "fehlgeschlagene Aktion" else "fehlgeschlagene Aktionen"
    val label = when {
        !state.isOnline && state.pendingCount > 0 -> "Offline · ${state.pendingCount} $pendingWord"
        !state.isOnline && state.failedCount > 0 -> "Offline · ${state.failedCount} $failedWord"
        !state.isOnline -> "Offline · Änderungen werden lokal gespeichert"
        state.isFlushing -> "Wird gesendet… (${state.pendingCount})"
        state.pendingCount > 0 -> "${state.pendingCount} $pendingWord"
        else -> "${state.failedCount} $failedWord"
    }

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .background(SmileSurfaceCard)
            .padding(horizontal = 14.dp, vertical = 6.dp),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(accent.copy(alpha = 0.15f), RoundedCornerShape(12.dp))
                .border(1.dp, accent.copy(alpha = 0.40f), RoundedCornerShape(12.dp))
                .clickable(onClick = onOpenDetails)
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(
                imageVector = when {
                    !state.isOnline -> Icons.Default.CloudOff
                    isErrorOnly -> Icons.Default.Warning
                    else -> Icons.Default.Sync
                },
                contentDescription = null,
                tint = accent,
                modifier = Modifier.size(18.dp),
            )
            Text(
                text = label,
                color = accent,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            if (state.pendingCount > 0) {
                Button(
                    onClick = onFlushNow,
                    enabled = !state.isFlushing,
                    shape = CircleShape,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = amber,
                        contentColor = Color(0xFF3F2E00),
                    ),
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                ) {
                    if (state.isFlushing) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(14.dp),
                            strokeWidth = 2.dp,
                            color = Color(0xFF3F2E00),
                        )
                    } else {
                        Text("Jetzt senden", fontSize = 11.sp, fontWeight = FontWeight.Bold)
                    }
                }
            } else {
                TextButton(
                    onClick = onOpenDetails,
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp),
                ) {
                    Text("Details", color = accent, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}

@Composable
private fun OfflineOutboxSheetContent(
    state: OutboxSnapshot,
    onFlushNow: () -> Unit,
    onDiscardPending: (String) -> Unit,
    onDiscardFailed: (String) -> Unit,
    onClearFailed: () -> Unit,
    onDismiss: () -> Unit,
) {
    val amber = Color(0xFFF7BE1D)
    val timeFmt = remember { DateTimeFormatter.ofPattern("dd.MM., HH:mm") }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(20.dp)
            .verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Offline-Warteschlange", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = Color.White)
            TextButton(onClick = onDismiss) { Text("Fertig", fontWeight = FontWeight.Bold) }
        }

        // Connection status row
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(SmileSurfaceRow, RoundedCornerShape(12.dp))
                .padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(
                if (state.isOnline) Icons.Default.Wifi else Icons.Default.CloudOff,
                contentDescription = null,
                tint = if (state.isOnline) Green else amber,
                modifier = Modifier.size(18.dp),
            )
            Text(
                if (state.isOnline) "Online" else "Offline",
                color = Color.White,
                fontWeight = FontWeight.SemiBold,
                fontSize = 14.sp,
                modifier = Modifier.weight(1f),
            )
            if (state.pendingCount > 0) {
                Button(
                    onClick = onFlushNow,
                    enabled = state.isOnline && !state.isFlushing,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = amber,
                        contentColor = Color(0xFF3F2E00),
                    ),
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                ) {
                    if (state.isFlushing) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(14.dp),
                            strokeWidth = 2.dp,
                            color = Color(0xFF3F2E00),
                        )
                    } else {
                        Text("Jetzt senden", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }

        // Pending entries
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                "Ausstehende Aktionen (${state.pendingCount})",
                fontWeight = FontWeight.Bold,
                color = Color.White,
                fontSize = 14.sp,
            )
            if (state.entries.isEmpty()) {
                Text("Keine ausstehenden Aktionen.", color = Color.White.copy(alpha = 0.6f), fontSize = 12.sp)
            } else {
                state.entries.forEach { entry ->
                    val ts = Instant.ofEpochMilli(entry.createdAt)
                        .atZone(ZoneId.systemDefault())
                        .format(timeFmt)
                    val entryNote = when (val payload = entry.payload) {
                        is OutboxPayload.IssueCard -> payload.note
                        is OutboxPayload.IssueBulkCards -> payload.note
                        is OutboxPayload.UpdateCardNote -> payload.note
                        is OutboxPayload.SendToTimeout -> payload.taskAssignment.takeIf { it.isNotBlank() }
                        is OutboxPayload.SendToCooldown -> payload.note
                        is OutboxPayload.ResolveTimeout -> payload.resolutionNote
                        else -> null
                    }
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(SmileSurfaceRow, RoundedCornerShape(12.dp))
                            .padding(12.dp),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        verticalAlignment = Alignment.Top,
                    ) {
                        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            Text(entry.label, color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                            if (!entryNote.isNullOrEmpty()) {
                                Text(entryNote, color = Color.White.copy(alpha = 0.65f), fontSize = 12.sp)
                            }
                            Text(
                                "Wird bei Verbindung gesendet · $ts",
                                color = amber,
                                fontSize = 11.sp,
                            )
                        }
                        OutlinedButton(
                            onClick = { onDiscardPending(entry.id) },
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                        ) {
                            Text("Verwerfen", color = Color(0xFFF87171), fontSize = 11.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }
        }

        // Failed entries
        if (state.failedEntries.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        "Fehlgeschlagene Aktionen (${state.failedCount})",
                        fontWeight = FontWeight.Bold,
                        color = Color(0xFFF87171),
                        fontSize = 14.sp,
                    )
                    if (state.failedEntries.size > 1) {
                        TextButton(onClick = onClearFailed) {
                            Text("Alle verwerfen", color = Color(0xFFF87171), fontSize = 12.sp)
                        }
                    }
                }
                state.failedEntries.forEach { failed ->
                    val ts = Instant.ofEpochMilli(failed.failedAt)
                        .atZone(ZoneId.systemDefault())
                        .format(timeFmt)
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(Color(0xFF93000A).copy(alpha = 0.25f), RoundedCornerShape(12.dp))
                            .border(1.dp, Color(0xFFF87171).copy(alpha = 0.35f), RoundedCornerShape(12.dp))
                            .padding(12.dp),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        verticalAlignment = Alignment.Top,
                    ) {
                        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            Text(failed.label, color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                            Text(failed.errorMessage, color = Color(0xFFF87171), fontSize = 12.sp)
                            Text(ts, color = Color.White.copy(alpha = 0.45f), fontSize = 10.sp)
                        }
                        OutlinedButton(
                            onClick = { onDiscardFailed(failed.id) },
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                        ) {
                            Text("Verwerfen", color = Color(0xFFF87171), fontSize = 11.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }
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
