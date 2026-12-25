package at.ac.mstelfs.smile.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Undo
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import at.ac.mstelfs.smile.data.OutboxEntry
import at.ac.mstelfs.smile.data.OutboxEntryStatus
import at.ac.mstelfs.smile.data.OutboxMutationKind
import at.ac.mstelfs.smile.data.OutboxPayload
import at.ac.mstelfs.smile.data.OutboxSnapshot
import at.ac.mstelfs.smile.ui.theme.SmileSurfaceCard
import at.ac.mstelfs.smile.ui.theme.SmileSurfaceRow
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private val OutboxAmberContainer = Color(0xFFF59E0B)
private val OutboxOnAmberContainer = Color(0xFF472A00)
private val OutboxAmberText = Color(0xFFFFC174)
private val OutboxErrorRed = Color(0xFFFFB4AB)
private val OutboxErrorContainer = Color(0xFF93000A)
private val OutboxOnErrorContainer = Color(0xFFFFDAD6)
private val OutboxInfoContainer = Color(0xFF00A2E6)
private val OutboxOnInfoContainer = Color(0xFF00344E)
private val OutboxGreenContainer = Color(0xFF30C88F)
private val OutboxOnGreenContainer = Color(0xFF003824)
private val OutboxTextPrimary = Color(0xFFDAE2FD)
private val OutboxTextMuted = Color(0xFFD8C3AD)
private val OutboxBorder = Color(0xFF534434)

private val OutboxTimeFormatter: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm")

private data class KindBadgeStyle(
    val label: String,
    val containerColor: Color,
    val contentColor: Color,
)

private fun badgeStyleFor(entry: OutboxEntry): KindBadgeStyle {
    val cardType = when (val p = entry.payload) {
        is OutboxPayload.IssueCard -> p.cardType
        is OutboxPayload.IssueBulkCards -> p.cardType
        else -> null
    }
    return when (entry.kind) {
        OutboxMutationKind.RedCard -> KindBadgeStyle("Rote Karte", OutboxErrorContainer, OutboxOnErrorContainer)
        OutboxMutationKind.Card -> when (cardType) {
            "red" -> KindBadgeStyle("Rote Karte", OutboxErrorContainer, OutboxOnErrorContainer)
            "yellow" -> KindBadgeStyle("Gelbe Karte", OutboxAmberContainer, OutboxOnAmberContainer)
            else -> KindBadgeStyle("Grüne Karte", OutboxGreenContainer, OutboxOnGreenContainer)
        }
        OutboxMutationKind.BulkCard -> when (cardType) {
            "yellow" -> KindBadgeStyle("Gelbe Sammel-Karte", OutboxAmberContainer, OutboxOnAmberContainer)
            else -> KindBadgeStyle("Grüne Sammel-Karte", OutboxGreenContainer, OutboxOnGreenContainer)
        }
        OutboxMutationKind.Timeout -> KindBadgeStyle("Time-Out", OutboxAmberContainer, OutboxOnAmberContainer)
        OutboxMutationKind.Cooldown -> KindBadgeStyle("Cool-Down", OutboxInfoContainer, OutboxOnInfoContainer)
        OutboxMutationKind.TimeoutResolve -> KindBadgeStyle("Time-Out beenden", OutboxGreenContainer, OutboxOnGreenContainer)
        OutboxMutationKind.TimeoutDelete -> KindBadgeStyle("Time-Out löschen", OutboxErrorContainer, OutboxOnErrorContainer)
        OutboxMutationKind.TimeoutCheckIn -> KindBadgeStyle("Ankunft bestätigen", OutboxInfoContainer, OutboxOnInfoContainer)
        OutboxMutationKind.TimeoutNoShow -> KindBadgeStyle("Nicht erschienen", OutboxErrorContainer, OutboxOnErrorContainer)
        OutboxMutationKind.CardRevoke -> KindBadgeStyle("Karte zurückziehen", OutboxErrorContainer, OutboxOnErrorContainer)
        OutboxMutationKind.BulkCardRevoke -> KindBadgeStyle("Karten zurückziehen", OutboxErrorContainer, OutboxOnErrorContainer)
        OutboxMutationKind.Note -> KindBadgeStyle("Notiz", OutboxGreenContainer, OutboxOnGreenContainer)
        OutboxMutationKind.CardNoteEdit -> KindBadgeStyle("Notiz bearbeiten", OutboxAmberContainer, OutboxOnAmberContainer)
        OutboxMutationKind.Rating -> KindBadgeStyle("Bewertung", OutboxInfoContainer, OutboxOnInfoContainer)
    }
}

private fun formatEntryTime(timestampMs: Long): String {
    return try {
        Instant.ofEpochMilli(timestampMs)
            .atZone(ZoneId.systemDefault())
            .format(OutboxTimeFormatter)
    } catch (_: Exception) {
        ""
    }
}

@Composable
fun OfflineOutboxSheetContent(
    snapshot: OutboxSnapshot,
    onClose: () -> Unit,
    onRetryEntry: (String) -> Unit,
    onDiscardEntry: (String) -> Unit,
    onSendAll: () -> Unit,
    onClearFailed: () -> Unit,
    onUndoDiscard: () -> Unit = {},
    onCommitPendingDiscard: () -> Unit = {},
) {
    var showClearFailedDialog by remember { mutableStateOf(false) }
    val lifecycleOwner = LocalLifecycleOwner.current

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP) {
                onCommitPendingDiscard()
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
            onCommitPendingDiscard()
        }
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .fillMaxHeight(0.92f)
            .background(SmileSurfaceCard),
    ) {
        // Sheet Header
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(start = 16.dp, end = 8.dp, top = 4.dp, bottom = 12.dp),
            verticalAlignment = Alignment.Top,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "Offline-Warteschlange (${snapshot.totalCount})",
                    color = OutboxTextPrimary,
                    fontSize = 20.sp,
                    fontWeight = FontWeight.Bold,
                )
                Spacer(modifier = Modifier.height(2.dp))
                Text(
                    text = "Lokal auf diesem Gerät gespeichert · Übersteht Neuladen",
                    color = OutboxTextMuted,
                    fontSize = 13.sp,
                )
            }
            IconButton(onClick = onClose) {
                Icon(
                    imageVector = Icons.Default.Close,
                    contentDescription = "Schließen",
                    tint = OutboxTextMuted,
                )
            }
        }

        // Inline Status Bar
        if (snapshot.totalCount > 0) {
            HorizontalDivider(color = OutboxBorder.copy(alpha = 0.45f))
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(SmileSurfaceRow.copy(alpha = 0.8f))
                    .padding(horizontal = 16.dp, vertical = 9.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = "${snapshot.failedCount} fehlgeschlagen",
                    color = if (snapshot.failedCount > 0) OutboxErrorRed else OutboxTextMuted,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                Text(
                    text = "${snapshot.pendingCount} ausstehend",
                    color = OutboxAmberText,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
            HorizontalDivider(color = OutboxBorder.copy(alpha = 0.45f))
        } else {
            HorizontalDivider(color = OutboxBorder.copy(alpha = 0.45f))
        }

        // Scrollable List of Chronological Entry Cards
        if (snapshot.entries.isEmpty()) {
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .padding(32.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = "Keine ausstehenden Einträge in der lokalen Warteschlange.",
                    color = OutboxTextMuted,
                    fontSize = 14.sp,
                )
            }
        } else {
            LazyColumn(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth(),
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                items(snapshot.entries, key = { it.id }) { entry ->
                    OutboxEntryCard(
                        entry = entry,
                        isOnline = snapshot.isOnline,
                        isFlushing = snapshot.isFlushing,
                        onRetry = { onRetryEntry(entry.id) },
                        onDiscard = { onDiscardEntry(entry.id) },
                    )
                }
            }
        }

        // Undo Banner for soft-deleted single entry
        snapshot.pendingDiscard?.let { discarded ->
            val undoMessage = if (discarded.label.isNotBlank()) {
                "Eintrag verworfen: ${discarded.label}"
            } else {
                "Eintrag verworfen"
            }
            Surface(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 8.dp),
                shape = RoundedCornerShape(12.dp),
                color = SmileSurfaceRow,
                border = BorderStroke(1.dp, OutboxBorder.copy(alpha = 0.75f)),
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(start = 12.dp, end = 4.dp, top = 8.dp, bottom = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.Undo,
                        contentDescription = null,
                        tint = OutboxTextMuted,
                        modifier = Modifier.size(18.dp),
                    )
                    Text(
                        text = undoMessage,
                        color = OutboxTextPrimary,
                        fontSize = 13.sp,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    Button(
                        onClick = onUndoDiscard,
                        shape = CircleShape,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = OutboxAmberContainer,
                            contentColor = OutboxOnAmberContainer,
                        ),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                    ) {
                        Text(
                            text = "Rückgängig",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold,
                        )
                    }
                    IconButton(
                        onClick = onCommitPendingDiscard,
                        modifier = Modifier.size(32.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Default.Close,
                            contentDescription = "Meldung schließen",
                            tint = OutboxTextMuted,
                            modifier = Modifier.size(16.dp),
                        )
                    }
                }
            }
        }

        // Sticky Footer
        HorizontalDivider(color = OutboxBorder.copy(alpha = 0.45f))
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(SmileSurfaceCard)
                .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Button(
                onClick = onSendAll,
                enabled = snapshot.isOnline && !snapshot.isFlushing && snapshot.entries.isNotEmpty(),
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(10.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = OutboxAmberContainer,
                    contentColor = OutboxOnAmberContainer,
                    disabledContainerColor = OutboxAmberContainer.copy(alpha = 0.35f),
                    disabledContentColor = OutboxOnAmberContainer.copy(alpha = 0.6f),
                ),
                contentPadding = PaddingValues(vertical = 13.dp),
            ) {
                Text(
                    text = if (snapshot.isFlushing) "Sende Einträge…" else "Alle jetzt senden",
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Bold,
                )
            }

            if (snapshot.failedCount > 0) {
                TextButton(
                    onClick = { showClearFailedDialog = true },
                    enabled = !snapshot.isFlushing,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(10.dp),
                ) {
                    Text(
                        text = "Fehlgeschlagene entfernen",
                        color = OutboxTextMuted,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }
        }
    }

    if (showClearFailedDialog && snapshot.failedCount > 0) {
        val count = snapshot.failedCount
        val cancelFocusRequester = remember { FocusRequester() }
        LaunchedEffect(Unit) {
            cancelFocusRequester.requestFocus()
        }
        AlertDialog(
            onDismissRequest = { showClearFailedDialog = false },
            containerColor = SmileSurfaceCard,
            title = {
                Text(
                    text = if (count == 1) {
                        "1 fehlgeschlagenen Eintrag entfernen?"
                    } else {
                        "$count fehlgeschlagene Einträge entfernen?"
                    },
                    color = Color.White,
                    fontWeight = FontWeight.Bold,
                )
            },
            text = {
                Text(
                    text = if (count == 1) {
                        "Dieser fehlgeschlagene Eintrag wird dauerhaft aus der lokalen Warteschlange entfernt und kann nicht wiederhergestellt werden."
                    } else {
                        "Alle $count fehlgeschlagenen Einträge werden dauerhaft aus der lokalen Warteschlange entfernt und können nicht wiederhergestellt werden."
                    },
                    color = Color.White.copy(alpha = 0.8f),
                    fontSize = 13.sp,
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        showClearFailedDialog = false
                        onClearFailed()
                    },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = OutboxErrorContainer,
                        contentColor = OutboxOnErrorContainer,
                    ),
                ) {
                    Text("Entfernen", fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(
                    onClick = { showClearFailedDialog = false },
                    modifier = Modifier.focusRequester(cancelFocusRequester),
                ) {
                    Text("Abbrechen")
                }
            },
        )
    }
}

@Composable
private fun OutboxEntryCard(
    entry: OutboxEntry,
    isOnline: Boolean,
    isFlushing: Boolean,
    onRetry: () -> Unit,
    onDiscard: () -> Unit,
) {
    val badge = badgeStyleFor(entry)
    val isFailed = entry.status == OutboxEntryStatus.Failed
    val isSending = entry.status == OutboxEntryStatus.Sending
    val timeLabel = formatEntryTime(entry.createdAt)

    val primaryTitle = when {
        !entry.pupilName.isNullOrBlank() && !entry.className.isNullOrBlank() ->
            "${entry.pupilName} · ${entry.className}"
        !entry.pupilName.isNullOrBlank() -> entry.pupilName
        entry.label.isNotBlank() -> entry.label
        else -> badge.label
    }

    val detailPart = entry.detail?.takeIf { it.isNotBlank() }
        ?: entry.label.takeIf { it.isNotBlank() && it != primaryTitle }
    val secondaryText = listOfNotNull(detailPart, timeLabel.takeIf { it.isNotBlank() })
        .joinToString(" · ")

    val cardBg = if (isFailed) OutboxErrorContainer.copy(alpha = 0.25f) else SmileSurfaceRow
    val cardBorder = if (isFailed) OutboxErrorRed.copy(alpha = 0.60f) else OutboxBorder.copy(alpha = 0.60f)

    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        color = cardBg,
        border = BorderStroke(1.dp, cardBorder),
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Surface(
                    shape = CircleShape,
                    color = badge.containerColor,
                ) {
                    Text(
                        text = badge.label,
                        color = badge.contentColor,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 3.dp),
                    )
                }

                if (isFailed) {
                    Text(
                        text = "Fehlgeschlagen",
                        color = OutboxErrorRed,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                } else {
                    IconButton(
                        onClick = onDiscard,
                        enabled = !isSending,
                        modifier = Modifier.size(30.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Default.Delete,
                            contentDescription = "Eintrag verwerfen",
                            tint = OutboxTextMuted,
                            modifier = Modifier.size(18.dp),
                        )
                    }
                }
            }

            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    text = primaryTitle,
                    color = OutboxTextPrimary,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                if (secondaryText.isNotBlank()) {
                    Text(
                        text = secondaryText,
                        color = OutboxTextMuted,
                        fontSize = 13.sp,
                    )
                }
            }

            if (isFailed) {
                Row(
                    verticalAlignment = Alignment.Top,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Icon(
                        imageVector = Icons.Default.ErrorOutline,
                        contentDescription = null,
                        tint = OutboxErrorRed,
                        modifier = Modifier
                            .padding(top = 1.dp)
                            .size(16.dp),
                    )
                    Text(
                        text = entry.lastError?.takeIf { it.isNotBlank() }
                            ?: "Eintrag konnte nicht gesendet werden.",
                        color = OutboxErrorRed,
                        fontSize = 13.sp,
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Button(
                        onClick = onRetry,
                        enabled = isOnline && !isFlushing,
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(8.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = OutboxAmberContainer,
                            contentColor = OutboxOnAmberContainer,
                            disabledContainerColor = OutboxAmberContainer.copy(alpha = 0.35f),
                            disabledContentColor = OutboxOnAmberContainer.copy(alpha = 0.6f),
                        ),
                        contentPadding = PaddingValues(vertical = 8.dp),
                    ) {
                        Text(
                            text = "Erneut senden",
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                    OutlinedButton(
                        onClick = onDiscard,
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(8.dp),
                        border = BorderStroke(1.dp, OutboxBorder),
                        contentPadding = PaddingValues(vertical = 8.dp),
                    ) {
                        Text(
                            text = "Verwerfen",
                            color = OutboxTextPrimary,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                }
            } else if (isSending) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(13.dp),
                        strokeWidth = 2.dp,
                        color = OutboxAmberText,
                    )
                    Spacer(modifier = Modifier.width(2.dp))
                    Text(
                        text = "Wird gesendet…",
                        color = OutboxAmberText,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Medium,
                    )
                }
            } else {
                Text(
                    text = if (isOnline) "Wartet auf Synchronisierung" else "Wartet auf Verbindung",
                    color = OutboxTextMuted,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Medium,
                )
            }
        }
    }
}
