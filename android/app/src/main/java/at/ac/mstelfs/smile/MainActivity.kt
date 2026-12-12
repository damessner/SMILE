package at.ac.mstelfs.smile

import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.fragment.app.FragmentActivity
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import at.ac.mstelfs.smile.ui.LoginScreen
import at.ac.mstelfs.smile.ui.ForcePasswordChangeScreen
import at.ac.mstelfs.smile.ui.MainScreen
import at.ac.mstelfs.smile.ui.theme.SmileTheme

class MainActivity : FragmentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val api = (application as SmileApplication).apiClient
        enableEdgeToEdge()
        setContent {
            SmileTheme {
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
                            MainScreen(api, user!!)
                        else -> LoginScreen(api)
                    }
                }
            }
        }
    }
}
