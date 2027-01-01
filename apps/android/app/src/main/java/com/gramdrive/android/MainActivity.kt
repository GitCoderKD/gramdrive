package com.gramdrive.android

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.*
import com.gramdrive.android.core.telegram.TdLibEngine
import com.gramdrive.android.data.local.DriveStore
import com.gramdrive.android.ui.GramDriveApp
import com.gramdrive.android.ui.theme.GramDriveTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        val store = DriveStore(applicationContext)
        val tdEngine = TdLibEngine(applicationContext, store)

        setContent {
            var themeMode by remember { mutableStateOf(store.themeMode) }
            var accent by remember { mutableStateOf(store.accent) }
            var dynamicColor by remember { mutableStateOf(store.dynamicColor) }

            GramDriveTheme(
                themeMode = themeMode,
                accent = accent,
                dynamicColor = dynamicColor,
            ) {
                GramDriveApp(
                    store = store,
                    tdEngine = tdEngine,
                    themeMode = themeMode,
                    accent = accent,
                    dynamicColor = dynamicColor,
                    onThemeChange = {
                        themeMode = it
                        store.themeMode = it
                    },
                    onAccentChange = {
                        accent = it
                        store.accent = it
                    },
                    onDynamicColorChange = {
                        dynamicColor = it
                        store.dynamicColor = it
                    },
                )
            }
        }
    }
}
