package at.ac.mstelfs.smile.ui.theme

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ThemeModeTest {
    @Test
    fun fromStorageValue_defaultsToSystemForNullOrUnknown() {
        assertEquals(ThemeMode.SYSTEM, ThemeMode.fromStorageValue(null))
        assertEquals(ThemeMode.SYSTEM, ThemeMode.fromStorageValue(""))
        assertEquals(ThemeMode.SYSTEM, ThemeMode.fromStorageValue("unknown"))
    }

    @Test
    fun fromStorageValue_roundTripsAllModes() {
        for (mode in ThemeMode.entries) {
            assertEquals(mode, ThemeMode.fromStorageValue(mode.storageValue))
        }
    }

    @Test
    fun resolveIsDark_followsSystemWhenSystemModeSelected() {
        assertTrue(ThemeMode.SYSTEM.resolveIsDark(isSystemDark = true))
        assertFalse(ThemeMode.SYSTEM.resolveIsDark(isSystemDark = false))
    }

    @Test
    fun resolveIsDark_overridesSystemForExplicitLightAndDark() {
        assertFalse(ThemeMode.LIGHT.resolveIsDark(isSystemDark = true))
        assertFalse(ThemeMode.LIGHT.resolveIsDark(isSystemDark = false))
        assertTrue(ThemeMode.DARK.resolveIsDark(isSystemDark = true))
        assertTrue(ThemeMode.DARK.resolveIsDark(isSystemDark = false))
    }

    @Test
    fun quickToggle_switchesToOppositeExplicitAppearance() {
        assertEquals(ThemeMode.LIGHT, ThemeMode.quickToggle(isCurrentlyDark = true))
        assertEquals(ThemeMode.DARK, ThemeMode.quickToggle(isCurrentlyDark = false))
    }
}
