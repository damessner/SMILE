package at.ac.mstelfs.smile.data

import android.content.SharedPreferences
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.net.ConnectException

class PasswordResetClientTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    private fun makeClient(
        baseURL: String = "https://smile.schule.intern",
        handler: (Request) -> Response,
    ): ApiClient {
        val prefs = MapSharedPreferences(mutableMapOf(ApiClient.KEY_SERVER_URL to baseURL))
        val outbox = OfflineOutboxStore(File(tempFolder.root, "outbox.json"))
        val okHttp = OkHttpClient.Builder()
            .addInterceptor(Interceptor { chain -> handler(chain.request()) })
            .build()
        return ApiClient.forTesting(prefs, outbox, okHttp)
    }

    private fun jsonResponse(request: Request, code: Int, body: String): Response =
        Response.Builder()
            .request(request)
            .protocol(Protocol.HTTP_1_1)
            .code(code)
            .message(if (code in 200..299) "OK" else "Error")
            .body(body.toResponseBody("application/json".toMediaType()))
            .build()

    @Test
    fun decodesPasswordResetResponses() {
        val json = Json { ignoreUnknownKeys = true }

        val enabled = json.decodeFromString<PasswordResetStatusResponse>("""{"enabled":true}""")
        assertTrue(enabled.enabled)

        val disabled = json.decodeFromString<PasswordResetStatusResponse>("""{"enabled":false}""")
        assertFalse(disabled.enabled)

        val forgot = json.decodeFromString<ForgotPasswordResponse>(
            """{"success":true,"notice":"Link wurde versendet."}"""
        )
        assertTrue(forgot.success)
        assertEquals("Link wurde versendet.", forgot.notice)

        val forgotNoNotice = json.decodeFromString<ForgotPasswordResponse>("""{"success":true}""")
        assertTrue(forgotNoNotice.success)
        assertNull(forgotNoNotice.notice)
    }

    @Test
    fun getPasswordResetStatusReturnsEnabledFromServer() = runBlocking {
        var capturedUrl: String? = null
        var capturedMethod: String? = null
        val client = makeClient { request ->
            capturedUrl = request.url.toString()
            capturedMethod = request.method
            jsonResponse(request, 200, """{"enabled":true}""")
        }

        val status = client.getPasswordResetStatus()
        assertTrue(status.enabled)
        assertEquals("GET", capturedMethod)
        assertEquals("https://smile.schule.intern/api/auth/password-reset-status", capturedUrl)
    }

    @Test
    fun getPasswordResetStatusFallsBackToFalseWhenOfflineOrInvalid() = runBlocking {
        val offlineClient = makeClient { _ ->
            throw ConnectException("Network unreachable")
        }
        assertFalse(offlineClient.getPasswordResetStatus().enabled)

        val errorClient = makeClient { request ->
            jsonResponse(request, 500, """{"error":"Serverfehler"}""")
        }
        assertFalse(errorClient.getPasswordResetStatus().enabled)

        var networkCalled = false
        val insecureCheckClient = makeClient { request ->
            networkCalled = true
            jsonResponse(request, 200, """{"enabled":true}""")
        }
        assertFalse(insecureCheckClient.getPasswordResetStatus(serverURL = "http://demo.dpdns.org").enabled)
        assertFalse("Disallowed public http:// host must not hit network", networkCalled)
    }

    @Test
    fun requestPasswordResetRejectsEmptyIdentifierWithoutNetworkCall() = runBlocking {
        var networkCalled = false
        val client = makeClient { request ->
            networkCalled = true
            jsonResponse(request, 200, """{"success":true}""")
        }

        var caught: ApiException.ServerError? = null
        try {
            client.requestPasswordReset("   \t\n  ")
        } catch (e: ApiException.ServerError) {
            caught = e
        }

        assertFalse("Empty identifier must not trigger network call", networkCalled)
        assertEquals(400, caught?.status)
        assertEquals("EMPTY_IDENTIFIER", caught?.code)
    }

    @Test
    fun requestPasswordResetSendsTrimmedIdentifierAndReturnsNotice() = runBlocking {
        val expectedNotice =
            "Falls ein passendes Konto mit hinterlegter E-Mail-Adresse existiert, wurde ein Link zum Zurücksetzen versendet."
        var capturedUrl: String? = null
        var capturedBody: String? = null

        val client = makeClient { request ->
            capturedUrl = request.url.toString()
            val buffer = Buffer()
            request.body?.writeTo(buffer)
            capturedBody = buffer.readUtf8()
            jsonResponse(request, 200, """{"success":true,"notice":"$expectedNotice"}""")
        }

        val response = client.requestPasswordReset(
            identifier = "  ofj  ",
            serverURL = "ms-telfs.smile-schule.at",
        )
        assertTrue(response.success)
        assertEquals(expectedNotice, response.notice)
        assertEquals("https://ms-telfs.smile-schule.at/api/auth/forgot-password", capturedUrl)

        val parsed = Json.parseToJsonElement(capturedBody!!).jsonObject
        assertEquals("ofj", parsed["identifier"]?.jsonPrimitive?.content)
    }

    @Test
    fun requestPasswordResetSurfacesRateLimitErrorAndBlocksInsecureHost() = runBlocking {
        val rateLimitedClient = makeClient { request ->
            jsonResponse(
                request,
                429,
                """{"error":"Zu viele Anfragen. Bitte später erneut versuchen.","code":"RATE_LIMITED"}""",
            )
        }

        var rateLimitError: ApiException.ServerError? = null
        try {
            rateLimitedClient.requestPasswordReset("ofj")
        } catch (e: ApiException.ServerError) {
            rateLimitError = e
        }
        assertEquals(429, rateLimitError?.status)
        assertEquals("RATE_LIMITED", rateLimitError?.code)
        assertTrue(rateLimitError?.message?.contains("Zu viele Anfragen") == true)

        var networkCalled = false
        val insecureClient = makeClient { request ->
            networkCalled = true
            jsonResponse(request, 200, """{"success":true}""")
        }
        var invalidUrlThrown = false
        try {
            insecureClient.requestPasswordReset("ofj", serverURL = "http://demo.dpdns.org")
        } catch (_: ApiException.InvalidURL) {
            invalidUrlThrown = true
        }
        assertTrue(invalidUrlThrown)
        assertFalse("Disallowed public http:// host must not hit network", networkCalled)
    }

    private class MapSharedPreferences(
        private val map: MutableMap<String, Any?> = mutableMapOf(),
    ) : SharedPreferences {
        override fun getAll(): MutableMap<String, *> = map.toMutableMap()
        override fun getString(key: String?, defValue: String?): String? = map[key] as? String ?: defValue
        override fun getStringSet(key: String?, defValues: MutableSet<String>?): MutableSet<String>? = defValues
        override fun getInt(key: String?, defValue: Int): Int = map[key] as? Int ?: defValue
        override fun getLong(key: String?, defValue: Long): Long = map[key] as? Long ?: defValue
        override fun getFloat(key: String?, defValue: Float): Float = map[key] as? Float ?: defValue
        override fun getBoolean(key: String?, defValue: Boolean): Boolean = map[key] as? Boolean ?: defValue
        override fun contains(key: String?): Boolean = map.containsKey(key)
        override fun edit(): SharedPreferences.Editor = Editor(map)
        override fun registerOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) {}
        override fun unregisterOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) {}

        private class Editor(private val map: MutableMap<String, Any?>) : SharedPreferences.Editor {
            private val updates = mutableMapOf<String, Any?>()
            private val removals = mutableSetOf<String>()
            private var clearAll = false

            override fun putString(key: String?, value: String?): SharedPreferences.Editor = apply {
                if (key != null) updates[key] = value
            }
            override fun putStringSet(key: String?, values: MutableSet<String>?): SharedPreferences.Editor = this
            override fun putInt(key: String?, value: Int): SharedPreferences.Editor = apply {
                if (key != null) updates[key] = value
            }
            override fun putLong(key: String?, value: Long): SharedPreferences.Editor = apply {
                if (key != null) updates[key] = value
            }
            override fun putFloat(key: String?, value: Float): SharedPreferences.Editor = apply {
                if (key != null) updates[key] = value
            }
            override fun putBoolean(key: String?, value: Boolean): SharedPreferences.Editor = apply {
                if (key != null) updates[key] = value
            }
            override fun remove(key: String?): SharedPreferences.Editor = apply {
                if (key != null) removals.add(key)
            }
            override fun clear(): SharedPreferences.Editor = apply { clearAll = true }
            override fun commit(): Boolean {
                apply()
                return true
            }
            override fun apply() {
                if (clearAll) map.clear()
                removals.forEach { map.remove(it) }
                map.putAll(updates)
            }
        }
    }
}
