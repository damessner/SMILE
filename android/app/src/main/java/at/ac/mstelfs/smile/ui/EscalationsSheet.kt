package at.ac.mstelfs.smile.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.CalendarToday
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberTimePickerState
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import at.ac.mstelfs.smile.data.EscalationContactChannel
import at.ac.mstelfs.smile.data.EscalationLimits
import at.ac.mstelfs.smile.data.EscalationStatus
import at.ac.mstelfs.smile.data.TimeoutEscalationItem
import at.ac.mstelfs.smile.ui.theme.smileColors
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneOffset

private data class EscalationSheetColors(
    val surface: Color,
    val cardBg: Color,
    val inputBg: Color,
    val outline: Color,
    val primary: Color,
    val primaryText: Color,
    val onPrimary: Color,
    val emerald: Color,
    val emeraldText: Color,
    val onEmerald: Color,
    val errorContainer: Color,
    val onErrorContainer: Color,
    val errorAccent: Color,
    val mutedText: Color,
    val onSurface: Color,
    val idleDotBg: Color,
)

@Composable
private fun rememberEscalationColors(): EscalationSheetColors {
    val c = MaterialTheme.smileColors
    return if (c.isDark) {
        EscalationSheetColors(
            surface = Color(0xFF152031),
            cardBg = Color(0xFF1F2A3C),
            inputBg = Color(0xFF111C2D),
            outline = Color(0xFF424754),
            primary = Color(0xFF4D8EFF),
            primaryText = Color(0xFFADC6FF),
            onPrimary = Color(0xFF00285D),
            emerald = Color(0xFF00A572),
            emeraldText = Color(0xFF4EDEA3),
            onEmerald = Color(0xFF00311F),
            errorContainer = Color(0xFF93000A),
            onErrorContainer = Color(0xFFFFDAD6),
            errorAccent = Color(0xFFFF5451),
            mutedText = Color(0xFFC2C6D6),
            onSurface = Color(0xFFD8E3FB),
            idleDotBg = Color(0xFF2A3548),
        )
    } else {
        EscalationSheetColors(
            surface = c.sheetSurface,
            cardBg = c.sheetCard,
            inputBg = c.surfaceSubtle,
            outline = c.hairlineStrong,
            primary = c.blue,
            primaryText = c.blue,
            onPrimary = Color.White,
            emerald = c.green,
            emeraldText = c.green,
            onEmerald = Color.White,
            errorContainer = Color(0xFFFFE4E6),
            onErrorContainer = Color(0xFF9F1239),
            errorAccent = c.red,
            mutedText = c.textSecondary,
            onSurface = c.textPrimary,
            idleDotBg = c.surfaceSubtle,
        )
    }
}

private val SheetSurface: Color @Composable get() = rememberEscalationColors().surface
private val SheetCardBg: Color @Composable get() = rememberEscalationColors().cardBg
private val SheetInputBg: Color @Composable get() = rememberEscalationColors().inputBg
private val SheetOutline: Color @Composable get() = rememberEscalationColors().outline
private val SheetPrimary: Color @Composable get() = rememberEscalationColors().primary
private val SheetPrimaryText: Color @Composable get() = rememberEscalationColors().primaryText
private val SheetOnPrimary: Color @Composable get() = rememberEscalationColors().onPrimary
private val SheetEmerald: Color @Composable get() = rememberEscalationColors().emerald
private val SheetEmeraldText: Color @Composable get() = rememberEscalationColors().emeraldText
private val SheetOnEmerald: Color @Composable get() = rememberEscalationColors().onEmerald
private val SheetErrorContainer: Color @Composable get() = rememberEscalationColors().errorContainer
private val SheetOnErrorContainer: Color @Composable get() = rememberEscalationColors().onErrorContainer
private val SheetErrorAccent: Color @Composable get() = rememberEscalationColors().errorAccent
private val SheetMutedText: Color @Composable get() = rememberEscalationColors().mutedText
private val SheetOnSurface: Color @Composable get() = rememberEscalationColors().onSurface
private val SheetIdleDotBg: Color @Composable get() = rememberEscalationColors().idleDotBg

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun EscalationsSheetContent(
    viewModel: EscalationsViewModel,
    isReadOnly: Boolean,
    readOnlyUsername: String?,
    onPendingCountChanged: (Int) -> Unit,
    onForbidden: () -> Unit,
    onDismiss: () -> Unit,
) {
    val uiState by viewModel.uiState.collectAsState()
    val scope = rememberCoroutineScope()
    val view = LocalView.current

    var pickerTargetItem by remember { mutableStateOf<TimeoutEscalationItem?>(null) }

    LaunchedEffect(viewModel) {
        val count = viewModel.loadData()
        if (count != null) {
            onPendingCountChanged(count)
        }
    }

    LaunchedEffect(uiState.isForbidden) {
        if (uiState.isForbidden) {
            onForbidden()
        }
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .fillMaxHeight(0.92f)
            .background(SheetSurface),
    ) {
        // Sheet Header: "Mahnungen" + "Fertig"
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = "Mahnungen",
                color = SheetOnSurface,
                fontSize = 22.sp,
                fontWeight = FontWeight.SemiBold,
            )
            TextButton(
                onClick = onDismiss,
                modifier = Modifier.heightIn(min = 44.dp),
            ) {
                Text(
                    text = "Fertig",
                    color = SheetPrimaryText,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Medium,
                )
            }
        }

        // Read-only viewAs banner
        if (isReadOnly) {
            val colors = MaterialTheme.smileColors
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(colors.orange.copy(alpha = if (colors.isDark) 0.22f else 0.14f))
                    .padding(horizontal = 16.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(
                    Icons.Default.Warning,
                    contentDescription = null,
                    tint = colors.orange,
                    modifier = Modifier.size(16.dp),
                )
                Text(
                    text = "Ansicht als ${readOnlyUsername ?: "anderes Konto"} — schreibgeschützt. Änderungen sind deaktiviert.",
                    color = if (colors.isDark) Color.White else colors.orange,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium,
                )
            }
        }

        // Three-part Segmented Control
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 8.dp)
                .clip(RoundedCornerShape(10.dp))
                .background(SheetInputBg)
                .border(1.dp, SheetOutline, RoundedCornerShape(10.dp))
                .padding(4.dp),
        ) {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                val tabs = listOf(
                    EscalationTab.Open to "Offen (${uiState.openItems.size})",
                    EscalationTab.InProgress to "In Bearbeitung (${uiState.inProgressItems.size})",
                    EscalationTab.Completed to "Erledigt (${uiState.handledEscalations.size})",
                )
                tabs.forEach { (tab, label) ->
                    val selected = uiState.activeTab == tab
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(7.dp))
                            .background(if (selected) SheetPrimary else Color.Transparent)
                            .clickable { viewModel.selectTab(tab) }
                            .padding(vertical = 8.dp, horizontal = 4.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = label,
                            color = if (selected) SheetOnPrimary else SheetMutedText,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
        }

        // Error banner (preserves drafts and offers retry)
        uiState.errorMessage?.let { error ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 4.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(SheetErrorContainer.copy(alpha = 0.85f))
                    .border(1.dp, SheetErrorAccent.copy(alpha = 0.5f), RoundedCornerShape(10.dp))
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(
                    Icons.Default.Warning,
                    contentDescription = null,
                    tint = SheetOnErrorContainer,
                    modifier = Modifier.size(18.dp),
                )
                Text(
                    text = error,
                    color = SheetOnErrorContainer,
                    fontSize = 12.sp,
                    modifier = Modifier.weight(1f),
                )
                TextButton(
                    onClick = {
                        scope.launch {
                            val count = viewModel.loadData()
                            if (count != null) onPendingCountChanged(count)
                        }
                    },
                    enabled = !uiState.isLoading,
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                ) {
                    Text(
                        text = "Erneut versuchen",
                        color = SheetOnErrorContainer,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Bold,
                    )
                }
            }
        }

        // Content List
        val activeItems = when (uiState.activeTab) {
            EscalationTab.Open -> uiState.openItems
            EscalationTab.InProgress -> uiState.inProgressItems
            EscalationTab.Completed -> uiState.handledEscalations
        }

        if (uiState.isLoading && !uiState.hasLoaded) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f),
                contentAlignment = Alignment.Center,
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    CircularProgressIndicator(color = SheetPrimary)
                    Text("Lade Time-Out-Eskalationen…", color = SheetMutedText, fontSize = 13.sp)
                }
            }
        } else if (activeItems.isEmpty()) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f)
                    .padding(24.dp),
                contentAlignment = Alignment.Center,
            ) {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Icon(
                        Icons.Default.CheckCircle,
                        contentDescription = null,
                        tint = SheetEmerald,
                        modifier = Modifier.size(40.dp),
                    )
                    Text(
                        text = when (uiState.activeTab) {
                            EscalationTab.Open -> "Keine offenen Time-Out-Eskalationen"
                            EscalationTab.InProgress -> "Keine Eskalationen in Bearbeitung"
                            EscalationTab.Completed -> "Noch keine erledigten Vereinbarungen"
                        },
                        color = SheetOnSurface,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Text(
                        text = when (uiState.activeTab) {
                            EscalationTab.Open -> "Alle Schüler*innen mit mindestens 3 Time-Outs wurden bereits bearbeitet."
                            EscalationTab.InProgress -> "Speichern Sie einen Elternkontakt oder Nachholtermin unter „Offen“."
                            EscalationTab.Completed -> "Abgeschlossene Elternvereinbarungen erscheinen hier."
                        },
                        color = SheetMutedText,
                        fontSize = 13.sp,
                    )
                }
            }
        } else {
            LazyColumn(
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f),
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 28.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                items(activeItems, key = { it.stableKey }) { item ->
                    if (uiState.activeTab == EscalationTab.Completed) {
                        CompletedEscalationCard(
                            item = item,
                            draft = uiState.draftFor(item),
                            isEditing = uiState.editingCompletedKey == item.stableKey,
                            isReopening = uiState.reopeningCompletedKey == item.stableKey,
                            isSubmitting = uiState.submittingKey == item.stableKey,
                            isReadOnly = isReadOnly,
                            onToggleEdit = { viewModel.toggleEditingCompleted(item) },
                            onToggleReopen = { viewModel.toggleReopeningCompleted(item) },
                            onCancel = { viewModel.cancelCompletedEditors() },
                            onUpdateDraft = { transform -> viewModel.updateDraft(item, transform) },
                            onOpenDatePicker = { pickerTargetItem = item },
                            onSaveCompletedEdit = {
                                scope.launch {
                                    val ok = viewModel.saveProgress(item, preserveCompleted = true)
                                    if (ok) {
                                        Haptics.run { view.notify(true) }
                                        onPendingCountChanged(viewModel.uiState.value.totalPendingCount)
                                    }
                                }
                            },
                            onConfirmReopen = {
                                scope.launch {
                                    val ok = viewModel.reopenEscalation(item)
                                    if (ok) {
                                        Haptics.run { view.notify(true) }
                                        onPendingCountChanged(viewModel.uiState.value.totalPendingCount)
                                    }
                                }
                            },
                        )
                    } else {
                        ActiveEscalationCard(
                            item = item,
                            draft = uiState.draftFor(item),
                            isExpanded = item.stableKey in uiState.expandedKeys,
                            isSubmitting = uiState.submittingKey == item.stableKey,
                            isReadOnly = isReadOnly,
                            onToggleExpanded = { viewModel.toggleExpanded(item) },
                            onUpdateDraft = { transform -> viewModel.updateDraft(item, transform) },
                            onOpenDatePicker = { pickerTargetItem = item },
                            onSave = {
                                scope.launch {
                                    val ok = viewModel.saveProgress(item, forceCompleted = false)
                                    if (ok) {
                                        Haptics.run { view.notify(true) }
                                        onPendingCountChanged(viewModel.uiState.value.totalPendingCount)
                                    }
                                }
                            },
                            onComplete = {
                                scope.launch {
                                    val ok = viewModel.saveProgress(item, forceCompleted = true)
                                    if (ok) {
                                        Haptics.run { view.notify(true) }
                                        onPendingCountChanged(viewModel.uiState.value.totalPendingCount)
                                    }
                                }
                            },
                        )
                    }
                }
            }
        }
    }

    // Vienna-timezone Date & Time Picker Dialog
    pickerTargetItem?.let { target ->
        val draft = uiState.draftFor(target)
        ViennaDateTimePickerDialog(
            initialDateTime = draft.scheduledForVienna
                ?: LocalDateTime.now(VIENNA_ZONE).plusDays(1).withHour(14).withMinute(0).withSecond(0).withNano(0),
            onDismiss = { pickerTargetItem = null },
            onConfirm = { picked ->
                viewModel.updateDraft(target) { it.copy(scheduledForVienna = picked) }
                pickerTargetItem = null
            },
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ActiveEscalationCard(
    item: TimeoutEscalationItem,
    draft: EscalationDraft,
    isExpanded: Boolean,
    isSubmitting: Boolean,
    isReadOnly: Boolean,
    onToggleExpanded: () -> Unit,
    onUpdateDraft: ((EscalationDraft) -> EscalationDraft) -> Unit,
    onOpenDatePicker: () -> Unit,
    onSave: () -> Unit,
    onComplete: () -> Unit,
) {
    var showHistory by remember(item.stableKey) { mutableStateOf(false) }

    Surface(
        color = SheetCardBg,
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(1.dp, SheetOutline),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            // Card Header
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.Top,
            ) {
                Text(
                    text = "${item.pupilName} · Klasse ${item.className}",
                    color = SheetOnSurface,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.weight(1f).padding(end = 8.dp),
                )
                Box(
                    modifier = Modifier
                        .clip(CircleShape)
                        .background(SheetErrorContainer)
                        .padding(horizontal = 10.dp, vertical = 4.dp),
                ) {
                    Text(
                        text = "${item.milestoneCount}. Time-Out erreicht",
                        color = SheetOnErrorContainer,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }

            if (!isExpanded) {
                // Collapsed row matching Stitch mockup: compact 3-step indicator + Bearbeiten button
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    CompactLifecycleIndicator(
                        item = item,
                        modifier = Modifier.weight(1f),
                    )
                    OutlinedButton(
                        onClick = onToggleExpanded,
                        border = BorderStroke(1.dp, SheetOutline),
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.heightIn(min = 44.dp),
                    ) {
                        Text("Bearbeiten", color = SheetPrimaryText, fontWeight = FontWeight.Medium)
                    }
                }
            } else {
                // Expanded 3-step labeled stepper
                LabeledLifecycleStepper(item = item)

                // Reopen banner if previously reopened
                if (!item.reopenedAt.isNullOrBlank()) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(8.dp))
                            .background(SheetPrimary.copy(alpha = 0.14f))
                            .padding(horizontal = 10.dp, vertical = 8.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(
                            Icons.Default.Refresh,
                            contentDescription = null,
                            tint = SheetPrimaryText,
                            modifier = Modifier.size(16.dp),
                        )
                        val info = buildString {
                            append("Wieder geöffnet am ${formatViennaDateTime(item.reopenedAt)}")
                            if (!item.reopenedByShort.isNullOrBlank()) append(" von ${item.reopenedByShort}")
                            if (!item.reopenReason.isNullOrBlank()) append(" · Grund: ${item.reopenReason}")
                        }
                        Text(info, color = SheetPrimaryText, fontSize = 11.sp)
                    }
                }

                // Pupil Timeout History (collapsible)
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(SheetInputBg)
                        .border(1.dp, SheetOutline.copy(alpha = 0.7f), RoundedCornerShape(10.dp)),
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { showHistory = !showHistory }
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Icon(
                                Icons.Default.Description,
                                contentDescription = null,
                                tint = SheetPrimaryText,
                                modifier = Modifier.size(16.dp),
                            )
                            Text(
                                text = "Protokoll aller Time-Outs (${item.totalTimeouts})",
                                color = SheetOnSurface,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                        Text(
                            text = if (showHistory) "Ausblenden" else "Anzeigen",
                            color = SheetPrimaryText,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                        )
                    }
                    if (showHistory) {
                        HorizontalDivider(color = SheetOutline.copy(alpha = 0.6f))
                        if (item.timeoutsHistory.isEmpty()) {
                            Text(
                                text = "Keine Time-Out-Einträge im Verlauf gefunden.",
                                color = SheetMutedText,
                                fontSize = 12.sp,
                                modifier = Modifier.padding(12.dp),
                            )
                        } else {
                            Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
                                item.timeoutsHistory.forEachIndexed { index, row ->
                                    if (index > 0) {
                                        HorizontalDivider(
                                            color = SheetOutline.copy(alpha = 0.4f),
                                            modifier = Modifier.padding(vertical = 6.dp),
                                        )
                                    }
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    ) {
                                        Text(
                                            text = formatViennaDate(row.sentAt),
                                            color = SheetOnSurface,
                                            fontSize = 12.sp,
                                            fontWeight = FontWeight.Medium,
                                        )
                                        Text(
                                            text = "von ${row.sentByShort ?: "Unbekannt"}",
                                            color = SheetMutedText,
                                            fontSize = 11.sp,
                                        )
                                    }
                                    Text(
                                        text = "Auftrag: ${row.taskAssignment.ifBlank { "—" }}",
                                        color = SheetMutedText,
                                        fontSize = 12.sp,
                                    )
                                }
                            }
                        }
                    }
                }

                // Contact Channel Chip Row
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = "KONTAKTKANAL",
                            color = SheetMutedText,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                        // Attempt counter with +/- stepper
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            IconButton(
                                onClick = {
                                    onUpdateDraft {
                                        it.copy(
                                            contactAttempts = (it.contactAttempts - 1).coerceAtLeast(0),
                                            contactAttemptsModified = true,
                                        )
                                    }
                                },
                                enabled = !isReadOnly && !isSubmitting && draft.contactAttempts > 0,
                                modifier = Modifier.size(28.dp),
                            ) {
                                Icon(Icons.Default.Remove, contentDescription = "Versuch verringern", tint = SheetMutedText, modifier = Modifier.size(16.dp))
                            }
                            Text(
                                text = if (draft.contactAttempts == 1) "1 Versuch" else "${draft.contactAttempts} Versuche",
                                color = SheetOnSurface,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Medium,
                            )
                            IconButton(
                                onClick = {
                                    onUpdateDraft {
                                        it.copy(
                                            contactAttempts = (it.contactAttempts + 1).coerceAtMost(100),
                                            contactAttemptsModified = true,
                                        )
                                    }
                                },
                                enabled = !isReadOnly && !isSubmitting && draft.contactAttempts < 100,
                                modifier = Modifier.size(28.dp),
                            ) {
                                Icon(Icons.Default.Add, contentDescription = "Versuch hinzufügen", tint = SheetPrimaryText, modifier = Modifier.size(16.dp))
                            }
                        }
                    }

                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        EscalationContactChannel.entries.forEach { channel ->
                            val selected = draft.contactChannel == channel
                            Surface(
                                color = if (selected) SheetPrimary else SheetSurface,
                                shape = CircleShape,
                                border = if (selected) null else BorderStroke(1.dp, SheetOutline),
                                modifier = Modifier
                                    .heightIn(min = 36.dp)
                                    .clip(CircleShape)
                                    .clickable(enabled = !isReadOnly && !isSubmitting) {
                                        onUpdateDraft {
                                            it.copy(contactChannel = if (selected) null else channel)
                                        }
                                    },
                            ) {
                                Box(
                                    contentAlignment = Alignment.Center,
                                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 7.dp),
                                ) {
                                    Text(
                                        text = channel.label,
                                        color = if (selected) SheetOnPrimary else SheetMutedText,
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.Medium,
                                    )
                                }
                            }
                        }
                    }

                    Text(
                        text = if (!item.parentContactedAt.isNullOrBlank()) {
                            "Letzter Elternkontakt: ${formatViennaDateTime(item.parentContactedAt)}"
                        } else {
                            "Noch kein Elternkontakt protokolliert"
                        },
                        color = SheetMutedText,
                        fontSize = 11.sp,
                    )
                }

                // Follow-up Date Row (Vienna timezone)
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(SheetSurface)
                        .border(1.dp, SheetOutline, RoundedCornerShape(10.dp))
                        .clickable(enabled = !isReadOnly && !isSubmitting) { onOpenDatePicker() }
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Icon(
                            Icons.Default.CalendarToday,
                            contentDescription = null,
                            tint = SheetPrimaryText,
                            modifier = Modifier.size(18.dp),
                        )
                        Text("Nachholtermin", color = SheetMutedText, fontSize = 14.sp)
                    }
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(
                            text = draft.scheduledForVienna?.let {
                                formatViennaDateTime(viennaLocalDateTimeToUtcIso(it))
                            } ?: "Wählen…",
                            color = if (draft.scheduledForVienna != null) SheetOnSurface else SheetMutedText,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Medium,
                        )
                        if (draft.scheduledForVienna != null && !isReadOnly && !isSubmitting) {
                            IconButton(
                                onClick = { onUpdateDraft { it.copy(scheduledForVienna = null) } },
                                modifier = Modifier.size(28.dp),
                            ) {
                                Icon(
                                    Icons.Default.Close,
                                    contentDescription = "Nachholtermin entfernen",
                                    tint = SheetMutedText,
                                    modifier = Modifier.size(16.dp),
                                )
                            }
                        }
                    }
                }

                // Notes Input Box (max 2000 chars)
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    OutlinedTextField(
                        value = draft.notes,
                        onValueChange = { value ->
                            onUpdateDraft { it.copy(notes = value.take(EscalationLimits.MAX_NOTES_LENGTH)) }
                        },
                        enabled = !isReadOnly && !isSubmitting,
                        placeholder = { Text("Notizen zum Elterngespräch…", color = SheetMutedText, fontSize = 14.sp) },
                        minLines = 2,
                        maxLines = 4,
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedContainerColor = SheetSurface,
                            unfocusedContainerColor = SheetSurface,
                            disabledContainerColor = SheetSurface.copy(alpha = 0.6f),
                            focusedBorderColor = SheetPrimary,
                            unfocusedBorderColor = SheetOutline,
                            focusedTextColor = SheetOnSurface,
                            unfocusedTextColor = SheetOnSurface,
                            disabledTextColor = SheetMutedText,
                        ),
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.fillMaxWidth(),
                    )
                    if (draft.notes.length >= EscalationLimits.MAX_NOTES_LENGTH - 200) {
                        Text(
                            text = "${draft.notes.length} / ${EscalationLimits.MAX_NOTES_LENGTH}",
                            color = SheetMutedText,
                            fontSize = 11.sp,
                            modifier = Modifier.align(Alignment.End),
                        )
                    }
                }

                // Bottom Action Row: Speichern + Abschließen
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    OutlinedButton(
                        onClick = onSave,
                        enabled = !isReadOnly && !isSubmitting,
                        border = BorderStroke(1.dp, SheetOutline),
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier
                            .weight(1f)
                            .heightIn(min = 48.dp),
                    ) {
                        Text(
                            text = if (isSubmitting) "Speichere…" else "Speichern",
                            color = SheetOnSurface,
                            fontWeight = FontWeight.Medium,
                        )
                    }
                    Button(
                        onClick = onComplete,
                        enabled = !isReadOnly && !isSubmitting,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = SheetEmerald,
                            contentColor = SheetOnEmerald,
                        ),
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier
                            .weight(1f)
                            .heightIn(min = 48.dp),
                    ) {
                        Text(
                            text = if (isSubmitting) "Speichere…" else "Abschließen",
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                }

                // Collapse link
                TextButton(
                    onClick = onToggleExpanded,
                    modifier = Modifier.align(Alignment.End),
                ) {
                    Text("Ausblenden", color = SheetMutedText, fontSize = 12.sp)
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CompletedEscalationCard(
    item: TimeoutEscalationItem,
    draft: EscalationDraft,
    isEditing: Boolean,
    isReopening: Boolean,
    isSubmitting: Boolean,
    isReadOnly: Boolean,
    onToggleEdit: () -> Unit,
    onToggleReopen: () -> Unit,
    onCancel: () -> Unit,
    onUpdateDraft: ((EscalationDraft) -> EscalationDraft) -> Unit,
    onOpenDatePicker: () -> Unit,
    onSaveCompletedEdit: () -> Unit,
    onConfirmReopen: () -> Unit,
) {
    Surface(
        color = SheetCardBg,
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(1.dp, SheetOutline),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.Top,
            ) {
                Text(
                    text = "${item.pupilName} · Klasse ${item.className}",
                    color = SheetOnSurface,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.weight(1f).padding(end = 8.dp),
                )
                Box(
                    modifier = Modifier
                        .clip(CircleShape)
                        .background(SheetEmerald.copy(alpha = 0.2f))
                        .border(1.dp, SheetEmerald.copy(alpha = 0.5f), CircleShape)
                        .padding(horizontal = 10.dp, vertical = 4.dp),
                ) {
                    Text(
                        text = "${item.milestoneCount}. Time-Out erledigt",
                        color = SheetEmeraldText,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }

            LabeledLifecycleStepper(item = item)

            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    text = "Bearbeitet von ${item.handledByShort ?: "—"} · Abgeschlossen: ${formatViennaDateTime(item.completedAt ?: item.handledAt)}",
                    color = SheetMutedText,
                    fontSize = 12.sp,
                )
                if (!item.scheduledFor.isNullOrBlank()) {
                    Text(
                        text = "Nachholtermin: ${formatViennaDateTime(item.scheduledFor)}",
                        color = SheetMutedText,
                        fontSize = 12.sp,
                    )
                }
                item.resolvedContactChannel?.let { channel ->
                    Text(
                        text = "Kontakt: ${channel.label} (${item.contactAttempts} ${if (item.contactAttempts == 1) "Versuch" else "Versuche"})",
                        color = SheetMutedText,
                        fontSize = 12.sp,
                    )
                }
                if (!item.notes.isNullOrBlank()) {
                    Text(
                        text = "Notiz: ${item.notes}",
                        color = SheetOnSurface,
                        fontSize = 13.sp,
                    )
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                OutlinedButton(
                    onClick = onToggleEdit,
                    enabled = !isReadOnly && !isSubmitting,
                    border = BorderStroke(1.dp, SheetOutline),
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.weight(1f).heightIn(min = 44.dp),
                ) {
                    Icon(Icons.Default.Edit, contentDescription = null, modifier = Modifier.size(16.dp), tint = SheetOnSurface)
                    Spacer(Modifier.width(6.dp))
                    Text("Bearbeiten", color = SheetOnSurface, fontSize = 13.sp)
                }
                OutlinedButton(
                    onClick = onToggleReopen,
                    enabled = !isReadOnly && !isSubmitting,
                    border = BorderStroke(1.dp, SheetErrorAccent.copy(alpha = 0.55f)),
                    colors = ButtonDefaults.outlinedButtonColors(
                        containerColor = SheetErrorContainer.copy(alpha = 0.25f),
                        contentColor = SheetOnErrorContainer,
                    ),
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.weight(1f).heightIn(min = 44.dp),
                ) {
                    Icon(Icons.Default.History, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Wieder öffnen", fontSize = 13.sp)
                }
            }

            if (isEditing) {
                HorizontalDivider(color = SheetOutline.copy(alpha = 0.6f))
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    EscalationContactChannel.entries.forEach { channel ->
                        val selected = draft.contactChannel == channel
                        Surface(
                            color = if (selected) SheetPrimary else SheetSurface,
                            shape = CircleShape,
                            border = if (selected) null else BorderStroke(1.dp, SheetOutline),
                            modifier = Modifier
                                .heightIn(min = 36.dp)
                                .clip(CircleShape)
                                .clickable(enabled = !isReadOnly && !isSubmitting) {
                                    onUpdateDraft {
                                        it.copy(contactChannel = if (selected) null else channel)
                                    }
                                },
                        ) {
                            Box(
                                contentAlignment = Alignment.Center,
                                modifier = Modifier.padding(horizontal = 14.dp, vertical = 7.dp),
                            ) {
                                Text(
                                    text = channel.label,
                                    color = if (selected) SheetOnPrimary else SheetMutedText,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Medium,
                                )
                            }
                        }
                    }
                }
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(SheetSurface)
                        .border(1.dp, SheetOutline, RoundedCornerShape(10.dp))
                        .clickable(enabled = !isReadOnly && !isSubmitting) { onOpenDatePicker() }
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(Icons.Default.CalendarToday, contentDescription = null, tint = SheetPrimaryText, modifier = Modifier.size(18.dp))
                        Text("Nachholtermin", color = SheetMutedText, fontSize = 14.sp)
                    }
                    Text(
                        text = draft.scheduledForVienna?.let { formatViennaDateTime(viennaLocalDateTimeToUtcIso(it)) } ?: "Wählen…",
                        color = SheetOnSurface,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Medium,
                    )
                }
                OutlinedTextField(
                    value = draft.notes,
                    onValueChange = { value ->
                        onUpdateDraft { it.copy(notes = value.take(EscalationLimits.MAX_NOTES_LENGTH)) }
                    },
                    enabled = !isReadOnly && !isSubmitting,
                    placeholder = { Text("Notizen…", color = SheetMutedText) },
                    minLines = 2,
                    maxLines = 4,
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedContainerColor = SheetSurface,
                        unfocusedContainerColor = SheetSurface,
                        focusedBorderColor = SheetPrimary,
                        unfocusedBorderColor = SheetOutline,
                        focusedTextColor = SheetOnSurface,
                        unfocusedTextColor = SheetOnSurface,
                    ),
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth(),
                )
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                    OutlinedButton(
                        onClick = onCancel,
                        border = BorderStroke(1.dp, SheetOutline),
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.weight(1f).heightIn(min = 44.dp),
                    ) {
                        Text("Abbrechen", color = SheetMutedText)
                    }
                    Button(
                        onClick = onSaveCompletedEdit,
                        enabled = !isReadOnly && !isSubmitting,
                        colors = ButtonDefaults.buttonColors(containerColor = SheetPrimary, contentColor = SheetOnPrimary),
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.weight(1f).heightIn(min = 44.dp),
                    ) {
                        Text(if (isSubmitting) "Speichere…" else "Speichern", fontWeight = FontWeight.SemiBold)
                    }
                }
            }

            if (isReopening) {
                HorizontalDivider(color = SheetOutline.copy(alpha = 0.6f))
                Text(
                    text = "GRUND FÜR WIEDERÖFFNUNG (OPTIONAL)",
                    color = SheetMutedText,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                OutlinedTextField(
                    value = draft.reopenReason,
                    onValueChange = { value ->
                        onUpdateDraft { it.copy(reopenReason = value.take(EscalationLimits.MAX_REOPEN_REASON_LENGTH)) }
                    },
                    enabled = !isReadOnly && !isSubmitting,
                    placeholder = { Text("z. B. Nachholtermin unentschuldigt versäumt", color = SheetMutedText, fontSize = 13.sp) },
                    minLines = 2,
                    maxLines = 3,
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedContainerColor = SheetSurface,
                        unfocusedContainerColor = SheetSurface,
                        focusedBorderColor = SheetErrorAccent,
                        unfocusedBorderColor = SheetOutline,
                        focusedTextColor = SheetOnSurface,
                        unfocusedTextColor = SheetOnSurface,
                    ),
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth(),
                )
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                    OutlinedButton(
                        onClick = onCancel,
                        border = BorderStroke(1.dp, SheetOutline),
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.weight(1f).heightIn(min = 44.dp),
                    ) {
                        Text("Abbrechen", color = SheetMutedText)
                    }
                    Button(
                        onClick = onConfirmReopen,
                        enabled = !isReadOnly && !isSubmitting,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = Color(0xFFDC2626),
                            contentColor = Color.White,
                        ),
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.weight(1f).heightIn(min = 44.dp),
                    ) {
                        Text(if (isSubmitting) "Öffne…" else "Jetzt wieder öffnen", fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }
    }
}

private enum class StepState { Done, Active, Idle }

private fun computeLifecycleSteps(item: TimeoutEscalationItem): Triple<StepState, StepState, StepState> {
    val status = item.resolvedStatus
    val hasOutreach = status == EscalationStatus.ContactPending ||
        status == EscalationStatus.Scheduled ||
        status == EscalationStatus.Completed ||
        !item.parentContactedAt.isNullOrBlank() ||
        item.contactAttempts > 0
    val hasSchedule = status == EscalationStatus.Scheduled ||
        status == EscalationStatus.Completed ||
        !item.scheduledFor.isNullOrBlank()
    val isCompleted = status == EscalationStatus.Completed

    val step1 = if (isCompleted || hasSchedule || hasOutreach) StepState.Done else StepState.Active
    val step2 = when {
        isCompleted -> StepState.Done
        hasSchedule || hasOutreach -> StepState.Active
        else -> StepState.Idle
    }
    val step3 = if (isCompleted) StepState.Done else StepState.Idle
    return Triple(step1, step2, step3)
}

@Composable
private fun LabeledLifecycleStepper(item: TimeoutEscalationItem) {
    val (step1, step2, step3) = computeLifecycleSteps(item)
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.Top,
    ) {
        StepNode(label = "Elternkontakt", state = step1, modifier = Modifier.weight(1f))
        Box(
            modifier = Modifier
                .padding(top = 10.dp)
                .width(24.dp)
                .height(2.dp)
                .background(if (step1 == StepState.Done) SheetEmerald else SheetOutline),
        )
        StepNode(label = "Nachholtermin", state = step2, modifier = Modifier.weight(1f))
        Box(
            modifier = Modifier
                .padding(top = 10.dp)
                .width(24.dp)
                .height(2.dp)
                .background(if (step2 == StepState.Done) SheetEmerald else SheetOutline),
        )
        StepNode(label = "Abgeschlossen", state = step3, modifier = Modifier.weight(1f))
    }
}

@Composable
private fun StepNode(label: String, state: StepState, modifier: Modifier = Modifier) {
    Column(
        modifier = modifier,
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        when (state) {
            StepState.Done -> Box(
                modifier = Modifier
                    .size(20.dp)
                    .clip(CircleShape)
                    .background(SheetEmerald),
                contentAlignment = Alignment.Center,
            ) {
                Icon(Icons.Default.Check, contentDescription = null, tint = SheetOnEmerald, modifier = Modifier.size(13.dp))
            }
            StepState.Active -> Box(
                modifier = Modifier
                    .size(20.dp)
                    .clip(CircleShape)
                    .background(SheetPrimary),
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    modifier = Modifier
                        .size(8.dp)
                        .clip(CircleShape)
                        .background(SheetOnPrimary),
                )
            }
            StepState.Idle -> Box(
                modifier = Modifier
                    .size(20.dp)
                    .clip(CircleShape)
                    .background(SheetIdleDotBg)
                    .border(1.dp, SheetOutline, CircleShape),
            )
        }
        Text(
            text = label,
            color = when (state) {
                StepState.Done -> SheetEmeraldText
                StepState.Active -> SheetPrimaryText
                StepState.Idle -> SheetMutedText
            },
            fontSize = 11.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun CompactLifecycleIndicator(item: TimeoutEscalationItem, modifier: Modifier = Modifier) {
    val (step1, step2, step3) = computeLifecycleSteps(item)
    Row(
        modifier = modifier,
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        CompactDot(step1)
        Box(
            modifier = Modifier
                .weight(1f)
                .height(2.dp)
                .background(if (step1 == StepState.Done) SheetEmerald else SheetOutline),
        )
        CompactDot(step2)
        Box(
            modifier = Modifier
                .weight(1f)
                .height(2.dp)
                .background(if (step2 == StepState.Done) SheetEmerald else SheetOutline),
        )
        CompactDot(step3)
    }
}

@Composable
private fun CompactDot(state: StepState) {
    Box(
        modifier = Modifier
            .size(14.dp)
            .clip(CircleShape)
            .background(
                when (state) {
                    StepState.Done -> SheetEmerald
                    StepState.Active -> SheetPrimary
                    StepState.Idle -> SheetIdleDotBg
                }
            )
            .then(
                if (state == StepState.Idle) Modifier.border(1.dp, SheetOutline, CircleShape) else Modifier
            ),
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ViennaDateTimePickerDialog(
    initialDateTime: LocalDateTime,
    onDismiss: () -> Unit,
    onConfirm: (LocalDateTime) -> Unit,
) {
    var pickingTime by remember { mutableStateOf(false) }
    val initialUtcMillis = remember(initialDateTime) {
        initialDateTime.toLocalDate().atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()
    }
    val datePickerState = rememberDatePickerState(initialSelectedDateMillis = initialUtcMillis)
    val timePickerState = rememberTimePickerState(
        initialHour = initialDateTime.hour,
        initialMinute = initialDateTime.minute,
        is24Hour = true,
    )

    if (!pickingTime) {
        DatePickerDialog(
            onDismissRequest = onDismiss,
            confirmButton = {
                TextButton(onClick = { pickingTime = true }) {
                    Text("Weiter (Uhrzeit)")
                }
            },
            dismissButton = {
                TextButton(onClick = onDismiss) {
                    Text("Abbrechen")
                }
            },
        ) {
            DatePicker(state = datePickerState)
        }
    } else {
        AlertDialog(
            onDismissRequest = onDismiss,
            containerColor = SheetSurface,
            title = {
                Text("Uhrzeit (Wien)", color = SheetOnSurface, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
            },
            text = {
                Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                    TimePicker(state = timePickerState)
                }
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        val selectedDate = datePickerState.selectedDateMillis?.let { millis ->
                            Instant.ofEpochMilli(millis).atZone(ZoneOffset.UTC).toLocalDate()
                        } ?: LocalDate.now(VIENNA_ZONE)
                        val selectedTime = LocalTime.of(timePickerState.hour, timePickerState.minute)
                        onConfirm(LocalDateTime.of(selectedDate, selectedTime))
                    },
                ) {
                    Text("Übernehmen")
                }
            },
            dismissButton = {
                TextButton(onClick = { pickingTime = false }) {
                    Text("Zurück")
                }
            },
        )
    }
}
