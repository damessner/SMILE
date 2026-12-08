package at.ac.mstelfs.smile

import android.app.Application
import at.ac.mstelfs.smile.data.ApiClient

class SmileApplication : Application() {
    lateinit var apiClient: ApiClient
        private set

    override fun onCreate() {
        super.onCreate()
        apiClient = ApiClient(this)
    }
}
