package com.gramdrive.android.ui.theme

import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext

enum class ThemeMode(val label: String) {
    LIGHT("Light"),
    DARK("Dark"),
    SYSTEM("System"),
}

enum class AccentPalette(val label: String, val swatchHex: Long) {
    BLUE("Google Blue", 0xFF0B57D0),
    TEAL("Teal", 0xFF006A6A),
    VIOLET("Violet", 0xFF6750A4),
    EMERALD("Emerald", 0xFF146C2E),
    ROSE("Rose", 0xFFB3265E),
    AMBER("Amber", 0xFF995500),
}

private fun lightScheme(
    primary: Color,
    primaryContainer: Color,
    onPrimaryContainer: Color,
    secondaryContainer: Color,
    onSecondaryContainer: Color,
): ColorScheme = lightColorScheme(
    primary = primary,
    onPrimary = Color.White,
    primaryContainer = primaryContainer,
    onPrimaryContainer = onPrimaryContainer,
    secondaryContainer = secondaryContainer,
    onSecondaryContainer = onSecondaryContainer,
    background = Color(0xFFF8FAFD),
    surface = Color(0xFFFFFFFF),
    surfaceContainerLowest = Color(0xFFFFFFFF),
    surfaceContainerLow = Color(0xFFF0F4F9),
    surfaceContainer = Color(0xFFE9EEF6),
    surfaceContainerHigh = Color(0xFFDFE4EC),
    surfaceContainerHighest = Color(0xFFD5DCE6),
    onSurface = Color(0xFF1F1F1F),
    onSurfaceVariant = Color(0xFF444746),
    outline = Color(0xFF747775),
    outlineVariant = Color(0xFFE0E2EC),
    error = Color(0xFFB3261E),
    errorContainer = Color(0xFFFCE8E6),
    onErrorContainer = Color(0xFF410E0B),
)

private fun darkScheme(
    primary: Color,
    onPrimary: Color,
    primaryContainer: Color,
    onPrimaryContainer: Color,
    secondaryContainer: Color,
    onSecondaryContainer: Color,
): ColorScheme = darkColorScheme(
    primary = primary,
    onPrimary = onPrimary,
    primaryContainer = primaryContainer,
    onPrimaryContainer = onPrimaryContainer,
    secondaryContainer = secondaryContainer,
    onSecondaryContainer = onSecondaryContainer,
    background = Color(0xFF131314),
    surface = Color(0xFF1E1F20),
    surfaceContainerLowest = Color(0xFF131314),
    surfaceContainerLow = Color(0xFF171819),
    surfaceContainer = Color(0xFF282A2C),
    surfaceContainerHigh = Color(0xFF333538),
    surfaceContainerHighest = Color(0xFF3E4145),
    onSurface = Color(0xFFE3E3E3),
    onSurfaceVariant = Color(0xFFC4C7C5),
    outline = Color(0xFF8E918F),
    outlineVariant = Color(0xFF37393C),
    error = Color(0xFFF2B8B5),
    errorContainer = Color(0xFF5C1B16),
    onErrorContainer = Color(0xFFFCE8E6),
)

private fun schemeFor(accent: AccentPalette, dark: Boolean): ColorScheme = when (accent) {
    AccentPalette.BLUE -> if (dark) {
        darkScheme(Color(0xFFA8C7FA), Color(0xFF062E6F), Color(0xFF0842A0), Color(0xFFD3E3FD), Color(0xFF004A77), Color(0xFFC2E7FF))
    } else {
        lightScheme(Color(0xFF0B57D0), Color(0xFFD3E3FD), Color(0xFF041E49), Color(0xFFC2E7FF), Color(0xFF001D35))
    }
    AccentPalette.TEAL -> if (dark) {
        darkScheme(Color(0xFF4DD0C8), Color(0xFF003737), Color(0xFF004F4F), Color(0xFFB2EBF2), Color(0xFF004F4C), Color(0xFFB2E8E4))
    } else {
        lightScheme(Color(0xFF006A6A), Color(0xFFB2EBF2), Color(0xFF002020), Color(0xFFB2E8E4), Color(0xFF00201F))
    }
    AccentPalette.VIOLET -> if (dark) {
        darkScheme(Color(0xFFD0BCFF), Color(0xFF381E72), Color(0xFF4F378B), Color(0xFFEADDFF), Color(0xFF4A4458), Color(0xFFE8DEF8))
    } else {
        lightScheme(Color(0xFF6750A4), Color(0xFFEADDFF), Color(0xFF21005D), Color(0xFFE8DEF8), Color(0xFF1D192B))
    }
    AccentPalette.EMERALD -> if (dark) {
        darkScheme(Color(0xFF6DD58C), Color(0xFF003915), Color(0xFF0F5223), Color(0xFFC4EED0), Color(0xFF1B4D2A), Color(0xFFC4EED0))
    } else {
        lightScheme(Color(0xFF146C2E), Color(0xFFC4EED0), Color(0xFF072711), Color(0xFFCCEBD5), Color(0xFF072711))
    }
    AccentPalette.ROSE -> if (dark) {
        darkScheme(Color(0xFFFFB1C8), Color(0xFF650031), Color(0xFF8F1D4B), Color(0xFFFFD9E2), Color(0xFF63243F), Color(0xFFFFD9E2))
    } else {
        lightScheme(Color(0xFFB3265E), Color(0xFFFFD9E2), Color(0xFF3E001D), Color(0xFFFFD9E4), Color(0xFF3E001D))
    }
    AccentPalette.AMBER -> if (dark) {
        darkScheme(Color(0xFFFFB95F), Color(0xFF4B2800), Color(0xFF7A4400), Color(0xFFFFDDB3), Color(0xFF5C3A0D), Color(0xFFFFDDB3))
    } else {
        lightScheme(Color(0xFF995500), Color(0xFFFFDDB3), Color(0xFF321900), Color(0xFFFFE4C2), Color(0xFF321900))
    }
}

@Composable
fun GramDriveTheme(
    themeMode: ThemeMode = ThemeMode.SYSTEM,
    accent: AccentPalette = AccentPalette.BLUE,
    dynamicColor: Boolean = false,
    content: @Composable () -> Unit,
) {
    val dark = when (themeMode) {
        ThemeMode.LIGHT -> false
        ThemeMode.DARK -> true
        ThemeMode.SYSTEM -> isSystemInDarkTheme()
    }
    val colorScheme = if (dynamicColor && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val context = LocalContext.current
        if (dark) dynamicDarkColorScheme(context) else dynamicLightColorScheme(context)
    } else {
        schemeFor(accent, dark)
    }

    MaterialTheme(
        colorScheme = colorScheme,
        content = content,
    )
}
