package at.ac.mstelfs.smile

import android.graphics.Color
import android.os.Bundle
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.fragment.app.FragmentActivity
import at.ac.mstelfs.smile.ui.ForcePasswordChangeScreen
import at.ac.mstelfs.smile.ui.LoginScreen
import at.ac.mstelfs.smile.ui.MainScreen
import at.ac.mstelfs.smile.ui.theme.SmileTheme
import at.ac.mstelfs.smile.ui.theme.ThemePreferenceStore

class MainActivity : FragmentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val api = (application as SmileApplication).apiClient
        enableEdgeToEdge()
        setContent {
            val themeStore = remember { ThemePreferenceStore(applicationContext) }
            val themeMode by themeStore.mode.collectAsState()
            val systemDark = isSystemInDarkTheme()
            val isDark = themeMode.resolveIsDark(systemDark)

            DisposableEffect(isDark) {
                val statusBarStyle = if (isDark) {
                    SystemBarStyle.dark(Color.TRANSPARENT)
                } else {
                    SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
                }
                val navigationBarStyle = if (isDark) {
                    SystemBarStyle.dark(0xFF070B13.toInt())
                } else {
                    SystemBarStyle.light(0xFFFFFFFF.toInt(), 0xFF0F172A.toInt())
                }
                enableEdgeToEdge(
                    statusBarStyle = statusBarStyle,
                    navigationBarStyle = navigationBarStyle,
                )
                onDispose {}
            }

            SmileTheme(darkTheme = isDark) {
                Surface(modifier = Modifier.fillMaxSize()) {
                    val isAuthenticated by api.isAuthenticated.collectAsState()
                    val user by api.currentUser.collectAsState()
                    LaunchedEffect(Unit) { api.checkSession() }
                    LaunchedEffect(isAuthenticated) {
                        if (!isAuthenticated) {
                            viewModelStore.clear()
                        }
                    }
                    when {
                        isAuthenticated && user != null && user!!.mustChangePassword == true ->
                            ForcePasswordChangeScreen(api, user!!)
                        isAuthenticated && user != null ->
                            MainScreen(
                                api = api,
                                user = user!!,
                                themeMode = themeMode,
                                isDarkTheme = isDark,
                                onThemeModeChange = { themeStore.setMode(it) },
                            )
                        else -> LoginScreen(api)
                    }
                }
            }
        }
    }
}
