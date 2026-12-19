package com.wintershield.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import com.wintershield.app.R

private val Outfit = FontFamily(Font(R.font.outfit_variable))
private val JakartaSans = FontFamily(Font(R.font.plus_jakarta_sans_variable))
private val JetBrainsMono = FontFamily(Font(R.font.jetbrains_mono_variable))

private val BaseTypography = Typography()
private val WinterTypography = Typography(
    displayLarge = BaseTypography.displayLarge.copy(
        fontFamily = Outfit,
        fontWeight = FontWeight.SemiBold
    ),
    displayMedium = BaseTypography.displayMedium.copy(
        fontFamily = Outfit,
        fontWeight = FontWeight.SemiBold
    ),
    displaySmall = BaseTypography.displaySmall.copy(
        fontFamily = Outfit,
        fontWeight = FontWeight.SemiBold
    ),
    headlineLarge = BaseTypography.headlineLarge.copy(
        fontFamily = Outfit,
        fontWeight = FontWeight.SemiBold
    ),
    headlineMedium = BaseTypography.headlineMedium.copy(
        fontFamily = Outfit,
        fontWeight = FontWeight.SemiBold
    ),
    headlineSmall = BaseTypography.headlineSmall.copy(
        fontFamily = Outfit,
        fontWeight = FontWeight.SemiBold
    ),
    titleLarge = BaseTypography.titleLarge.copy(
        fontFamily = Outfit,
        fontWeight = FontWeight.SemiBold
    ),
    titleMedium = BaseTypography.titleMedium.copy(
        fontFamily = JakartaSans,
        fontWeight = FontWeight.SemiBold
    ),
    titleSmall = BaseTypography.titleSmall.copy(
        fontFamily = JakartaSans,
        fontWeight = FontWeight.SemiBold
    ),
    bodyLarge = BaseTypography.bodyLarge.copy(fontFamily = JakartaSans),
    bodyMedium = BaseTypography.bodyMedium.copy(fontFamily = JakartaSans),
    bodySmall = BaseTypography.bodySmall.copy(fontFamily = JakartaSans),
    labelLarge = BaseTypography.labelLarge.copy(
        fontFamily = JakartaSans,
        fontWeight = FontWeight.SemiBold
    ),
    labelMedium = BaseTypography.labelMedium.copy(fontFamily = JetBrainsMono),
    labelSmall = BaseTypography.labelSmall.copy(fontFamily = JetBrainsMono)
)

private val WinterColorScheme = lightColorScheme(
    primary = Forest,
    onPrimary = IceCard,
    secondary = EmeraldBright,
    onSecondary = Ink,
    tertiary = BlueAccent,
    background = MistBottom,
    onBackground = Ink,
    surface = IceCard,
    onSurface = Ink,
    surfaceVariant = MistTop,
    onSurfaceVariant = InkMuted,
    outline = InkMuted.copy(alpha = 0.24f)
)

@Composable
fun WinterShieldTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = WinterColorScheme,
        typography = WinterTypography,
        content = content
    )
}
