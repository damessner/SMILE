package at.ac.mstelfs.smile.ui

import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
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
import androidx.compose.material.icons.automirrored.filled.MenuBook
import androidx.compose.material.icons.filled.AcUnit
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import at.ac.mstelfs.smile.data.ApiClient
import at.ac.mstelfs.smile.data.ApiException
import at.ac.mstelfs.smile.data.BehaviorTag
import at.ac.mstelfs.smile.data.SameDayTimeoutIncident
import at.ac.mstelfs.smile.data.TimeoutIntakePupil
import at.ac.mstelfs.smile.data.User
import at.ac.mstelfs.smile.ui.theme.SmileBackground
import at.ac.mstelfs.smile.ui.theme.SmileSurfaceCard
import at.ac.mstelfs.smile.ui.theme.SmileSurfaceRow
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.format.DateTimeFormatter

private val IntakeAmber = Color(0xFFF59E0B)
private val IntakeAmberSoft = Color(0xFFFFC174)
private val IntakeBlue = Color(0xFF7BD0FF)
private val IntakeEmerald = Color(0xFF30C88F)
private val IntakeOutline = Color(0xFF334155)
private val IntakeSurfaceDeep = Color(0xFF0B1326)
private val IntakeSurfaceHigh = Color(0xFF1E293B)

@Composable
internal fun SameDayDuplicateConfirmDialog(
    prompt: SameDayIncidentsPrompt,
    isSubmitting: Boolean = false,
    onCancelSameIncident: () -> Unit,
    onConfirmAdditionalIncident: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = { if (!isSubmitting) onCancelSameIncident() },
        containerColor = SmileSurfaceCard,
        title = {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(
                    Icons.Default.Warning,
                    contentDescription = null,
                    tint = IntakeAmber,
                    modifier = Modifier.size(20.dp),
                )
                Text(
                    prompt.title,
                    color = Color.White,
                    fontWeight = FontWeight.Bold,
                    fontSize = 16.sp,
                )
            }
        },
        text = {
            Text(
                prompt.message,
                color = Color.White.copy(alpha = 0.88f),
                fontSize = 13.sp,
                lineHeight = 19.sp,
            )
        },
        confirmButton = {
            Button(
                onClick = onConfirmAdditionalIncident,
                enabled = !isSubmitting,
                colors = ButtonDefaults.buttonColors(
                    containerColor = IntakeAmber,
                    contentColor = Color(0xFF2A1700),
                ),
            ) {
                Text(
                    "Nein, weiterer Vorfall, neu eintragen",
                    fontWeight = FontWeight.Bold,
                    fontSize = 12.sp,
                )
            }
        },
        dismissButton = {
            TextButton(
                onClick = onCancelSameIncident,
                enabled = !isSubmitting,
            ) {
                Text("Ja, derselbe Vorfall", color = Color.White.copy(alpha = 0.8f), fontSize = 12.sp)
            }
        },
    )
}

@Composable
internal fun LernwerkstattIntakeSheetContent(
    api: ApiClient,
    user: User,
    viewModel: LernwerkstattViewModel,
    initialBehaviorTags: List<BehaviorTag>,
    onCreated: suspend () -> Unit,
    onDismiss: () -> Unit,
) {
    val view = LocalView.current
    val scope = rememberCoroutineScope()
    val uiState by viewModel.uiState.collectAsState()

    val context = uiState.intakeContext
    val isLoadingContext = uiState.isLoadingIntakeContext
    val loadError = uiState.intakeContextError
    val behaviorTags = uiState.intakeBehaviorTags.ifEmpty { initialBehaviorTags }
    val sameDayIncidents = uiState.sameDayIncidents
    val isCheckingSameDay = uiState.isCheckingSameDay

    var searchQuery by remember { mutableStateOf("") }
    var selectedPupil by remember { mutableStateOf<TimeoutIntakePupil?>(null) }
    var selectedPeriod by remember { mutableIntStateOf(1) }
    var selectedTeacherId by remember { mutableStateOf<Int?>(user.teacherId) }
    var teacherManuallyEdited by remember { mutableStateOf(false) }
    var periodMenuExpanded by remember { mutableStateOf(false) }
    var teacherMenuExpanded by remember { mutableStateOf(false) }

    var isCooldown by remember { mutableStateOf(false) }
    var selectedTagId by remember { mutableStateOf<String?>(null) }
    var taskAssignment by remember { mutableStateOf("") }
    var arrivedImmediately by remember { mutableStateOf(true) }
    var isSubmitting by remember { mutableStateOf(false) }
    var submitError by remember { mutableStateOf<String?>(null) }
    var duplicatePrompt by remember { mutableStateOf<SameDayIncidentsPrompt?>(null) }

    LaunchedEffect(Unit) {
        viewModel.clearSameDayIncidents()
        viewModel.loadIntakeContext(existingBehaviorTags = initialBehaviorTags)
    }

    LaunchedEffect(context) {
        val ctx = context ?: return@LaunchedEffect
        selectedPeriod = (ctx.period ?: 1).coerceIn(1, 10)
        if (selectedPupil == null) {
            selectedTeacherId = user.teacherId?.takeIf { id -> ctx.teachers.any { it.id == id } }
                ?: ctx.teachers.firstOrNull()?.id
        }
    }

    val matchingLesson = remember(context, selectedPupil, selectedPeriod) {
        val ctx = context ?: return@remember null
        val pupil = selectedPupil ?: return@remember null
        findMatchingIntakeLesson(ctx.dayLessons, pupil.classId, selectedPeriod)
    }

    LaunchedEffect(context, selectedPupil, selectedPeriod, teacherManuallyEdited) {
        val ctx = context ?: return@LaunchedEffect
        val pupil = selectedPupil ?: return@LaunchedEffect
        if (teacherManuallyEdited) return@LaunchedEffect
        selectedTeacherId = suggestIntakeTeacherId(
            context = ctx,
            pupil = pupil,
            period = selectedPeriod,
            currentTeacherId = user.teacherId,
        )
    }

    LaunchedEffect(selectedPupil?.id, isCooldown, context?.date) {
        val pupil = selectedPupil
        if (pupil == null || isCooldown) {
            viewModel.clearSameDayIncidents()
            return@LaunchedEffect
        }
        val dateStr = context?.date?.takeIf { it.isNotBlank() }
            ?: LocalDate.now().format(DateTimeFormatter.ISO_LOCAL_DATE)
        viewModel.checkPupilDayTimeouts(pupil.id, dateStr)
    }

    val filteredPupils = remember(context, searchQuery) {
        filterIntakePupils(context?.pupils.orEmpty(), searchQuery)
    }

    val selectedTeacher = remember(context, selectedTeacherId) {
        context?.teachers?.firstOrNull { it.id == selectedTeacherId }
    }

    val dateKey = context?.date?.takeIf { it.isNotBlank() }
        ?: LocalDate.now().format(DateTimeFormatter.ISO_LOCAL_DATE)

    val canSelectSender = context?.canSelectSender == true
    val hasValidReason = isCooldown || taskAssignment.trim().isNotEmpty() || selectedTagId != null
    val canSubmit = selectedPupil != null &&
        selectedTeacherId != null &&
        canSelectSender &&
        hasValidReason &&
        !isSubmitting

    fun executeSubmit(confirmDuplicateDay: Boolean) {
        val pupil = selectedPupil ?: return
        val teacherId = selectedTeacherId ?: return
        if (!canSelectSender) {
            submitError = "Im Ansichtsmodus können keine Einträge gespeichert werden."
            return
        }
        val cleanTask = taskAssignment.trim()
        if (!isCooldown && cleanTask.isEmpty() && selectedTagId == null) {
            submitError = "Bitte wählen Sie einen Verhaltenstag oder geben Sie einen Arbeitsauftrag ein."
            return
        }

        isSubmitting = true
        submitError = null
        scope.launch {
            try {
                if (isCooldown) {
                    api.sendToCooldown(
                        pupilId = pupil.id,
                        classId = pupil.classId,
                        note = cleanTask.ifEmpty { null },
                        tagId = selectedTagId,
                        sentByTeacherId = teacherId,
                        arrived = arrivedImmediately,
                        pupilName = pupil.fullName,
                        className = pupil.className,
                        enqueueOffline = false,
                    )
                } else {
                    api.sendToTimeout(
                        pupilId = pupil.id,
                        classId = pupil.classId,
                        taskAssignment = cleanTask,
                        tagId = selectedTagId,
                        sentByTeacherId = teacherId,
                        arrived = arrivedImmediately,
                        confirmDuplicateDay = confirmDuplicateDay,
                        pupilName = pupil.fullName,
                        className = pupil.className,
                        enqueueOffline = false,
                    )
                }
                Haptics.run { view.notify(true) }
                onCreated()
                onDismiss()
            } catch (e: ApiException.ServerError) {
                Haptics.run { view.notify(false) }
                if (e.status == 409 && e.code == "TIMEOUT_SAME_DAY_EXISTS") {
                    val incidents = e.existingIncidents.ifEmpty { sameDayIncidents }
                    viewModel.updateSameDayIncidents(incidents)
                    duplicatePrompt = formatSameDayIncidentsPrompt(
                        pupilName = pupil.fullName,
                        dateStr = dateKey,
                        incidents = incidents,
                    )
                } else {
                    submitError = e.localizedMessage ?: "Eintrag konnte nicht gespeichert werden."
                }
            } catch (e: Exception) {
                Haptics.run { view.notify(false) }
                submitError = e.localizedMessage ?: "Eintrag konnte nicht gespeichert werden."
            } finally {
                isSubmitting = false
            }
        }
    }

    fun handlePrimaryAction() {
        val pupil = selectedPupil ?: return
        if (!isCooldown && sameDayIncidents.isNotEmpty()) {
            duplicatePrompt = formatSameDayIncidentsPrompt(
                pupilName = pupil.fullName,
                dateStr = dateKey,
                incidents = sameDayIncidents,
            )
            return
        }
        executeSubmit(confirmDuplicateDay = false)
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(SmileSurfaceCard),
    ) {
        // Top Bar
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(
                "Schüler*in in Lernwerkstatt eintragen",
                color = Color.White,
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.weight(1f),
            )
            IconButton(
                onClick = { if (!isSubmitting) onDismiss() },
                enabled = !isSubmitting,
            ) {
                Icon(
                    Icons.Default.Close,
                    contentDescription = "Schließen",
                    tint = Color.White.copy(alpha = 0.7f),
                )
            }
        }

        when {
            isLoadingContext && context == null -> {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 40.dp, horizontal = 16.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                        Text(
                            "Schülerliste & Stundenplan werden geladen…",
                            color = Color.White.copy(alpha = 0.75f),
                            fontSize = 13.sp,
                        )
                    }
                }
            }

            loadError != null && context == null -> {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(16.dp)
                        .background(Color(0xFF93000A).copy(alpha = 0.25f), RoundedCornerShape(16.dp))
                        .border(1.dp, Color(0xFFF87171).copy(alpha = 0.45f), RoundedCornerShape(16.dp))
                        .padding(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Icon(
                        Icons.Default.Warning,
                        contentDescription = null,
                        tint = Color(0xFFF87171),
                        modifier = Modifier.size(20.dp),
                    )
                    Text(
                        loadError,
                        color = Color(0xFFFFDAD6),
                        fontSize = 13.sp,
                        modifier = Modifier.weight(1f),
                    )
                    Button(
                        onClick = {
                            scope.launch {
                                viewModel.loadIntakeContext(existingBehaviorTags = initialBehaviorTags)
                            }
                        },
                        colors = ButtonDefaults.buttonColors(
                            containerColor = IntakeSurfaceHigh,
                            contentColor = Color.White,
                        ),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                    ) {
                        Text("Erneut laden", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }

            selectedPupil == null -> {
                // Step 1: Search & pick pupil
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Text(
                        "Schüler*in suchen – Klasse und Lehrkraft laut aktueller Stunde werden automatisch vorgeschlagen.",
                        color = Color.White.copy(alpha = 0.7f),
                        fontSize = 13.sp,
                    )
                    OutlinedTextField(
                        value = searchQuery,
                        onValueChange = { searchQuery = it },
                        placeholder = { Text("Name oder Klasse eingeben (z. B. Lukas, 3a)…", fontSize = 13.sp) },
                        leadingIcon = {
                            Icon(
                                Icons.Default.Search,
                                contentDescription = null,
                                modifier = Modifier.size(18.dp),
                            )
                        },
                        trailingIcon = {
                            if (searchQuery.isNotEmpty()) {
                                IconButton(onClick = { searchQuery = "" }) {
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

                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 140.dp, max = 300.dp)
                            .clip(RoundedCornerShape(16.dp))
                            .background(IntakeSurfaceDeep)
                            .border(1.dp, IntakeOutline.copy(alpha = 0.6f), RoundedCornerShape(16.dp)),
                    ) {
                        if (filteredPupils.isEmpty()) {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(24.dp),
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(
                                    "Keine passenden Schüler*innen gefunden.",
                                    color = Color.White.copy(alpha = 0.6f),
                                    fontSize = 13.sp,
                                )
                            }
                        } else {
                            LazyColumn {
                                items(filteredPupils, key = { it.id }) { pupil ->
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .clickable {
                                                selectedPupil = pupil
                                                teacherManuallyEdited = false
                                                submitError = null
                                            }
                                            .padding(horizontal = 14.dp, vertical = 12.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                    ) {
                                        Text(
                                            pupil.fullName,
                                            color = Color.White,
                                            fontSize = 14.sp,
                                            fontWeight = FontWeight.SemiBold,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier.weight(1f),
                                        )
                                        Spacer(Modifier.width(8.dp))
                                        Text(
                                            "Klasse ${pupil.className}",
                                            color = Color.White.copy(alpha = 0.8f),
                                            fontSize = 11.sp,
                                            fontWeight = FontWeight.Bold,
                                            modifier = Modifier
                                                .background(IntakeSurfaceHigh, CircleShape)
                                                .padding(horizontal = 10.dp, vertical = 4.dp),
                                        )
                                    }
                                    HorizontalDivider(color = IntakeOutline.copy(alpha = 0.35f))
                                }
                            }
                        }
                    }

                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = 4.dp, bottom = 16.dp),
                        horizontalArrangement = Arrangement.End,
                    ) {
                        OutlinedButton(onClick = onDismiss) {
                            Text("Abbrechen")
                        }
                    }
                }
            }

            else -> {
                val pupil = selectedPupil!!
                // Step 2: Intake Form matching approved Stitch design
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .weight(1f, fill = false)
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = 16.dp, vertical = 4.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    // 1. Selected Pupil Card
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(16.dp))
                            .background(SmileSurfaceRow)
                            .border(1.dp, IntakeOutline.copy(alpha = 0.6f), RoundedCornerShape(16.dp))
                            .padding(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Box(
                            modifier = Modifier
                                .size(40.dp)
                                .background(IntakeSurfaceHigh, CircleShape)
                                .border(1.dp, IntakeOutline.copy(alpha = 0.5f), CircleShape),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                pupilInitials(pupil.fullName),
                                color = IntakeAmberSoft,
                                fontSize = 14.sp,
                                fontWeight = FontWeight.Bold,
                            )
                        }
                        Column(
                            modifier = Modifier.weight(1f),
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Text(
                                pupil.fullName,
                                color = Color.White,
                                fontSize = 16.sp,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Text(
                                "Klasse ${pupil.className}",
                                color = Color.White.copy(alpha = 0.8f),
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                                modifier = Modifier
                                    .background(IntakeSurfaceHigh, CircleShape)
                                    .padding(horizontal = 8.dp, vertical = 2.dp),
                            )
                        }
                        OutlinedButton(
                            onClick = {
                                selectedPupil = null
                                teacherManuallyEdited = false
                                submitError = null
                                viewModel.clearSameDayIncidents()
                            },
                            shape = RoundedCornerShape(12.dp),
                            border = BorderStroke(1.dp, IntakeOutline),
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                        ) {
                            Text("Ändern", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }

                    // 2. Proactive Same-Day Warning Banner
                    if (!isCooldown && (isCheckingSameDay || sameDayIncidents.isNotEmpty())) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(16.dp))
                                .background(IntakeAmber.copy(alpha = 0.14f))
                                .border(1.dp, IntakeAmberSoft.copy(alpha = 0.45f), RoundedCornerShape(16.dp))
                                .padding(12.dp),
                            verticalAlignment = Alignment.Top,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Icon(
                                Icons.Default.Warning,
                                contentDescription = null,
                                tint = IntakeAmberSoft,
                                modifier = Modifier
                                    .padding(top = 2.dp)
                                    .size(18.dp),
                            )
                            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                if (isCheckingSameDay) {
                                    Text(
                                        "Prüfe heutige Meldungen…",
                                        color = Color.White.copy(alpha = 0.8f),
                                        fontSize = 12.sp,
                                    )
                                } else {
                                    val prompt = formatSameDayIncidentsPrompt(
                                        pupilName = pupil.fullName,
                                        dateStr = dateKey,
                                        incidents = sameDayIncidents,
                                    )
                                    Text(
                                        "Heute bereits ${sameDayIncidents.size}× für Time-Out gemeldet",
                                        color = IntakeAmberSoft,
                                        fontSize = 13.sp,
                                        fontWeight = FontWeight.SemiBold,
                                    )
                                    if (prompt.summaryLine.isNotEmpty()) {
                                        Text(
                                            prompt.summaryLine,
                                            color = Color.White.copy(alpha = 0.78f),
                                            fontSize = 12.sp,
                                        )
                                    }
                                }
                            }
                        }
                    }

                    if (!canSelectSender) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(14.dp))
                                .background(Color(0xFF93000A).copy(alpha = 0.25f))
                                .border(1.dp, Color(0xFFF87171).copy(alpha = 0.45f), RoundedCornerShape(14.dp))
                                .padding(12.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(Icons.Default.Warning, contentDescription = null, tint = Color(0xFFF87171), modifier = Modifier.size(16.dp))
                            Text(
                                "Im Ansichtsmodus können keine Einträge gespeichert werden.",
                                color = Color(0xFFFFDAD6),
                                fontSize = 12.sp,
                            )
                        }
                    }

                    submitError?.let { err ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(14.dp))
                                .background(Color(0xFF93000A).copy(alpha = 0.25f))
                                .border(1.dp, Color(0xFFF87171).copy(alpha = 0.45f), RoundedCornerShape(14.dp))
                                .padding(12.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(Icons.Default.Warning, contentDescription = null, tint = Color(0xFFF87171), modifier = Modifier.size(16.dp))
                            Text(err, color = Color(0xFFFFDAD6), fontSize = 12.sp)
                        }
                    }

                    // 3. Two-Column Picker Card + Timetable Info
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(16.dp))
                            .background(SmileSurfaceRow)
                            .border(1.dp, IntakeOutline.copy(alpha = 0.6f), RoundedCornerShape(16.dp))
                            .padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            // Period Picker
                            Box(modifier = Modifier.weight(1f)) {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(12.dp))
                                        .background(IntakeSurfaceDeep)
                                        .border(1.dp, IntakeOutline.copy(alpha = 0.6f), RoundedCornerShape(12.dp))
                                        .clickable { periodMenuExpanded = true }
                                        .padding(horizontal = 10.dp, vertical = 8.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            "Stunde (Vorschlag)",
                                            color = Color.White.copy(alpha = 0.6f),
                                            fontSize = 10.sp,
                                            fontWeight = FontWeight.SemiBold,
                                        )
                                        Text(
                                            "$selectedPeriod. Stunde",
                                            color = Color.White,
                                            fontSize = 14.sp,
                                            fontWeight = FontWeight.SemiBold,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                    Icon(
                                        Icons.Default.ExpandMore,
                                        contentDescription = null,
                                        tint = Color.White.copy(alpha = 0.65f),
                                        modifier = Modifier.size(18.dp),
                                    )
                                }
                                DropdownMenu(
                                    expanded = periodMenuExpanded,
                                    onDismissRequest = { periodMenuExpanded = false },
                                ) {
                                    (1..10).forEach { p ->
                                        DropdownMenuItem(
                                            text = { Text("$p. Stunde") },
                                            onClick = {
                                                selectedPeriod = p
                                                teacherManuallyEdited = false
                                                periodMenuExpanded = false
                                            },
                                        )
                                    }
                                }
                            }

                            // Teacher Picker
                            Box(modifier = Modifier.weight(1.25f)) {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(12.dp))
                                        .background(IntakeSurfaceDeep)
                                        .border(1.dp, IntakeOutline.copy(alpha = 0.6f), RoundedCornerShape(12.dp))
                                        .clickable { teacherMenuExpanded = true }
                                        .padding(horizontal = 10.dp, vertical = 8.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            "Sendende Lehrkraft",
                                            color = Color.White.copy(alpha = 0.6f),
                                            fontSize = 10.sp,
                                            fontWeight = FontWeight.SemiBold,
                                        )
                                        Text(
                                            selectedTeacher?.let { "${it.shortName} — ${it.fullName}" }
                                                ?: "Lehrkraft wählen…",
                                            color = Color.White,
                                            fontSize = 14.sp,
                                            fontWeight = FontWeight.SemiBold,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                    Icon(
                                        Icons.Default.ExpandMore,
                                        contentDescription = null,
                                        tint = Color.White.copy(alpha = 0.65f),
                                        modifier = Modifier.size(18.dp),
                                    )
                                }
                                DropdownMenu(
                                    expanded = teacherMenuExpanded,
                                    onDismissRequest = { teacherMenuExpanded = false },
                                ) {
                                    context?.teachers.orEmpty().forEach { teacher ->
                                        DropdownMenuItem(
                                            text = { Text("${teacher.shortName} — ${teacher.fullName}") },
                                            onClick = {
                                                selectedTeacherId = teacher.id
                                                teacherManuallyEdited = true
                                                teacherMenuExpanded = false
                                            },
                                        )
                                    }
                                }
                            }
                        }

                        // Compact Timetable Info Row
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Icon(
                                Icons.AutoMirrored.Filled.MenuBook,
                                contentDescription = null,
                                tint = IntakeBlue,
                                modifier = Modifier.size(16.dp),
                            )
                            val hintText = if (matchingLesson != null) {
                                val subject = matchingLesson.subjectName?.takeIf { it.isNotBlank() }
                                    ?: matchingLesson.subjectCode
                                val room = matchingLesson.room?.takeIf { it.isNotBlank() }?.let { " ($it)" }.orEmpty()
                                val suffix = if (teacherManuallyEdited) " — manuell angepasst" else " — automatisch vorgeschlagen"
                                "Stundenplan ($selectedPeriod. Std): ${matchingLesson.teacherShort} · $subject$room$suffix"
                            } else {
                                "Kein Stundenplan-Eintrag für Klasse ${pupil.className} in der $selectedPeriod. Stunde gefunden. Lehrkraft bei Bedarf anpassen."
                            }
                            Text(
                                hintText,
                                color = if (matchingLesson != null) IntakeBlue else Color.White.copy(alpha = 0.7f),
                                fontSize = 12.sp,
                                lineHeight = 16.sp,
                            )
                        }
                    }

                    // 4. Two-Button Segmented Toggle (Time-Out / Cool-Down)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        val timeoutSelected = !isCooldown
                        Row(
                            modifier = Modifier
                                .weight(1f)
                                .clip(RoundedCornerShape(12.dp))
                                .background(if (timeoutSelected) IntakeAmber.copy(alpha = 0.16f) else SmileSurfaceRow)
                                .border(
                                    1.dp,
                                    if (timeoutSelected) IntakeAmberSoft else IntakeOutline.copy(alpha = 0.6f),
                                    RoundedCornerShape(12.dp),
                                )
                                .clickable {
                                    isCooldown = false
                                    selectedTagId = null
                                }
                                .padding(vertical = 12.dp, horizontal = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.Center,
                        ) {
                            Icon(
                                Icons.Default.Schedule,
                                contentDescription = null,
                                tint = if (timeoutSelected) IntakeAmberSoft else Color.White.copy(alpha = 0.65f),
                                modifier = Modifier.size(18.dp),
                            )
                            Spacer(Modifier.width(6.dp))
                            Text(
                                "Time-Out",
                                color = if (timeoutSelected) IntakeAmberSoft else Color.White.copy(alpha = 0.7f),
                                fontSize = 14.sp,
                                fontWeight = FontWeight.Bold,
                            )
                        }

                        val cooldownSelected = isCooldown
                        Row(
                            modifier = Modifier
                                .weight(1f)
                                .clip(RoundedCornerShape(12.dp))
                                .background(if (cooldownSelected) IntakeBlue.copy(alpha = 0.16f) else SmileSurfaceRow)
                                .border(
                                    1.dp,
                                    if (cooldownSelected) IntakeBlue else IntakeOutline.copy(alpha = 0.6f),
                                    RoundedCornerShape(12.dp),
                                )
                                .clickable {
                                    isCooldown = true
                                    selectedTagId = null
                                }
                                .padding(vertical = 12.dp, horizontal = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.Center,
                        ) {
                            Icon(
                                Icons.Default.AcUnit,
                                contentDescription = null,
                                tint = if (cooldownSelected) IntakeBlue else Color.White.copy(alpha = 0.65f),
                                modifier = Modifier.size(18.dp),
                            )
                            Spacer(Modifier.width(6.dp))
                            Text(
                                "Cool-Down",
                                color = if (cooldownSelected) IntakeBlue else Color.White.copy(alpha = 0.7f),
                                fontSize = 14.sp,
                                fontWeight = FontWeight.Bold,
                            )
                        }
                    }

                    // 5. Behavior Tag Chips & Multiline Text Field
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(16.dp))
                            .background(SmileSurfaceRow)
                            .border(1.dp, IntakeOutline.copy(alpha = 0.6f), RoundedCornerShape(16.dp))
                            .padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        BehaviorTagGrid(
                            targetType = if (isCooldown) "cooldown" else "timeout",
                            tags = behaviorTags,
                            selectedTagId = selectedTagId,
                            accentColor = if (isCooldown) IntakeBlue else IntakeAmberSoft,
                            onSelectTag = { selectedTagId = it },
                        )

                        val taskLabel = when {
                            isCooldown -> "Grund / Notiz (optional)"
                            selectedTagId != null -> "Arbeitsauftrag / Zusatznotiz (optional bei gewähltem Tag)"
                            else -> "Arbeitsauftrag / Zusatznotiz (erforderlich)"
                        }
                        OutlinedTextField(
                            value = taskAssignment,
                            onValueChange = { if (it.length <= 2000) taskAssignment = it },
                            label = { Text(taskLabel, fontSize = 12.sp) },
                            placeholder = {
                                Text(
                                    if (isCooldown) "z. B. Kurze Beruhigungspause…" else "Arbeitsblatt S. 18 erledigen…",
                                    fontSize = 13.sp,
                                )
                            },
                            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                            modifier = Modifier.fillMaxWidth(),
                            minLines = 2,
                            maxLines = 4,
                        )
                    }

                    // 6. Arrival Toggle Card
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(16.dp))
                            .background(SmileSurfaceRow)
                            .border(1.dp, IntakeOutline.copy(alpha = 0.6f), RoundedCornerShape(16.dp))
                            .clickable { arrivedImmediately = !arrivedImmediately }
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Row(
                            modifier = Modifier.weight(1f),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Icon(
                                Icons.Default.CheckCircle,
                                contentDescription = null,
                                tint = if (arrivedImmediately) IntakeEmerald else IntakeAmber,
                                modifier = Modifier.size(20.dp),
                            )
                            Text(
                                if (arrivedImmediately) "Direkt als „Im Raum“ einchecken" else "Als „Unterwegs“ eintragen",
                                color = Color.White,
                                fontSize = 14.sp,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                        Switch(
                            checked = arrivedImmediately,
                            onCheckedChange = { arrivedImmediately = it },
                            colors = SwitchDefaults.colors(
                                checkedThumbColor = Color(0xFF003824),
                                checkedTrackColor = IntakeEmerald,
                            ),
                        )
                    }

                    Spacer(Modifier.height(4.dp))
                }

                // Sticky Bottom Action Bar
                HorizontalDivider(color = IntakeOutline.copy(alpha = 0.5f))
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(SmileSurfaceCard)
                        .padding(horizontal = 16.dp, vertical = 12.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OutlinedButton(
                        onClick = onDismiss,
                        enabled = !isSubmitting,
                        shape = RoundedCornerShape(12.dp),
                        border = BorderStroke(1.dp, IntakeOutline),
                        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
                    ) {
                        Text("Abbrechen", color = Color.White, fontWeight = FontWeight.SemiBold)
                    }
                    Button(
                        onClick = { handlePrimaryAction() },
                        enabled = canSubmit,
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = if (isCooldown) IntakeBlue else IntakeAmber,
                            contentColor = if (isCooldown) Color(0xFF001E2C) else Color(0xFF2A1700),
                        ),
                        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
                    ) {
                        if (isSubmitting) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(18.dp),
                                strokeWidth = 2.dp,
                                color = if (isCooldown) Color(0xFF001E2C) else Color(0xFF2A1700),
                            )
                            Spacer(Modifier.width(8.dp))
                            Text("Speichere…", fontWeight = FontWeight.Bold)
                        } else {
                            Text(
                                if (arrivedImmediately) "Im Raum eintragen" else "Als unterwegs eintragen",
                                fontWeight = FontWeight.Bold,
                            )
                        }
                    }
                }
            }
        }
    }

    duplicatePrompt?.let { prompt ->
        SameDayDuplicateConfirmDialog(
            prompt = prompt,
            isSubmitting = isSubmitting,
            onCancelSameIncident = { duplicatePrompt = null },
            onConfirmAdditionalIncident = {
                duplicatePrompt = null
                executeSubmit(confirmDuplicateDay = true)
            },
        )
    }
}
