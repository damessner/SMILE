package at.ac.mstelfs.smile.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

// Mirrors the iOS dark palette (SwiftUI Color(red:green:blue:) values in the app).
val SmileBackground = Color(0xFF070B13)   // 0.03, 0.04, 0.07
val SmileSurfaceCard = Color(0xFF0D1220)  // 0.05, 0.07, 0.12 (header bars)
val SmileSurfaceRow = Color(0xFF10141F)   // 0.06, 0.08, 0.13 (cards / rows)
val SmileLoginCard = Color(0xFF121726)   // 0.07, 0.09, 0.15 (login card)

private val DarkColors = darkColorScheme(
    primary = Color(0xFF3B82F6),
    onPrimary = Color.White,
    secondary = Color(0xFF8B949E),
    background = SmileBackground,
    surface = SmileBackground,
    surfaceVariant = SmileSurfaceRow,
    onBackground = Color.White,
    onSurface = Color.White,
    error = Color(0xFFF87171),
)

@Composable
fun SmileTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = DarkColors,
        content = content,
    )
}
