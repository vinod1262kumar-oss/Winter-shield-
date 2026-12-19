package com.wintershield.app.auth

import android.content.Context
import android.net.Uri
import android.util.Base64
import com.wintershield.app.BuildConfig
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.security.GeneralSecurityException
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.UUID

internal class AuthRepository(context: Context) {
    private val store = SecureAuthStore(context.applicationContext)
    private val api = WinterShieldApi()
    private val random = SecureRandom()

    val isConfigured: Boolean
        get() = api.supabaseConfigured && api.apiConfigured

    fun readAccessToken(): String? =
        try {
            store.readSession()?.accessToken
        } catch (_: GeneralSecurityException) {
            null
        } catch (_: JSONException) {
            null
        }

    fun createGoogleAuthorizationUri(): Uri {
        check(api.supabaseConfigured) {
            "Supabase URL and public anon key must be configured at build time."
        }
        val verifier = randomUrlSafeValue(32)
        val state = randomUrlSafeValue(32)
        val challenge = Base64.encodeToString(
            MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII)),
            Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP
        )
        store.writePendingOAuth(
            PendingOAuth(
                state = state,
                codeVerifier = verifier,
                createdAtEpochSeconds = nowEpochSeconds()
            )
        )
        return api.authorizationUri(
            redirectUri = BuildConfig.OAUTH_REDIRECT_URI,
            state = state,
            codeChallenge = challenge
        )
    }

    fun isOAuthCallback(uri: Uri?): Boolean {
        val configuredRedirect = Uri.parse(BuildConfig.OAUTH_REDIRECT_URI)
        return uri != null &&
            uri.scheme == configuredRedirect.scheme &&
            uri.host == configuredRedirect.host &&
            uri.path.orEmpty() == configuredRedirect.path.orEmpty() &&
            uri.port == configuredRedirect.port &&
            uri.userInfo == null &&
            uri.fragment == null
    }

    fun restoreSession(): AuthUiState {
        if (!api.supabaseConfigured) {
            return AuthUiState(
                AuthStatus.UNCONFIGURED,
                message = "Supabase URL and public anon key are not configured for this Android build."
            )
        }
        val session = store.readSession() ?: return AuthUiState.SignedOut
        val current = refreshIfNeeded(session) ?: return AuthUiState(
            AuthStatus.EXPIRED,
            message = "Your sign-in session expired. Sign in with Google again."
        )
        return loadAuthoritativeProfile(current, canRefreshAfterUnauthorized = true)
    }

    fun completeGoogleSignIn(callback: Uri): AuthUiState {
        if (!isOAuthCallback(callback)) {
            return AuthUiState(AuthStatus.ERROR, message = "The sign-in callback URI is invalid.")
        }
        val pending = store.consumePendingOAuth()
            ?: return AuthUiState(
                AuthStatus.EXPIRED,
                message = "This sign-in attempt is missing or has already been used. Start again."
            )
        val transactionAge = nowEpochSeconds() - pending.createdAtEpochSeconds
        if (transactionAge < 0 || transactionAge > OAUTH_TRANSACTION_TTL_SECONDS) {
            return AuthUiState(
                AuthStatus.EXPIRED,
                message = "This sign-in attempt expired. Start again."
            )
        }

        val returnedState = callback.getQueryParameter("state")
        if (returnedState.isNullOrBlank() ||
            !MessageDigest.isEqual(
                pending.state.toByteArray(Charsets.UTF_8),
                returnedState.toByteArray(Charsets.UTF_8)
            )
        ) {
            return AuthUiState(
                AuthStatus.ERROR,
                message = "The sign-in response could not be verified. Start again."
            )
        }

        val providerError = callback.getQueryParameter("error_description")
            ?: callback.getQueryParameter("error")
        if (!providerError.isNullOrBlank()) {
            return AuthUiState(AuthStatus.ERROR, message = providerError)
        }

        val authCode = callback.getQueryParameter("code")
        if (authCode.isNullOrBlank()) {
            return AuthUiState(
                AuthStatus.ERROR,
                message = "The sign-in response did not contain an authorization code."
            )
        }

        val session = try {
            api.exchangeCode(authCode, pending.codeVerifier)
        } catch (error: RemoteException) {
            return AuthUiState(AuthStatus.ERROR, message = error.message)
        } catch (error: IOException) {
            return AuthUiState(
                AuthStatus.SERVICE_UNAVAILABLE,
                message = "Unable to complete sign-in because the authentication service is unreachable."
            )
        } catch (error: JSONException) {
            return AuthUiState(
                AuthStatus.ERROR,
                message = "The authentication service returned an invalid sign-in response."
            )
        }
        store.writeSession(session)
        return loadAuthoritativeProfile(session, canRefreshAfterUnauthorized = true)
    }

    fun refreshProfile(): AuthUiState {
        if (!api.supabaseConfigured) {
            return AuthUiState(
                AuthStatus.UNCONFIGURED,
                message = "Supabase URL and public anon key are not configured for this Android build."
            )
        }
        val session = store.readSession() ?: return AuthUiState.SignedOut
        val current = refreshIfNeeded(session) ?: return AuthUiState(
            AuthStatus.EXPIRED,
            message = "Your sign-in session expired. Sign in with Google again."
        )
        return loadAuthoritativeProfile(current, canRefreshAfterUnauthorized = true)
    }

    fun signOut(): AuthUiState {
        var remoteError: String? = null
        val session = try {
            store.readSession()
        } catch (error: GeneralSecurityException) {
            remoteError = "Stored session data could not be read; local sign-out will still clear it."
            null
        } catch (error: JSONException) {
            remoteError = "Stored session data was invalid; local sign-out will still clear it."
            null
        } catch (error: IllegalArgumentException) {
            remoteError = "Stored session data was invalid; local sign-out will still clear it."
            null
        }
        if (session != null && api.supabaseConfigured) {
            try {
                api.signOut(session.accessToken)
            } catch (error: IOException) {
                remoteError = remoteSignOutMessage()
            } catch (error: RemoteException) {
                remoteError = remoteSignOutMessage()
            } catch (error: SecurityException) {
                remoteError = remoteSignOutMessage()
            }
        }
        store.clearSession()
        store.clearPendingOAuth()
        return AuthUiState(AuthStatus.SIGNED_OUT, message = remoteError)
    }

    fun cancelGoogleSignIn() {
        store.clearPendingOAuth()
    }

    private fun refreshIfNeeded(session: SupabaseSession): SupabaseSession? {
        if (session.expiresAtEpochSeconds > nowEpochSeconds() + TOKEN_REFRESH_WINDOW_SECONDS) {
            return session
        }
        return try {
            api.refreshSession(session.refreshToken).also(store::writeSession)
        } catch (error: RemoteException) {
            if (error.httpStatus == 400 || error.httpStatus == 401) {
                store.clearSession()
                null
            } else {
                throw error
            }
        }
    }

    private fun loadAuthoritativeProfile(
        session: SupabaseSession,
        canRefreshAfterUnauthorized: Boolean
    ): AuthUiState {
        val response = try {
            api.getCurrentProfile(session.accessToken)
        } catch (error: RemoteException) {
            return when (error.code) {
                "IDENTITY_NOT_FOUND" ->
                    AuthUiState(AuthStatus.UNPROVISIONED, message = error.message)
                "ACCOUNT_INACTIVE" ->
                    AuthUiState(AuthStatus.INACTIVE, message = error.message)
                "ORGANISATION_NOT_APPROVED", "ORGANISATION_MEMBERSHIP_REQUIRED" ->
                    AuthUiState(AuthStatus.ORGANISATION_PENDING, message = error.message)
                "INVALID_TOKEN", "UNAUTHENTICATED" -> {
                    if (canRefreshAfterUnauthorized) {
                        refreshAfterUnauthorized(session)
                    } else {
                        store.clearSession()
                        AuthUiState(
                            AuthStatus.EXPIRED,
                            message = "The server rejected this session. Sign in with Google again."
                        )
                    }
                }
                "AUTH_PROVIDER_UNCONFIGURED", "DATABASE_UNAVAILABLE", "DATABASE_ERROR" ->
                    AuthUiState(AuthStatus.SERVICE_UNAVAILABLE, message = error.message)
                else -> if (error.httpStatus == 401 || error.httpStatus == 403) {
                    AuthUiState(AuthStatus.UNAUTHORIZED, message = error.message)
                } else {
                    AuthUiState(AuthStatus.ERROR, message = error.message)
                }
            }
        } catch (error: IOException) {
            return AuthUiState(
                AuthStatus.SERVICE_UNAVAILABLE,
                message = "Unable to reach the WinterShield API. Your session is securely retained."
            )
        }

        return try {
            val root = JSONObject(response.body)
            if (!root.optBoolean("success", false)) {
                return AuthUiState(
                    AuthStatus.ERROR,
                    message = "The WinterShield API returned an unsuccessful profile response."
                )
            }
            val profile = parseServerProfile(root.getJSONObject("data"))
            when {
                profile.accountStatus != "ACTIVE" ->
                    AuthUiState(
                        AuthStatus.INACTIVE,
                        profile,
                        "Your WinterShield account is not active. Access remains locked."
                    )
                profile.role == "ORG_ADMIN" &&
                    (profile.organisationId == null ||
                        profile.organisationApprovalStatus != "APPROVED") ->
                    AuthUiState(
                        AuthStatus.ORGANISATION_PENDING,
                        profile,
                        "Organisation membership and approval are required before access is available."
                    )
                profile.role == "RESPONDER" &&
                    profile.organisationId != null &&
                    profile.organisationApprovalStatus != "APPROVED" ->
                    AuthUiState(
                        AuthStatus.ORGANISATION_PENDING,
                        profile,
                        "The responder organisation must be approved before access is available."
                    )
                else -> AuthUiState(AuthStatus.SIGNED_IN, profile)
            }
        } catch (error: JSONException) {
            AuthUiState(
                AuthStatus.ERROR,
                message = "The WinterShield API returned a profile that does not match its contract."
            )
        } catch (error: IllegalArgumentException) {
            AuthUiState(
                AuthStatus.ERROR,
                message = "The WinterShield API returned an invalid profile identifier."
            )
        }
    }

    private fun refreshAfterUnauthorized(session: SupabaseSession): AuthUiState {
        val refreshed = try {
            api.refreshSession(session.refreshToken).also(store::writeSession)
        } catch (error: RemoteException) {
            if (error.httpStatus == 400 || error.httpStatus == 401) {
                store.clearSession()
                return AuthUiState(
                    AuthStatus.EXPIRED,
                    message = "Your sign-in session expired. Sign in with Google again."
                )
            }
            return AuthUiState(AuthStatus.SERVICE_UNAVAILABLE, message = error.message)
        } catch (error: IOException) {
            return AuthUiState(
                AuthStatus.SERVICE_UNAVAILABLE,
                message = "Unable to refresh your sign-in session because Supabase is unreachable."
            )
        } catch (error: JSONException) {
            return AuthUiState(
                AuthStatus.ERROR,
                message = "Supabase returned an invalid refreshed session."
            )
        }
        return loadAuthoritativeProfile(refreshed, canRefreshAfterUnauthorized = false)
    }

    private fun parseServerProfile(data: JSONObject): ServerProfile {
        val id = data.getString("id")
        UUID.fromString(id)
        val displayName = data.getString("displayName")
        val role = data.getString("role")
        val accountStatus = data.getString("accountStatus")
        val organisationId = data.optString("organisationId").takeIf { it.isNotBlank() && it != "null" }
        organisationId?.let(UUID::fromString)
        val organisationApprovalStatus = data.optString("organisationApprovalStatus")
            .takeIf { it.isNotBlank() && it != "null" }
        if (role !in PROFILE_ROLES ||
            accountStatus !in ACCOUNT_STATUSES ||
            (organisationApprovalStatus != null &&
                organisationApprovalStatus !in ORGANISATION_APPROVAL_STATUSES)
        ) {
            throw JSONException("The profile contains an unsupported status or role.")
        }
        return ServerProfile(
            id = id,
            displayName = displayName,
            role = role,
            accountStatus = accountStatus,
            organisationId = organisationId,
            organisationApprovalStatus = organisationApprovalStatus
        )
    }

    private fun randomUrlSafeValue(size: Int): String {
        val bytes = ByteArray(size)
        random.nextBytes(bytes)
        return Base64.encodeToString(
            bytes,
            Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP
        )
    }

    private fun nowEpochSeconds(): Long = System.currentTimeMillis() / 1000L

    private fun remoteSignOutMessage(): String =
        "Signed out on this device, but the remote sign-out could not be confirmed."

    private companion object {
        const val TOKEN_REFRESH_WINDOW_SECONDS = 60L
        const val OAUTH_TRANSACTION_TTL_SECONDS = 5 * 60L

        val PROFILE_ROLES = setOf("RESIDENT", "RESPONDER", "ORG_ADMIN", "PLATFORM_ADMIN")
        val ACCOUNT_STATUSES = setOf("PENDING", "ACTIVE", "SUSPENDED", "ARCHIVED")
        val ORGANISATION_APPROVAL_STATUSES = setOf("PENDING", "APPROVED", "REJECTED", "SUSPENDED")
    }
}
