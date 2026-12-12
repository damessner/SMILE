package at.ac.mstelfs.smile.data

import android.content.SharedPreferences
import okhttp3.Cookie
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

class PersistentCookieJarTest {

    @Test
    fun concurrentReadsWritesAndClearsDoNotThrowOrCorruptStore() {
        val prefs = InMemorySharedPreferences()
        val jar = PersistentCookieJar(prefs)
        val url = "https://smiletelfs.dpdns.org/api/classes".toHttpUrl()
        val futureExpiry = System.currentTimeMillis() + 3_600_000L

        val threadCount = 8
        val iterationsPerThread = 200
        val executor = Executors.newFixedThreadPool(threadCount)
        val startLatch = CountDownLatch(1)
        val doneLatch = CountDownLatch(threadCount)
        val failure = AtomicReference<Throwable?>(null)

        try {
            for (t in 0 until threadCount) {
                executor.submit {
                    try {
                        startLatch.await(5, TimeUnit.SECONDS)
                        for (i in 0 until iterationsPerThread) {
                            when ((t + i) % 5) {
                                0, 1 -> {
                                    val cookie = Cookie.Builder()
                                        .name("session_${i % 16}")
                                        .value("val_${t}_$i")
                                        .domain("smiletelfs.dpdns.org")
                                        .path("/")
                                        .expiresAt(futureExpiry)
                                        .secure()
                                        .httpOnly()
                                        .build()
                                    jar.saveFromResponse(url, listOf(cookie))
                                }
                                2, 3 -> {
                                    val loaded = jar.loadForRequest(url)
                                    // Iterating the returned list must be safe while other threads mutate.
                                    for (c in loaded) {
                                        assertTrue(c.name.startsWith("session_"))
                                    }
                                }
                                else -> {
                                    if (i % 25 == 0) {
                                        jar.clearAll()
                                    } else {
                                        jar.loadForRequest(url)
                                    }
                                }
                            }
                        }
                    } catch (e: Throwable) {
                        failure.compareAndSet(null, e)
                    } finally {
                        doneLatch.countDown()
                    }
                }
            }

            startLatch.countDown()
            assertTrue("Multithreaded cookie test timed out", doneLatch.await(30, TimeUnit.SECONDS))
        } finally {
            executor.shutdownNow()
        }

        failure.get()?.let { throw AssertionError("Concurrent access failed", it) }

        // Verify persistence works cleanly after concurrent load.
        jar.clearAll()
        val finalCookie = Cookie.Builder()
            .name("sid")
            .value("abc123")
            .domain("smiletelfs.dpdns.org")
            .path("/")
            .expiresAt(futureExpiry)
            .secure()
            .httpOnly()
            .build()
        jar.saveFromResponse(url, listOf(finalCookie))

        val reloadedJar = PersistentCookieJar(prefs)
        val cookies = reloadedJar.loadForRequest(url)
        assertEquals(1, cookies.size)
        assertEquals("sid", cookies.first().name)
        assertEquals("abc123", cookies.first().value)
    }

    private class InMemorySharedPreferences : SharedPreferences {
        private val data = ConcurrentHashMap<String, Any>()

        override fun getAll(): MutableMap<String, *> = HashMap(data)
        override fun getString(key: String?, defValue: String?): String? =
            (key?.let { data[it] } as? String) ?: defValue
        override fun getStringSet(key: String?, defValues: MutableSet<String>?): MutableSet<String>? =
            defValues
        override fun getInt(key: String?, defValue: Int): Int =
            (key?.let { data[it] } as? Int) ?: defValue
        override fun getLong(key: String?, defValue: Long): Long =
            (key?.let { data[it] } as? Long) ?: defValue
        override fun getFloat(key: String?, defValue: Float): Float =
            (key?.let { data[it] } as? Float) ?: defValue
        override fun getBoolean(key: String?, defValue: Boolean): Boolean =
            (key?.let { data[it] } as? Boolean) ?: defValue
        override fun contains(key: String?): Boolean = key != null && data.containsKey(key)
        override fun registerOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) {}
        override fun unregisterOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) {}

        override fun edit(): SharedPreferences.Editor = object : SharedPreferences.Editor {
            private val pendingPut = HashMap<String, Any>()
            private val pendingRemove = HashSet<String>()
            private var clearAll = false

            override fun putString(key: String?, value: String?): SharedPreferences.Editor {
                if (key != null) {
                    if (value == null) pendingRemove.add(key) else pendingPut[key] = value
                }
                return this
            }

            override fun putStringSet(key: String?, values: MutableSet<String>?): SharedPreferences.Editor = this
            override fun putInt(key: String?, value: Int): SharedPreferences.Editor = this
            override fun putLong(key: String?, value: Long): SharedPreferences.Editor = this
            override fun putFloat(key: String?, value: Float): SharedPreferences.Editor = this
            override fun putBoolean(key: String?, value: Boolean): SharedPreferences.Editor = this

            override fun remove(key: String?): SharedPreferences.Editor {
                if (key != null) pendingRemove.add(key)
                return this
            }

            override fun clear(): SharedPreferences.Editor {
                clearAll = true
                return this
            }

            override fun commit(): Boolean {
                apply()
                return true
            }

            override fun apply() {
                if (clearAll) data.clear()
                pendingRemove.forEach { data.remove(it) }
                data.putAll(pendingPut)
            }
        }
    }
}
