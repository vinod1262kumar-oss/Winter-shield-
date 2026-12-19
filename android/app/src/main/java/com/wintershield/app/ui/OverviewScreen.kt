package com.wintershield.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.wintershield.app.R
import com.wintershield.app.auth.AuthStatus
import com.wintershield.app.auth.AuthUiState
import com.wintershield.app.ui.components.GlassCard
import com.wintershield.app.ui.components.GlassCardBody
import com.wintershield.app.ui.components.GlassCardTitle
import com.wintershield.app.ui.components.WinterPrimaryButton
import com.wintershield.app.ui.theme.Ink

@Composable
fun OverviewScreen(
    onOpenBleConsole: () -> Unit,
    authState: AuthUiState,
    authBusy: Boolean,
    onSignIn: () -> Unit,
    onSignOut: () -> Unit,
    onRefreshAccount: () -> Unit,
    onOpenWorkspace: () -> Unit,
    modifier: Modifier = Modifier
) {
    Column(
        modifier = modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp, vertical = 24.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp)
    ) {
        Text(
            text = stringResource(R.string.home_title),
            color = androidx.compose.ui.graphics.Color.White,
            style = MaterialTheme.typography.displaySmall,
            fontWeight = FontWeight.SemiBold
        )
        Text(
            text = stringResource(R.string.home_subtitle),
            color = androidx.compose.ui.graphics.Color.White.copy(alpha = 0.9f),
            style = MaterialTheme.typography.titleMedium
        )

        AuthenticationCard(
            state = authState,
            busy = authBusy,
            onSignIn = onSignIn,
            onSignOut = onSignOut,
            onRefreshAccount = onRefreshAccount,
            onOpenWorkspace = onOpenWorkspace
        )

        GlassCard(modifier = Modifier.fillMaxWidth()) {
            GlassCardTitle(text = stringResource(R.string.home_subtitle))
            Spacer(modifier = Modifier.height(8.dp))
            GlassCardBody(text = stringResource(R.string.home_description))
        }

        GlassCard(modifier = Modifier.fillMaxWidth()) {
            GlassCardTitle(text = stringResource(R.string.ble_console_title))
            Spacer(modifier = Modifier.height(8.dp))
            GlassCardBody(text = stringResource(R.string.ble_console_description))
            Spacer(modifier = Modifier.height(18.dp))
            WinterPrimaryButton(
                text = stringResource(R.string.navigation_ble_console),
                onClick = onOpenBleConsole
            )
        }

        GlassCard(modifier = Modifier.fillMaxWidth()) {
            GlassCardTitle(text = "Emergency notice")
            Spacer(modifier = Modifier.height(8.dp))
            Text(
                text = stringResource(R.string.emergency_notice),
                color = Ink,
                style = MaterialTheme.typography.bodySmall
            )
        }
    }
}

@Composable
private fun AuthenticationCard(
    state: AuthUiState,
    busy: Boolean,
    onSignIn: () -> Unit,
    onSignOut: () -> Unit,
    onRefreshAccount: () -> Unit,
    onOpenWorkspace: () -> Unit
) {
    val title = when (state.status) {
        AuthStatus.LOADING -> stringResource(R.string.auth_loading)
        AuthStatus.UNCONFIGURED -> stringResource(R.string.auth_unconfigured_title)
        AuthStatus.SIGNED_OUT -> stringResource(R.string.auth_signed_out_title)
        AuthStatus.SIGNED_IN -> stringResource(R.string.auth_signed_in_title)
        AuthStatus.UNPROVISIONED -> stringResource(R.string.auth_unprovisioned_title)
        AuthStatus.INACTIVE -> stringResource(R.string.auth_inactive_title)
        AuthStatus.ORGANISATION_PENDING -> stringResource(R.string.auth_organisation_pending_title)
        AuthStatus.UNAUTHORIZED -> stringResource(R.string.auth_unauthorized_title)
        AuthStatus.EXPIRED -> stringResource(R.string.auth_expired_title)
        AuthStatus.SERVICE_UNAVAILABLE -> stringResource(R.string.auth_service_unavailable_title)
        AuthStatus.ERROR -> stringResource(R.string.auth_error_title)
    }

    GlassCard(modifier = Modifier.fillMaxWidth()) {
        GlassCardTitle(text = stringResource(R.string.auth_title))
        Text(
            text = title,
            modifier = Modifier.padding(top = 12.dp),
            color = Ink,
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.SemiBold
        )
        val body = state.message ?: when (state.status) {
            AuthStatus.UNCONFIGURED -> stringResource(R.string.auth_unconfigured_body)
            AuthStatus.SIGNED_OUT -> stringResource(R.string.auth_signed_out_body)
            else -> stringResource(R.string.auth_default_access_note)
        }
        GlassCardBody(text = body, modifier = Modifier.padding(top = 6.dp))

        state.profile?.let { profile ->
            GlassCardBody(
                text = stringResource(R.string.auth_profile_name, profile.displayName),
                modifier = Modifier.padding(top = 12.dp)
            )
            GlassCardBody(
                text = stringResource(R.string.auth_profile_role, profile.role),
                modifier = Modifier.padding(top = 4.dp)
            )
            GlassCardBody(
                text = stringResource(R.string.auth_profile_status, profile.accountStatus),
                modifier = Modifier.padding(top = 4.dp)
            )
            profile.organisationApprovalStatus?.let { approval ->
                GlassCardBody(
                    text = stringResource(R.string.auth_org_status, approval),
                    modifier = Modifier.padding(top = 4.dp)
                )
            }
        }

        if (state.status == AuthStatus.SIGNED_OUT ||
            state.status == AuthStatus.EXPIRED ||
            state.status == AuthStatus.ERROR
        ) {
            Spacer(Modifier.height(16.dp))
            WinterPrimaryButton(
                text = if (busy) stringResource(R.string.auth_work_in_progress)
                else stringResource(R.string.auth_sign_in),
                onClick = onSignIn,
                enabled = !busy
            )
        }

        if (state.status == AuthStatus.SIGNED_IN ||
            state.status == AuthStatus.UNPROVISIONED ||
            state.status == AuthStatus.INACTIVE ||
            state.status == AuthStatus.ORGANISATION_PENDING ||
            state.status == AuthStatus.UNAUTHORIZED ||
            state.status == AuthStatus.SERVICE_UNAVAILABLE
        ) {
            TextButton(onClick = onRefreshAccount, enabled = !busy) {
                Text(stringResource(R.string.auth_refresh))
            }
        }

        if (state.status == AuthStatus.SIGNED_IN) {
            Spacer(Modifier.height(12.dp))
            WinterPrimaryButton(
                text = "Open ${state.profile?.role?.lowercase()?.replaceFirstChar { it.titlecase() } ?: ""} workspace",
                onClick = onOpenWorkspace,
                enabled = !busy
            )
        }

        if (state.status != AuthStatus.SIGNED_OUT &&
            state.status != AuthStatus.LOADING
        ) {
            TextButton(onClick = onSignOut, enabled = !busy) {
                Text(stringResource(R.string.auth_sign_out))
            }
        }
    }
}
