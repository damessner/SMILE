package at.ac.mstelfs.smile.ui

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
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.ThumbUp
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Schedule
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
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import at.ac.mstelfs.smile.data.ApiClient
import at.ac.mstelfs.smile.data.AssessmentRank
import at.ac.mstelfs.smile.data.BehaviorTag
import at.ac.mstelfs.smile.data.BulkCardTarget
import at.ac.mstelfs.smile.data.ClassCardItem
import at.ac.mstelfs.smile.data.PupilBehaviorProfile
import at.ac.mstelfs.smile.data.PupilWithData
import at.ac.mstelfs.smile.data.SchoolClass
import at.ac.mstelfs.smile.data.TimeoutIncident
import at.ac.mstelfs.smile.data.TimetableResponse
import at.ac.mstelfs.smile.data.User
import at.ac.mstelfs.smile.ui.theme.SmileBackground
import at.ac.mstelfs.smile.ui.theme.SmileSurfaceCard
import at.ac.mstelfs.smile.ui.theme.SmileSurfaceRow
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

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

fun cardLabel(type: String): String = when (type) {
    "green" -> "Grüne Karte"
    "yellow" -> "Gelbe Karte"
    "red" -> "Rote Karte"
    else -> "Cool-Down"
}

// MARK: - Pending action model

data class PendingPupilAction(val pupil: PupilWithData, val kind: ActionKind) {
    enum class ActionKind(
        val title: String,
        val subtitle: String,
        val accent: Color,
        val tagTargetType: String,
    ) {
        GreenCard("Grüne Karte vergeben", "Positive Anerkennung für besonderes Engagement oder Verhalten.", Green, "green"),
        YellowCard("Gelbe Karte vergeben", "Verwarnung im Unterricht (3 aktive Gelbe Karten = Rangabstufung).", Yellow, "yellow"),
        RedCard("Rote Karte vergeben", "Disziplinarkarte mit direkter Rangabstufung.", Red, "red"),
        Timeout("Time-Out (Lernwerkstatt)", "Schüler*in mit Arbeitsauftrag in die Lernwerkstatt schicken.", Orange, "timeout"),
        Cooldown("Cool-Down (Beruhigungsphase)", "Kurze Auszeit ohne Rangverlust oder Disziplinarfolge.", Cyan, "cooldown"),
    }
}

// MARK: - Schulalltag screen

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun SchulalltagScreen(
    api: ApiClient,
    user: User,
    onActiveCountChanged: (Int) -> Unit,
) {
    val view = LocalView.current
    val scope = rememberCoroutineScope()

    var classes by remember { mutableStateOf<List<SchoolClass>>(emptyList()) }
    var selectedClassId by remember { mutableStateOf<Int?>(null) }
    var pupils by remember { mutableStateOf<List<PupilWithData>>(emptyList()) }
    var classCards by remember { mutableStateOf<List<ClassCardItem>>(emptyList()) }
    var classTimeouts by remember { mutableStateOf<List<TimeoutIncident>>(emptyList()) }
    var behaviorTags by remember { mutableStateOf<List<BehaviorTag>>(emptyList()) }
    var timetable by remember { mutableStateOf<TimetableResponse?>(null) }

    var searchQuery by remember { mutableStateOf("") }
    var selectedRankFilter by remember { mutableStateOf<AssessmentRank?>(null) }
    var isLoading by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf<String?>(null) }

    var isMultiSelectMode by remember { mutableStateOf(false) }
    var selectedPupilIds by remember { mutableStateOf<Set<Int>>(emptySet()) }
    var selectedBulkTagId by remember { mutableStateOf<String?>(null) }
    var isSubmittingBulk by remember { mutableStateOf(false) }

    var pendingAction by remember { mutableStateOf<PendingPupilAction?>(null) }
    var historyPupil by remember { mutableStateOf<PupilWithData?>(null) }
    val outboxSnapshot by api.outbox.snapshot.collectAsState()

    val bulkTags = behaviorTags.filter { it.isActive && (it.targetType == "green" || it.targetType == "yellow") }

    val currentClass = classes.firstOrNull { it.id == selectedClassId }
    val displayedSubjectCode: String? =
        timetable?.currentLesson?.takeIf { it.classId == selectedClassId }?.subjectCode

    val filteredPupils = pupils.filter { p ->
        val matchesSearch = searchQuery.isEmpty() || p.fullName.contains(searchQuery, ignoreCase = true)
        val matchesRank = selectedRankFilter == null || p.effectiveRank(displayedSubjectCode) == selectedRankFilter
        matchesSearch && matchesRank
    }

    suspend fun loadClassDetails(classId: Int) {
        try {
            val pData = api.getClassPupils(classId)
            val cData = api.getClassCards(classId)
            val tData = api.getClassTimeouts(classId)
            val active = try { api.getActiveTimeouts() } catch (_: Exception) { null }
            pupils = pData.pupils
            classCards = cData
            classTimeouts = tData
            active?.let { onActiveCountChanged(it.size) }
        } catch (e: Exception) {
            errorMessage = e.localizedMessage
        }
    }

    suspend fun loadInitialData() {
        isLoading = true
        errorMessage = null
        try {
            val loadedClasses = api.getClasses()
            val loadedTimetable = try { api.getCurrentTimetable() } catch (_: Exception) { null }
            val activeTimeouts = try { api.getActiveTimeouts() } catch (_: Exception) { null }
            val loadedTags = try { api.getBehaviorTags() } catch (_: Exception) { emptyList() }

            classes = loadedClasses.filter { it.id != 999 }
            timetable = loadedTimetable
            behaviorTags = loadedTags
            activeTimeouts?.let { onActiveCountChanged(it.size) }

            // Default to the teacher's current lesson class if available
            val hadSelection = selectedClassId != null
            val lessonClassId = loadedTimetable?.currentLesson?.classId
            if (lessonClassId != null && classes.any { it.id == lessonClassId }) {
                selectedClassId = lessonClassId
            } else if (selectedClassId == null) {
                selectedClassId = classes.firstOrNull()?.id
            }
            if (hadSelection && selectedClassId != null) {
                loadClassDetails(selectedClassId!!)
            }
        } catch (e: Exception) {
            errorMessage = e.localizedMessage
        } finally {
            isLoading = false
        }
    }

    suspend fun refreshFromServer() {
        timetable = try { api.getCurrentTimetable() } catch (_: Exception) { timetable }
        try {
            onActiveCountChanged(api.getActiveTimeouts().size)
        } catch (_: Exception) { }
        selectedClassId?.let { loadClassDetails(it) }
    }

    var initialLoaded by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) { loadInitialData(); initialLoaded = true }
    LaunchedEffect(selectedClassId) {
        selectedPupilIds = emptySet()
        // loadInitialData already loads the first selection; this covers later changes.
        if (initialLoaded && selectedClassId != null) loadClassDetails(selectedClassId!!)
    }
    LaunchedEffect(outboxSnapshot.lastFlushedAt) {
        if (outboxSnapshot.lastFlushedAt > 0L && selectedClassId != null) {
            loadClassDetails(selectedClassId!!)
        }
    }
    LaunchedEffect(Unit) {
        while (isActive) {
            delay(30_000)
            if (!isActive) break
            refreshFromServer()
        }
    }

    fun submitBulkCards(cardType: String) {
        val cid = selectedClassId ?: return
        if (selectedPupilIds.isEmpty() || isSubmittingBulk) return
        val targets = selectedPupilIds.map { BulkCardTarget(pupilId = it, classId = cid) }
        val tagNote = bulkTags.firstOrNull { it.id == selectedBulkTagId }?.label
        isSubmittingBulk = true
        errorMessage = null
        scope.launch {
            try {
                api.issueBulkCards(targets, cardType, tagNote)
                Haptics.run { view.notify(true) }
                selectedPupilIds = emptySet()
                selectedBulkTagId = null
                isMultiSelectMode = false
                loadClassDetails(cid)
            } catch (e: Exception) {
                Haptics.run { view.notify(false) }
                errorMessage = e.localizedMessage
            } finally {
                isSubmittingBulk = false
            }
        }
    }

    Box(modifier = Modifier.fillMaxSize().background(SmileBackground)) {
    Column(modifier = Modifier.fillMaxSize()) {
        // Header: lesson banner + class picker + rank filters + search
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
                            onClick = { selectedClassId = lesson.classId },
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                        ) {
                            Text("Zur Stunde", fontSize = 11.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }

            Row(
                modifier = Modifier.horizontalScroll(rememberScrollState()),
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
                        Icon(Icons.Default.ExpandMore, contentDescription = null, tint = Color.White, modifier = Modifier.size(14.dp))
                    }
                    DropdownMenu(expanded = classMenuExpanded, onDismissRequest = { classMenuExpanded = false }) {
                        classes.forEach { cls ->
                            DropdownMenuItem(
                                text = {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Text("Klasse ${cls.name}")
                                        if (cls.id == selectedClassId) {
                                            Spacer(Modifier.width(6.dp))
                                            Icon(Icons.Default.Check, contentDescription = null, modifier = Modifier.size(14.dp))
                                        }
                                    }
                                },
                                onClick = {
                                    classMenuExpanded = false
                                    selectedClassId = cls.id
                                },
                            )
                        }
                    }
                }

                RankChip(title = "Alle", rank = null, selected = selectedRankFilter, onClick = {
                    Haptics.run { view.impact() }
                    selectedRankFilter = if (selectedRankFilter == null) null else null
                })
                RankChip("Meister", AssessmentRank.Meister, selectedRankFilter) {
                    Haptics.run { view.impact() }
                    selectedRankFilter = toggleRank(selectedRankFilter, AssessmentRank.Meister)
                }
                RankChip("Geselle", AssessmentRank.Geselle, selectedRankFilter) {
                    Haptics.run { view.impact() }
                    selectedRankFilter = toggleRank(selectedRankFilter, AssessmentRank.Geselle)
                }
                RankChip("Lehrling", AssessmentRank.Lehrling, selectedRankFilter) {
                    Haptics.run { view.impact() }
                    selectedRankFilter = toggleRank(selectedRankFilter, AssessmentRank.Lehrling)
                }
            }

            OutlinedTextField(
                value = searchQuery,
                onValueChange = { searchQuery = it },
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
                TextButton(onClick = { scope.launch { loadInitialData() } }) {
                    Text("Erneut", fontWeight = FontWeight.Bold, fontSize = 12.sp)
                }
            }
        }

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
                    bottom = if (isMultiSelectMode) 190.dp else 12.dp,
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
                        Text(
                            if (isMultiSelectMode) "Fertig" else "Auswählen",
                            color = Color(0xFF4D8EFF),
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .clickable {
                                    Haptics.run { view.impact() }
                                    isMultiSelectMode = !isMultiSelectMode
                                    if (!isMultiSelectMode) {
                                        selectedPupilIds = emptySet()
                                        selectedBulkTagId = null
                                    }
                                }
                                .padding(horizontal = 8.dp, vertical = 4.dp),
                        )
                    }
                }
                items(filteredPupils, key = { it.id }) { pupil ->
                    PupilRow(
                        pupil = pupil,
                        subjectCode = displayedSubjectCode,
                        cards = classCards,
                        timeouts = classTimeouts,
                        isMultiSelectMode = isMultiSelectMode,
                        isSelected = selectedPupilIds.contains(pupil.id),
                        onToggleSelect = {
                            Haptics.run { view.impact() }
                            selectedPupilIds = if (selectedPupilIds.contains(pupil.id)) {
                                selectedPupilIds - pupil.id
                            } else {
                                selectedPupilIds + pupil.id
                            }
                        },
                        onOpenHistory = { historyPupil = pupil },
                        onAction = { kind -> pendingAction = PendingPupilAction(pupil, kind) },
                    )
                }
            }
        }
    }

    if (isMultiSelectMode) {
        BulkActionDock(
            selectedCount = selectedPupilIds.size,
            tags = bulkTags,
            selectedTagId = selectedBulkTagId,
            isSubmitting = isSubmittingBulk,
            onSelectTag = { tagId ->
                Haptics.run { view.impact() }
                selectedBulkTagId = if (selectedBulkTagId == tagId) null else tagId
            },
            onClearSelection = {
                Haptics.run { view.impact() }
                selectedPupilIds = emptySet()
            },
            onIssueGreen = { submitBulkCards("green") },
            onIssueYellow = { submitBulkCards("yellow") },
            modifier = Modifier.align(Alignment.BottomCenter),
        )
    }
    }

    // Action confirmation sheet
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
                    initialTags = behaviorTags.filter { it.isActive && it.targetType == action.kind.tagTargetType },
                    onSuccess = {
                        pendingAction = null
                        scope.launch { selectedClassId?.let { loadClassDetails(it) } }
                    },
                    onDismiss = { pendingAction = null },
                )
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
                allBehaviorTags = behaviorTags,
                onRevokeCard = { cardId ->
                    scope.launch {
                        try {
                            api.revokeCard(cardId)
                            Haptics.run { view.notify(true) }
                            historyPupil = null
                            selectedClassId?.let { loadClassDetails(it) }
                        } catch (_: Exception) { }
                    }
                },
                onCardUpdated = {
                    scope.launch { selectedClassId?.let { loadClassDetails(it) } }
                },
                onDeleteTimeout = { timeoutId ->
                    scope.launch {
                        try {
                            api.deleteTimeout(timeoutId)
                            Haptics.run { view.notify(true) }
                            selectedClassId?.let { loadClassDetails(it) }
                        } catch (e: Exception) {
                            Haptics.run { view.notify(false) }
                            errorMessage = e.localizedMessage
                        }
                    }
                },
                onDismiss = { historyPupil = null },
            )
        }
    }
}

private fun toggleRank(current: AssessmentRank?, rank: AssessmentRank): AssessmentRank? =
    if (current == rank) null else rank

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

// MARK: - Pupil row

@Composable
private fun PupilRow(
    pupil: PupilWithData,
    subjectCode: String?,
    cards: List<ClassCardItem>,
    timeouts: List<TimeoutIncident>,
    isMultiSelectMode: Boolean,
    isSelected: Boolean,
    onToggleSelect: () -> Unit,
    onOpenHistory: () -> Unit,
    onAction: (PendingPupilAction.ActionKind) -> Unit,
) {
    val view = LocalView.current
    val rank = pupil.effectiveRank(subjectCode)
    val greenCount = cards.count { it.pupilId == pupil.id && it.cardType == "green" }
    val yellowCount = cards.count { it.pupilId == pupil.id && it.cardType == "yellow" }
    val redCount = cards.count { it.pupilId == pupil.id && it.cardType == "red" }
    val timeoutCount = timeouts.count { it.pupilId == pupil.id && !it.isCooldown }
    val cooldownCount = timeouts.count { it.pupilId == pupil.id && it.isCooldown }
    val activeIncident = timeouts.firstOrNull { it.pupilId == pupil.id && it.status == "active" }

    val rowShape = RoundedCornerShape(14.dp)
    val borderColor = if (isMultiSelectMode && isSelected) Color(0xFF4D8EFF).copy(alpha = 0.65f) else Color.Transparent

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(SmileSurfaceRow, rowShape)
            .border(1.dp, borderColor, rowShape)
            .let { mod -> if (isMultiSelectMode) mod.clickable(onClick = onToggleSelect) else mod }
            .padding(10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            if (isMultiSelectMode) {
                Box(
                    modifier = Modifier
                        .size(24.dp)
                        .background(
                            if (isSelected) Color(0xFF4D8EFF) else Color.Transparent,
                            CircleShape,
                        )
                        .border(
                            1.5.dp,
                            if (isSelected) Color(0xFF4D8EFF) else Color(0xFF8C909F),
                            CircleShape,
                        ),
                    contentAlignment = Alignment.Center,
                ) {
                    if (isSelected) {
                        Icon(
                            Icons.Default.Check,
                            contentDescription = "Ausgewählt",
                            tint = Color(0xFF001A42),
                            modifier = Modifier.size(16.dp),
                        )
                    }
                }
            }

            // Name tile (tap opens history when not in multi-select mode)
            Row(
                modifier = Modifier
                    .weight(1f)
                    .let { mod -> if (isMultiSelectMode) mod else mod.clickable(onClick = onOpenHistory) },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                if (!isMultiSelectMode) {
                    Box(modifier = Modifier.width(5.dp).height(36.dp).clip(RoundedCornerShape(2.dp)).background(rankColor(rank)))
                }
                Column {
                    Text(pupil.fullName, color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.Bold)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(rank.value, color = rankColor(rank), fontSize = 10.sp, fontWeight = FontWeight.SemiBold)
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
            CountersBlock(greenCount, yellowCount, redCount, timeoutCount, cooldownCount)
        }
        if (!isMultiSelectMode) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End,
            ) {
                ActionButtonsBlock(activeIncident != null) { kind ->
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
private fun BulkActionDock(
    selectedCount: Int,
    tags: List<BehaviorTag>,
    selectedTagId: String?,
    isSubmitting: Boolean,
    onSelectTag: (String) -> Unit,
    onClearSelection: () -> Unit,
    onIssueGreen: () -> Unit,
    onIssueYellow: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .background(
                SmileSurfaceCard.copy(alpha = 0.97f),
                RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp),
            )
            .border(
                1.dp,
                Color.White.copy(alpha = 0.08f),
                RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp),
            )
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                "$selectedCount ausgewählt",
                color = Color.White,
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
            )
            Text(
                "Leeren",
                color = Color(0xFF4D8EFF),
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                modifier = Modifier
                    .clip(RoundedCornerShape(6.dp))
                    .clickable(enabled = selectedCount > 0 && !isSubmitting, onClick = onClearSelection)
                    .padding(horizontal = 6.dp, vertical = 2.dp),
            )
        }

        if (tags.isNotEmpty()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                tags.forEach { tag ->
                    val isSelected = selectedTagId == tag.id
                    Row(
                        modifier = Modifier
                            .background(
                                if (isSelected) Green.copy(alpha = 0.2f) else SmileSurfaceRow,
                                CircleShape,
                            )
                            .clickable { onSelectTag(tag.id) }
                            .padding(horizontal = 12.dp, vertical = 7.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp),
                    ) {
                        if (isSelected) {
                            Icon(
                                Icons.Default.Check,
                                contentDescription = null,
                                tint = Green,
                                modifier = Modifier.size(14.dp),
                            )
                        }
                        Text(
                            tag.label,
                            color = if (isSelected) Green else Color.White.copy(alpha = 0.78f),
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Medium,
                        )
                    }
                }
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Button(
                onClick = onIssueGreen,
                enabled = selectedCount > 0 && !isSubmitting,
                modifier = Modifier.weight(1f).height(46.dp),
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = Color(0xFF00B954),
                    contentColor = Color(0xFF002109),
                ),
            ) {
                Text("Grüne Karte ($selectedCount)", fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
            }
            Button(
                onClick = onIssueYellow,
                enabled = selectedCount > 0 && !isSubmitting,
                modifier = Modifier.weight(1f).height(46.dp),
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = Color(0xFFFFB95F),
                    contentColor = Color(0xFF2A1700),
                ),
            ) {
                Text("Gelbe Karte ($selectedCount)", fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
            }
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
private fun ActionButtonsBlock(disabled: Boolean, onAction: (PendingPupilAction.ActionKind) -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        ActionButton("Grün", Green, Icons.Default.ThumbUp, enabled = true) { onAction(PendingPupilAction.ActionKind.GreenCard) }
        ActionButton("Gelb", Yellow, Icons.Default.Warning, enabled = true) { onAction(PendingPupilAction.ActionKind.YellowCard) }
        ActionButton("Rot", Red, Icons.Default.Circle, enabled = true) { onAction(PendingPupilAction.ActionKind.RedCard) }
        ActionButton("Time-Out", Orange, Icons.Default.Schedule, enabled = !disabled) { onAction(PendingPupilAction.ActionKind.Timeout) }
        ActionButton("Cool-Down", Cyan, Icons.Default.AcUnit, enabled = !disabled) { onAction(PendingPupilAction.ActionKind.Cooldown) }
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

// MARK: - Action confirmation sheet

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun ActionConfirmContent(
    api: ApiClient,
    action: PendingPupilAction,
    classId: Int,
    initialTags: List<BehaviorTag>,
    onSuccess: () -> Unit,
    onDismiss: () -> Unit,
) {
    val view = LocalView.current
    val context = androidx.compose.ui.platform.LocalContext.current
    val scope = rememberCoroutineScope()

    var tags by remember { mutableStateOf(initialTags) }
    var selectedTagId by remember { mutableStateOf<String?>(null) }
    var note by remember { mutableStateOf("") }
    var isRetroactive by remember { mutableStateOf(false) }
    var retroactiveDate by remember { mutableStateOf(LocalDate.now()) }
    var retroactivePeriod by remember { mutableStateOf(1) }
    var periodMenuExpanded by remember { mutableStateOf(false) }
    var isSubmitting by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(action.kind) {
        if (tags.isEmpty()) {
            tags = try {
                api.getBehaviorTags(action.kind.tagTargetType)
            } catch (_: Exception) {
                emptyList()
            }
        }
    }

    val isTimeout = action.kind == PendingPupilAction.ActionKind.Timeout
    val canSave = !isSubmitting && (!isTimeout || note.trim().isNotEmpty())

    fun submit() {
        isSubmitting = true
        errorMessage = null
        scope.launch {
            try {
                when (action.kind) {
                    PendingPupilAction.ActionKind.GreenCard ->
                        api.issueCard(action.pupil.id, classId, "green", note, tagId = selectedTagId)
                    PendingPupilAction.ActionKind.YellowCard ->
                        api.issueCard(action.pupil.id, classId, "yellow", note, tagId = selectedTagId)
                    PendingPupilAction.ActionKind.RedCard ->
                        api.issueCard(action.pupil.id, classId, "red", note, tagId = selectedTagId)
                    PendingPupilAction.ActionKind.Timeout -> {
                        val dateKey = if (isRetroactive) {
                            retroactiveDate.atStartOfDay(ZoneId.systemDefault()).toInstant().let { formatDateKey(it) }
                        } else null
                        val periodVal = if (isRetroactive) retroactivePeriod else null
                        api.sendToTimeout(
                            action.pupil.id, classId, note.trim(),
                            retroactiveDate = dateKey, retroactivePeriod = periodVal,
                            tagId = selectedTagId,
                        )
                    }
                    PendingPupilAction.ActionKind.Cooldown ->
                        api.sendToCooldown(action.pupil.id, classId, note, tagId = selectedTagId)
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

        if (tags.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Verhaltenstag (optional)", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    tags.forEach { tag ->
                        val isSelected = selectedTagId == tag.id
                        Row(
                            modifier = Modifier
                                .background(
                                    if (isSelected) action.kind.accent.copy(alpha = 0.22f) else SmileSurfaceRow,
                                    CircleShape,
                                )
                                .border(
                                    1.dp,
                                    if (isSelected) action.kind.accent else Color.White.copy(alpha = 0.1f),
                                    CircleShape,
                                )
                                .clickable {
                                    Haptics.run { view.impact() }
                                    selectedTagId = if (isSelected) null else tag.id
                                }
                                .padding(horizontal = 12.dp, vertical = 7.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(5.dp),
                        ) {
                            if (isSelected) {
                                Icon(Icons.Default.Check, contentDescription = null, tint = action.kind.accent, modifier = Modifier.size(14.dp))
                            }
                            Text(
                                tag.label,
                                color = if (isSelected) action.kind.accent else Color.White.copy(alpha = 0.8f),
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Medium,
                            )
                        }
                    }
                }
            }
        }

        OutlinedTextField(
            value = note,
            onValueChange = { note = it },
            label = { Text(if (isTimeout) "Arbeitsauftrag für die Lernwerkstatt (Pflichtfeld)" else "Notiz / Begründung (optional)") },
            placeholder = { Text(if (isTimeout) "z. B. Buch S. 42 Nr. 1–4 fertigstellen" else "Kurze Notiz zum Vorfall…") },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
            modifier = Modifier.fillMaxWidth(),
            minLines = 3,
            maxLines = 5,
        )

        if (isTimeout) {
            Text("Zeitpunkt", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
            Row(verticalAlignment = Alignment.CenterVertically) {
                androidx.compose.material3.Switch(
                    checked = isRetroactive,
                    onCheckedChange = { isRetroactive = it },
                )
                Text("Nachtrag für vergangene Stunde", color = Color.White.copy(alpha = 0.8f), fontSize = 13.sp)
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

// MARK: - Pupil history sheet

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PupilHistoryContent(
    api: ApiClient,
    pupil: PupilWithData,
    cards: List<ClassCardItem>,
    timeouts: List<TimeoutIncident>,
    allBehaviorTags: List<BehaviorTag>,
    onRevokeCard: (String) -> Unit,
    onCardUpdated: () -> Unit,
    onDeleteTimeout: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val view = LocalView.current
    val scope = rememberCoroutineScope()
    var behaviorProfile by remember { mutableStateOf<PupilBehaviorProfile?>(null) }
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
                                TextButton(onClick = { onRevokeCard(card.id) }) {
                                    Text("Widerrufen", color = Color(0xFFF87171), fontSize = 12.sp, fontWeight = FontWeight.Bold)
                                }
                            }
                        }

                        if (isEditing) {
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
                                        enabled = !isSavingNote,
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
                                Text(
                                    if (item.status == "active") "Aktiv" else "Erledigt",
                                    color = if (item.status == "active") Orange else Green,
                                    fontSize = 10.sp, fontWeight = FontWeight.Bold,
                                    modifier = Modifier.background((if (item.status == "active") Orange else Green).copy(alpha = 0.2f), CircleShape).padding(horizontal = 6.dp, vertical = 2.dp),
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
                        if (item.taskAssignment.isNotEmpty()) {
                            Text(item.taskAssignment, color = Color.White.copy(alpha = 0.6f), fontSize = 12.sp)
                        }
                        Text("${item.sentByShort ?: ""} · ${formatIso(item.sentAt)}", color = Color.White.copy(alpha = 0.4f), fontSize = 10.sp)
                    }
                }
            }
        }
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
