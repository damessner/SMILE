package at.ac.mstelfs.smile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.BarChart
import androidx.compose.material.icons.filled.Cancel
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.CleaningServices
import androidx.compose.material.icons.filled.CloudSync
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.Face
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Schedule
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import at.ac.mstelfs.smile.data.ApiClient
import at.ac.mstelfs.smile.data.CredentialsStore
import at.ac.mstelfs.smile.data.OutboxEntry
import at.ac.mstelfs.smile.data.OutboxEntryStatus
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
    val lifecycleOwner = LocalLifecycleOwner.current

    DisposableEffect(lifecycleOwner, api) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                scope.launch {
                    api.outbox.flush()
                }
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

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
                    IconButton(onClick = {
                        refreshTrigger++
                        scope.launch { refreshActiveBadge() }
                    }) {
                        Icon(Icons.Default.Refresh, contentDescription = "Aktualisieren", tint = Color.White)
                    }
                },
                actions = {
                    if (outboxSnapshot.pendingCount > 0 || outboxSnapshot.failedCount > 0 || outboxSnapshot.isFlushing) {
                        val hasFailures = outboxSnapshot.failedCount > 0
                        val pillTint = if (hasFailures) Color(0xFFFCA5A5) else Color(0xFFFFB95F)
                        val pillBg = if (hasFailures) {
                            Color(0xFFEF4444).copy(alpha = 0.22f)
                        } else {
                            Color(0xFFCA8100).copy(alpha = 0.22f)
                        }
                        val pillBorder = if (hasFailures) {
                            Color(0xFFEF4444).copy(alpha = 0.55f)
                        } else {
                            Color(0xFFCA8100).copy(alpha = 0.45f)
                        }
                        val pillText = when {
                            outboxSnapshot.isFlushing -> "Synchronisiere…"
                            hasFailures -> "${outboxSnapshot.failedCount} fehlgeschlagen"
                            else -> "${outboxSnapshot.pendingCount} ausstehend"
                        }
                        Row(
                            modifier = Modifier
                                .padding(end = 6.dp)
                                .clip(CircleShape)
                                .background(pillBg, CircleShape)
                                .border(1.dp, pillBorder, CircleShape)
                                .clickable { showOutboxSheet = true }
                                .padding(horizontal = 9.dp, vertical = 5.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(5.dp),
                        ) {
                            if (outboxSnapshot.isFlushing) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(12.dp),
                                    strokeWidth = 1.8.dp,
                                    color = pillTint,
                                )
                            } else {
                                Icon(
                                    if (hasFailures) Icons.Default.ErrorOutline else Icons.Default.CloudSync,
                                    contentDescription = if (hasFailures) {
                                        "Fehlgeschlagene Offline-Änderungen"
                                    } else {
                                        "Ausstehende Synchronisation"
                                    },
                                    tint = pillTint,
                                    modifier = Modifier.size(14.dp),
                                )
                            }
                            Text(
                                pillText,
                                color = pillTint,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                            )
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
            OutboxQueueSheetContent(
                snapshot = outboxSnapshot,
                onRetry = { id -> scope.launch { api.outbox.retry(id) } },
                onRetryAllFailed = { scope.launch { api.outbox.retryAllFailed() } },
                onFlush = { scope.launch { api.outbox.flush() } },
                onDiscard = { id -> api.outbox.discard(id) },
                onDismiss = { showOutboxSheet = false },
            )
        }
    }
}

private val outboxTimestampFormatter: DateTimeFormatter =
    DateTimeFormatter.ofPattern("dd.MM.yyyy, HH:mm").withZone(ZoneId.systemDefault())

@Composable
private fun OutboxQueueSheetContent(
    snapshot: OutboxSnapshot,
    onRetry: (String) -> Unit,
    onRetryAllFailed: () -> Unit,
    onFlush: () -> Unit,
    onDiscard: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val failedEntries = snapshot.entries.filter { it.status == OutboxEntryStatus.Failed }
    val pendingEntries = snapshot.entries.filter { it.status != OutboxEntryStatus.Failed }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                "Offline-Warteschlange",
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold,
                color = Color.White,
            )
            TextButton(onClick = onDismiss) {
                Text("Fertig")
            }
        }

        if (failedEntries.isNotEmpty() || pendingEntries.isNotEmpty()) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (failedEntries.isNotEmpty()) {
                    Button(
                        onClick = onRetryAllFailed,
                        enabled = !snapshot.isFlushing,
                        modifier = Modifier.weight(1f),
                        colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF3B82F6)),
                    ) {
                        Text("Alle erneut senden", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    }
                }
                if (pendingEntries.isNotEmpty()) {
                    OutlinedButton(
                        onClick = onFlush,
                        enabled = !snapshot.isFlushing,
                        modifier = Modifier.weight(1f),
                    ) {
                        Text(
                            if (snapshot.isFlushing) "Synchronisiere…" else "Jetzt synchronisieren",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                }
            }
        }

        if (failedEntries.isNotEmpty()) {
            Text(
                "Fehlgeschlagen (${failedEntries.size})",
                color = Color(0xFFFCA5A5),
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
            )
            failedEntries.forEach { entry ->
                OutboxFailedEntryRow(
                    entry = entry,
                    isFlushing = snapshot.isFlushing,
                    onRetry = { onRetry(entry.id) },
                    onDiscard = { onDiscard(entry.id) },
                )
            }
        }

        if (pendingEntries.isNotEmpty()) {
            Text(
                "Ausstehend (${pendingEntries.size})",
                color = Color(0xFFFFB95F),
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
            )
            pendingEntries.forEach { entry ->
                OutboxPendingEntryRow(
                    entry = entry,
                    onDiscard = { onDiscard(entry.id) },
                )
            }
        }

        if (failedEntries.isEmpty() && pendingEntries.isEmpty()) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 20.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(
                    Icons.Default.CheckCircle,
                    contentDescription = null,
                    tint = Color(0xFF22C55E),
                    modifier = Modifier.size(28.dp),
                )
                Text(
                    "Alle Änderungen wurden synchronisiert.",
                    color = Color.White.copy(alpha = 0.7f),
                    fontSize = 13.sp,
                )
            }
        }

        Spacer(modifier = Modifier.height(8.dp))
    }
}

@Composable
private fun OutboxFailedEntryRow(
    entry: OutboxEntry,
    isFlushing: Boolean,
    onRetry: () -> Unit,
    onDiscard: () -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(SmileSurfaceRow, RoundedCornerShape(12.dp))
            .border(1.dp, Color(0xFFEF4444).copy(alpha = 0.35f), RoundedCornerShape(12.dp))
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier.weight(1f),
            ) {
                Icon(
                    Icons.Default.ErrorOutline,
                    contentDescription = null,
                    tint = Color(0xFFF87171),
                    modifier = Modifier.size(16.dp),
                )
                Text(
                    entry.label,
                    color = Color.White,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
            Text(
                outboxTimestampFormatter.format(Instant.ofEpochMilli(entry.createdAt)),
                color = Color.White.copy(alpha = 0.5f),
                fontSize = 11.sp,
            )
        }
        Text(
            entry.lastError ?: "Eintrag konnte nicht gesendet werden.",
            color = Color(0xFFFCA5A5),
            fontSize = 12.sp,
        )
        Row(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Button(
                onClick = onRetry,
                enabled = !isFlushing,
                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF3B82F6)),
            ) {
                Text("Erneut senden", fontSize = 12.sp, fontWeight = FontWeight.Bold)
            }
            OutlinedButton(
                onClick = onDiscard,
                colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFFF87171)),
            ) {
                Icon(Icons.Default.Delete, contentDescription = null, modifier = Modifier.size(14.dp))
                Text(" Verwerfen", fontSize = 12.sp)
            }
        }
    }
}

@Composable
private fun OutboxPendingEntryRow(
    entry: OutboxEntry,
    onDiscard: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(SmileSurfaceRow, RoundedCornerShape(12.dp))
            .padding(12.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            Text(
                entry.label,
                color = Color.White,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
            )
            val timeText = outboxTimestampFormatter.format(Instant.ofEpochMilli(entry.createdAt))
            Text(
                if (entry.status == OutboxEntryStatus.Sending) "$timeText · Wird gesendet…" else timeText,
                color = if (entry.status == OutboxEntryStatus.Sending) {
                    Color(0xFFFFB95F)
                } else {
                    Color.White.copy(alpha = 0.55f)
                },
                fontSize = 11.sp,
            )
        }
        TextButton(
            onClick = onDiscard,
            enabled = entry.status != OutboxEntryStatus.Sending,
        ) {
            Text(
                "Verwerfen",
                color = if (entry.status == OutboxEntryStatus.Sending) {
                    Color.White.copy(alpha = 0.3f)
                } else {
                    Color(0xFFF87171)
                },
                fontSize = 12.sp,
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
