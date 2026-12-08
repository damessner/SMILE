package at.ac.mstelfs.smile.data

import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import kotlinx.serialization.Serializable
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Stores teacher login credentials encrypted with an Android Keystore key that
 * requires biometric authentication — the Android equivalent of the iOS
 * Keychain entry protected with `kSecAccessControlBiometryCurrentSet`.
 *
 * The ciphertext (IV + AES-GCM blob) lives in SharedPreferences; the key never
 * leaves the Keystore and is invalidated when new biometrics are enrolled.
 */
object CredentialsStore {
    private const val PREFS_NAME = "smile_secure"
    private const val KEY_ALIAS = "smile_biometric_credentials_key"
    private const val KEY_BLOB = "biometric_credentials_blob"
    private const val GCM_TAG_BITS = 128
    private const val GCM_IV_BYTES = 12

    @Serializable
    data class SavedCredentials(
        val username: String,
        val password: String,
        /// The server address these credentials belong to. Saved biometric logins must
        /// never be replayed against a different server, so the login flow compares this
        /// against the configured base URL before using the stored password.
        val serverURL: String? = null,
    )

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    /** True when a biometry-protected credential blob exists (no prompt triggered). */
    fun hasSavedCredentials(ctx: Context): Boolean =
        prefs(ctx).contains(KEY_BLOB) && keyExists()

    private fun keyExists(): Boolean = try {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        ks.containsAlias(KEY_ALIAS)
    } catch (_: Exception) {
        false
    }

    private fun getOrCreateKey(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getEntry(KEY_ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }

        val builder = KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setInvalidatedByBiometricEnrollment(true)
        // Works with BiometricPrompt + CryptoObject on all API levels (on API 30+
        // this maps to "authentication required for every use, biometric or device
        // credential allowed").
        @Suppress("DEPRECATION")
        builder.setUserAuthenticationRequired(true)
        val keyGen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        keyGen.init(builder.build())
        return keyGen.generateKey()
    }

    private fun encryptCipher(): Cipher =
        Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.ENCRYPT_MODE, getOrCreateKey())
        }

    /** Cipher in DECRYPT_MODE for the stored blob — to be unlocked via BiometricPrompt CryptoObject. */
    fun decryptCipher(ctx: Context): Cipher? {
        val blob = storedBlob(ctx) ?: return null
        if (blob.size <= GCM_IV_BYTES) return null
        val iv = blob.copyOfRange(0, GCM_IV_BYTES)
        return try {
            Cipher.getInstance("AES/GCM/NoPadding").apply {
                init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(GCM_TAG_BITS, iv))
            }
        } catch (_: Exception) {
            // Key invalidated (e.g. new biometrics enrolled): drop the stale blob.
            clear(ctx)
            null
        }
    }

    fun save(ctx: Context, username: String, password: String, serverURL: String? = null) {
        try {
            val cipher = encryptCipher()
            val plain = Json.encodeToString(SavedCredentials(username, password, serverURL)).toByteArray(Charsets.UTF_8)
            val ciphertext = cipher.doFinal(plain)
            val blob = cipher.iv + ciphertext
            prefs(ctx).edit()
                .putString(KEY_BLOB, Base64.encodeToString(blob, Base64.NO_WRAP))
                .apply()
        } catch (_: Exception) {
            // Keystore unavailable — credentials simply are not persisted.
        }
    }

    /** Reads and decrypts the stored credentials with a cipher unlocked by biometrics. */
    fun readWithUnlockedCipher(ctx: Context, cipher: Cipher): SavedCredentials {
        val blob = storedBlob(ctx) ?: throw IllegalStateException("Keine gespeicherten Anmeldedaten gefunden.")
        val ciphertext = blob.copyOfRange(GCM_IV_BYTES, blob.size)
        val plain = cipher.doFinal(ciphertext)
        return Json.decodeFromString<SavedCredentials>(String(plain, Charsets.UTF_8))
    }

    fun clear(ctx: Context) {
        prefs(ctx).edit().remove(KEY_BLOB).apply()
        try {
            val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            if (ks.containsAlias(KEY_ALIAS)) ks.deleteEntry(KEY_ALIAS)
        } catch (_: Exception) { /* ignore */ }
    }

    private fun storedBlob(ctx: Context): ByteArray? =
        prefs(ctx).getString(KEY_BLOB, null)?.let { Base64.decode(it, Base64.NO_WRAP) }
}
