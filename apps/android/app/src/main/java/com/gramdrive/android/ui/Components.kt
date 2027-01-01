package com.gramdrive.android.ui

import android.graphics.Bitmap
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.InsertDriveFile
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.google.zxing.BarcodeFormat
import com.google.zxing.MultiFormatWriter
import com.gramdrive.android.core.crypto.GramDriveCrypto
import com.gramdrive.android.core.telegram.TdAuthState
import com.gramdrive.android.data.local.DriveStore
import com.gramdrive.android.domain.model.DriveFile
import com.gramdrive.android.domain.model.DriveFormatters
import com.gramdrive.android.domain.model.FileCategory
import com.gramdrive.android.ui.theme.AccentPalette
import com.gramdrive.android.ui.theme.ThemeMode

/** Crisp GramDrive tri-color Material logo matching apps/web/public/icon.svg. */
@Composable
fun GramDriveLogo(size: Dp = 32.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val sx = this.size.width / 128f
        val sy = this.size.height / 128f
        val green = Path().apply {
            moveTo(44f * sx, 22f * sy)
            lineTo(84f * sx, 22f * sy)
            lineTo(64f * sx, 60f * sy)
            lineTo(32f * sx, 106f * sy)
            lineTo(14f * sx, 76f * sy)
            close()
        }
        val yellow = Path().apply {
            moveTo(84f * sx, 22f * sy)
            lineTo(114f * sx, 76f * sy)
            lineTo(74f * sx, 76f * sy)
            lineTo(54f * sx, 41.5f * sy)
            lineTo(44f * sx, 22f * sy)
            close()
        }
        val blue = Path().apply {
            moveTo(43f * sx, 76f * sy)
            lineTo(114f * sx, 76f * sy)
            lineTo(96f * sx, 106f * sy)
            lineTo(32f * sx, 106f * sy)
            close()
        }
        val center = Path().apply {
            moveTo(64f * sx, 46f * sy)
            lineTo(77f * sx, 68f * sy)
            lineTo(51f * sx, 68f * sy)
            close()
        }
        drawPath(green, Color(0xFF0F9D58))
        drawPath(yellow, Color(0xFFF4B400))
        drawPath(blue, Color(0xFF4285F4))
        drawPath(center, Color.White.copy(alpha = 0.94f))
    }
}

@Composable
fun FileTypeIcon(category: FileCategory, boxed: Boolean = false, size: Dp = 22.dp) {
    val (icon, tint) = when (category) {
        FileCategory.IMAGE -> Icons.Outlined.Image to Color(0xFFD93025)
        FileCategory.VIDEO -> Icons.Outlined.Movie to Color(0xFFC5221F)
        FileCategory.AUDIO -> Icons.Outlined.AudioFile to Color(0xFF9334E6)
        FileCategory.PDF -> Icons.Outlined.PictureAsPdf to Color(0xFFD93025)
        FileCategory.SPREADSHEET -> Icons.Outlined.TableChart to Color(0xFF188038)
        FileCategory.CODE -> Icons.Outlined.Code to Color(0xFF007B83)
        FileCategory.ARCHIVE -> Icons.Outlined.FolderZip to Color(0xFFB06000)
        FileCategory.DOCUMENT -> Icons.Outlined.Description to Color(0xFF1A73E8)
        FileCategory.OTHER -> Icons.AutoMirrored.Outlined.InsertDriveFile to Color(0xFF5F6368)
    }
    if (boxed) {
        Box(
            modifier = Modifier
                .size(size * 2.1f)
                .clip(RoundedCornerShape(16.dp))
                .background(tint.copy(alpha = 0.14f)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(size))
        }
    } else {
        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(size))
    }
}

@Composable
fun QrCodeImage(content: String, sizeDp: Dp = 200.dp) {
    val bitmap = remember(content) {
        runCatching {
            val matrix = MultiFormatWriter().encode(content, BarcodeFormat.QR_CODE, 480, 480)
            val bmp = Bitmap.createBitmap(matrix.width, matrix.height, Bitmap.Config.RGB_565)
            for (x in 0 until matrix.width) {
                for (y in 0 until matrix.height) {
                    bmp.setPixel(x, y, if (matrix.get(x, y)) android.graphics.Color.BLACK else android.graphics.Color.WHITE)
                }
            }
            bmp
        }.getOrNull()
    }
    if (bitmap != null) {
        Image(
            bitmap = bitmap.asImageBitmap(),
            contentDescription = "Telegram login QR code",
            modifier = Modifier
                .size(sizeDp)
                .clip(RoundedCornerShape(14.dp))
                .background(Color.White)
                .padding(8.dp),
        )
    }
}

@Composable
fun StorageAnalyticsContent(
    files: List<DriveFile>,
    connected: Boolean,
    channelTitle: String,
    onConnectClick: () -> Unit,
    onEmptyTrash: () -> Unit,
    onClearCache: () -> Unit,
) {
    val active = remember(files) { files.filter { it.trashedAt == null } }
    val trashed = remember(files) { files.filter { it.trashedAt != null } }
    val totalBytes = remember(active) { active.sumOf { it.sizeBytes } }
    val trashBytes = remember(trashed) { trashed.sumOf { it.sizeBytes } }
    val encryptedCount = remember(active) { active.count { it.encrypted } }

    val breakdown = remember(active) {
        active.groupBy { it.category }
            .map { (cat, list) -> Triple(cat, list.sumOf { it.sizeBytes }, list.size) }
            .sortedByDescending { it.second }
    }

    val colorFor: (FileCategory) -> Color = {
        when (it) {
            FileCategory.VIDEO -> Color(0xFFD93025)
            FileCategory.IMAGE -> Color(0xFFF9AB00)
            FileCategory.DOCUMENT -> Color(0xFF1A73E8)
            FileCategory.PDF -> Color(0xFFEA4335)
            FileCategory.SPREADSHEET -> Color(0xFF188038)
            FileCategory.AUDIO -> Color(0xFF9334E6)
            FileCategory.ARCHIVE -> Color(0xFF795548)
            FileCategory.CODE -> Color(0xFF00897B)
            FileCategory.OTHER -> Color(0xFF5F6368)
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(bottom = 96.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Surface(
            shape = RoundedCornerShape(24.dp),
            color = MaterialTheme.colorScheme.surfaceContainerLow,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(
                    if (connected) "Telegram Channel: $channelTitle" else "Local Device Storage",
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        DriveFormatters.formatBytes(totalBytes),
                        style = MaterialTheme.typography.headlineMedium,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Text(
                        "used · ∞ Unlimited",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(bottom = 4.dp),
                    )
                }

                // Stacked bar
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(12.dp)
                        .clip(CircleShape)
                        .background(MaterialTheme.colorScheme.outlineVariant),
                    horizontalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    if (totalBytes > 0) {
                        breakdown.forEach { (cat, bytes, _) ->
                            Box(
                                modifier = Modifier
                                    .weight((bytes.toFloat() / totalBytes.toFloat()).coerceAtLeast(0.04f))
                                    .fillMaxHeight()
                                    .background(colorFor(cat)),
                            )
                        }
                    }
                }

                breakdown.forEach { (cat, bytes, count) ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Box(Modifier.size(10.dp).clip(CircleShape).background(colorFor(cat)))
                            Text(cat.name.lowercase().replaceFirstChar { it.uppercase() }, style = MaterialTheme.typography.bodyMedium)
                        }
                        Text(
                            "${DriveFormatters.formatBytes(bytes)} · $count",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }

                if (!connected) {
                    Button(onClick = onConnectClick, shape = CircleShape) {
                        Icon(Icons.Outlined.Cloud, null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(8.dp))
                        Text("Connect Telegram Cloud")
                    }
                }
            }
        }

        Surface(
            shape = RoundedCornerShape(20.dp),
            color = MaterialTheme.colorScheme.surfaceContainerLow,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Icon(Icons.Outlined.Lock, null, tint = Color(0xFF9334E6))
                    Text("End-to-End Encryption", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                }
                Text(
                    "$encryptedCount file(s) protected with TeleDrive-compatible AES-256-GCM (TDE1).",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }

        Surface(
            shape = RoundedCornerShape(20.dp),
            color = MaterialTheme.colorScheme.surfaceContainerLow,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Icon(Icons.Outlined.DeleteOutline, null, tint = MaterialTheme.colorScheme.error)
                    Text(
                        "Trash (${trashed.size} items · ${DriveFormatters.formatBytes(trashBytes)})",
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedButton(onClick = onEmptyTrash, enabled = trashed.isNotEmpty()) {
                        Text("Empty trash")
                    }
                    TextButton(onClick = onClearCache) {
                        Text("Clear cache")
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsDialog(
    store: DriveStore,
    authState: TdAuthState,
    connectionLabel: String,
    themeMode: ThemeMode,
    accent: AccentPalette,
    dynamicColor: Boolean,
    encryptUploads: Boolean,
    onThemeChange: (ThemeMode) -> Unit,
    onAccentChange: (AccentPalette) -> Unit,
    onDynamicColorChange: (Boolean) -> Unit,
    onEncryptToggle: (Boolean) -> Unit,
    onRequestQr: () -> Unit,
    onOpenQrLink: (String) -> Unit,
    onSubmitPhone: (String) -> Unit,
    onSubmitCode: (String) -> Unit,
    onSubmitPassword: (String) -> Unit,
    onSyncNow: () -> Unit,
    onSignOut: () -> Unit,
    onMessage: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    var selectedTab by remember { mutableIntStateOf(0) }
    var usePhone by remember { mutableStateOf(false) }
    var phone by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var password2fa by remember { mutableStateOf("") }
    var useCustomCreds by remember { mutableStateOf(store.useCustomApiCreds) }
    var customApiId by remember { mutableStateOf(if (store.customApiId > 0) store.customApiId.toString() else "") }
    var customApiHash by remember { mutableStateOf(store.customApiHash) }
    var passphrase by remember { mutableStateOf("") }
    var workerUrl by remember { mutableStateOf(store.workerUrl) }
    var ownerToken by remember { mutableStateOf(store.ownerToken) }
    val tabs = listOf("Telegram", "Security", "Theme", "Cloud")

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Surface(
            modifier = Modifier
                .fillMaxWidth(0.94f)
                .fillMaxHeight(0.84f),
            shape = RoundedCornerShape(28.dp),
            color = MaterialTheme.colorScheme.surface,
            tonalElevation = 6.dp,
        ) {
            Column(Modifier.fillMaxSize()) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(start = 22.dp, end = 12.dp, top = 16.dp, bottom = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text("Settings & Storage", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
                    IconButton(onClick = onDismiss) { Icon(Icons.Filled.Close, "Close") }
                }

                PrimaryTabRow(selectedTabIndex = selectedTab) {
                    tabs.forEachIndexed { idx, label ->
                        Tab(
                            selected = selectedTab == idx,
                            onClick = { selectedTab = idx },
                            text = { Text(label, maxLines = 1) },
                        )
                    }
                }

                Column(
                    modifier = Modifier
                        .weight(1f)
                        .verticalScroll(rememberScrollState())
                        .padding(20.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    when (selectedTab) {
                        // TAB 0: Telegram
                        0 -> {
                            when (authState) {
                                is TdAuthState.Authorized -> {
                                    Surface(
                                        shape = RoundedCornerShape(16.dp),
                                        color = MaterialTheme.colorScheme.primaryContainer,
                                        modifier = Modifier.fillMaxWidth(),
                                    ) {
                                        Row(
                                            Modifier.padding(16.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                                        ) {
                                            Icon(Icons.Filled.CheckCircle, null, tint = MaterialTheme.colorScheme.primary)
                                            Column(Modifier.weight(1f)) {
                                                Text(authState.userName, fontWeight = FontWeight.SemiBold)
                                                Text(
                                                    "Drive: ${authState.channelTitle} · $connectionLabel",
                                                    style = MaterialTheme.typography.bodySmall,
                                                )
                                            }
                                        }
                                    }
                                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                        Button(onClick = onSyncNow) {
                                            Icon(Icons.Filled.Refresh, null, modifier = Modifier.size(18.dp))
                                            Spacer(Modifier.width(6.dp))
                                            Text("Sync now")
                                        }
                                        OutlinedButton(onClick = onSignOut) {
                                            Text("Sign out", color = MaterialTheme.colorScheme.error)
                                        }
                                    }
                                }

                                is TdAuthState.WaitQrScan -> {
                                    Column(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalAlignment = Alignment.CenterHorizontally,
                                        verticalArrangement = Arrangement.spacedBy(12.dp),
                                    ) {
                                        QrCodeImage(authState.link, sizeDp = 196.dp)
                                        Text(
                                            "Open Telegram → Settings → Devices → Link Desktop Device and scan, or tap below on this phone.",
                                            style = MaterialTheme.typography.bodySmall,
                                            textAlign = TextAlign.Center,
                                        )
                                        Button(onClick = { onOpenQrLink(authState.link) }) {
                                            Text("Confirm in Telegram App")
                                        }
                                    }
                                }

                                is TdAuthState.WaitCode -> {
                                    Text("Enter the login code sent to your Telegram app:", style = MaterialTheme.typography.bodyMedium)
                                    OutlinedTextField(
                                        value = code,
                                        onValueChange = { code = it },
                                        label = { Text("Login code") },
                                        singleLine = true,
                                        modifier = Modifier.fillMaxWidth(),
                                    )
                                    Button(onClick = { onSubmitCode(code) }, modifier = Modifier.fillMaxWidth()) {
                                        Text("Verify code")
                                    }
                                }

                                is TdAuthState.WaitPassword -> {
                                    Text(
                                        "Enter your 2FA password${if (authState.hint.isNotBlank()) " (hint: ${authState.hint})" else ""}:",
                                        style = MaterialTheme.typography.bodyMedium,
                                    )
                                    OutlinedTextField(
                                        value = password2fa,
                                        onValueChange = { password2fa = it },
                                        label = { Text("Two-step password") },
                                        visualTransformation = PasswordVisualTransformation(),
                                        singleLine = true,
                                        modifier = Modifier.fillMaxWidth(),
                                    )
                                    Button(onClick = { onSubmitPassword(password2fa) }, modifier = Modifier.fillMaxWidth()) {
                                        Text("Unlock & Connect")
                                    }
                                }

                                else -> {
                                    if (authState is TdAuthState.Error) {
                                        Surface(
                                            shape = RoundedCornerShape(12.dp),
                                            color = MaterialTheme.colorScheme.errorContainer,
                                            modifier = Modifier.fillMaxWidth(),
                                        ) {
                                            Text(
                                                authState.message,
                                                color = MaterialTheme.colorScheme.onErrorContainer,
                                                style = MaterialTheme.typography.bodySmall,
                                                modifier = Modifier.padding(12.dp),
                                            )
                                        }
                                    }

                                    Text(
                                        "Connect your Telegram account for unlimited encrypted cloud storage. Default API credentials are pre-configured.",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )

                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        FilterChip(
                                            selected = !usePhone,
                                            onClick = { usePhone = false },
                                            label = { Text("QR Code") },
                                            leadingIcon = { Icon(Icons.Filled.QrCode, null, modifier = Modifier.size(16.dp)) },
                                        )
                                        FilterChip(
                                            selected = usePhone,
                                            onClick = { usePhone = true },
                                            label = { Text("Phone OTP") },
                                            leadingIcon = { Icon(Icons.Filled.PhoneAndroid, null, modifier = Modifier.size(16.dp)) },
                                        )
                                    }

                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        modifier = Modifier.clickable {
                                            useCustomCreds = !useCustomCreds
                                            store.useCustomApiCreds = useCustomCreds
                                        },
                                    ) {
                                        Checkbox(
                                            checked = useCustomCreds,
                                            onCheckedChange = {
                                                useCustomCreds = it
                                                store.useCustomApiCreds = it
                                            },
                                        )
                                        Text("Use custom API credentials (optional)", style = MaterialTheme.typography.bodySmall)
                                    }

                                    if (useCustomCreds) {
                                        OutlinedTextField(
                                            value = customApiId,
                                            onValueChange = {
                                                customApiId = it
                                                store.customApiId = it.trim().toIntOrNull() ?: 0
                                            },
                                            label = { Text("Custom api_id") },
                                            singleLine = true,
                                            modifier = Modifier.fillMaxWidth(),
                                        )
                                        OutlinedTextField(
                                            value = customApiHash,
                                            onValueChange = {
                                                customApiHash = it
                                                store.customApiHash = it.trim()
                                            },
                                            label = { Text("Custom api_hash") },
                                            singleLine = true,
                                            modifier = Modifier.fillMaxWidth(),
                                        )
                                    }

                                    if (usePhone) {
                                        OutlinedTextField(
                                            value = phone,
                                            onValueChange = { phone = it },
                                            label = { Text("Phone (+country code)") },
                                            singleLine = true,
                                            modifier = Modifier.fillMaxWidth(),
                                        )
                                        Button(
                                            onClick = { onSubmitPhone(phone) },
                                            enabled = phone.isNotBlank(),
                                            modifier = Modifier.fillMaxWidth(),
                                        ) {
                                            Text("Send login code")
                                        }
                                    } else {
                                        Button(onClick = onRequestQr, modifier = Modifier.fillMaxWidth()) {
                                            Icon(Icons.Filled.QrCode, null, modifier = Modifier.size(18.dp))
                                            Spacer(Modifier.width(8.dp))
                                            Text("Show QR Login Code")
                                        }
                                    }
                                }
                            }
                        }

                        // TAB 1: Security / Encryption
                        1 -> {
                            Text(
                                "Zero-knowledge AES-256-GCM encryption (TDE1) compatible with GramDrive Web, TeleDrive, and Teldra.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Column(Modifier.weight(1f)) {
                                    Text("Encrypt new uploads", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                                    Text(
                                        if (store.contentKey != null) "Content key active on device" else "Generate a key below first",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                                Switch(
                                    checked = encryptUploads,
                                    enabled = store.contentKey != null,
                                    onCheckedChange = onEncryptToggle,
                                )
                            }
                            OutlinedTextField(
                                value = passphrase,
                                onValueChange = { passphrase = it },
                                label = { Text("Recovery passphrase (min 6 chars)") },
                                visualTransformation = PasswordVisualTransformation(),
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth(),
                            )
                            Button(
                                onClick = {
                                    if (passphrase.length < 6) {
                                        onMessage("Passphrase must be at least 6 characters.")
                                    } else {
                                        val key = GramDriveCrypto.generateContentKey()
                                        store.contentKey = key
                                        onEncryptToggle(true)
                                        onMessage("AES-256-GCM key generated & encryption enabled!")
                                    }
                                },
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Icon(Icons.Outlined.Key, null, modifier = Modifier.size(18.dp))
                                Spacer(Modifier.width(8.dp))
                                Text(if (store.contentKey != null) "Rotate encryption key" else "Generate key & enable")
                            }
                        }

                        // TAB 2: Material 3 Appearance
                        2 -> {
                            Text("Theme mode", style = MaterialTheme.typography.labelLarge)
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                ThemeMode.entries.forEach { mode ->
                                    FilterChip(
                                        selected = themeMode == mode,
                                        onClick = { onThemeChange(mode) },
                                        label = { Text(mode.label) },
                                    )
                                }
                            }
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Column(Modifier.weight(1f)) {
                                    Text("Material You Dynamic Color", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                                    Text("Match wallpaper colors (Android 12+)", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                                Switch(checked = dynamicColor, onCheckedChange = onDynamicColorChange)
                            }
                            Text("Accent palette", style = MaterialTheme.typography.labelLarge)
                            LazyRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                items(AccentPalette.entries) { palette ->
                                    Box(
                                        modifier = Modifier
                                            .size(44.dp)
                                            .clip(CircleShape)
                                            .background(Color(palette.swatchHex))
                                            .border(
                                                width = if (accent == palette && !dynamicColor) 3.dp else 0.dp,
                                                color = if (accent == palette && !dynamicColor) MaterialTheme.colorScheme.onSurface else Color.Transparent,
                                                shape = CircleShape,
                                            )
                                            .clickable {
                                                onDynamicColorChange(false)
                                                onAccentChange(palette)
                                            },
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        if (accent == palette && !dynamicColor) {
                                            Icon(Icons.Filled.Check, null, tint = Color.White, modifier = Modifier.size(20.dp))
                                        }
                                    }
                                }
                            }
                        }

                        // TAB 3: Cloudflare Edge Worker
                        3 -> {
                            Text(
                                "Connect your free Cloudflare Worker + D1 backend for password-protected public share links.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            OutlinedTextField(
                                value = workerUrl,
                                onValueChange = { workerUrl = it },
                                label = { Text("Worker URL") },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth(),
                            )
                            OutlinedTextField(
                                value = ownerToken,
                                onValueChange = { ownerToken = it },
                                label = { Text("Owner token (8+ chars)") },
                                visualTransformation = PasswordVisualTransformation(),
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth(),
                            )
                            Button(
                                onClick = {
                                    store.workerUrl = workerUrl.trim().trimEnd('/')
                                    store.ownerToken = ownerToken.trim()
                                    onMessage("Cloudflare settings saved.")
                                },
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Text("Save Worker configuration")
                            }
                        }
                    }
                }
            }
        }
    }
}
