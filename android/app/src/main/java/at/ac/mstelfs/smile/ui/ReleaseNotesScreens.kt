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
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import at.ac.mstelfs.smile.data.AppRelease
import at.ac.mstelfs.smile.data.AppReleaseNote
import at.ac.mstelfs.smile.data.AppReleases
import at.ac.mstelfs.smile.ui.theme.SmileBackground
import at.ac.mstelfs.smile.ui.theme.SmileSurfaceRow

/** One-time notice after an update: newest release + link to the full history. */
@Composable
fun WhatsNewContent(onDismiss: () -> Unit) {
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
                    .background(Color(0xFFEAB308).copy(alpha = 0.15f), RoundedCornerShape(12.dp)),
                contentAlignment = Alignment.Center,
            ) {
                Icon(Icons.Default.AutoAwesome, contentDescription = null, tint = Color(0xFFEAB308), modifier = Modifier.size(22.dp))
            }
            Column {
                Text("Version ${release.version}", color = Color.White.copy(alpha = 0.6f), fontSize = 12.sp, fontWeight = FontWeight.Bold)
                Text(release.title, color = Color.White, fontSize = 17.sp, fontWeight = FontWeight.Bold)
            }
        }
        Text(release.summary, color = Color.White.copy(alpha = 0.7f), fontSize = 14.sp)
        release.notes.forEach { note -> NoteRow(note) }
        Text("Dieser Hinweis erscheint nur einmal pro Update.", color = Color.White.copy(alpha = 0.4f), fontSize = 10.sp)
        TextButton(onClick = onDismiss) { Text("Verstanden", fontWeight = FontWeight.Bold) }
    }
}

/** Full history, newest first. Used inside the account sheet. */
@Composable
fun ReleaseHistoryContent(onBack: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text("Versionsverlauf", color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.Bold)
            TextButton(onClick = onBack) { Text("Zurück", fontWeight = FontWeight.Bold) }
        }
        AppReleases.all.forEach { release -> ReleaseSection(release) }
    }
}

@Composable
private fun ReleaseSection(release: AppRelease) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("v${release.version}", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold)
            if (release.version == AppReleases.latest.version) {
                Text(
                    "Aktuell",
                    color = Green,
                    fontSize = 10.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.background(Green.copy(alpha = 0.2f), CircleShape).padding(horizontal = 6.dp, vertical = 1.dp),
                )
            }
            Spacer(Modifier.weight(1f))
            Text(release.date, color = Color.White.copy(alpha = 0.5f), fontSize = 10.sp)
        }
        Text(release.title, color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.Bold)
        Text(release.summary, color = Color.White.copy(alpha = 0.6f), fontSize = 12.sp)
        release.notes.forEach { note -> NoteRow(note) }
    }
}

@Composable
private fun NoteRow(note: AppReleaseNote) {
    val color = when (note.kind) {
        AppReleaseNote.Kind.Feature -> Green
        AppReleaseNote.Kind.Improvement -> Color(0xFF3B82F6)
        AppReleaseNote.Kind.Fix -> Orange
    }
    Column(verticalArrangement = Arrangement.spacedBy(3.dp), modifier = Modifier.padding(vertical = 2.dp)) {
        Text(
            note.kind.label,
            color = color,
            fontSize = 9.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.background(color.copy(alpha = 0.16f), RoundedCornerShape(5.dp)).padding(horizontal = 6.dp, vertical = 2.dp),
        )
        Text(note.title, color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.Bold)
        Text(note.text, color = Color.White.copy(alpha = 0.6f), fontSize = 12.sp)
    }
}
