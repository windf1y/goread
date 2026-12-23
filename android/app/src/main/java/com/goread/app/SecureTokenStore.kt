package com.goread.app

import android.annotation.SuppressLint
import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Persists the session token encrypted with an Android Keystore AES-GCM key.
 * SharedPreferences only ever contains iv+ciphertext. The token can be revoked
 * server-side at any time; clearing it here removes the local copy.
 */
class SecureTokenStore(context: Context) {
    private val preferences = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun loadToken(): String? {
        val payload = preferences.getString(KEY_TOKEN, null) ?: return null
        return try {
            val combined = Base64.decode(payload, Base64.NO_WRAP)
            if (combined.size <= IV_LENGTH) return null
            val cipher = Cipher.getInstance(TRANSFORMATION)
            val iv = combined.copyOfRange(0, IV_LENGTH)
            val encrypted = combined.copyOfRange(IV_LENGTH, combined.size)
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(128, iv))
            val token = String(cipher.doFinal(encrypted), Charsets.UTF_8)
            if (TOKEN_VALUE.matches(token)) token else null
        } catch (_: Exception) {
            preferences.edit().remove(KEY_TOKEN).apply()
            null
        }
    }

    /** Returns false if secure storage is unavailable; the in-memory session still works. */
    @SuppressLint("ApplySharedPref")
    fun saveToken(token: String): Boolean {
        return try {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
            val encrypted = cipher.doFinal(token.toByteArray(Charsets.UTF_8))
            val combined = cipher.iv + encrypted
            preferences.edit()
                .putString(KEY_TOKEN, Base64.encodeToString(combined, Base64.NO_WRAP))
                .commit()
        } catch (_: Exception) {
            false
        }
    }

    fun clear() {
        try {
            preferences.edit().remove(KEY_TOKEN).apply()
        } catch (_: Exception) {
            // Nothing else to clear.
        }
    }

    private fun getOrCreateKey(): SecretKey {
        val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        (keyStore.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        generator.init(
            KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }

    companion object {
        private const val PREFS_NAME = "goread_secure"
        private const val KEY_TOKEN = "session_token"
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val KEY_ALIAS = "goread_session_key_v1"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val IV_LENGTH = 12
        private val TOKEN_VALUE = Regex("^[A-Za-z0-9_-]{32,128}$")
    }
}
