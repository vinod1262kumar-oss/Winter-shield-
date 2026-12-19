package com.wintershield.app.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.wintershield.app.R
import com.wintershield.app.auth.AuthUiState
import com.wintershield.app.ui.components.WinterBackdrop
import com.wintershield.app.ui.components.WinterShieldMark
import com.wintershield.app.ui.theme.EmeraldRim
import com.wintershield.app.ui.theme.IceBorder
import com.wintershield.app.ui.theme.IceCard
import com.wintershield.app.ui.theme.SkyDeep

@Composable
fun WinterShieldApp(
    authState: AuthUiState,
    authBusy: Boolean,
    onOpenBleConsole: () -> Unit,
    onSignIn: () -> Unit,
    onSignOut: () -> Unit,
    onRefreshAccount: () -> Unit,
    onOpenWorkspace: () -> Unit
) {
    Box(modifier = Modifier.fillMaxSize()) {
        WinterBackdrop()
        Column(modifier = Modifier.fillMaxSize()) {
            WinterTopBar()
            OverviewScreen(
                onOpenBleConsole = onOpenBleConsole,
                authState = authState,
                authBusy = authBusy,
                onSignIn = onSignIn,
                onSignOut = onSignOut,
                onRefreshAccount = onRefreshAccount,
                onOpenWorkspace = onOpenWorkspace,
                modifier = Modifier.weight(1f)
            )
            WinterBottomNavigation(onOpenBleConsole = onOpenBleConsole)
        }
    }
}

@Composable
private fun WinterTopBar() {
    Column {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(64.dp)
                .background(
                    Brush.verticalGradient(
                        listOf(SkyDeep.copy(alpha = 0.94f), Color(0xBD104E45))
                    )
                )
                .padding(horizontal = 18.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            WinterShieldMark()
            Text(
                text = stringResource(R.string.home_title),
                color = Color.White,
                style = MaterialTheme.typography.titleLarge
            )
        }
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(1.dp)
                .background(Color.White.copy(alpha = 0.16f))
        )
    }
}

@Composable
private fun WinterBottomNavigation(onOpenBleConsole: () -> Unit) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        color = IceCard.copy(alpha = 0.94f),
        border = BorderStroke(1.dp, IceBorder.copy(alpha = 0.9f)),
        shadowElevation = 12.dp,
        shape = RoundedCornerShape(topStart = 22.dp, topEnd = 22.dp)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            NavigationAction(
                label = stringResource(R.string.navigation_home),
                selected = true,
                onClick = {},
                modifier = Modifier.weight(1f)
            )
            NavigationAction(
                label = stringResource(R.string.navigation_ble_console),
                selected = false,
                onClick = onOpenBleConsole,
                modifier = Modifier.weight(1f)
            )
        }
    }
}

@Composable
private fun NavigationAction(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    Surface(
        onClick = onClick,
        modifier = modifier.height(44.dp),
        shape = RoundedCornerShape(24.dp),
        color = if (selected) SkyDeep else Color.Transparent,
        border = if (selected) BorderStroke(1.dp, EmeraldRim.copy(alpha = 0.6f)) else null
    ) {
        Box(contentAlignment = Alignment.Center) {
            Text(
                text = label,
                color = if (selected) Color.White else SkyDeep,
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.SemiBold
            )
        }
    }
}
