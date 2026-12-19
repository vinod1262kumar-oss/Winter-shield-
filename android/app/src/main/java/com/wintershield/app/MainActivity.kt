package com.wintershield.app

import android.content.Intent
import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.appcompat.app.AppCompatActivity
import com.wintershield.app.ui.WinterShieldApp
import com.wintershield.app.ui.theme.WinterShieldTheme

class MainActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            WinterShieldTheme {
                WinterShieldApp(
                    onOpenBleConsole = {
                        startActivity(Intent(this, BleDemoActivity::class.java))
                    }
                )
            }
        }
    }
}
