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
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.wintershield.app.R
import com.wintershield.app.ui.components.GlassCard
import com.wintershield.app.ui.components.GlassCardBody
import com.wintershield.app.ui.components.GlassCardTitle
import com.wintershield.app.ui.components.WinterPrimaryButton
import com.wintershield.app.ui.theme.Ink

@Composable
fun OverviewScreen(
    onOpenBleConsole: () -> Unit,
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
