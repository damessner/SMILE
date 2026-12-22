package at.ac.mstelfs.smile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import at.ac.mstelfs.smile.data.AppRelease
import at.ac.mstelfs.smile.data.AppReleaseNote
import at.ac.mstelfs.smile.data.AppReleases
import at.ac.mstelfs.smile.ui.theme.smileColors

/** One-time notice after an update: newest release + link to the full history. */
@Composable
fun WhatsNewContent(onDismiss: () -> Unit) {
    val colors = MaterialTheme.smileColors
    val release = AppReleases.latest
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier = Modifier
                    .size(42.dp)
                    .background(colors.yellow.copy(alpha = 0.15f), RoundedCornerShape(12.dp)),
                contentAlignment = Alignment.Center,
            ) {
                Icon(Icons.Default.AutoAwesome, contentDescription = null, tint = colors.yellow, modifier = Modifier.size(22.dp))
            }
            Column {
                Text("Version ${release.version}", color = colors.textSecondary, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                Text(release.title, color = colors.textPrimary, fontSize = 17.sp, fontWeight = FontWeight.Bold)
            }
        }
        Text(release.summary, color = colors.textSecondary, fontSize = 14.sp)
        release.notes.forEach { note -> NoteRow(note) }
        Text("Dieser Hinweis erscheint nur einmal pro Update.", color = colors.textMuted, fontSize = 10.sp)
        TextButton(onClick = onDismiss) { Text("Verstanden", fontWeight = FontWeight.Bold) }
    }
}

/** Full history, newest first. Used inside the account sheet. */
@Composable
fun ReleaseHistoryContent(onBack: () -> Unit) {
    val colors = MaterialTheme.smileColors
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text("Versionsverlauf", color = colors.textPrimary, fontSize = 18.sp, fontWeight = FontWeight.Bold)
            TextButton(onClick = onBack) { Text("Zurück", fontWeight = FontWeight.Bold) }
        }
        AppReleases.all.forEach { release -> ReleaseSection(release) }
    }
}

@Composable
private fun ReleaseSection(release: AppRelease) {
    val colors = MaterialTheme.smileColors
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("v${release.version}", color = colors.textPrimary, fontSize = 12.sp, fontWeight = FontWeight.Bold)
            if (release.version == AppReleases.latest.version) {
                Text(
                    "Aktuell",
                    color = colors.green,
                    fontSize = 10.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.background(colors.green.copy(alpha = 0.16f), CircleShape).padding(horizontal = 6.dp, vertical = 1.dp),
                )
            }
            Spacer(Modifier.weight(1f))
            Text(release.date, color = colors.textMuted, fontSize = 10.sp)
        }
        Text(release.title, color = colors.textPrimary, fontSize = 14.sp, fontWeight = FontWeight.Bold)
        Text(release.summary, color = colors.textSecondary, fontSize = 12.sp)
        release.notes.forEach { note -> NoteRow(note) }
    }
}

@Composable
private fun NoteRow(note: AppReleaseNote) {
    val colors = MaterialTheme.smileColors
    val color = when (note.kind) {
        AppReleaseNote.Kind.Feature -> colors.green
        AppReleaseNote.Kind.Improvement -> colors.blue
        AppReleaseNote.Kind.Fix -> colors.orange
    }
    Column(verticalArrangement = Arrangement.spacedBy(3.dp), modifier = Modifier.padding(vertical = 2.dp)) {
        Text(
            note.kind.label,
            color = color,
            fontSize = 9.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.background(color.copy(alpha = 0.16f), RoundedCornerShape(5.dp)).padding(horizontal = 6.dp, vertical = 2.dp),
        )
        Text(note.title, color = colors.textPrimary, fontSize = 14.sp, fontWeight = FontWeight.Bold)
        Text(note.text, color = colors.textSecondary, fontSize = 12.sp)
    }
}
