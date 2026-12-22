package at.ac.mstelfs.smile.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

@Immutable
data class SmileExtendedColors(
    val isDark: Boolean,
    val background: Color,
    val surfaceCard: Color,
    val surfaceRow: Color,
    val surfaceSubtle: Color,
    val loginCard: Color,
    val sheetSurface: Color,
    val sheetCard: Color,
    val topBar: Color,
    val navBar: Color,
    val hairline: Color,
    val hairlineStrong: Color,
    val overlaySubtle: Color,
    val overlayMedium: Color,
    val textPrimary: Color,
    val textSecondary: Color,
    val textMuted: Color,
    val textDisabled: Color,
    val green: Color,
    val yellow: Color,
    val red: Color,
    val orange: Color,
    val cyan: Color,
    val blue: Color,
    val amber: Color,
    val rose: Color,
    val slate: Color,
    val rankMeister: Color,
    val rankGeselle: Color,
    val rankLehrling: Color,
    val rankAusstehend: Color,
)

val DarkExtendedColors = SmileExtendedColors(
    isDark = true,
    background = Color(0xFF070B13),
    surfaceCard = Color(0xFF0D1220),
    surfaceRow = Color(0xFF10141F),
    surfaceSubtle = Color(0xFF141A29),
    loginCard = Color(0xFF121726),
    sheetSurface = Color(0xFF152031),
    sheetCard = Color(0xFF1F2A3C),
    topBar = Color(0xFF0D1220),
    navBar = Color(0xFF0A0F1B),
    hairline = Color.White.copy(alpha = 0.08f),
    hairlineStrong = Color.White.copy(alpha = 0.14f),
    overlaySubtle = Color.White.copy(alpha = 0.06f),
    overlayMedium = Color.White.copy(alpha = 0.10f),
    textPrimary = Color.White,
    textSecondary = Color(0xFF94A3B8),
    textMuted = Color(0xFF8B949E),
    textDisabled = Color(0xFF64748B),
    green = Color(0xFF22C55E),
    yellow = Color(0xFFEAB308),
    red = Color(0xFFEF4444),
    orange = Color(0xFFF97316),
    cyan = Color(0xFF38BDF8),
    blue = Color(0xFF3B82F6),
    amber = Color(0xFFF59E0B),
    rose = Color(0xFFF43F5E),
    slate = Color(0xFF64748B),
    rankMeister = Color(0xFFF59E0B),
    rankGeselle = Color(0xFF3B82F6),
    rankLehrling = Color(0xFFF43F5E),
    rankAusstehend = Color(0xFF738094),
)

// Mirrors SMILE Web light tokens (client/src/index.css) with WCAG AA semantic accents.
val LightExtendedColors = SmileExtendedColors(
    isDark = false,
    background = Color(0xFFF4F7FB),
    surfaceCard = Color(0xFFFFFFFF),
    surfaceRow = Color(0xFFFFFFFF),
    surfaceSubtle = Color(0xFFEEF2F7),
    loginCard = Color(0xFFFFFFFF),
    sheetSurface = Color(0xFFFFFFFF),
    sheetCard = Color(0xFFF8FAFC),
    topBar = Color(0xFFFFFFFF),
    navBar = Color(0xFFFFFFFF),
    hairline = Color(0xFFE2E8F0),
    hairlineStrong = Color(0xFFCBD5E1),
    overlaySubtle = Color(0xFF0F172A).copy(alpha = 0.05f),
    overlayMedium = Color(0xFF0F172A).copy(alpha = 0.09f),
    textPrimary = Color(0xFF0F172A),
    textSecondary = Color(0xFF475569),
    textMuted = Color(0xFF5E6E84),
    textDisabled = Color(0xFF94A3B8),
    green = Color(0xFF047857),
    yellow = Color(0xFFB45309),
    red = Color(0xFFBE123C),
    orange = Color(0xFFC2410C),
    cyan = Color(0xFF0369A1),
    blue = Color(0xFF1D4ED8),
    amber = Color(0xFFB45309),
    rose = Color(0xFFBE123C),
    slate = Color(0xFF475569),
    rankMeister = Color(0xFFB45309),
    rankGeselle = Color(0xFF1D4ED8),
    rankLehrling = Color(0xFFBE123C),
    rankAusstehend = Color(0xFF475569),
)

val LocalSmileColors = staticCompositionLocalOf { DarkExtendedColors }

val MaterialTheme.smileColors: SmileExtendedColors
    @Composable
    @ReadOnlyComposable
    get() = LocalSmileColors.current

private val SmileDarkColors = darkColorScheme(
    primary = Color(0xFF3B82F6),
    onPrimary = Color.White,
    primaryContainer = Color(0xFF1E3A5F),
    onPrimaryContainer = Color(0xFFDBEAFE),
    secondary = Color(0xFF8B949E),
    onSecondary = Color.White,
    background = DarkExtendedColors.background,
    onBackground = DarkExtendedColors.textPrimary,
    surface = DarkExtendedColors.background,
    onSurface = DarkExtendedColors.textPrimary,
    surfaceVariant = DarkExtendedColors.surfaceRow,
    onSurfaceVariant = DarkExtendedColors.textSecondary,
    surfaceContainer = DarkExtendedColors.surfaceCard,
    surfaceContainerHigh = DarkExtendedColors.sheetSurface,
    surfaceContainerHighest = DarkExtendedColors.sheetCard,
    outline = DarkExtendedColors.hairlineStrong,
    outlineVariant = DarkExtendedColors.hairline,
    error = Color(0xFFF87171),
    onError = Color(0xFF450A0A),
)

private val SmileLightColors = lightColorScheme(
    primary = Color(0xFF1D4ED8),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFDBEAFE),
    onPrimaryContainer = Color(0xFF1E3A8A),
    secondary = Color(0xFF475569),
    onSecondary = Color.White,
    background = LightExtendedColors.background,
    onBackground = LightExtendedColors.textPrimary,
    surface = LightExtendedColors.surfaceCard,
    onSurface = LightExtendedColors.textPrimary,
    surfaceVariant = LightExtendedColors.surfaceSubtle,
    onSurfaceVariant = LightExtendedColors.textSecondary,
    surfaceContainer = LightExtendedColors.surfaceCard,
    surfaceContainerHigh = LightExtendedColors.sheetSurface,
    surfaceContainerHighest = LightExtendedColors.surfaceSubtle,
    outline = LightExtendedColors.hairlineStrong,
    outlineVariant = LightExtendedColors.hairline,
    error = Color(0xFFBE123C),
    onError = Color.White,
)

@Composable
fun SmileTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit,
) {
    val colorScheme = if (darkTheme) SmileDarkColors else SmileLightColors
    val extendedColors = if (darkTheme) DarkExtendedColors else LightExtendedColors
    CompositionLocalProvider(LocalSmileColors provides extendedColors) {
        MaterialTheme(
            colorScheme = colorScheme,
            content = content,
        )
    }
}
