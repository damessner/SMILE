package at.ac.mstelfs.smile.ui

import android.view.HapticFeedbackConstants
import android.view.View

/** Natives haptisches Feedback — Android-Äquivalent zum iOS `Haptics`. */
object Haptics {
    fun View.impact(heavy: Boolean = false) {
        performHapticFeedback(
            if (heavy) HapticFeedbackConstants.LONG_PRESS else HapticFeedbackConstants.VIRTUAL_KEY,
            HapticFeedbackConstants.FLAG_IGNORE_GLOBAL_SETTING,
        )
    }

    fun View.notify(success: Boolean) {
        val const = if (success) {
            if (android.os.Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM
            else HapticFeedbackConstants.LONG_PRESS
        } else {
            if (android.os.Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.REJECT
            else HapticFeedbackConstants.LONG_PRESS
        }
        performHapticFeedback(const, HapticFeedbackConstants.FLAG_IGNORE_GLOBAL_SETTING)
    }
}
