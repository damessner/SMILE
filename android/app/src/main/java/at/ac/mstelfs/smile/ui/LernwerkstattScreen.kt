package at.ac.mstelfs.smile.ui

import android.app.DatePickerDialog
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.material.icons.filled.AcUnit
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import at.ac.mstelfs.smile.data.ApiClient
import at.ac.mstelfs.smile.data.BehaviorTag
import at.ac.mstelfs.smile.data.TimeoutIncident
import at.ac.mstelfs.smile.ui.theme.SmileBackground
import at.ac.mstelfs.smile.ui.theme.SmileSurfaceCard
import at.ac.mstelfs.smile.ui.theme.SmileSurfaceRow
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.format.DateTimeFormatter

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun LernwerkstattScreen(
    api: ApiClient,
    viewModel: LernwerkstattViewModel,
    isReadOnly: Boolean = false,
    refreshTrigger: Int = 0,
) {
    val view = LocalView.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val uiState by viewModel.uiState.collectAsState()

    val activeItems = uiState.activeItems
    val historyItems = uiState.historyItems
    val historyTotal = uiState.historyTotal
    val historyHasMore = uiState.historyHasMore
    val isLoadingHistory = uiState.isLoadingHistory
    val isLoadingMoreHistory = uiState.isLoadingMoreHistory
    val showHistory = uiState.showHistory
    val isLoading = uiState.isLoading
    var isRefreshing by remember { mutableStateOf(false) }
    val errorMessage = uiState.errorMessage
    var actionError by remember { mutableStateOf<String?>(null) }
    val displayedError = actionError ?: errorMessage

    var resolvingItem by remember { mutableStateOf<TimeoutIncident?>(null) }
    var noShowItem by remember { mutableStateOf<TimeoutIncident?>(null) }
    var resolutionNote by remember { mutableStateOf("") }
    var resolveError by remember { mutableStateOf<String?>(null) }

    val currentUser by api.currentUser.collectAsState()
    var behaviorTags by remember { mutableStateOf<List<BehaviorTag>>(emptyList()) }
    var kvClassIds by remember { mutableStateOf<Set<Int>>(emptySet()) }
    var editingItem by remember { mutableStateOf<TimeoutIncident?>(null) }
    var editTaskAssignment by remember { mutableStateOf("") }
    var editTagId by remember { mutableStateOf<String?>(null) }
    var editResolutionNote by remember { mutableStateOf("") }
    var isSavingEdit by remember { mutableStateOf(false) }
    var editError by remember { mutableStateOf<String?>(null) }

    fun canEditTimeout(item: TimeoutIncident): Boolean {
        val user = currentUser ?: return false
        if (isReadOnly || user.viewAs == true) return false
        if (user.isSchoolLeadership) return true
        if (user.teacherId != null && item.sentByTeacherId == user.teacherId) return true
        if (item.classId in kvClassIds) return true
        return false
    }

    LaunchedEffect(api) {
        runCatching { api.getBehaviorTags() }.onSuccess { behaviorTags = it }
        runCatching { api.getClasses() }.onSuccess { clsList ->
            kvClassIds = clsList.filter { it.isKv == true }.mapTo(HashSet()) { it.id }
        }
    }

    suspend fun triggerRefresh() {
        isRefreshing = true
        try {
            viewModel.loadData()
        } finally {
            isRefreshing = false
        }
    }

    var lastHandledRefresh by remember { mutableIntStateOf(refreshTrigger) }

    LaunchedEffect(viewModel) { viewModel.ensureInitialLoaded() }
    LaunchedEffect(refreshTrigger) {
        if (refreshTrigger != lastHandledRefresh) {
            lastHandledRefresh = refreshTrigger
            triggerRefresh()
        }
    }
    var searchInitialized by remember { mutableStateOf(false) }
    LaunchedEffect(uiState.historySearchQuery) {
        if (!searchInitialized) {
            searchInitialized = true
            return@LaunchedEffect
        }
        delay(250)
        viewModel.reloadHistory()
    }

    val inTransitItems = activeItems.filter { !it.isArrived }
    val inRoomItems = activeItems.filter { it.isArrived }
    val sortedActiveItems = inTransitItems + inRoomItems
    val items = if (showHistory) historyItems else sortedActiveItems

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
                text = "Aktiv (${activeItems.size})",
                selected = !showHistory,
                modifier = Modifier.weight(1f),
            ) { viewModel.setShowHistory(false) }
            SegmentButton(
                text = "Verlauf (${if (historyTotal > 0) historyTotal else historyItems.size})",
                selected = showHistory,
                modifier = Modifier.weight(1f),
            ) { viewModel.setShowHistory(true) }
        }

        if (!showHistory) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(SmileSurfaceCard)
                    .padding(start = 16.dp, end = 16.dp, bottom = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    "Unterwegs: ${inTransitItems.size}",
                    color = Orange,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier
                        .background(Orange.copy(alpha = 0.16f), CircleShape)
                        .padding(horizontal = 10.dp, vertical = 4.dp),
                )
                Text(
                    "Im Raum: ${inRoomItems.size}",
                    color = Green,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier
                        .background(Green.copy(alpha = 0.16f), CircleShape)
                        .padding(horizontal = 10.dp, vertical = 4.dp),
                )
            }
        } else {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(SmileSurfaceCard)
                    .padding(start = 16.dp, end = 16.dp, bottom = 12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedTextField(
                    value = uiState.historySearchQuery,
                    onValueChange = { viewModel.updateHistorySearchQuery(it) },
                    placeholder = { Text("Schüler*in suchen…", fontSize = 13.sp) },
                    leadingIcon = {
                        Icon(
                            Icons.Default.Search,
                            contentDescription = null,
                            modifier = Modifier.size(18.dp),
                        )
                    },
                    trailingIcon = {
                        if (uiState.historySearchQuery.isNotEmpty()) {
                            IconButton(onClick = { viewModel.updateHistorySearchQuery("") }) {
                                Icon(
                                    Icons.Default.Close,
                                    contentDescription = "Suche leeren",
                                    modifier = Modifier.size(16.dp),
                                )
                            }
                        }
                    },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    modifier = Modifier.fillMaxWidth(),
                )

                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    HistoryDatePreset.entries.forEach { preset ->
                        FilterChip(
                            selected = uiState.historyDatePreset == preset,
                            onClick = {
                                viewModel.selectHistoryDatePreset(preset)
                                scope.launch { viewModel.reloadHistory() }
                            },
                            label = { Text(preset.label, fontSize = 12.sp) },
                        )
                    }
                }

                if (uiState.historyDatePreset == HistoryDatePreset.CUSTOM) {
                    val displayFormatter = remember { DateTimeFormatter.ofPattern("dd.MM.yyyy") }
                    fun formatIsoForDisplay(iso: String): String =
                        runCatching { LocalDate.parse(iso).format(displayFormatter) }.getOrDefault(iso.ifBlank { "Datum" })

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        OutlinedButton(
                            onClick = {
                                val current = runCatching { LocalDate.parse(uiState.historyCustomFrom) }
                                    .getOrDefault(LocalDate.now().minusDays(30))
                                DatePickerDialog(
                                    context,
                                    { _, y, m, d ->
                                        val picked = LocalDate.of(y, m + 1, d).format(DateTimeFormatter.ISO_LOCAL_DATE)
                                        viewModel.updateCustomDateRange(picked, uiState.historyCustomTo)
                                        scope.launch { viewModel.reloadHistory() }
                                    },
                                    current.year,
                                    current.monthValue - 1,
                                    current.dayOfMonth,
                                ).show()
                            },
                            modifier = Modifier.weight(1f),
                        ) {
                            Icon(Icons.Default.CalendarMonth, contentDescription = null, modifier = Modifier.size(14.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("Von: ${formatIsoForDisplay(uiState.historyCustomFrom)}", fontSize = 12.sp)
                        }
                        OutlinedButton(
                            onClick = {
                                val current = runCatching { LocalDate.parse(uiState.historyCustomTo) }
                                    .getOrDefault(LocalDate.now())
                                DatePickerDialog(
                                    context,
                                    { _, y, m, d ->
                                        val picked = LocalDate.of(y, m + 1, d).format(DateTimeFormatter.ISO_LOCAL_DATE)
                                        viewModel.updateCustomDateRange(uiState.historyCustomFrom, picked)
                                        scope.launch { viewModel.reloadHistory() }
                                    },
                                    current.year,
                                    current.monthValue - 1,
                                    current.dayOfMonth,
                                ).show()
                            },
                            modifier = Modifier.weight(1f),
                        ) {
                            Icon(Icons.Default.CalendarMonth, contentDescription = null, modifier = Modifier.size(14.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("Bis: ${formatIsoForDisplay(uiState.historyCustomTo)}", fontSize = 12.sp)
                        }
                    }
                }

                uiState.historyDateError?.let { dateErr ->
                    Text(
                        text = dateErr,
                        color = Color(0xFFF87171),
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                    )
                }

                if (historyTotal > 0) {
                    Text(
                        text = "${historyItems.size} von $historyTotal Einträgen",
                        color = Color.White.copy(alpha = 0.7f),
                        fontSize = 12.sp,
                    )
                }
            }
        }

        displayedError?.let { error ->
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
                TextButton(onClick = { actionError = null; scope.launch { viewModel.loadData() } }) {
                    Text("Erneut", fontWeight = FontWeight.Bold, fontSize = 12.sp)
                }
            }
        }

        PullToRefreshBox(
            isRefreshing = isRefreshing,
            onRefresh = { scope.launch { triggerRefresh() } },
            modifier = Modifier.weight(1f).fillMaxWidth(),
        ) {
            if ((isLoading || (showHistory && isLoadingHistory)) && items.isEmpty()) {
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
                            canEdit = canEditTimeout(item),
                            onEdit = {
                                Haptics.run { view.impact() }
                                editTaskAssignment = item.taskAssignment
                                editTagId = item.tagId
                                editResolutionNote = item.resolutionNote ?: ""
                                editError = null
                                editingItem = item
                            },
                            onCheckIn = {
                                if (!isReadOnly) {
                                    Haptics.run { view.impact() }
                                    scope.launch {
                                        actionError = null
                                        try {
                                            api.checkInTimeout(
                                                item.id,
                                                pupilName = item.pupilName,
                                                className = item.className,
                                            )
                                            Haptics.run { view.notify(true) }
                                            viewModel.loadData()
                                        } catch (e: Exception) {
                                            Haptics.run { view.notify(false) }
                                            actionError = e.localizedMessage ?: "Ankunft fehlgeschlagen"
                                        }
                                    }
                                }
                            },
                            onNoShow = {
                                if (!isReadOnly) {
                                    Haptics.run { view.impact() }
                                    resolveError = null
                                    noShowItem = item
                                }
                            },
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
                    if (showHistory && historyHasMore) {
                        item(key = "load-more-history") {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(vertical = 8.dp),
                                contentAlignment = Alignment.Center,
                            ) {
                                OutlinedButton(
                                    onClick = { scope.launch { viewModel.loadMoreHistory() } },
                                    enabled = !isLoadingMoreHistory && uiState.historyDateError == null,
                                ) {
                                    if (isLoadingMoreHistory) {
                                        CircularProgressIndicator(
                                            modifier = Modifier.size(16.dp),
                                            strokeWidth = 2.dp,
                                        )
                                        Spacer(Modifier.width(8.dp))
                                        Text("Lade weitere…", fontSize = 13.sp)
                                    } else {
                                        val remaining = (historyTotal - historyItems.size).coerceAtLeast(1)
                                        val nextBatch = remaining.coerceAtMost(LernwerkstattViewModel.PAGE_SIZE)
                                        Text("Mehr laden ($nextBatch weitere)", fontSize = 13.sp)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // No-show confirmation dialog
    noShowItem?.let { item ->
        AlertDialog(
            onDismissRequest = { noShowItem = null },
            containerColor = SmileSurfaceCard,
            title = { Text("Nicht erschienen?", color = Color.White, fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        "${item.pupilName ?: "Schüler*in #${item.pupilId}"} als nicht erschienen markieren? Die sendende Lehrkraft wird benachrichtigt.",
                        color = Color.White.copy(alpha = 0.85f),
                        fontSize = 13.sp,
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
                                api.markTimeoutNoShow(
                                    item.id,
                                    pupilName = item.pupilName,
                                    className = item.className,
                                )
                                Haptics.run { view.notify(true) }
                                noShowItem = null
                                viewModel.loadData()
                            } catch (e: Exception) {
                                Haptics.run { view.notify(false) }
                                resolveError = e.localizedMessage
                            }
                        }
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFBE123C)),
                ) {
                    Text("Nicht erschienen", fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { noShowItem = null }) { Text("Abbrechen") }
            },
        )
    }

    // Edit dialog
    if (!isReadOnly) {
        editingItem?.let { item ->
            val isResolved = item.status == "resolved" || item.status == "no_show"
            val hasAssignmentOrTag = item.isCooldown || editTaskAssignment.trim().isNotEmpty() || editTagId != null
            AlertDialog(
                onDismissRequest = { if (!isSavingEdit) editingItem = null },
                containerColor = SmileSurfaceCard,
                title = {
                    Text(
                        if (item.isCooldown) "Cool-Down bearbeiten" else "Time-Out bearbeiten",
                        color = Color.White,
                        fontWeight = FontWeight.Bold,
                    )
                },
                text = {
                    Column(
                        modifier = Modifier.verticalScroll(rememberScrollState()),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Text(
                            "${item.pupilName ?: "Schüler*in #${item.pupilId}"} · Klasse ${item.className ?: "–"}",
                            color = Color.White.copy(alpha = 0.8f),
                            fontSize = 13.sp,
                        )
                        BehaviorTagGrid(
                            targetType = if (item.isCooldown) "cooldown" else "timeout",
                            tags = behaviorTags,
                            selectedTagId = editTagId,
                            accentColor = if (item.isCooldown) Cyan else Orange,
                            onSelectTag = { editTagId = it },
                        )
                        if (!item.isCooldown) {
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                TIMEOUT_ASSIGNMENT_PRESETS.forEach { preset ->
                                    Row(
                                        modifier = Modifier
                                            .clip(CircleShape)
                                            .background(Orange.copy(alpha = 0.16f))
                                            .border(1.dp, Orange.copy(alpha = 0.35f), CircleShape)
                                            .clickable {
                                                Haptics.run { view.impact() }
                                                editTaskAssignment = appendAssignmentPreset(editTaskAssignment, preset)
                                            }
                                            .padding(horizontal = 8.dp, vertical = 4.dp),
                                    ) {
                                        Text("+ $preset", color = Orange, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                                    }
                                }
                            }
                        }
                        OutlinedTextField(
                            value = editTaskAssignment,
                            onValueChange = { editTaskAssignment = it },
                            label = { Text(if (item.isCooldown) "Notiz (optional)" else "Arbeitsauftrag") },
                            placeholder = {
                                Text(
                                    if (item.isCooldown) "Kurze Notiz zum Cool-Down…"
                                    else "z. B. Buch S. 42 Nr. 1–4 fertigstellen",
                                )
                            },
                            modifier = Modifier.fillMaxWidth(),
                            minLines = 2,
                            maxLines = 4,
                        )
                        if (isResolved) {
                            OutlinedTextField(
                                value = editResolutionNote,
                                onValueChange = { editResolutionNote = it },
                                label = { Text("Rückmeldung aus der Lernwerkstatt") },
                                placeholder = { Text("Rückmeldung bearbeiten…") },
                                modifier = Modifier.fillMaxWidth(),
                                minLines = 2,
                                maxLines = 4,
                            )
                        }
                        editError?.let { Text(it, color = Color(0xFFF87171), fontSize = 12.sp) }
                    }
                },
                confirmButton = {
                    Button(
                        enabled = !isSavingEdit && hasAssignmentOrTag,
                        onClick = {
                            scope.launch {
                                isSavingEdit = true
                                editError = null
                                try {
                                    api.updateTimeout(
                                        id = item.id,
                                        taskAssignment = editTaskAssignment,
                                        tagId = editTagId,
                                        includeTagId = true,
                                        resolutionNote = if (isResolved) editResolutionNote else null,
                                        includeResolutionNote = isResolved,
                                    )
                                    Haptics.run { view.notify(true) }
                                    editingItem = null
                                    viewModel.loadData()
                                } catch (e: Exception) {
                                    Haptics.run { view.notify(false) }
                                    editError = e.localizedMessage ?: "Speichern fehlgeschlagen"
                                } finally {
                                    isSavingEdit = false
                                }
                            }
                        },
                    ) {
                        Text(if (isSavingEdit) "Speichert…" else "Speichern", fontWeight = FontWeight.Bold)
                    }
                },
                dismissButton = {
                    TextButton(enabled = !isSavingEdit, onClick = { editingItem = null }) {
                        Text("Abbrechen")
                    }
                },
            )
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
                                api.resolveTimeout(
                                    item.id,
                                    resolutionNote,
                                    pupilName = item.pupilName,
                                    className = item.className,
                                )
                                Haptics.run { view.notify(true) }
                                resolvingItem = null
                                viewModel.loadData()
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
private fun IncidentRow(
    item: TimeoutIncident,
    isReadOnly: Boolean,
    canEdit: Boolean = false,
    onEdit: () -> Unit = {},
    onCheckIn: () -> Unit,
    onNoShow: () -> Unit,
    onResolve: () -> Unit,
) {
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
            if (item.status == "active") {
                Spacer(Modifier.width(6.dp))
                val stateColor = if (item.isArrived) Green else Orange
                Text(
                    if (item.isArrived) "Im Raum" else "Unterwegs",
                    color = stateColor,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier
                        .background(stateColor.copy(alpha = 0.18f), CircleShape)
                        .padding(horizontal = 8.dp, vertical = 3.dp),
                )
            } else if (item.isNoShow) {
                Spacer(Modifier.width(6.dp))
                Text(
                    "Nicht erschienen",
                    color = Color(0xFFF87171),
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier
                        .background(Color(0xFFBE123C).copy(alpha = 0.22f), CircleShape)
                        .padding(horizontal = 8.dp, vertical = 3.dp),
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
            if (canEdit) {
                IconButton(
                    onClick = onEdit,
                    modifier = Modifier.size(28.dp),
                ) {
                    Icon(
                        Icons.Default.Edit,
                        contentDescription = if (item.isCooldown) "Cool-Down bearbeiten" else "Time-Out bearbeiten",
                        tint = Color.White.copy(alpha = 0.7f),
                        modifier = Modifier.size(16.dp),
                    )
                }
            }
        }

        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(item.pupilName ?: "Schüler*in #${item.pupilId}", color = Color.White, fontSize = 16.sp, fontWeight = FontWeight.Bold)
            item.tagLabel?.takeIf { it.isNotBlank() }?.let { tagLabel ->
                BehaviorTagChip(label = tagLabel, color = if (item.isCooldown) Cyan else Orange)
            }
        }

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

        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                if (item.isArrived && item.arrivedAt != null) {
                    "Angekommen: ${formatIso(item.arrivedAt)}"
                } else {
                    formatIso(item.sentAt)
                },
                color = Color.White.copy(alpha = 0.5f),
                fontSize = 10.sp,
            )
            Spacer(Modifier.weight(1f))
            if (item.status == "active") {
                if (!isReadOnly) {
                    if (!item.isArrived) {
                        Button(
                            onClick = onCheckIn,
                            colors = ButtonDefaults.buttonColors(containerColor = Orange, contentColor = Color(0xFF2A1700)),
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                        ) {
                            Icon(Icons.Default.CheckCircle, contentDescription = null, modifier = Modifier.size(14.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("Angekommen", fontSize = 11.sp, fontWeight = FontWeight.Bold)
                        }
                        Button(
                            onClick = onNoShow,
                            colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFBE123C)),
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                        ) {
                            Text("Nicht erschienen", fontSize = 11.sp, fontWeight = FontWeight.Bold)
                        }
                    } else {
                        Button(
                            onClick = onResolve,
                            colors = ButtonDefaults.buttonColors(containerColor = Green),
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                        ) {
                            Icon(Icons.Default.CheckCircle, contentDescription = null, modifier = Modifier.size(14.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("Zurück in die Klasse", fontSize = 11.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            } else if (!item.resolutionNote.isNullOrEmpty()) {
                Text(
                    "Rückmeldung: ${item.resolutionNote}",
                    color = if (item.isNoShow) Color(0xFFF87171) else Green,
                    fontSize = 10.sp,
                )
            }
        }
    }
}
