package at.ac.mstelfs.smile.ui.theme

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

enum class ThemeMode(
    val storageValue: String,
    val label: String,
) {
    SYSTEM("system", "System"),
    LIGHT("light", "Hell"),
    DARK("dark", "Dunkel");

    fun resolveIsDark(isSystemDark: Boolean): Boolean = when (this) {
        SYSTEM -> isSystemDark
        LIGHT -> false
        DARK -> true
    }

    companion object {
        fun fromStorageValue(value: String?): ThemeMode =
            entries.firstOrNull { it.storageValue == value } ?: SYSTEM

        fun quickToggle(isCurrentlyDark: Boolean): ThemeMode =
            if (isCurrentlyDark) LIGHT else DARK
    }
}

class ThemePreferenceStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val _mode = MutableStateFlow(
        ThemeMode.fromStorageValue(prefs.getString(KEY_THEME_MODE, ThemeMode.SYSTEM.storageValue))
    )
    val mode: StateFlow<ThemeMode> = _mode.asStateFlow()

    fun setMode(newMode: ThemeMode) {
        if (_mode.value == newMode) return
        prefs.edit().putString(KEY_THEME_MODE, newMode.storageValue).apply()
        _mode.value = newMode
    }

    companion object {
        const val PREFS_NAME = "smile_theme_prefs"
        const val KEY_THEME_MODE = "theme_mode"
    }
}
