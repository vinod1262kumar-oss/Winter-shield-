package com.wintershield.app.auth

enum class AuthStatus {
    LOADING,
    UNCONFIGURED,
    SIGNED_OUT,
    SIGNED_IN,
    UNPROVISIONED,
    INACTIVE,
    ORGANISATION_PENDING,
    UNAUTHORIZED,
    EXPIRED,
    SERVICE_UNAVAILABLE,
    ERROR
}

data class ServerProfile(
    val id: String,
    val displayName: String,
    val role: String,
    val accountStatus: String,
    val organisationId: String?,
    val organisationApprovalStatus: String?
)

data class AuthUiState(
    val status: AuthStatus,
    val profile: ServerProfile? = null,
    val message: String? = null
) {
    companion object {
        val Loading = AuthUiState(AuthStatus.LOADING)
        val SignedOut = AuthUiState(AuthStatus.SIGNED_OUT)
    }
}

internal data class SupabaseSession(
    val accessToken: String,
    val refreshToken: String,
    val expiresAtEpochSeconds: Long
)

internal data class PendingOAuth(
    val state: String,
    val codeVerifier: String,
    val createdAtEpochSeconds: Long
)
