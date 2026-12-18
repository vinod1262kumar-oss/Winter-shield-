package com.wintershield.app.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

@Composable
fun WinterShieldMark(
    modifier: Modifier = Modifier,
    size: Dp = 34.dp
) {
    Canvas(modifier = modifier.size(size)) {
        val scaleX = this.size.width / 36f
        val scaleY = this.size.height / 36f
        withTransform({
            scale(scaleX, scaleY, pivot = Offset.Zero)
        }) {
            val shield = Path().apply {
                moveTo(18f, 2.8f)
                lineTo(30.8f, 7.9f)
                lineTo(30.8f, 17.3f)
                cubicTo(30.8f, 25.2f, 25.4f, 31.8f, 18f, 33.7f)
                cubicTo(10.6f, 31.8f, 5.2f, 25.2f, 5.2f, 17.3f)
                lineTo(5.2f, 7.9f)
                close()
            }
            drawPath(shield, Color.White)
            drawPath(shield, Color.White, style = Stroke(width = 1.4f, join = StrokeJoin.Round))

            val snowflake = Path().apply {
                moveTo(18f, 9.2f)
                lineTo(18f, 26.8f)
                moveTo(10.4f, 13.6f)
                lineTo(25.6f, 22.4f)
                moveTo(25.6f, 13.6f)
                lineTo(10.4f, 22.4f)
                moveTo(16f, 11.4f)
                lineTo(18f, 13.2f)
                lineTo(20f, 11.4f)
                moveTo(16f, 24.6f)
                lineTo(18f, 22.8f)
                lineTo(20f, 24.6f)
                moveTo(11.6f, 16.1f)
                lineTo(13.8f, 15.6f)
                lineTo(13.1f, 13.4f)
                moveTo(24.4f, 19.9f)
                lineTo(22.2f, 20.4f)
                lineTo(22.9f, 22.6f)
                moveTo(24.4f, 16.1f)
                lineTo(22.2f, 15.6f)
                lineTo(22.9f, 13.4f)
                moveTo(11.6f, 19.9f)
                lineTo(13.8f, 20.4f)
                lineTo(13.1f, 22.6f)
            }
            drawPath(
                snowflake,
                Color(0xFF125347),
                style = Stroke(width = 1.75f, cap = StrokeCap.Round, join = StrokeJoin.Round)
            )
        }
    }
}
