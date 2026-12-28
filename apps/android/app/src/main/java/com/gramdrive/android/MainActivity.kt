package com.gramdrive.android

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import com.gramdrive.android.ui.GramDriveApp
import com.gramdrive.android.ui.theme.GramDriveTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            GramDriveTheme {
                GramDriveApp()
            }
        }
    }
}
