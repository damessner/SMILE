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
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import at.ac.mstelfs.smile.data.OutboxEntry
import at.ac.mstelfs.smile.data.OutboxEntryStatus
import at.ac.mstelfs.smile.data.OutboxMutationKind
import at.ac.mstelfs.smile.data.OutboxPayload
import at.ac.mstelfs.smile.data.OutboxSnapshot
import at.ac.mstelfs.smile.ui.theme.SmileExtendedColors
import at.ac.mstelfs.smile.ui.theme.smileColors
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private val OutboxTimeFormatter: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm")

private data class KindBadgeStyle(
    val label: String,
    val containerColor: Color,
    val contentColor: Color,
)

private fun badgeStyleFor(entry: OutboxEntry, colors: SmileExtendedColors): KindBadgeStyle {
    val errBg = if (colors.isDark) Color(0xFF93000A) else colors.red.copy(alpha = 0.14f)
    val errFg = if (colors.isDark) Color(0xFFFFDAD6) else colors.red
    val amberBg = if (colors.isDark) Color(0xFFF59E0B) else colors.amber.copy(alpha = 0.15f)
    val amberFg = if (colors.isDark) Color(0xFF472A00) else colors.amber
    val greenBg = if (colors.isDark) Color(0xFF30C88F) else colors.green.copy(alpha = 0.15f)
    val greenFg = if (colors.isDark) Color(0xFF003824) else colors.green
    val infoBg = if (colors.isDark) Color(0xFF00A2E6) else colors.cyan.copy(alpha = 0.15f)
    val infoFg = if (colors.isDark) Color(0xFF00344E) else colors.cyan

    val cardType = when (val p = entry.payload) {
        is OutboxPayload.IssueCard -> p.cardType
        is OutboxPayload.IssueBulkCards -> p.cardType
        else -> null
    }
    return when (entry.kind) {
        OutboxMutationKind.RedCard -> KindBadgeStyle("Rote Karte", errBg, errFg)
        OutboxMutationKind.Card -> when (cardType) {
            "red" -> KindBadgeStyle("Rote Karte", errBg, errFg)
            "yellow" -> KindBadgeStyle("Gelbe Karte", amberBg, amberFg)
            else -> KindBadgeStyle("Grüne Karte", greenBg, greenFg)
        }
        OutboxMutationKind.BulkCard -> when (cardType) {
            "yellow" -> KindBadgeStyle("Gelbe Sammel-Karte", amberBg, amberFg)
            else -> KindBadgeStyle("Grüne Sammel-Karte", greenBg, greenFg)
        }
        OutboxMutationKind.Timeout -> KindBadgeStyle("Time-Out", amberBg, amberFg)
        OutboxMutationKind.Cooldown -> KindBadgeStyle("Cool-Down", infoBg, infoFg)
        OutboxMutationKind.TimeoutResolve -> KindBadgeStyle("Time-Out beenden", greenBg, greenFg)
        OutboxMutationKind.TimeoutDelete -> KindBadgeStyle("Time-Out löschen", errBg, errFg)
        OutboxMutationKind.TimeoutCheckIn -> KindBadgeStyle("Ankunft bestätigen", infoBg, infoFg)
        OutboxMutationKind.TimeoutNoShow -> KindBadgeStyle("Nicht erschienen", errBg, errFg)
        OutboxMutationKind.CardRevoke -> KindBadgeStyle("Karte zurückziehen", errBg, errFg)
        OutboxMutationKind.BulkCardRevoke -> KindBadgeStyle("Karten zurückziehen", errBg, errFg)
        OutboxMutationKind.Note -> KindBadgeStyle("Notiz", greenBg, greenFg)
        OutboxMutationKind.CardNoteEdit -> KindBadgeStyle("Notiz bearbeiten", amberBg, amberFg)
        OutboxMutationKind.Rating -> KindBadgeStyle("Bewertung", infoBg, infoFg)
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
) {
    val colors = MaterialTheme.smileColors
    val actionBg = if (colors.isDark) Color(0xFFF59E0B) else colors.amber
    val actionFg = if (colors.isDark) Color(0xFF472A00) else Color.White

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .fillMaxHeight(0.92f)
            .background(colors.surfaceCard),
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
                    color = colors.textPrimary,
                    fontSize = 20.sp,
                    fontWeight = FontWeight.Bold,
                )
                Spacer(modifier = Modifier.height(2.dp))
                Text(
                    text = "Lokal auf diesem Gerät gespeichert · Übersteht Neuladen",
                    color = colors.textSecondary,
                    fontSize = 13.sp,
                )
            }
            IconButton(onClick = onClose) {
                Icon(
                    imageVector = Icons.Default.Close,
                    contentDescription = "Schließen",
                    tint = colors.textSecondary,
                )
            }
        }

        // Inline Status Bar
        if (snapshot.totalCount > 0) {
            HorizontalDivider(color = colors.hairline)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(colors.surfaceSubtle)
                    .padding(horizontal = 16.dp, vertical = 9.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = "${snapshot.failedCount} fehlgeschlagen",
                    color = if (snapshot.failedCount > 0) colors.red else colors.textSecondary,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                Text(
                    text = "${snapshot.pendingCount} ausstehend",
                    color = colors.amber,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
            HorizontalDivider(color = colors.hairline)
        } else {
            HorizontalDivider(color = colors.hairline)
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
                    color = colors.textSecondary,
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

        // Sticky Footer
        HorizontalDivider(color = colors.hairline)
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(colors.surfaceCard)
                .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Button(
                onClick = onSendAll,
                enabled = snapshot.isOnline && !snapshot.isFlushing && snapshot.entries.isNotEmpty(),
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(10.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = actionBg,
                    contentColor = actionFg,
                    disabledContainerColor = actionBg.copy(alpha = 0.35f),
                    disabledContentColor = actionFg.copy(alpha = 0.6f),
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
                    onClick = onClearFailed,
                    enabled = !snapshot.isFlushing,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(10.dp),
                ) {
                    Text(
                        text = "Fehlgeschlagene entfernen",
                        color = colors.textSecondary,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }
        }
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
    val colors = MaterialTheme.smileColors
    val badge = badgeStyleFor(entry, colors)
    val isFailed = entry.status == OutboxEntryStatus.Failed
    val isSending = entry.status == OutboxEntryStatus.Sending
    val timeLabel = formatEntryTime(entry.createdAt)
    val actionBg = if (colors.isDark) Color(0xFFF59E0B) else colors.amber
    val actionFg = if (colors.isDark) Color(0xFF472A00) else Color.White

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

    val cardBg = if (isFailed) colors.red.copy(alpha = if (colors.isDark) 0.16f else 0.08f) else colors.surfaceRow
    val cardBorder = if (isFailed) colors.red.copy(alpha = 0.50f) else colors.hairline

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
                        color = colors.red,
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
                            tint = colors.textSecondary,
                            modifier = Modifier.size(18.dp),
                        )
                    }
                }
            }

            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    text = primaryTitle,
                    color = colors.textPrimary,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                if (secondaryText.isNotBlank()) {
                    Text(
                        text = secondaryText,
                        color = colors.textSecondary,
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
                        tint = colors.red,
                        modifier = Modifier
                            .padding(top = 1.dp)
                            .size(16.dp),
                    )
                    Text(
                        text = entry.lastError?.takeIf { it.isNotBlank() }
                            ?: "Eintrag konnte nicht gesendet werden.",
                        color = colors.red,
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
                            containerColor = actionBg,
                            contentColor = actionFg,
                            disabledContainerColor = actionBg.copy(alpha = 0.35f),
                            disabledContentColor = actionFg.copy(alpha = 0.6f),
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
                        border = BorderStroke(1.dp, colors.hairlineStrong),
                        contentPadding = PaddingValues(vertical = 8.dp),
                    ) {
                        Text(
                            text = "Verwerfen",
                            color = colors.textPrimary,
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
                        color = colors.amber,
                    )
                    Spacer(modifier = Modifier.width(2.dp))
                    Text(
                        text = "Wird gesendet…",
                        color = colors.amber,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Medium,
                    )
                }
            } else {
                Text(
                    text = if (isOnline) "Wartet auf Synchronisierung" else "Wartet auf Verbindung",
                    color = colors.textSecondary,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Medium,
                )
            }
        }
    }
}
