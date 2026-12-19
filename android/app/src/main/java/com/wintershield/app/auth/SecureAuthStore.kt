package com.wintershield.app.auth

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.security.GeneralSecurityException
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal class SecureAuthStore(context: Context) {
    private val preferences = context.getSharedPreferences(
        "wintershield_auth_secure",
        Context.MODE_PRIVATE
    )

    @Synchronized
    fun readSession(): SupabaseSession? =
        readEncrypted(SESSION_KEY)?.let { json ->
            val value = JSONObject(json)
            SupabaseSession(
                accessToken = value.getString("access_token"),
                refreshToken = value.getString("refresh_token"),
                expiresAtEpochSeconds = value.getLong("expires_at")
            )
        }

    @Synchronized
    fun writeSession(session: SupabaseSession) {
        val json = JSONObject()
            .put("access_token", session.accessToken)
            .put("refresh_token", session.refreshToken)
            .put("expires_at", session.expiresAtEpochSeconds)
        writeEncrypted(SESSION_KEY, json.toString())
    }

    @Synchronized
    fun clearSession() {
        check(preferences.edit().remove(SESSION_KEY).commit()) {
            "Unable to clear the encrypted authentication session."
        }
    }

    @Synchronized
    fun writePendingOAuth(pending: PendingOAuth) {
        val json = JSONObject()
            .put("state", pending.state)
            .put("code_verifier", pending.codeVerifier)
            .put("created_at", pending.createdAtEpochSeconds)
        writeEncrypted(PENDING_OAUTH_KEY, json.toString())
    }

    @Synchronized
    fun consumePendingOAuth(): PendingOAuth? {
        val json = readEncrypted(PENDING_OAUTH_KEY)
        check(preferences.edit().remove(PENDING_OAUTH_KEY).commit()) {
            "Unable to clear the pending OAuth transaction."
        }
        return json?.let {
            val value = JSONObject(it)
            PendingOAuth(
                state = value.getString("state"),
                codeVerifier = value.getString("code_verifier"),
                createdAtEpochSeconds = value.getLong("created_at")
            )
        }
    }

    @Synchronized
    fun clearPendingOAuth() {
        check(preferences.edit().remove(PENDING_OAUTH_KEY).commit()) {
            "Unable to clear the pending OAuth transaction."
        }
    }

    @Synchronized
    private fun readEncrypted(key: String): String? {
        val encoded = preferences.getString(key, null) ?: return null
        val payload = Base64.decode(encoded, Base64.NO_WRAP)
        if (payload.size <= IV_LENGTH) {
            throw GeneralSecurityException("Encrypted authentication data is incomplete.")
        }
        val iv = payload.copyOfRange(0, IV_LENGTH)
        val ciphertext = payload.copyOfRange(IV_LENGTH, payload.size)
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(TAG_LENGTH_BITS, iv))
        return String(cipher.doFinal(ciphertext), Charsets.UTF_8)
    }

    @Synchronized
    private fun writeEncrypted(key: String, value: String) {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
        val payload = cipher.iv + cipher.doFinal(value.toByteArray(Charsets.UTF_8))
        val encoded = Base64.encodeToString(payload, Base64.NO_WRAP)
        check(preferences.edit().putString(key, encoded).commit()) {
            "Unable to persist encrypted authentication data."
        }
    }

    private fun getOrCreateKey(): SecretKey {
        val keyStore = KeyStore.getInstance(ANDROID_KEY_STORE).apply { load(null) }
        val existing = keyStore.getKey(KEY_ALIAS, null) as? SecretKey
        if (existing != null) {
            return existing
        }

        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEY_STORE)
        generator.init(
            KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        )
        return generator.generateKey()
    }

    private companion object {
        const val ANDROID_KEY_STORE = "AndroidKeyStore"
        const val KEY_ALIAS = "wintershield-auth-aes-gcm"
        const val SESSION_KEY = "session"
        const val PENDING_OAUTH_KEY = "pending_oauth"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val IV_LENGTH = 12
        const val TAG_LENGTH_BITS = 128
    }
}
