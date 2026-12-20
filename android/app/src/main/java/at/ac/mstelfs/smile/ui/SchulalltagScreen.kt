package at.ac.mstelfs.smile.ui

import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Circle
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.EventBusy
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.ThumbUp
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.automirrored.filled.Label
import androidx.compose.material.icons.filled.AcUnit
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberModalBottomSheetState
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
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import at.ac.mstelfs.smile.data.AbsenceEvaluator
import at.ac.mstelfs.smile.data.ActivePupilAbsence
import at.ac.mstelfs.smile.data.ApiClient
import at.ac.mstelfs.smile.data.AssessmentRank
import at.ac.mstelfs.smile.data.BehaviorTag
import at.ac.mstelfs.smile.data.BulkCardTarget
import at.ac.mstelfs.smile.data.ClassAbsencesStatus
import at.ac.mstelfs.smile.data.ClassCardItem
import at.ac.mstelfs.smile.data.PupilBehaviorProfile
import at.ac.mstelfs.smile.data.PupilWithData
import at.ac.mstelfs.smile.data.SchoolClass
import at.ac.mstelfs.smile.data.TimeoutEscalationItem
import at.ac.mstelfs.smile.data.TimeoutIncident
import at.ac.mstelfs.smile.data.TimetableResponse
import at.ac.mstelfs.smile.data.User
import at.ac.mstelfs.smile.data.YellowCardAlert
import at.ac.mstelfs.smile.ui.theme.SmileBackground
import at.ac.mstelfs.smile.ui.theme.SmileSurfaceCard
import at.ac.mstelfs.smile.ui.theme.SmileSurfaceRow
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter

// MARK: - Rank & card colors (mirror the iOS palette)

fun rankColor(rank: AssessmentRank): Color = when (rank) {
    AssessmentRank.Meister -> Color(0xFFF59E0B)   // Amber
    AssessmentRank.Geselle -> Color(0xFF3B82F6)   // Blue
    AssessmentRank.Lehrling -> Color(0xFFF43F5E)  // Rose
    AssessmentRank.Ausstehend -> Color(0xFF738094) // Slate
}

val Green = Color(0xFF22C55E)
val Yellow = Color(0xFFEAB308)
val Red = Color(0xFFEF4444)
val Orange = Color(0xFFFB923C)
val Cyan = Color(0xFF22D3EE)

fun cardColor(type: String): Color = when (type) {
    "green" -> Green
    "yellow" -> Yellow
    "red" -> Red
    else -> Cyan
}

fun timeoutStatusLabel(item: TimeoutIncident): String = when {
    item.isNoShow -> "Nicht erschienen"
    item.status == "active" -> "Aktiv"
    else -> "Erledigt"
}

fun timeoutStatusColor(item: TimeoutIncident): Color = when {
    item.isNoShow -> Red
    item.status == "active" -> Orange
    else -> Green
}

fun cardLabel(type: String): String = when (type) {
    "green" -> "Grüne Karte"
    "yellow" -> "Gelbe Karte"
    "red" -> "Rote Karte"
    else -> "Cool-Down"
}

// MARK: - Pending action model

private const val MAX_BULK_SELECTION = 60

enum class BulkCardKind(
    val apiType: String,
    val title: String,
    val subtitle: String,
    val accent: Color,
) {
    GreenCard(
        "green",
        "Grüne Karte (Sammelvergabe)",
        "Positive Anerkennung für alle ausgewählten Schüler*innen.",
        Green,
    ),
    YellowCard(
        "yellow",
        "Gelbe Karte (Sammelvergabe)",
        "Verwarnung für alle ausgewählten Schüler*innen.",
        Yellow,
    ),
}

private data class BulkUndoBatch(
    val cardIds: List<String>,
    val cardType: String,
    val count: Int,
)

data class PendingPupilAction(val pupil: PupilWithData, val kind: ActionKind) {
    enum class ActionKind(
        val targetType: String,
        val title: String,
        val subtitle: String,
        val accent: Color,
    ) {
        GreenCard("green", "Grüne Karte vergeben", "Positive Anerkennung für besonderes Engagement oder Verhalten.", Green),
        YellowCard("yellow", "Gelbe Karte vergeben", "Verwarnung im Unterricht (3 aktive Gelbe Karten = Rangabstufung).", Yellow),
        RedCard("red", "Rote Karte vergeben", "Disziplinarkarte mit direkter Rangabstufung.", Red),
        Timeout("timeout", "Time-Out (Lernwerkstatt)", "Schüler*in mit Arbeitsauftrag in die Lernwerkstatt schicken.", Orange),
        Cooldown("cooldown", "Cool-Down (Beruhigungsphase)", "Kurze Auszeit ohne Rangverlust oder Disziplinarfolge.", Cyan),
    }
}

// MARK: - Schulalltag screen

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun SchulalltagScreen(
    api: ApiClient,
    user: User,
    viewModel: SchulalltagViewModel,
    refreshTrigger: Int = 0,
) {
    val view = LocalView.current
    val scope = rememberCoroutineScope()
    val isReadOnly = user.viewAs == true
    val uiState by viewModel.uiState.collectAsState()

    val classes = uiState.classes
    val selectedClassId = uiState.selectedClassId
    val pupils = uiState.pupils
    val classCards = uiState.classCards
    val classTimeouts = uiState.classTimeouts
    val behaviorTags = uiState.behaviorTags
    val timetable = uiState.timetable
    val yellowAlerts = uiState.yellowAlerts
    val escalations = uiState.escalations
    val searchQuery = uiState.searchQuery
    val selectedRankFilter = uiState.selectedRankFilter
    val isLoading = uiState.isLoading
    var isRefreshing by remember { mutableStateOf(false) }
    var bulkErrorMessage by remember { mutableStateOf<String?>(null) }
    val errorMessage = bulkErrorMessage ?: uiState.errorMessage

    var pendingAction by remember { mutableStateOf<PendingPupilAction?>(null) }
    var historyPupil by remember { mutableStateOf<PupilWithData?>(null) }
    var showKvDigestSheet by remember { mutableStateOf(false) }
    val outboxSnapshot by api.outbox.snapshot.collectAsState()

    // Multi-select & bulk card state
    var isSelectionMode by remember { mutableStateOf(false) }
    var selectedPupilIds by remember { mutableStateOf<Set<Int>>(emptySet()) }
    var wholeClassSelectionActive by remember { mutableStateOf(false) }
    var hideAbsent by remember { mutableStateOf(false) }
    var absenceClockTick by remember { mutableIntStateOf(0) }
    var pendingBulkCardKind by remember { mutableStateOf<BulkCardKind?>(null) }
    var undoBatch by remember { mutableStateOf<BulkUndoBatch?>(null) }
    var undoDismissJob by remember { mutableStateOf<Job?>(null) }
    var isUndoingBulk by remember { mutableStateOf(false) }

    fun exitSelectionMode() {
        isSelectionMode = false
        selectedPupilIds = emptySet()
        wholeClassSelectionActive = false
    }

    fun togglePupilSelection(pupilId: Int) {
        if (pupilId in selectedPupilIds) {
            Haptics.run { view.impact() }
            selectedPupilIds = selectedPupilIds - pupilId
        } else if (selectedPupilIds.size < MAX_BULK_SELECTION) {
            Haptics.run { view.impact() }
            selectedPupilIds = selectedPupilIds + pupilId
        } else {
            Haptics.run { view.notify(false) }
        }
    }

    fun showUndoBanner(batch: BulkUndoBatch) {
        undoDismissJob?.cancel()
        undoBatch = batch
        undoDismissJob = scope.launch {
            delay(8_000)
            undoBatch = null
        }
    }

    val currentClass = classes.firstOrNull { it.id == selectedClassId }
    val displayedSubjectCode: String? =
        timetable?.currentLesson?.takeIf { it.classId == selectedClassId }?.subjectCode

    val activeAbsenceByPupilId = remember(uiState.absences, absenceClockTick) {
        AbsenceEvaluator.buildActiveAbsenceMap(uiState.absences, LocalDateTime.now())
    }

    val baseFilteredPupils = pupils.filter { p ->
        val matchesSearch = searchQuery.isEmpty() || p.fullName.contains(searchQuery, ignoreCase = true)
        val matchesRank = selectedRankFilter == null || p.effectiveRank(displayedSubjectCode) == selectedRankFilter
        matchesSearch && matchesRank
    }

    val absentPupilCount = baseFilteredPupils.count { it.id in activeAbsenceByPupilId }
    val filteredPupils = if (hideAbsent) {
        baseFilteredPupils.filterNot { it.id in activeAbsenceByPupilId }
    } else {
        baseFilteredPupils
    }

    val selectedAbsentCount = pupils.count { it.id in selectedPupilIds && it.id in activeAbsenceByPupilId }
    val skippedAbsentIds = AbsenceEvaluator.computeSkippedAbsentIds(
        baseFilteredPupilIds = baseFilteredPupils.map { it.id },
        activeAbsenceIds = activeAbsenceByPupilId.keys,
        selectedIds = selectedPupilIds,
        wholeClassSelectionActive = wholeClassSelectionActive,
    )

    suspend fun triggerRefresh() {
        isRefreshing = true
        try {
            if (selectedClassId == null) {
                viewModel.loadInitialData()
            } else {
                viewModel.refreshFromServer()
            }
        } finally {
            isRefreshing = false
        }
    }

    var lastHandledRefresh by remember { mutableIntStateOf(refreshTrigger) }

    LaunchedEffect(viewModel) {
        viewModel.ensureInitialLoaded()
    }
    LaunchedEffect(selectedClassId) {
        // Switching classes always clears active multi-select and hide-absent toggle
        // so teachers never issue cards to an unintended class or keep stale filters.
        exitSelectionMode()
        hideAbsent = false
    }
    LaunchedEffect(uiState.absences) {
        if (uiState.absences.isEmpty()) return@LaunchedEffect
        while (isActive) {
            delay(60_000)
            if (!isActive) break
            absenceClockTick++
        }
    }
    LaunchedEffect(refreshTrigger) {
        if (refreshTrigger != lastHandledRefresh) {
            lastHandledRefresh = refreshTrigger
            triggerRefresh()
        }
    }
    LaunchedEffect(outboxSnapshot.lastFlushedAt) {
        if (outboxSnapshot.lastFlushedAt > 0L && selectedClassId != null) {
            viewModel.loadClassDetails(selectedClassId)
        }
    }

    Box(modifier = Modifier.fillMaxSize().background(SmileBackground)) {
        Column(modifier = Modifier.fillMaxSize()) {
            // Header: lesson banner + class picker + rank filters + Auswahl toggle + search
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(SmileSurfaceCard)
                    .padding(horizontal = 14.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                timetable?.currentLesson?.let { lesson ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(Color(0xFF3B82F6).copy(alpha = 0.15f), RoundedCornerShape(12.dp))
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Icon(Icons.Default.Schedule, contentDescription = null, tint = Color(0xFF60A5FA))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                "${lesson.period}. Stunde · Klasse ${lesson.className} · ${lesson.subjectCode}",
                                color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold,
                            )
                            val pInfo = timetable?.periodInfo
                            Text(
                                "${pInfo?.start ?: ""}–${pInfo?.end ?: ""} Uhr${lesson.room?.let { " · Raum $it" } ?: ""}".trim(),
                                color = Color.White.copy(alpha = 0.6f), fontSize = 11.sp,
                            )
                        }
                        if (selectedClassId != lesson.classId) {
                            Button(
                                onClick = { scope.launch { viewModel.selectClass(lesson.classId) } },
                                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                            ) {
                                Text("Zur Stunde", fontSize = 11.sp, fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Row(
                        modifier = Modifier
                            .weight(1f)
                            .horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        var classMenuExpanded by remember { mutableStateOf(false) }
                        Box {
                            Row(
                                modifier = Modifier
                                    .background(Color(0xFF3B82F6).copy(alpha = 0.22f), CircleShape)
                                    .clickable { classMenuExpanded = true }
                                    .padding(horizontal = 12.dp, vertical = 7.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Icon(Icons.Default.Person, contentDescription = null, tint = Color.White, modifier = Modifier.size(16.dp))
                                Text("Klasse ${currentClass?.name ?: "–"}", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                                if (currentClass?.isKv == true) {
                                    Text(
                                        "KV",
                                        color = Color.White,
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 10.sp,
                                        modifier = Modifier
                                            .background(Color(0xFFA855F7).copy(alpha = 0.4f), CircleShape)
                                            .padding(horizontal = 6.dp, vertical = 2.dp),
                                    )
                                }
                                Icon(Icons.Default.ExpandMore, contentDescription = null, tint = Color.White, modifier = Modifier.size(14.dp))
                            }
                            DropdownMenu(expanded = classMenuExpanded, onDismissRequest = { classMenuExpanded = false }) {
                                classes.forEach { cls ->
                                    val clsAlertCount = yellowAlerts.count { it.classId == cls.id || it.className == cls.name }
                                    DropdownMenuItem(
                                        text = {
                                            Row(
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                            ) {
                                                Text("Klasse ${cls.name}")
                                                if (cls.isKv == true) {
                                                    Text(
                                                        "KV",
                                                        color = Color(0xFFD8B4FE),
                                                        fontWeight = FontWeight.Bold,
                                                        fontSize = 10.sp,
                                                        modifier = Modifier
                                                            .background(Color(0xFFA855F7).copy(alpha = 0.25f), CircleShape)
                                                            .padding(horizontal = 5.dp, vertical = 1.dp),
                                                    )
                                                }
                                                if (clsAlertCount > 0) {
                                                    Text(
                                                        "$clsAlertCount",
                                                        color = Color(0xFF2A1700),
                                                        fontWeight = FontWeight.Bold,
                                                        fontSize = 10.sp,
                                                        modifier = Modifier
                                                            .background(Color(0xFFF59E0B), CircleShape)
                                                            .padding(horizontal = 5.dp, vertical = 1.dp),
                                                    )
                                                }
                                                if (cls.id == selectedClassId) {
                                                    Icon(Icons.Default.Check, contentDescription = null, modifier = Modifier.size(14.dp))
                                                }
                                            }
                                        },
                                        onClick = {
                                            classMenuExpanded = false
                                            scope.launch { viewModel.selectClass(cls.id) }
                                        },
                                    )
                                }
                            }
                        }

                        if (currentClass?.isKv == true) {
                            val kvAlertsCount = yellowAlerts.count {
                                it.classId == currentClass.id || it.className == currentClass.name
                            }
                            val kvEscCount = escalations?.pendingEscalations.orEmpty().count {
                                it.classId == currentClass.id || it.className == currentClass.name
                            }
                            val kvBadge = kvAlertsCount + kvEscCount
                            Row(
                                modifier = Modifier
                                    .clip(CircleShape)
                                    .background(Color(0xFFF59E0B).copy(alpha = 0.16f))
                                    .border(1.dp, Color(0xFFF59E0B).copy(alpha = 0.45f), CircleShape)
                                    .clickable {
                                        Haptics.run { view.impact() }
                                        showKvDigestSheet = true
                                    }
                                    .padding(horizontal = 11.dp, vertical = 6.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(5.dp),
                            ) {
                                Icon(
                                    Icons.Default.Warning,
                                    contentDescription = null,
                                    tint = Color(0xFFF59E0B),
                                    modifier = Modifier.size(14.dp),
                                )
                                Text(
                                    "KV-Übersicht",
                                    color = Color.White,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 12.sp,
                                )
                                if (kvBadge > 0) {
                                    Text(
                                        "$kvBadge",
                                        color = Color(0xFF2A1700),
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 10.sp,
                                        modifier = Modifier
                                            .background(Color(0xFFF59E0B), CircleShape)
                                            .padding(horizontal = 5.dp, vertical = 1.dp),
                                    )
                                }
                            }
                        }

                        RankChip(title = "Alle", rank = null, selected = selectedRankFilter, onClick = {
                            Haptics.run { view.impact() }
                            viewModel.clearRankFilter()
                        })
                        RankChip("Meister", AssessmentRank.Meister, selectedRankFilter) {
                            Haptics.run { view.impact() }
                            viewModel.toggleRankFilter(AssessmentRank.Meister)
                        }
                        RankChip("Geselle", AssessmentRank.Geselle, selectedRankFilter) {
                            Haptics.run { view.impact() }
                            viewModel.toggleRankFilter(AssessmentRank.Geselle)
                        }
                        RankChip("Lehrling", AssessmentRank.Lehrling, selectedRankFilter) {
                            Haptics.run { view.impact() }
                            viewModel.toggleRankFilter(AssessmentRank.Lehrling)
                        }
                        if (absentPupilCount > 0) {
                            HideAbsentChip(
                                absentCount = absentPupilCount,
                                hideAbsent = hideAbsent,
                                onClick = {
                                    Haptics.run { view.impact() }
                                    hideAbsent = !hideAbsent
                                },
                            )
                        } else if (
                            uiState.absencesStatus == ClassAbsencesStatus.Disconnected ||
                            uiState.absencesStatus == ClassAbsencesStatus.Unavailable
                        ) {
                            AbsencesUnavailableChip()
                        }
                    }

                    if (!isReadOnly && pupils.isNotEmpty()) {
                        Box(
                            modifier = Modifier
                                .clip(CircleShape)
                                .background(
                                    if (isSelectionMode) Color(0xFF4D8EFF) else Color.White.copy(alpha = 0.12f),
                                )
                                .clickable {
                                    Haptics.run { view.impact() }
                                    if (isSelectionMode) {
                                        exitSelectionMode()
                                    } else {
                                        isSelectionMode = true
                                        selectedPupilIds = emptySet()
                                    }
                                }
                                .padding(horizontal = 12.dp, vertical = 7.dp),
                        ) {
                            Text(
                                if (isSelectionMode) "Fertig" else "Auswahl",
                                color = if (isSelectionMode) Color(0xFF001A42) else Color.White,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Bold,
                            )
                        }
                    }
                }

                OutlinedTextField(
                    value = searchQuery,
                    onValueChange = { viewModel.updateSearchQuery(it) },
                    placeholder = { Text("Schüler*in suchen…", fontSize = 13.sp) },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                )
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
                    TextButton(onClick = { scope.launch { bulkErrorMessage = null; viewModel.loadInitialData() } }) {
                        Text("Erneut", fontWeight = FontWeight.Bold, fontSize = 12.sp)
                    }
                }
            }

            PullToRefreshBox(
                isRefreshing = isRefreshing,
                onRefresh = { scope.launch { triggerRefresh() } },
                modifier = Modifier.weight(1f).fillMaxWidth(),
            ) {
                if (isLoading && pupils.isEmpty()) {
                    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            CircularProgressIndicator()
                            Text("Schülerliste wird geladen…", color = Color.White.copy(alpha = 0.7f), fontSize = 13.sp)
                        }
                    }
                } else if (filteredPupils.isEmpty()) {
                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(Icons.Default.Person, contentDescription = null, tint = Color.White.copy(alpha = 0.4f), modifier = Modifier.size(40.dp))
                        Text("Keine Schüler*innen gefunden", color = Color.White, fontWeight = FontWeight.Bold)
                        Text("Passen Sie die Suche oder den Rang-Filter an.", color = Color.White.copy(alpha = 0.6f), fontSize = 12.sp)
                    }
                }
            } else {
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(
                        start = 12.dp,
                        end = 12.dp,
                        top = 12.dp,
                        bottom = when {
                            isSelectionMode && (skippedAbsentIds.isNotEmpty() || selectedAbsentCount > 0) -> 184.dp
                            isSelectionMode -> 140.dp
                            undoBatch != null -> 88.dp
                            else -> 16.dp
                        },
                    ),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    item {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                "Klasse ${currentClass?.name ?: ""} · ${filteredPupils.size} Schüler*innen",
                                color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold,
                            )
                            Spacer(Modifier.weight(1f))
                            if (isSelectionMode) {
                                val selectableIds = AbsenceEvaluator.selectWholeClassPresentIds(
                                    filteredPupilIds = filteredPupils.map { it.id },
                                    activeAbsenceIds = activeAbsenceByPupilId.keys,
                                    maxBulkSelection = MAX_BULK_SELECTION,
                                )
                                val allSelected = selectableIds.isNotEmpty() && selectableIds.all { it in selectedPupilIds }
                                Text(
                                    if (allSelected) "Auswahl leeren" else "Alle auswählen",
                                    color = Color(0xFF60A5FA),
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Bold,
                                    modifier = Modifier.clickable {
                                        Haptics.run { view.impact() }
                                        if (allSelected) {
                                            selectedPupilIds = emptySet()
                                            wholeClassSelectionActive = false
                                        } else {
                                            selectedPupilIds = selectableIds.toSet()
                                            wholeClassSelectionActive = true
                                        }
                                    },
                                )
                            } else {
                                Text("Zähler links · Aktion rechts", color = Color.White.copy(alpha = 0.5f), fontSize = 10.sp)
                            }
                        }
                    }
                    items(filteredPupils, key = { it.id }) { pupil ->
                        PupilRow(
                            pupil = pupil,
                            subjectCode = displayedSubjectCode,
                            summary = uiState.pupilRowSummaries[pupil.id] ?: PupilRowSummary.EMPTY,
                            activeAbsence = activeAbsenceByPupilId[pupil.id],
                            isReadOnly = isReadOnly,
                            isSelectionMode = isSelectionMode,
                            isSelected = pupil.id in selectedPupilIds,
                            onToggleSelect = { togglePupilSelection(pupil.id) },
                            onOpenHistory = { historyPupil = pupil },
                            onAction = { kind -> if (!isReadOnly) pendingAction = PendingPupilAction(pupil, kind) },
                        )
                    }
                }
            }
            }
        }

        // Floating bulk action bar in Auswahl mode
        if (isSelectionMode) {
            BulkActionBar(
                selectedCount = selectedPupilIds.size,
                skippedAbsentCount = skippedAbsentIds.size,
                selectedAbsentCount = selectedAbsentCount,
                onIncludeAbsent = {
                    Haptics.run { view.impact() }
                    selectedPupilIds = AbsenceEvaluator.includeAbsentIds(
                        currentSelected = selectedPupilIds,
                        skippedAbsentIds = skippedAbsentIds,
                        maxBulkSelection = MAX_BULK_SELECTION,
                    )
                    if (hideAbsent) {
                        hideAbsent = false
                    }
                },
                onClearSelection = {
                    Haptics.run { view.impact() }
                    selectedPupilIds = emptySet()
                    wholeClassSelectionActive = false
                },
                onCancel = {
                    Haptics.run { view.impact() }
                    exitSelectionMode()
                },
                onIssueBulk = { kind ->
                    Haptics.run { view.impact() }
                    pendingBulkCardKind = kind
                },
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .padding(12.dp),
            )
        } else {
            undoBatch?.let { batch ->
                BulkUndoBanner(
                    batch = batch,
                    isUndoing = isUndoingBulk,
                    onUndo = {
                        if (isUndoingBulk) return@BulkUndoBanner
                        isUndoingBulk = true
                        undoDismissJob?.cancel()
                        scope.launch {
                            try {
                                api.revokeBulkCards(batch.cardIds)
                                Haptics.run { view.notify(true) }
                                undoBatch = null
                                selectedClassId?.let { viewModel.loadClassDetails(it) }
                            } catch (e: Exception) {
                                Haptics.run { view.notify(false) }
                                bulkErrorMessage = e.localizedMessage
                            } finally {
                                isUndoingBulk = false
                            }
                        }
                    },
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .padding(12.dp),
                )
            }
        }
    }

    // Action confirmation sheet
    if (!isReadOnly) {
        pendingAction?.let { action ->
            val classId = selectedClassId
            if (classId != null) {
                ModalBottomSheet(
                    onDismissRequest = { pendingAction = null },
                    sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
                    containerColor = SmileSurfaceCard,
                ) {
                    ActionConfirmContent(
                        api = api,
                        action = action,
                        classId = classId,
                        behaviorTags = behaviorTags,
                        onSuccess = {
                            pendingAction = null
                            scope.launch { selectedClassId?.let { viewModel.loadClassDetails(it) } }
                        },
                        onDismiss = { pendingAction = null },
                    )
                }
            }
        }
    }

    if (!isReadOnly) {
        pendingBulkCardKind?.let { bulkKind ->
            val classId = selectedClassId
            if (classId != null) {
                val targets = pupils.filter { it.id in selectedPupilIds }.take(MAX_BULK_SELECTION)
                ModalBottomSheet(
                    onDismissRequest = { pendingBulkCardKind = null },
                    sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
                    containerColor = SmileSurfaceCard,
                ) {
                    BulkCardConfirmContent(
                        api = api,
                        cardKind = bulkKind,
                        selectedPupils = targets,
                        classId = classId,
                        behaviorTags = behaviorTags,
                        onSuccess = { createdIds ->
                            pendingBulkCardKind = null
                            exitSelectionMode()
                            if (createdIds.isNotEmpty()) {
                                showUndoBanner(
                                    BulkUndoBatch(
                                        cardIds = createdIds,
                                        cardType = bulkKind.apiType,
                                        count = createdIds.size,
                                    )
                                )
                            }
                            scope.launch { selectedClassId?.let { viewModel.loadClassDetails(it) } }
                        },
                        onDismiss = { pendingBulkCardKind = null },
                    )
                }
            }
        }
    }

    // Pupil history sheet
    historyPupil?.let { pupil ->
        ModalBottomSheet(
            onDismissRequest = { historyPupil = null },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = SmileSurfaceCard,
        ) {
            PupilHistoryContent(
                api = api,
                pupil = pupil,
                cards = classCards.filter { it.pupilId == pupil.id && it.cardType != "cooldown" },
                timeouts = classTimeouts.filter { it.pupilId == pupil.id },
                isReadOnly = isReadOnly,
                allBehaviorTags = behaviorTags,
                onRevokeCard = { cardId ->
                    if (!isReadOnly) {
                        scope.launch {
                            try {
                                api.revokeCard(cardId, pupilName = pupil.fullName)
                                Haptics.run { view.notify(true) }
                                historyPupil = null
                                selectedClassId?.let { viewModel.loadClassDetails(it) }
                            } catch (_: Exception) { }
                        }
                    }
                },
                onCardUpdated = {
                    scope.launch { selectedClassId?.let { viewModel.loadClassDetails(it) } }
                },
                onDeleteTimeout = { timeoutId ->
                    if (!isReadOnly) {
                        scope.launch {
                            try {
                                api.deleteTimeout(timeoutId, pupilName = pupil.fullName)
                                Haptics.run { view.notify(true) }
                                selectedClassId?.let { viewModel.loadClassDetails(it) }
                            } catch (e: Exception) {
                                Haptics.run { view.notify(false) }
                                bulkErrorMessage = e.localizedMessage
                            }
                        }
                    }
                },
                onDismiss = { historyPupil = null },
            )
        }

        if (showKvDigestSheet && currentClass != null) {
            val allClassEscalations = (
                escalations?.pendingEscalations.orEmpty() +
                    escalations?.handledEscalations.orEmpty()
                ).filter { it.classId == currentClass.id || it.className == currentClass.name }

            ModalBottomSheet(
                onDismissRequest = { showKvDigestSheet = false },
                sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
                containerColor = SmileSurfaceCard,
            ) {
                KvDigestBottomSheetContent(
                    schoolClass = currentClass,
                    pupils = pupils,
                    cards = classCards,
                    yellowAlerts = yellowAlerts.filter {
                        it.classId == currentClass.id || it.className == currentClass.name
                    },
                    escalations = allClassEscalations,
                    onClose = { showKvDigestSheet = false },
                )
            }
        }
    }
}

@Composable
private fun RankChip(
    title: String,
    rank: AssessmentRank?,
    selected: AssessmentRank?,
    onClick: () -> Unit,
) {
    val isSelected = selected == rank
    Row(
        modifier = Modifier
            .background(
                if (isSelected) Color.White.copy(alpha = 0.18f) else Color.White.copy(alpha = 0.06f),
                CircleShape,
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 11.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        if (rank != null) {
            Box(modifier = Modifier.size(7.dp).background(rankColor(rank), CircleShape))
        }
        Text(title, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = if (isSelected) Color.White else Color.White.copy(alpha = 0.6f))
    }
}

@Composable
private fun HideAbsentChip(
    absentCount: Int,
    hideAbsent: Boolean,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier
            .clip(CircleShape)
            .background(
                if (hideAbsent) Color.White.copy(alpha = 0.18f) else Color.Transparent,
                CircleShape,
            )
            .border(
                width = 1.dp,
                color = if (hideAbsent) Color.White.copy(alpha = 0.35f) else Color.White.copy(alpha = 0.22f),
                shape = CircleShape,
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 11.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        Icon(
            Icons.Default.EventBusy,
            contentDescription = null,
            tint = if (hideAbsent) Color.White else Color.White.copy(alpha = 0.7f),
            modifier = Modifier.size(14.dp),
        )
        Text(
            "$absentCount abwesend · ${if (hideAbsent) "Anzeigen" else "Ausblenden"}",
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (hideAbsent) Color.White else Color.White.copy(alpha = 0.78f),
        )
    }
}

@Composable
private fun AbsencesUnavailableChip() {
    Row(
        modifier = Modifier
            .clip(CircleShape)
            .background(Color.White.copy(alpha = 0.05f), CircleShape)
            .border(1.dp, Color.White.copy(alpha = 0.12f), CircleShape)
            .padding(horizontal = 10.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        Icon(
            Icons.Default.EventBusy,
            contentDescription = null,
            tint = Color.White.copy(alpha = 0.5f),
            modifier = Modifier.size(13.dp),
        )
        Text(
            "Abwesenheiten nicht verfügbar",
            fontSize = 11.sp,
            fontWeight = FontWeight.Medium,
            color = Color.White.copy(alpha = 0.58f),
        )
    }
}

// MARK: - Pupil row

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PupilRow(
    pupil: PupilWithData,
    subjectCode: String?,
    summary: PupilRowSummary,
    activeAbsence: ActivePupilAbsence?,
    isReadOnly: Boolean,
    isSelectionMode: Boolean,
    isSelected: Boolean,
    onToggleSelect: () -> Unit,
    onOpenHistory: () -> Unit,
    onAction: (PendingPupilAction.ActionKind) -> Unit,
) {
    val view = LocalView.current
    val rank = pupil.effectiveRank(subjectCode)
    val activeIncident = summary.activeIncident
    val isAbsent = activeAbsence != null
    val shouldDim = isAbsent && !(isSelectionMode && isSelected)

    val rowBackground = if (isSelectionMode && isSelected) {
        Color(0xFF4D8EFF).copy(alpha = 0.14f)
    } else {
        SmileSurfaceRow
    }
    val rowBorder = if (isSelectionMode && isSelected) {
        BorderStroke(1.dp, Color(0xFF4D8EFF).copy(alpha = 0.7f))
    } else if (isSelectionMode) {
        BorderStroke(1.dp, Color.White.copy(alpha = 0.10f))
    } else {
        null
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .alpha(if (shouldDim) 0.6f else 1f)
            .clip(RoundedCornerShape(14.dp))
            .background(rowBackground, RoundedCornerShape(14.dp))
            .then(if (rowBorder != null) Modifier.border(rowBorder, RoundedCornerShape(14.dp)) else Modifier)
            .then(if (isSelectionMode) Modifier.clickable(onClick = onToggleSelect) else Modifier)
            .padding(10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (isSelectionMode) {
                Box(
                    modifier = Modifier
                        .size(22.dp)
                        .clip(CircleShape)
                        .background(if (isSelected) Color(0xFF4D8EFF) else Color.Transparent)
                        .border(
                            width = 1.5.dp,
                            color = if (isSelected) Color(0xFF4D8EFF) else Color.White.copy(alpha = 0.35f),
                            shape = CircleShape,
                        ),
                    contentAlignment = Alignment.Center,
                ) {
                    if (isSelected) {
                        Icon(
                            Icons.Default.Check,
                            contentDescription = "Ausgewählt",
                            tint = Color(0xFF001A42),
                            modifier = Modifier.size(14.dp),
                        )
                    }
                }
                Spacer(Modifier.width(10.dp))
            }
            // Name tile (tap opens history outside selection mode)
            Row(
                modifier = Modifier
                    .weight(1f)
                    .then(if (!isSelectionMode) Modifier.clickable(onClick = onOpenHistory) else Modifier),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Box(modifier = Modifier.width(5.dp).height(36.dp).clip(RoundedCornerShape(2.dp)).background(rankColor(rank)))
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(pupil.fullName, color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.Bold)
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Text(rank.value, color = rankColor(rank), fontSize = 10.sp, fontWeight = FontWeight.SemiBold)
                        activeAbsence?.let { absence ->
                            Row(
                                modifier = Modifier
                                    .background(Color.White.copy(alpha = 0.12f), CircleShape)
                                    .padding(horizontal = 7.dp, vertical = 2.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                Icon(
                                    Icons.Default.EventBusy,
                                    contentDescription = null,
                                    tint = Color.White.copy(alpha = 0.78f),
                                    modifier = Modifier.size(11.dp),
                                )
                                Text(
                                    absence.pillLabel,
                                    color = Color.White.copy(alpha = 0.82f),
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.SemiBold,
                                )
                            }
                        }
                        activeIncident?.let { active ->
                            Text(
                                if (active.isCooldown) "❄️ Im Cool-Down" else "⏱️ Im Time-Out",
                                color = if (active.isCooldown) Cyan else Orange,
                                fontSize = 10.sp,
                                fontWeight = FontWeight.Bold,
                                modifier = Modifier
                                    .background((if (active.isCooldown) Cyan else Orange).copy(alpha = 0.2f), CircleShape)
                                    .padding(horizontal = 6.dp, vertical = 1.dp),
                            )
                        }
                    }
                }
            }
            CountersBlock(
                summary.greenCount,
                summary.yellowCount,
                summary.redCount,
                summary.timeoutCount,
                summary.cooldownCount,
            )
        }
        if (!isSelectionMode) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End,
            ) {
                ActionButtonsBlock(
                    isReadOnly = isReadOnly,
                    timeoutDisabled = activeIncident != null,
                ) { kind ->
                    when (kind) {
                        PendingPupilAction.ActionKind.GreenCard -> { Haptics.run { view.impact() }; onAction(kind) }
                        PendingPupilAction.ActionKind.YellowCard -> { Haptics.run { view.impact() }; onAction(kind) }
                        PendingPupilAction.ActionKind.RedCard -> { Haptics.run { view.impact(heavy = true) }; onAction(kind) }
                        PendingPupilAction.ActionKind.Timeout -> { Haptics.run { view.impact() }; onAction(kind) }
                        PendingPupilAction.ActionKind.Cooldown -> { Haptics.run { view.impact() }; onAction(kind) }
                    }
                }
            }
        }
    }
}



@Composable
private fun BulkActionBar(
    selectedCount: Int,
    skippedAbsentCount: Int,
    selectedAbsentCount: Int,
    onIncludeAbsent: () -> Unit,
    onClearSelection: () -> Unit,
    onCancel: () -> Unit,
    onIssueBulk: (BulkCardKind) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(SmileSurfaceCard)
            .border(1.dp, Color.White.copy(alpha = 0.14f), RoundedCornerShape(16.dp))
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(
                if (selectedCount >= 50) "$selectedCount / $MAX_BULK_SELECTION ausgewählt" else "$selectedCount ausgewählt",
                color = Color.White,
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.weight(1f),
            )
            if (selectedCount > 0) {
                Text(
                    "Auswahl leeren",
                    color = Color.White.copy(alpha = 0.65f),
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.clickable(onClick = onClearSelection),
                )
            }
            Text(
                "Abbrechen",
                color = Color(0xFF60A5FA),
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.clickable(onClick = onCancel),
            )
        }
        if (skippedAbsentCount > 0) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    if (skippedAbsentCount == 1) {
                        "1 abwesend übersprungen"
                    } else {
                        "$skippedAbsentCount abwesende übersprungen"
                    },
                    color = Color.White.copy(alpha = 0.78f),
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier
                        .background(Color.White.copy(alpha = 0.10f), CircleShape)
                        .padding(horizontal = 10.dp, vertical = 4.dp),
                )
                Text(
                    "Abwesende einschließen",
                    color = Color(0xFF60A5FA),
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier
                        .clip(CircleShape)
                        .clickable(onClick = onIncludeAbsent)
                        .padding(horizontal = 6.dp, vertical = 4.dp),
                )
            }
        }
        if (selectedAbsentCount > 0) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color(0xFFF59E0B).copy(alpha = 0.16f), RoundedCornerShape(10.dp))
                    .border(1.dp, Color(0xFFF59E0B).copy(alpha = 0.45f), RoundedCornerShape(10.dp))
                    .padding(horizontal = 10.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Icon(
                    Icons.Default.Warning,
                    contentDescription = null,
                    tint = Color(0xFFFBBF24),
                    modifier = Modifier.size(14.dp),
                )
                Text(
                    if (selectedAbsentCount == 1) {
                        "1 abwesende*r Schüler*in eingeschlossen"
                    } else {
                        "$selectedAbsentCount abwesende Schüler*innen eingeschlossen"
                    },
                    color = Color(0xFFFBBF24),
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Button(
                onClick = { onIssueBulk(BulkCardKind.GreenCard) },
                enabled = selectedCount > 0,
                modifier = Modifier.weight(1f),
                shape = CircleShape,
                colors = ButtonDefaults.buttonColors(
                    containerColor = Color(0xFF00A572),
                    contentColor = Color(0xFF002113),
                ),
            ) {
                Icon(Icons.Default.ThumbUp, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(6.dp))
                Text("Grüne Karte", fontWeight = FontWeight.Bold, fontSize = 13.sp)
            }
            Button(
                onClick = { onIssueBulk(BulkCardKind.YellowCard) },
                enabled = selectedCount > 0,
                modifier = Modifier.weight(1f),
                shape = CircleShape,
                colors = ButtonDefaults.buttonColors(
                    containerColor = Color(0xFFCA8100),
                    contentColor = Color(0xFF2A1700),
                ),
            ) {
                Icon(Icons.Default.Warning, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(6.dp))
                Text("Gelbe Karte", fontWeight = FontWeight.Bold, fontSize = 13.sp)
            }
        }
    }
}

@Composable
private fun BulkUndoBanner(
    batch: BulkUndoBatch,
    isUndoing: Boolean,
    onUndo: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(SmileSurfaceCard)
            .border(1.dp, Color.White.copy(alpha = 0.14f), RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            modifier = Modifier
                .size(10.dp)
                .background(if (batch.cardType == "green") Green else Yellow, CircleShape),
        )
        Text(
            "${batch.count} ${if (batch.cardType == "green") "Grüne" else "Gelbe"} ${if (batch.count == 1) "Karte" else "Karten"} vergeben",
            color = Color.White,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.weight(1f),
        )
        Box(
            modifier = Modifier
                .clip(CircleShape)
                .background(Color(0xFF3B82F6).copy(alpha = 0.25f))
                .clickable(enabled = !isUndoing, onClick = onUndo)
                .padding(horizontal = 12.dp, vertical = 6.dp),
        ) {
            Text(
                if (isUndoing) "…" else "Rückgängig",
                color = Color(0xFF60A5FA),
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
            )
        }
    }
}

@Composable
private fun CountersBlock(green: Int, yellow: Int, red: Int, timeout: Int, cooldown: Int) {
    Row(
        modifier = Modifier
            .background(Color.Black.copy(alpha = 0.35f), RoundedCornerShape(10.dp))
            .padding(4.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        CounterPill(green, Green, null)
        CounterPill(yellow, Yellow, null)
        CounterPill(red, Red, null)
        CounterPill(timeout, Orange, Icons.Default.Schedule)
        CounterPill(cooldown, Cyan, Icons.Default.AcUnit)
    }
}

@Composable
private fun CounterPill(count: Int, color: Color, icon: androidx.compose.ui.graphics.vector.ImageVector?) {
    Row(
        modifier = Modifier
            .background(if (count > 0) color.copy(alpha = 0.16f) else Color.White.copy(alpha = 0.03f), RoundedCornerShape(7.dp))
            .padding(horizontal = 4.dp, vertical = 3.dp),
        horizontalArrangement = Arrangement.spacedBy(3.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) {
            Icon(icon, contentDescription = null, modifier = Modifier.size(9.dp), tint = if (count > 0) color else Color.White.copy(alpha = 0.5f))
        } else {
            Box(modifier = Modifier.size(6.dp).background(if (count > 0) color else Color.Gray.copy(alpha = 0.35f), CircleShape))
        }
        Text(count.toString(), fontSize = 10.sp, fontWeight = FontWeight.Bold, color = if (count > 0) color else Color.White.copy(alpha = 0.6f))
    }
}

@Composable
private fun ActionButtonsBlock(
    isReadOnly: Boolean,
    timeoutDisabled: Boolean,
    onAction: (PendingPupilAction.ActionKind) -> Unit,
) {
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        ActionButton("Grün", Green, Icons.Default.ThumbUp, enabled = !isReadOnly) { onAction(PendingPupilAction.ActionKind.GreenCard) }
        ActionButton("Gelb", Yellow, Icons.Default.Warning, enabled = !isReadOnly) { onAction(PendingPupilAction.ActionKind.YellowCard) }
        ActionButton("Rot", Red, Icons.Default.Circle, enabled = !isReadOnly) { onAction(PendingPupilAction.ActionKind.RedCard) }
        ActionButton("Time-Out", Orange, Icons.Default.Schedule, enabled = !isReadOnly && !timeoutDisabled) { onAction(PendingPupilAction.ActionKind.Timeout) }
        ActionButton("Cool-Down", Cyan, Icons.Default.AcUnit, enabled = !isReadOnly && !timeoutDisabled) { onAction(PendingPupilAction.ActionKind.Cooldown) }
    }
}

@Composable
private fun ActionButton(
    title: String,
    color: Color,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    Column(
        modifier = Modifier
            .width(52.dp)
            .background(if (enabled) color.copy(alpha = 0.18f) else color.copy(alpha = 0.06f), RoundedCornerShape(10.dp))
            .clickable(enabled = enabled, onClick = onClick)
            .padding(vertical = 5.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Icon(icon, contentDescription = null, modifier = Modifier.size(13.dp), tint = if (enabled) color else Color.Gray)
        Text(title, fontSize = 8.sp, fontWeight = FontWeight.Bold, color = if (enabled) color else Color.Gray, maxLines = 1)
    }
}

// MARK: - School-Wide Behavior Tag Grid & History Chip

@Composable
private fun BehaviorTagGrid(
    targetType: String,
    tags: List<BehaviorTag>,
    selectedTagId: String?,
    accentColor: Color,
    onSelectTag: (String?) -> Unit,
) {
    val view = LocalView.current
    val filtered = remember(targetType, tags) {
        tags
            .filter { it.targetType == targetType && it.isActive }
            .sortedWith(compareBy<BehaviorTag> { it.sortOrder }.thenBy { it.label.lowercase() })
    }
    if (filtered.isEmpty()) return

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            "SCHULWEITE VERHALTENSTAGS",
            color = Color.White.copy(alpha = 0.65f),
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold,
        )
        filtered.chunked(2).forEach { rowTags ->
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                rowTags.forEach { tag ->
                    val isSelected = selectedTagId == tag.id
                    Row(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(10.dp))
                            .background(
                                if (isSelected) accentColor.copy(alpha = 0.20f) else Color.White.copy(alpha = 0.06f),
                            )
                            .border(
                                width = if (isSelected) 1.5.dp else 1.dp,
                                color = if (isSelected) accentColor else Color.White.copy(alpha = 0.14f),
                                shape = RoundedCornerShape(10.dp),
                            )
                            .clickable {
                                Haptics.run { view.impact() }
                                onSelectTag(if (isSelected) null else tag.id)
                            }
                            .padding(horizontal = 10.dp, vertical = 9.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Text(
                            tag.label,
                            color = Color.White,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 2,
                            modifier = Modifier.weight(1f),
                        )
                        if (isSelected) {
                            Icon(
                                Icons.Default.Check,
                                contentDescription = null,
                                tint = accentColor,
                                modifier = Modifier.size(14.dp),
                            )
                        }
                    }
                }
                if (rowTags.size == 1) {
                    Spacer(Modifier.weight(1f))
                }
            }
        }
    }
}

@Composable
private fun BehaviorTagChip(label: String, color: Color) {
    Row(
        modifier = Modifier
            .background(color.copy(alpha = 0.18f), CircleShape)
            .border(1.dp, color.copy(alpha = 0.4f), CircleShape)
            .padding(horizontal = 8.dp, vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Icon(
            Icons.AutoMirrored.Filled.Label,
            contentDescription = null,
            tint = color,
            modifier = Modifier.size(10.dp),
        )
        Text(label, color = color, fontSize = 10.sp, fontWeight = FontWeight.Bold)
    }
}

// MARK: - Action confirmation sheet

private data class AndroidLessonStatus(
    val inActiveLesson: Boolean,
    val suggestedDate: LocalDate,
    val suggestedPeriod: Int,
)

private val ANDROID_PERIOD_WINDOWS = listOf(
    Triple(1, 7 * 60 + 45, 8 * 60 + 35),
    Triple(2, 8 * 60 + 40, 9 * 60 + 30),
    Triple(3, 9 * 60 + 35, 10 * 60 + 25),
    Triple(4, 10 * 60 + 40, 11 * 60 + 30),
    Triple(5, 11 * 60 + 35, 12 * 60 + 25),
    Triple(6, 12 * 60 + 30, 13 * 60 + 20),
    Triple(7, 13 * 60 + 25, 14 * 60 + 15),
    Triple(8, 14 * 60 + 20, 15 * 60 + 10),
    Triple(9, 15 * 60 + 15, 16 * 60 + 5),
    Triple(10, 16 * 60 + 10, 17 * 60 + 0),
)

private fun currentLessonStatus(now: java.time.LocalDateTime = java.time.LocalDateTime.now()): AndroidLessonStatus {
    val dow = now.dayOfWeek.value // 1=Mon..7=Sun
    val isWeekday = dow in 1..5
    val mins = now.hour * 60 + now.minute
    val today = now.toLocalDate()
    if (isWeekday) {
        val active = ANDROID_PERIOD_WINDOWS.firstOrNull { mins in it.second..it.third }
        if (active != null) return AndroidLessonStatus(true, today, active.first)
        val completed = ANDROID_PERIOD_WINDOWS.lastOrNull { mins > it.third }
        if (completed != null) return AndroidLessonStatus(false, today, completed.first)
    }
    val delta = when (dow) {
        7 -> 2L
        6 -> 1L
        1 -> 3L
        else -> 1L
    }
    return AndroidLessonStatus(false, today.minusDays(delta), 6)
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun ActionConfirmContent(
    api: ApiClient,
    action: PendingPupilAction,
    classId: Int,
    behaviorTags: List<BehaviorTag>,
    onSuccess: () -> Unit,
    onDismiss: () -> Unit,
) {
    val view = LocalView.current
    val context = androidx.compose.ui.platform.LocalContext.current
    val scope = rememberCoroutineScope()

    val isTimeout = action.kind == PendingPupilAction.ActionKind.Timeout
    val isCard = action.kind == PendingPupilAction.ActionKind.GreenCard ||
        action.kind == PendingPupilAction.ActionKind.YellowCard ||
        action.kind == PendingPupilAction.ActionKind.RedCard
    val lessonStatus = remember { currentLessonStatus() }

    var selectedTagId by remember { mutableStateOf<String?>(null) }
    var note by remember { mutableStateOf("") }
    var isRetroactive by remember { mutableStateOf(isCard && !lessonStatus.inActiveLesson) }
    var retroactiveDate by remember { mutableStateOf(lessonStatus.suggestedDate) }
    var retroactivePeriod by remember { mutableStateOf(lessonStatus.suggestedPeriod) }
    var periodMenuExpanded by remember { mutableStateOf(false) }
    var isSubmitting by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf<String?>(null) }

    val requiresTagOrNote = isTimeout || isCard
    val hasReason = if (isCard) note.trim().isNotEmpty() else selectedTagId != null || note.trim().isNotEmpty()
    val canSave = !isSubmitting && (!requiresTagOrNote || hasReason)

    val noteLabel = when {
        isTimeout && selectedTagId == null -> "Arbeitsauftrag / Notiz (Pflichtfeld ohne Tag)"
        isTimeout -> "Arbeitsauftrag / Notiz (optional)"
        isCard -> "Begründung / Freitext-Notiz (Pflichtfeld)"
        else -> "Notiz / Begründung (optional)"
    }

    fun submit() {
        isSubmitting = true
        errorMessage = null
        scope.launch {
            try {
                val dateKey = if (isRetroactive) {
                    retroactiveDate.atStartOfDay(ZoneId.systemDefault()).toInstant().let { formatDateKey(it) }
                } else null
                val periodVal = if (isRetroactive) retroactivePeriod else null
                when (action.kind) {
                    PendingPupilAction.ActionKind.GreenCard ->
                        api.issueCard(action.pupil.id, classId, "green", note, tagId = selectedTagId, retroactiveDate = dateKey, retroactivePeriod = periodVal, pupilName = action.pupil.fullName)
                    PendingPupilAction.ActionKind.YellowCard ->
                        api.issueCard(action.pupil.id, classId, "yellow", note, tagId = selectedTagId, retroactiveDate = dateKey, retroactivePeriod = periodVal, pupilName = action.pupil.fullName)
                    PendingPupilAction.ActionKind.RedCard ->
                        api.issueCard(action.pupil.id, classId, "red", note, tagId = selectedTagId, retroactiveDate = dateKey, retroactivePeriod = periodVal, pupilName = action.pupil.fullName)
                    PendingPupilAction.ActionKind.Timeout -> {
                        api.sendToTimeout(
                            action.pupil.id, classId, note.trim(),
                            retroactiveDate = dateKey, retroactivePeriod = periodVal,
                            tagId = selectedTagId,
                            pupilName = action.pupil.fullName,
                        )
                    }
                    PendingPupilAction.ActionKind.Cooldown ->
                        api.sendToCooldown(action.pupil.id, classId, note, tagId = selectedTagId, pupilName = action.pupil.fullName)
                }
                Haptics.run { view.notify(true) }
                onSuccess()
            } catch (e: Exception) {
                Haptics.run { view.notify(false) }
                errorMessage = e.localizedMessage
                isSubmitting = false
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Text(action.kind.title, fontSize = 18.sp, fontWeight = FontWeight.Bold, color = Color.White)

        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier = Modifier
                    .size(44.dp)
                    .background(action.kind.accent.copy(alpha = 0.2f), CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                Icon(Icons.Default.Person, contentDescription = null, tint = action.kind.accent)
            }
            Column {
                Text(action.pupil.fullName, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                Text(action.kind.subtitle, color = Color.White.copy(alpha = 0.6f), fontSize = 12.sp)
            }
        }

        errorMessage?.let { Text(it, color = Color(0xFFF87171), fontSize = 12.sp) }

        BehaviorTagGrid(
            targetType = action.kind.targetType,
            tags = behaviorTags,
            selectedTagId = selectedTagId,
            accentColor = action.kind.accent,
            onSelectTag = { selectedTagId = it },
        )

        OutlinedTextField(
            value = note,
            onValueChange = { note = it },
            label = { Text(noteLabel) },
            placeholder = { Text(if (isTimeout) "z. B. Buch S. 42 Nr. 1–4 fertigstellen" else "Kurze Notiz zum Vorfall…") },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
            modifier = Modifier.fillMaxWidth(),
            minLines = 3,
            maxLines = 5,
        )

        if (isTimeout || isCard) {
            Text("Stundenzuordnung / Zeitpunkt", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
            Row(verticalAlignment = Alignment.CenterVertically) {
                androidx.compose.material3.Switch(
                    checked = isRetroactive,
                    onCheckedChange = { isRetroactive = it },
                )
                Text(
                    if (isTimeout) "Nachtrag für vergangene Stunde" else "Stunde / Nachtrag zuordnen",
                    color = Color.White.copy(alpha = 0.8f),
                    fontSize = 13.sp,
                )
            }
            if (isCard && !lessonStatus.inActiveLesson && isRetroactive) {
                Text(
                    "Außerhalb einer laufenden Unterrichtsstunde — bitte passende Stunde wählen:",
                    color = Color(0xFFF59E0B),
                    fontSize = 11.sp,
                )
            }
            if (isRetroactive) {
                OutlinedButton(onClick = {
                    val cal = java.util.Calendar.getInstance().apply {
                        set(retroactiveDate.year, retroactiveDate.monthValue - 1, retroactiveDate.dayOfMonth)
                    }
                    android.app.DatePickerDialog(
                        context,
                        { _, y, m, d -> retroactiveDate = LocalDate.of(y, m + 1, d) },
                        retroactiveDate.year, retroactiveDate.monthValue - 1, retroactiveDate.dayOfMonth,
                    ).apply {
                        datePicker.maxDate = System.currentTimeMillis()
                        datePicker.minDate = System.currentTimeMillis() - 6L * 24 * 60 * 60 * 1000
                    }.show()
                }) {
                    Text("Datum: ${retroactiveDate.format(java.time.format.DateTimeFormatter.ofPattern("dd.MM.yyyy"))}", fontSize = 13.sp)
                }
                Spacer(Modifier.height(6.dp))
                Box {
                    OutlinedButton(onClick = { periodMenuExpanded = true }) {
                        Text("${retroactivePeriod}. Stunde", fontSize = 13.sp)
                        Icon(Icons.Default.ExpandMore, contentDescription = null)
                    }
                    DropdownMenu(expanded = periodMenuExpanded, onDismissRequest = { periodMenuExpanded = false }) {
                        (1..10).forEach { p ->
                            DropdownMenuItem(
                                text = { Text("$p. Stunde") },
                                onClick = { retroactivePeriod = p; periodMenuExpanded = false },
                            )
                        }
                    }
                }
            }
        }

        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            OutlinedButton(onClick = onDismiss, modifier = Modifier.weight(1f)) { Text("Abbrechen") }
            Button(
                onClick = { submit() },
                enabled = canSave,
                modifier = Modifier.weight(1f),
                colors = ButtonDefaults.buttonColors(containerColor = action.kind.accent),
            ) {
                if (isSubmitting) {
                    CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp, color = Color.White)
                } else {
                    Text("Speichern", fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}

// MARK: - Bulk card confirmation sheet

@Composable
private fun BulkCardConfirmContent(
    api: ApiClient,
    cardKind: BulkCardKind,
    selectedPupils: List<PupilWithData>,
    classId: Int,
    behaviorTags: List<BehaviorTag>,
    onSuccess: (List<String>) -> Unit,
    onDismiss: () -> Unit,
) {
    val view = LocalView.current
    val context = androidx.compose.ui.platform.LocalContext.current
    val scope = rememberCoroutineScope()
    val lessonStatus = remember { currentLessonStatus() }

    var selectedTagId by remember { mutableStateOf<String?>(null) }
    var note by remember { mutableStateOf("") }
    var isRetroactive by remember { mutableStateOf(!lessonStatus.inActiveLesson) }
    var retroactiveDate by remember { mutableStateOf(lessonStatus.suggestedDate) }
    var retroactivePeriod by remember { mutableStateOf(lessonStatus.suggestedPeriod) }
    var periodMenuExpanded by remember { mutableStateOf(false) }
    var isSubmitting by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf<String?>(null) }

    fun submit() {
        isSubmitting = true
        errorMessage = null
        scope.launch {
            try {
                val dateKey = if (isRetroactive) {
                    retroactiveDate.atStartOfDay(ZoneId.systemDefault()).toInstant().let { formatDateKey(it) }
                } else null
                val periodVal = if (isRetroactive) retroactivePeriod else null
                val targets = selectedPupils.map { BulkCardTarget(pupilId = it.id, classId = classId) }
                val response = api.issueBulkCards(
                    items = targets,
                    cardType = cardKind.apiType,
                    note = note,
                    tagId = selectedTagId,
                    retroactiveDate = dateKey,
                    retroactivePeriod = periodVal,
                )
                Haptics.run { view.notify(true) }
                onSuccess(response.cards.map { it.id })
            } catch (e: Exception) {
                Haptics.run { view.notify(false) }
                errorMessage = e.localizedMessage
                isSubmitting = false
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Text(cardKind.title, fontSize = 18.sp, fontWeight = FontWeight.Bold, color = Color.White)

        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier = Modifier
                    .size(44.dp)
                    .background(cardKind.accent.copy(alpha = 0.2f), CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    if (cardKind == BulkCardKind.GreenCard) Icons.Default.ThumbUp else Icons.Default.Warning,
                    contentDescription = null,
                    tint = cardKind.accent,
                )
            }
            Column {
                Text("${selectedPupils.size} Schüler*innen ausgewählt", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                Text(cardKind.subtitle, color = Color.White.copy(alpha = 0.6f), fontSize = 12.sp)
            }
        }

        Text(
            selectedPupils.joinToString(", ") { it.fullName },
            color = Color.White.copy(alpha = 0.65f),
            fontSize = 12.sp,
            maxLines = 3,
        )

        errorMessage?.let { Text(it, color = Color(0xFFF87171), fontSize = 12.sp) }

        BehaviorTagGrid(
            targetType = cardKind.apiType,
            tags = behaviorTags,
            selectedTagId = selectedTagId,
            accentColor = cardKind.accent,
            onSelectTag = { selectedTagId = it },
        )

        OutlinedTextField(
            value = note,
            onValueChange = { note = it },
            label = { Text("Begründung / Freitext-Notiz (Pflichtfeld)") },
            placeholder = { Text("Gemeinsame Notiz für alle ausgewählten Schüler*innen…") },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
            modifier = Modifier.fillMaxWidth(),
            minLines = 3,
            maxLines = 5,
        )

        Row(verticalAlignment = Alignment.CenterVertically) {
            androidx.compose.material3.Switch(
                checked = isRetroactive,
                onCheckedChange = { isRetroactive = it },
            )
            Text("Stunde / Nachtrag zuordnen", color = Color.White.copy(alpha = 0.8f), fontSize = 13.sp)
        }
        if (isRetroactive) {
            if (!lessonStatus.inActiveLesson) {
                Text(
                    "Außerhalb einer laufenden Unterrichtsstunde — bitte passende Stunde wählen:",
                    color = Color(0xFFF59E0B),
                    fontSize = 11.sp,
                )
            }
            OutlinedButton(onClick = {
                android.app.DatePickerDialog(
                    context,
                    { _, y, m, d -> retroactiveDate = LocalDate.of(y, m + 1, d) },
                    retroactiveDate.year, retroactiveDate.monthValue - 1, retroactiveDate.dayOfMonth,
                ).apply {
                    datePicker.maxDate = System.currentTimeMillis()
                    datePicker.minDate = System.currentTimeMillis() - 6L * 24 * 60 * 60 * 1000
                }.show()
            }) {
                Text("Datum: ${retroactiveDate.format(java.time.format.DateTimeFormatter.ofPattern("dd.MM.yyyy"))}", fontSize = 13.sp)
            }
            Box {
                OutlinedButton(onClick = { periodMenuExpanded = true }) {
                    Text("${retroactivePeriod}. Stunde", fontSize = 13.sp)
                    Icon(Icons.Default.ExpandMore, contentDescription = null)
                }
                DropdownMenu(expanded = periodMenuExpanded, onDismissRequest = { periodMenuExpanded = false }) {
                    (1..10).forEach { p ->
                        DropdownMenuItem(
                            text = { Text("$p. Stunde") },
                            onClick = { retroactivePeriod = p; periodMenuExpanded = false },
                        )
                    }
                }
            }
        }

        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            OutlinedButton(onClick = onDismiss, modifier = Modifier.weight(1f)) { Text("Abbrechen") }
            Button(
                onClick = { submit() },
                enabled = !isSubmitting && selectedPupils.isNotEmpty() && note.trim().isNotEmpty(),
                modifier = Modifier.weight(1f),
                colors = ButtonDefaults.buttonColors(containerColor = cardKind.accent),
            ) {
                if (isSubmitting) {
                    CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp, color = Color.White)
                } else {
                    Text("Speichern", fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}

// MARK: - Pupil history sheet

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PupilHistoryContent(
    api: ApiClient,
    pupil: PupilWithData,
    cards: List<ClassCardItem>,
    timeouts: List<TimeoutIncident>,
    isReadOnly: Boolean,
    allBehaviorTags: List<BehaviorTag>,
    onRevokeCard: (String) -> Unit,
    onCardUpdated: () -> Unit,
    onDeleteTimeout: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val view = LocalView.current
    val scope = rememberCoroutineScope()
    var behaviorProfile by remember { mutableStateOf<PupilBehaviorProfile?>(null) }
    var cardToRevoke by remember { mutableStateOf<ClassCardItem?>(null) }
    var editingCardId by remember { mutableStateOf<String?>(null) }
    var editNote by remember { mutableStateOf("") }
    var editTagId by remember { mutableStateOf<String?>(null) }
    var isSavingNote by remember { mutableStateOf(false) }
    var noteError by remember { mutableStateOf<String?>(null) }
    var timeoutToDelete by remember { mutableStateOf<TimeoutIncident?>(null) }
    LaunchedEffect(pupil.id) {
        behaviorProfile = try { api.getPupilBehaviorProfile(pupil.id) } catch (_: Exception) { null }
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(20.dp)
            .verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text(pupil.fullName, fontSize = 18.sp, fontWeight = FontWeight.Bold, color = Color.White)
            TextButton(onClick = onDismiss) { Text("Fertig", fontWeight = FontWeight.Bold) }
        }

        behaviorProfile?.let { profile ->
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(SmileSurfaceRow, RoundedCornerShape(14.dp))
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text("Verhaltensstufe & Maßnahmen", fontWeight = FontWeight.Bold, color = Color.White, fontSize = 14.sp)
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(
                        "Stufe ${profile.calculation.currentStage}: ${profile.calculation.stageInfo.title}",
                        color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.Bold,
                    )
                    Text(
                        profile.pupil.currentRank,
                        color = Color(0xFF60A5FA), fontSize = 11.sp, fontWeight = FontWeight.Bold,
                        modifier = Modifier.background(Color(0xFF3B82F6).copy(alpha = 0.2f), CircleShape).padding(horizontal = 8.dp, vertical = 3.dp),
                    )
                }
                Text("Verhaltensnote: ${profile.calculation.behaviorGrade}", color = Color.White.copy(alpha = 0.6f), fontSize = 12.sp)
                val actions = profile.actions.orEmpty()
                if (actions.isEmpty()) {
                    Text("Noch keine pädagogischen Maßnahmen dokumentiert.", color = Color.White.copy(alpha = 0.6f), fontSize = 12.sp)
                } else {
                    actions.forEach { a ->
                        Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text("Stufe ${a.stageLevel}: ${a.stageTitle}", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                                Text(a.teacherShort ?: "", color = Color.White.copy(alpha = 0.5f), fontSize = 10.sp)
                            }
                            if (!a.notes.isNullOrEmpty()) {
                                Text(a.notes, color = Color.White.copy(alpha = 0.6f), fontSize = 12.sp)
                            }
                            (a.actionDate ?: a.createdAt)?.let {
                                Text(formatIso(it), color = Color.White.copy(alpha = 0.4f), fontSize = 10.sp)
                            }
                        }
                    }
                }
            }
        }

        // Cards
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Karten (${cards.size})", fontWeight = FontWeight.Bold, color = Color.White, fontSize = 14.sp)
            if (cards.isEmpty()) {
                Text("Noch keine Karten vergeben.", color = Color.White.copy(alpha = 0.6f), fontSize = 12.sp)
            } else {
                cards.forEach { card ->
                    val isEditing = editingCardId == card.id
                    val cardTags = allBehaviorTags.filter { it.isActive && it.targetType == card.cardType }
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(SmileSurfaceRow, RoundedCornerShape(12.dp))
                            .padding(10.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Box(modifier = Modifier.padding(top = 5.dp).size(10.dp).background(cardColor(card.cardType), CircleShape))
                            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                    Text(cardLabel(card.cardType), color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                                    Text(card.teacherShort ?: "", color = Color.White.copy(alpha = 0.5f), fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                                }
                                if (!card.tagLabel.isNullOrBlank()) {
                                    Text(
                                        card.tagLabel,
                                        color = cardColor(card.cardType),
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        modifier = Modifier
                                            .background(cardColor(card.cardType).copy(alpha = 0.16f), CircleShape)
                                            .padding(horizontal = 8.dp, vertical = 2.dp),
                                    )
                                }
                                if (!card.note.isNullOrEmpty()) {
                                    Text(card.note, color = Color.White.copy(alpha = 0.6f), fontSize = 12.sp)
                                }
                                Text(formatIso(card.createdAt), color = Color.White.copy(alpha = 0.4f), fontSize = 10.sp)
                            }
                            if (!isReadOnly) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    IconButton(
                                        onClick = {
                                            if (isEditing) {
                                                editingCardId = null
                                                noteError = null
                                            } else {
                                                editingCardId = card.id
                                                editNote = card.note ?: ""
                                                editTagId = card.tagId
                                                noteError = null
                                            }
                                        },
                                    ) {
                                        Icon(Icons.Default.Edit, contentDescription = "Notiz bearbeiten", tint = Color(0xFF60A5FA), modifier = Modifier.size(18.dp))
                                    }
                                    TextButton(onClick = { cardToRevoke = card }) {
                                        Text("Widerrufen", color = Color(0xFFF87171), fontSize = 12.sp, fontWeight = FontWeight.Bold)
                                    }
                                }
                            }
                        }

                        if (isEditing && !isReadOnly) {
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                if (cardTags.isNotEmpty()) {
                                    FlowRow(
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                        verticalArrangement = Arrangement.spacedBy(6.dp),
                                    ) {
                                        cardTags.forEach { tag ->
                                            val tagSelected = editTagId == tag.id
                                            Text(
                                                tag.label,
                                                color = if (tagSelected) cardColor(card.cardType) else Color.White.copy(alpha = 0.75f),
                                                fontSize = 11.sp,
                                                fontWeight = FontWeight.Medium,
                                                modifier = Modifier
                                                    .background(
                                                        if (tagSelected) cardColor(card.cardType).copy(alpha = 0.2f) else SmileSurfaceCard,
                                                        CircleShape,
                                                    )
                                                    .clickable { editTagId = if (tagSelected) null else tag.id }
                                                    .padding(horizontal = 10.dp, vertical = 5.dp),
                                            )
                                        }
                                    }
                                }
                                OutlinedTextField(
                                    value = editNote,
                                    onValueChange = { editNote = it },
                                    placeholder = { Text("Notiz bearbeiten…", fontSize = 12.sp) },
                                    modifier = Modifier.fillMaxWidth(),
                                    minLines = 2,
                                    maxLines = 4,
                                )
                                noteError?.let { Text(it, color = Color(0xFFF87171), fontSize = 11.sp) }
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.End,
                                ) {
                                    TextButton(onClick = { editingCardId = null; noteError = null }) {
                                        Text("Abbrechen", fontSize = 12.sp)
                                    }
                                    Button(
                                        enabled = !isSavingNote && (card.cardType == "cooldown" || editNote.trim().isNotEmpty()),
                                        onClick = {
                                            isSavingNote = true
                                            noteError = null
                                            scope.launch {
                                                try {
                                                    api.updateCardNote(
                                                        cardId = card.id,
                                                        note = editNote,
                                                        tagId = editTagId,
                                                        includeTagId = true,
                                                    )
                                                    Haptics.run { view.notify(true) }
                                                    editingCardId = null
                                                    onCardUpdated()
                                                } catch (e: Exception) {
                                                    Haptics.run { view.notify(false) }
                                                    noteError = e.localizedMessage
                                                } finally {
                                                    isSavingNote = false
                                                }
                                            }
                                        },
                                    ) {
                                        Text("Speichern", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // Timeouts
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Lernwerkstatt: Time-Out & Cool-Down (${timeouts.size})", fontWeight = FontWeight.Bold, color = Color.White, fontSize = 14.sp)
            if (timeouts.isEmpty()) {
                Text("Keine Lernwerkstatt-Einträge.", color = Color.White.copy(alpha = 0.6f), fontSize = 12.sp)
            } else {
                timeouts.forEach { item ->
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(SmileSurfaceRow, RoundedCornerShape(12.dp))
                            .padding(10.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                if (item.isCooldown) "❄️ Cool-Down" else "⏱️ Time-Out",
                                color = if (item.isCooldown) Cyan else Orange,
                                fontWeight = FontWeight.Bold, fontSize = 14.sp,
                            )
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                val statusColor = timeoutStatusColor(item)
                                val statusLabel = timeoutStatusLabel(item)
                                Text(
                                    statusLabel,
                                    color = if (item.isNoShow) Color(0xFFFFB4AB) else statusColor,
                                    fontSize = 10.sp, fontWeight = FontWeight.Bold,
                                    modifier = Modifier
                                        .background(
                                            if (item.isNoShow) Color(0xFF93000A).copy(alpha = 0.72f)
                                            else statusColor.copy(alpha = 0.2f),
                                            CircleShape,
                                        )
                                        .padding(horizontal = 8.dp, vertical = 2.dp),
                                )
                                IconButton(
                                    onClick = { timeoutToDelete = item },
                                    modifier = Modifier.size(28.dp),
                                ) {
                                    Icon(
                                        Icons.Default.Delete,
                                        contentDescription = "Eintrag löschen",
                                        tint = Color(0xFFF87171),
                                        modifier = Modifier.size(16.dp),
                                    )
                                }
                            }
                        }
                        if (!item.tagLabel.isNullOrEmpty()) {
                            BehaviorTagChip(label = item.tagLabel, color = if (item.isCooldown) Cyan else Orange)
                        }
                        if (item.taskAssignment.isNotEmpty() && item.taskAssignment != item.tagLabel) {
                            Text(item.taskAssignment, color = Color.White.copy(alpha = 0.6f), fontSize = 12.sp)
                        }
                        if (!item.resolutionNote.isNullOrBlank()) {
                            Text(
                                "Notiz: ${item.resolutionNote}",
                                color = if (item.isNoShow) Color(0xFFFFB4AB) else Color.White.copy(alpha = 0.65f),
                                fontSize = 11.sp,
                            )
                        }
                        Text("${item.sentByShort ?: ""} · ${formatIso(item.sentAt)}", color = Color.White.copy(alpha = 0.4f), fontSize = 10.sp)
                    }
                }
            }
        }
    }

    cardToRevoke?.let { card ->
        AlertDialog(
            onDismissRequest = { cardToRevoke = null },
            containerColor = SmileSurfaceCard,
            title = { Text("Karte widerrufen?", color = Color.White, fontWeight = FontWeight.Bold) },
            text = {
                Text(
                    "Möchten Sie die ${cardLabel(card.cardType)} für ${pupil.fullName} wirklich widerrufen? Diese Aktion kann nicht rückgängig gemacht werden.",
                    color = Color.White.copy(alpha = 0.8f),
                    fontSize = 13.sp,
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        val id = card.id
                        cardToRevoke = null
                        onRevokeCard(id)
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = Red, contentColor = Color.White),
                ) {
                    Text("Widerrufen", fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { cardToRevoke = null }) {
                    Text("Abbrechen")
                }
            },
        )
    }

    timeoutToDelete?.let { pendingDelete ->
        AlertDialog(
            onDismissRequest = { timeoutToDelete = null },
            title = { Text(if (pendingDelete.isCooldown) "Cool-Down löschen?" else "Time-Out löschen?") },
            text = { Text("Möchten Sie diesen Eintrag wirklich dauerhaft löschen?") },
            confirmButton = {
                TextButton(
                    onClick = {
                        val id = pendingDelete.id
                        timeoutToDelete = null
                        onDeleteTimeout(id)
                    },
                ) {
                    Text("Löschen", color = Color(0xFFF87171), fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { timeoutToDelete = null }) {
                    Text("Abbrechen")
                }
            },
        )
    }
}

@Composable
private fun KvDigestBottomSheetContent(
    schoolClass: SchoolClass,
    pupils: List<PupilWithData>,
    cards: List<ClassCardItem>,
    yellowAlerts: List<YellowCardAlert>,
    escalations: List<TimeoutEscalationItem>,
    onClose: () -> Unit,
) {
    var dateWindow by remember { mutableStateOf("today") }
    var cardFilter by remember { mutableStateOf("all") }

    val pupilNameById = remember(pupils) { pupils.associate { it.id to it.fullName } }
    val filteredCards = remember(cards, dateWindow, cardFilter) {
        val zone = ZoneId.systemDefault()
        val now = Instant.now()
        val cutoff = if (dateWindow == "today") {
            LocalDate.now(zone).atStartOfDay(zone).toInstant()
        } else {
            now.minusSeconds(7L * 24L * 3600L)
        }
        cards
            .sortedByDescending { it.createdAt }
            .filter { card ->
                val created = runCatching { Instant.parse(card.createdAt) }.getOrNull() ?: return@filter false
                if (created.isBefore(cutoff)) return@filter false
                when (cardFilter) {
                    "yellow" -> card.cardType == "yellow"
                    "red" -> card.cardType == "red"
                    "timeout" -> card.cardType == "cooldown"
                    else -> true
                }
            }
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 8.dp)
            .padding(bottom = 28.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(
                "KV-Übersicht · Klasse ${schoolClass.name}",
                color = Color.White,
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold,
            )
            TextButton(onClick = onClose) {
                Text("Fertig", fontWeight = FontWeight.Bold)
            }
        }

        // Section 1: Gelbe-Karten-Warnungen
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("Gelbe-Karten-Warnungen", color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                Text("${yellowAlerts.size} aktiv", color = Color(0xFFF59E0B), fontWeight = FontWeight.Bold, fontSize = 12.sp)
            }
            if (yellowAlerts.isEmpty()) {
                Text(
                    "Keine aktiven Gelbe-Karten-Warnungen in Klasse ${schoolClass.name}.",
                    color = Color.White.copy(alpha = 0.65f),
                    fontSize = 12.sp,
                )
            } else {
                yellowAlerts.forEach { alert ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(SmileSurfaceRow, RoundedCornerShape(10.dp))
                            .border(1.dp, Color(0xFFF59E0B).copy(alpha = 0.4f), RoundedCornerShape(10.dp))
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Box(modifier = Modifier.size(8.dp).background(Color(0xFFF59E0B), CircleShape))
                        Text(
                            "${alert.pupilName}: ${alert.yellowCount} Gelbe Karten",
                            color = Color.White,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Medium,
                        )
                    }
                }
            }
        }

        // Section 2: Time-Out-Eskalationen (Schreibgeschützt)
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                "Time-Out-Eskalationen (Schreibgeschützt)",
                color = Color.White,
                fontWeight = FontWeight.SemiBold,
                fontSize = 14.sp,
            )
            if (escalations.isEmpty()) {
                Text(
                    "Keine Time-Out-Eskalationen in Klasse ${schoolClass.name}.",
                    color = Color.White.copy(alpha = 0.65f),
                    fontSize = 12.sp,
                )
            } else {
                escalations.forEach { item ->
                    val statusLabel = when (item.status) {
                        "completed" -> "Erledigt"
                        "contact_pending", "scheduled" -> "In Bearbeitung"
                        else -> "Offen"
                    }
                    val leader = item.handledByShort ?: item.handledByName
                    val suffix = if (leader != null) " (SL: $leader)" else ""
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(SmileSurfaceRow, RoundedCornerShape(10.dp))
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Icon(
                            Icons.Default.Lock,
                            contentDescription = null,
                            tint = Color.White.copy(alpha = 0.65f),
                            modifier = Modifier.size(16.dp),
                        )
                        Text(
                            "${item.pupilName} · ${item.milestoneCount}. Time-Out · $statusLabel$suffix",
                            color = Color.White.copy(alpha = 0.85f),
                            fontSize = 13.sp,
                        )
                    }
                }
            }
        }

        // Section 3: Chronologischer Klassen-Feed
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("Chronologischer Klassen-Feed", color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf("today" to "Heute", "7d" to "7 Tage").forEach { (key, label) ->
                        val active = dateWindow == key
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .background(if (active) Color.White.copy(alpha = 0.2f) else Color.White.copy(alpha = 0.06f))
                                .clickable { dateWindow = key }
                                .padding(horizontal = 10.dp, vertical = 5.dp),
                        ) {
                            Text(label, color = if (active) Color.White else Color.White.copy(alpha = 0.65f), fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }

            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                listOf("all" to "Alle", "yellow" to "Gelb", "red" to "Rot", "timeout" to "Time-Out").forEach { (key, label) ->
                    val active = cardFilter == key
                    Box(
                        modifier = Modifier
                            .clip(CircleShape)
                            .background(if (active) Color(0xFFF59E0B) else Color.White.copy(alpha = 0.08f))
                            .clickable { cardFilter = key }
                            .padding(horizontal = 10.dp, vertical = 5.dp),
                    ) {
                        Text(
                            label,
                            color = if (active) Color(0xFF2A1700) else Color.White.copy(alpha = 0.75f),
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Bold,
                        )
                    }
                }
            }

            if (filteredCards.isEmpty()) {
                Text(
                    "Keine Einträge für den gewählten Filter.",
                    color = Color.White.copy(alpha = 0.65f),
                    fontSize = 12.sp,
                )
            } else {
                filteredCards.forEach { card ->
                    val pupilName = pupilNameById[card.pupilId] ?: "Schüler*in #${card.pupilId}"
                    val color = cardColor(card.cardType)
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(SmileSurfaceRow, RoundedCornerShape(10.dp))
                            .border(1.dp, color.copy(alpha = 0.35f), RoundedCornerShape(10.dp))
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Text(
                                    formatKvCardTime(card.createdAt, todayOnly = dateWindow == "today"),
                                    color = Color.White.copy(alpha = 0.6f),
                                    fontSize = 11.sp,
                                )
                                Text(pupilName, color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                                Text(
                                    cardLabel(card.cardType),
                                    color = color,
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.Bold,
                                    modifier = Modifier
                                        .background(color.copy(alpha = 0.18f), CircleShape)
                                        .padding(horizontal = 6.dp, vertical = 2.dp),
                                )
                            }
                            card.teacherShort?.takeIf { it.isNotBlank() }?.let { short ->
                                Text(
                                    short,
                                    color = Color.White.copy(alpha = 0.8f),
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.Bold,
                                    modifier = Modifier
                                        .background(Color.White.copy(alpha = 0.1f), RoundedCornerShape(4.dp))
                                        .padding(horizontal = 5.dp, vertical = 2.dp),
                                )
                            }
                        }
                        val detail = listOfNotNull(
                            card.tagLabel?.takeIf { it.isNotBlank() },
                            card.note?.takeIf { it.isNotBlank() },
                        ).joinToString(" · ")
                        if (detail.isNotEmpty()) {
                            Text(detail, color = Color.White.copy(alpha = 0.78f), fontSize = 12.sp)
                        }
                    }
                }
            }
        }
    }
}

private fun formatKvCardTime(iso: String, todayOnly: Boolean): String {
    val instant = runCatching { Instant.parse(iso) }.getOrNull() ?: return iso.take(16)
    val pattern = if (todayOnly) "HH:mm" else "dd.MM. HH:mm"
    return DateTimeFormatter.ofPattern(pattern).withZone(ZoneId.systemDefault()).format(instant)
}
