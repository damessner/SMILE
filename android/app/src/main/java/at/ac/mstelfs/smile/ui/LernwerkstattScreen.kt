package at.ac.mstelfs.smile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.AcUnit
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import at.ac.mstelfs.smile.data.ApiClient
import at.ac.mstelfs.smile.data.TimeoutIncident
import at.ac.mstelfs.smile.ui.theme.SmileBackground
import at.ac.mstelfs.smile.ui.theme.SmileSurfaceCard
import at.ac.mstelfs.smile.ui.theme.SmileSurfaceRow
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LernwerkstattScreen(
    api: ApiClient,
    onActiveCountChanged: (Int) -> Unit,
    isReadOnly: Boolean = false,
    refreshTrigger: Int = 0,
) {
    val view = LocalView.current
    val scope = rememberCoroutineScope()

    var activeItems by remember { mutableStateOf<List<TimeoutIncident>>(emptyList()) }
    var historyItems by remember { mutableStateOf<List<TimeoutIncident>>(emptyList()) }
    var showHistory by remember { mutableStateOf(false) }
    var isLoading by remember { mutableStateOf(false) }
    var isRefreshing by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf<String?>(null) }

    var resolvingItem by remember { mutableStateOf<TimeoutIncident?>(null) }
    var resolutionNote by remember { mutableStateOf("") }
    var resolveError by remember { mutableStateOf<String?>(null) }

    suspend fun loadData() {
        isLoading = true
        errorMessage = null
        try {
            val active = api.getActiveTimeouts()
            val history = try { api.getTimeoutHistory() } catch (_: Exception) { emptyList() }
            activeItems = active
            historyItems = history
            onActiveCountChanged(active.size)
        } catch (e: Exception) {
            errorMessage = e.localizedMessage
        } finally {
            isLoading = false
        }
    }

    suspend fun triggerRefresh() {
        isRefreshing = true
        try {
            loadData()
        } finally {
            isRefreshing = false
        }
    }

    var lastHandledRefresh by remember { mutableIntStateOf(refreshTrigger) }

    LaunchedEffect(Unit) { loadData() }
    LaunchedEffect(refreshTrigger) {
        if (refreshTrigger != lastHandledRefresh) {
            lastHandledRefresh = refreshTrigger
            triggerRefresh()
        }
    }
    LaunchedEffect(Unit) {
        while (isActive) {
            delay(30_000)
            if (!isActive) break
            loadData()
        }
    }

    val items = if (showHistory) historyItems else activeItems

    Column(modifier = Modifier.fillMaxSize().background(SmileBackground)) {
        // Segmented control
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(SmileSurfaceCard)
                .padding(16.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            SegmentButton(
                text = "Aktuell in der LW (${activeItems.size})",
                selected = !showHistory,
                modifier = Modifier.weight(1f),
            ) { showHistory = false }
            SegmentButton(
                text = "Verlauf (${historyItems.size})",
                selected = showHistory,
                modifier = Modifier.weight(1f),
            ) { showHistory = true }
        }

        errorMessage?.let { error ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color(0xFFF87171).copy(alpha = 0.12f))
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(Icons.Default.Warning, contentDescription = null, tint = Color(0xFFF87171), modifier = Modifier.size(16.dp))
                Text(error, color = Color(0xFFF87171), fontSize = 12.sp, modifier = Modifier.weight(1f))
                TextButton(onClick = { scope.launch { loadData() } }) {
                    Text("Erneut", fontWeight = FontWeight.Bold, fontSize = 12.sp)
                }
            }
        }

        PullToRefreshBox(
            isRefreshing = isRefreshing,
            onRefresh = { scope.launch { triggerRefresh() } },
            modifier = Modifier.weight(1f).fillMaxWidth(),
        ) {
            if (isLoading && items.isEmpty()) {
                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        CircularProgressIndicator()
                        Text("Lernwerkstatt wird geladen…", color = Color.White.copy(alpha = 0.7f), fontSize = 13.sp)
                    }
                }
            } else if (items.isEmpty()) {
                Box(
                    modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()),
                    contentAlignment = Alignment.Center,
                ) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(
                            if (showHistory) Icons.Default.Schedule else Icons.Default.CheckCircle,
                            contentDescription = null,
                            tint = Color.White.copy(alpha = 0.4f),
                            modifier = Modifier.size(40.dp),
                        )
                        Text(
                            if (showHistory) "Noch keine abgeschlossenen Einträge" else "Lernwerkstatt ist aktuell frei",
                            color = Color.White, fontWeight = FontWeight.Bold,
                        )
                        Text(
                            if (showHistory) "Abgeschlossene Time-Outs und Cool-Downs erscheinen hier." else "Momentan befindet sich kein*e Schüler*in im Time-Out oder Cool-Down.",
                            color = Color.White.copy(alpha = 0.6f), fontSize = 12.sp,
                        )
                    }
                }
            } else {
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(12.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    items(items, key = { it.id }) { item ->
                        IncidentRow(
                            item = item,
                            isReadOnly = isReadOnly,
                            onResolve = {
                                if (!isReadOnly) {
                                    Haptics.run { view.impact() }
                                    resolutionNote = ""
                                    resolveError = null
                                    resolvingItem = item
                                }
                            },
                        )
                    }
                }
            }
        }
    }

    // Resolve dialog
    if (!isReadOnly) {
        resolvingItem?.let { item ->
        AlertDialog(
            onDismissRequest = { resolvingItem = null },
            containerColor = SmileSurfaceCard,
            title = { Text("Zurück in die Klasse", color = Color.White, fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Name: ${item.pupilName ?: "Schüler*in #${item.pupilId}"}", color = Color.White, fontSize = 13.sp)
                    Text("Klasse: ${item.className ?: "–"}", color = Color.White, fontSize = 13.sp)
                    Text("Art: ${if (item.isCooldown) "❄️ Cool-Down" else "⏱️ Time-Out"}", color = Color.White, fontSize = 13.sp)
                    OutlinedTextField(
                        value = resolutionNote,
                        onValueChange = { resolutionNote = it },
                        label = { Text("Rückmeldung aus der Lernwerkstatt (optional)") },
                        placeholder = { Text("z. B. Arbeitsauftrag ruhig erledigt…") },
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                        modifier = Modifier.fillMaxWidth(),
                        minLines = 3,
                        maxLines = 5,
                    )
                    resolveError?.let { Text(it, color = Color(0xFFF87171), fontSize = 12.sp) }
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        scope.launch {
                            resolveError = null
                            try {
                                api.resolveTimeout(item.id, resolutionNote)
                                Haptics.run { view.notify(true) }
                                resolvingItem = null
                                loadData()
                            } catch (e: Exception) {
                                Haptics.run { view.notify(false) }
                                // Keep the dialog open and show the reason inside it.
                                resolveError = e.localizedMessage
                            }
                        }
                    },
                ) {
                    Text("Abschließen", fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { resolvingItem = null }) { Text("Abbrechen") }
            },
        )
        }
    }
}

@Composable
private fun SegmentButton(text: String, selected: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Button(
        onClick = onClick,
        modifier = modifier,
        shape = RoundedCornerShape(10.dp),
        colors = ButtonDefaults.buttonColors(
            containerColor = if (selected) Color(0xFF3B82F6) else Color.White.copy(alpha = 0.06f),
            contentColor = Color.White,
        ),
        contentPadding = PaddingValues(vertical = 10.dp),
    ) {
        Text(text, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun IncidentRow(item: TimeoutIncident, isReadOnly: Boolean, onResolve: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(SmileSurfaceRow, RoundedCornerShape(14.dp))
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Row(
                modifier = Modifier
                    .background((if (item.isCooldown) Cyan else Orange).copy(alpha = 0.18f), CircleShape)
                    .padding(horizontal = 8.dp, vertical = 3.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(
                    if (item.isCooldown) Icons.Default.AcUnit else Icons.Default.Schedule,
                    contentDescription = null,
                    tint = if (item.isCooldown) Cyan else Orange,
                    modifier = Modifier.size(13.dp),
                )
                Text(
                    if (item.isCooldown) "Cool-Down" else "Time-Out",
                    color = if (item.isCooldown) Cyan else Orange,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                )
            }
            item.className?.let { clsName ->
                Spacer(Modifier.width(6.dp))
                Text(
                    "Klasse $clsName",
                    color = Color(0xFF60A5FA),
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.background(Color(0xFF3B82F6).copy(alpha = 0.2f), CircleShape).padding(horizontal = 8.dp, vertical = 3.dp),
                )
            }
            Spacer(Modifier.weight(1f))
            Text("von ${item.sentByShort ?: "–"}", color = Color.White.copy(alpha = 0.6f), fontSize = 12.sp)
        }

        Text(item.pupilName ?: "Schüler*in #${item.pupilId}", color = Color.White, fontSize = 16.sp, fontWeight = FontWeight.Bold)

        if (item.taskAssignment.isNotEmpty()) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color.White.copy(alpha = 0.05f), RoundedCornerShape(10.dp))
                    .padding(10.dp),
                verticalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                Text(if (item.isCooldown) "Notiz:" else "Arbeitsauftrag:", color = Color.White.copy(alpha = 0.6f), fontSize = 10.sp, fontWeight = FontWeight.SemiBold)
                Text(item.taskAssignment, color = Color.White.copy(alpha = 0.9f), fontSize = 14.sp)
            }
        }

        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(formatIso(item.sentAt), color = Color.White.copy(alpha = 0.5f), fontSize = 10.sp)
            Spacer(Modifier.weight(1f))
            if (item.status == "active") {
                if (!isReadOnly) {
                    Button(
                        onClick = onResolve,
                        colors = ButtonDefaults.buttonColors(containerColor = Green),
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                    ) {
                        Icon(Icons.Default.CheckCircle, contentDescription = null, modifier = Modifier.size(14.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("Abschließen", fontSize = 11.sp, fontWeight = FontWeight.Bold)
                    }
                }
            } else if (!item.resolutionNote.isNullOrEmpty()) {
                Text("Rückmeldung: ${item.resolutionNote}", color = Green, fontSize = 10.sp)
            }
        }
    }
}
