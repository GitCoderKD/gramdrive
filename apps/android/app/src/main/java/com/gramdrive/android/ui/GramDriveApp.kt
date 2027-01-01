package com.gramdrive.android.ui

import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import com.gramdrive.android.core.telegram.TdAuthState
import com.gramdrive.android.core.telegram.TdLibEngine
import com.gramdrive.android.data.local.DriveStore
import com.gramdrive.android.domain.model.*
import com.gramdrive.android.ui.theme.AccentPalette
import com.gramdrive.android.ui.theme.ThemeMode
import java.io.File
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

enum class DriveSection(val label: String) {
    HOME("Home"),
    STARRED("Starred"),
    SHARED("Shared"),
    FILES("Files"),
    ENCRYPTED("Vault"),
    TRASH("Trash"),
    STORAGE("Storage"),
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GramDriveApp(
    store: DriveStore,
    tdEngine: TdLibEngine,
    themeMode: ThemeMode,
    accent: AccentPalette,
    dynamicColor: Boolean,
    onThemeChange: (ThemeMode) -> Unit,
    onAccentChange: (AccentPalette) -> Unit,
    onDynamicColorChange: (Boolean) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val drawerState = rememberDrawerState(DrawerValue.Closed)
    val snackbarHostState = remember { SnackbarHostState() }

    val authState by tdEngine.authState.collectAsState()
    val connectionLabel by tdEngine.connectionLabel.collectAsState()
    val uploadProgress by tdEngine.uploadProgress.collectAsState()
    val isConnected = authState is TdAuthState.Authorized

    var section by remember { mutableStateOf(DriveSection.HOME) }
    var currentFolderId by remember { mutableStateOf<String?>(null) }
    var isGridView by remember { mutableStateOf(store.isGridView) }
    var searchQuery by remember { mutableStateOf("") }
    var sortField by remember { mutableStateOf(SortField.NAME) }
    var sortAscending by remember { mutableStateOf(true) }
    var categoryFilter by remember { mutableStateOf<FileCategory?>(null) }
    var modifiedFilter by remember { mutableStateOf(ModifiedFilter.ALL) }
    var encryptionFilter by remember { mutableStateOf(EncryptionFilter.ALL) }
    var encryptUploads by remember { mutableStateOf(store.encryptUploads) }

    var folders by remember { mutableStateOf(store.loadFolders()) }
    var files by remember { mutableStateOf(store.loadFiles()) }
    var activity by remember { mutableStateOf(store.loadActivity()) }
    var transfers by remember { mutableStateOf<List<TransferItem>>(emptyList()) }

    var showNewSheet by remember { mutableStateOf(false) }
    var showSettings by remember { mutableStateOf(false) }
    var showSortSheet by remember { mutableStateOf(false) }
    var showTransfersSheet by remember { mutableStateOf(false) }
    var showCreateFolderDialog by remember { mutableStateOf(false) }
    var showCreateNoteDialog by remember { mutableStateOf(false) }
    var actionFile by remember { mutableStateOf<DriveFile?>(null) }
    var actionFolder by remember { mutableStateOf<DriveFolder?>(null) }
    var renameTarget by remember { mutableStateOf<Pair<Boolean, Pair<String, String>>?>(null) } // isFile to (id to oldName)
    var moveTarget by remember { mutableStateOf<Pair<Boolean, String>?>(null) } // isFile to id
    var previewFile by remember { mutableStateOf<DriveFile?>(null) }
    var syncing by remember { mutableStateOf(false) }

    fun toast(message: String) {
        scope.launch { snackbarHostState.showSnackbar(message) }
    }

    fun persist(nextFolders: List<DriveFolder> = folders, nextFiles: List<DriveFile> = files) {
        folders = nextFolders
        files = nextFiles
        store.saveFolders(nextFolders)
        store.saveFiles(nextFiles)
    }

    fun recordActivity(title: String, itemName: String) {
        val next = listOf(ActivityEvent(UUID.randomUUID().toString(), title, itemName)) + activity
        activity = next.take(80)
        store.saveActivity(activity)
    }

    fun syncFromTelegram() {
        if (!isConnected || syncing) return
        scope.launch {
            syncing = true
            runCatching { tdEngine.syncChannel() }
                .onSuccess { (remoteFolders, remoteFiles) ->
                    persist(remoteFolders, remoteFiles)
                    recordActivity("Synced from Telegram", "${remoteFiles.size} files")
                    toast("Synced ${remoteFiles.size} files from Telegram")
                }
                .onFailure { toast("Sync failed: ${it.message}") }
            syncing = false
        }
    }

    // Auto-start TDLib silently if user had an active channel previously
    LaunchedEffect(Unit) {
        if (store.activeChannelId != 0L) {
            tdEngine.startIfNeeded()
        }
    }

    LaunchedEffect(authState) {
        if (authState is TdAuthState.Authorized) {
            syncFromTelegram()
        }
    }

    // Android SAF file picker — works seamlessly on Android 8–15 with NO storage permission prompts!
    val uploadLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris: List<Uri> ->
        if (uris.isEmpty()) return@rememberLauncherForActivityResult
        scope.launch {
            var okCount = 0
            for (uri in uris) {
                var displayName = "upload_${System.currentTimeMillis()}"
                var size = 0L
                context.contentResolver.query(uri, null, null, null, null)?.use { cursor ->
                    val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                    if (cursor.moveToFirst()) {
                        if (nameIdx >= 0) displayName = cursor.getString(nameIdx) ?: displayName
                        if (sizeIdx >= 0) size = cursor.getLong(sizeIdx)
                    }
                }
                val mime = context.contentResolver.getType(uri) ?: DriveFormatters.mimeForName(displayName)
                val targetFolderId = if (section == DriveSection.FILES) currentFolderId else null
                val targetPath = DriveFormatters.buildFolderPath(targetFolderId, folders)
                val txId = UUID.randomUUID().toString()
                transfers = listOf(TransferItem(txId, displayName, true, 0L, size)) + transfers

                val tempFile = withContext(Dispatchers.IO) {
                    val safeName = displayName.replace(Regex("[^A-Za-z0-9._ -]"), "_")
                    val out = File(context.cacheDir, "up_${System.currentTimeMillis()}_$safeName")
                    context.contentResolver.openInputStream(uri)?.use { input ->
                        out.outputStream().use { output -> input.copyTo(output) }
                    }
                    out
                }

                runCatching {
                    val newFile = if (isConnected) {
                        tdEngine.uploadLocalFile(
                            localFile = tempFile,
                            displayName = displayName,
                            mimeType = mime,
                            folderId = targetFolderId,
                            folderPath = targetPath,
                            encrypt = encryptUploads,
                        )
                    } else {
                        val id = UUID.randomUUID().toString()
                        val now = System.currentTimeMillis()
                        DriveFile(
                            id = id,
                            name = displayName,
                            folderId = targetFolderId,
                            folderPath = targetPath,
                            mimeType = mime,
                            sizeBytes = tempFile.length(),
                            encrypted = encryptUploads && store.contentKey != null,
                            createdAt = now,
                            modifiedAt = now,
                            lastOpenedAt = now,
                            localPath = tempFile.absolutePath,
                        )
                    }
                    persist(nextFiles = listOf(newFile) + files)
                    recordActivity("Uploaded file", displayName)
                    transfers = transfers.map {
                        if (it.id == txId) it.copy(status = TransferStatus.COMPLETED, transferredBytes = newFile.sizeBytes, totalBytes = newFile.sizeBytes) else it
                    }
                    okCount++
                }.onFailure { err ->
                    transfers = transfers.map {
                        if (it.id == txId) it.copy(status = TransferStatus.FAILED, error = err.message) else it
                    }
                }
            }
            if (okCount > 0) toast("Uploaded $okCount file(s)")
        }
    }

    fun openOrShareFile(file: DriveFile, share: Boolean) {
        scope.launch {
            val local = withContext(Dispatchers.IO) {
                runCatching { tdEngine.downloadFile(file) }.getOrNull()
                    ?: file.localPath?.let { File(it) }?.takeIf { it.exists() }
            }
            if (local == null) {
                toast("Connect Telegram or save this file offline first.")
                return@launch
            }
            runCatching {
                val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", local)
                val intent = if (share) {
                    Intent(Intent.ACTION_SEND).apply {
                        type = file.mimeType
                        putExtra(Intent.EXTRA_STREAM, uri)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                } else {
                    Intent(Intent.ACTION_VIEW).apply {
                        setDataAndType(uri, file.mimeType)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                }
                context.startActivity(Intent.createChooser(intent, if (share) "Share ${file.name}" else "Open ${file.name}"))
            }.onFailure { toast("No app available to handle this file.") }
        }
    }

    val breadcrumbFolders = remember(section, currentFolderId, folders) {
        if (section != DriveSection.FILES || currentFolderId == null) emptyList()
        else {
            val map = folders.associateBy { it.id }
            val chain = mutableListOf<DriveFolder>()
            val seen = mutableSetOf<String>()
            var cur = map[currentFolderId]
            while (cur != null && seen.add(cur.id)) {
                chain.add(0, cur)
                cur = cur.parentId?.let { map[it] }
            }
            chain
        }
    }

    val nowMs = System.currentTimeMillis()
    val visibleFolders = remember(section, currentFolderId, searchQuery, folders, sortField, sortAscending) {
        val base = when (section) {
            DriveSection.TRASH -> folders.filter { it.trashedAt != null }
            DriveSection.HOME -> folders.filter { it.trashedAt == null }
            DriveSection.STARRED -> folders.filter { it.trashedAt == null && it.starred }
            DriveSection.FILES -> folders.filter { it.trashedAt == null && (searchQuery.isNotBlank() || it.parentId == currentFolderId) }
            else -> emptyList()
        }.filter { searchQuery.isBlank() || it.name.contains(searchQuery, ignoreCase = true) }

        val cmp = compareBy<DriveFolder> {
            when (sortField) {
                SortField.MODIFIED -> it.modifiedAt
                else -> it.name.lowercase()
            }
        }
        if (sortAscending) base.sortedWith(cmp) else base.sortedWith(cmp.reversed())
    }

    val visibleFiles = remember(section, currentFolderId, searchQuery, files, categoryFilter, modifiedFilter, encryptionFilter, sortField, sortAscending) {
        val day = 86_400_000L
        val base = when (section) {
            DriveSection.TRASH -> files.filter { it.trashedAt != null }
            DriveSection.HOME -> files.filter { it.trashedAt == null }
            DriveSection.STARRED -> files.filter { it.trashedAt == null && it.starred }
            DriveSection.SHARED -> files.filter { it.trashedAt == null && it.shared }
            DriveSection.ENCRYPTED -> files.filter { it.trashedAt == null && it.encrypted }
            DriveSection.FILES -> files.filter { it.trashedAt == null && (searchQuery.isNotBlank() || it.folderId == currentFolderId) }
            DriveSection.STORAGE -> files.filter { it.trashedAt == null }
        }.filter { f ->
            (searchQuery.isBlank() || f.name.contains(searchQuery, ignoreCase = true)) &&
                (categoryFilter == null || f.category == categoryFilter) &&
                when (modifiedFilter) {
                    ModifiedFilter.ALL -> true
                    ModifiedFilter.TODAY -> nowMs - f.modifiedAt <= day
                    ModifiedFilter.WEEK -> nowMs - f.modifiedAt <= 7 * day
                    ModifiedFilter.MONTH -> nowMs - f.modifiedAt <= 30 * day
                } &&
                when (encryptionFilter) {
                    EncryptionFilter.ALL -> true
                    EncryptionFilter.ENCRYPTED -> f.encrypted
                    EncryptionFilter.PLAIN -> !f.encrypted
                }
        }

        val sorted = when (sortField) {
            SortField.NAME -> if (sortAscending) base.sortedBy { it.name.lowercase() } else base.sortedByDescending { it.name.lowercase() }
            SortField.MODIFIED -> if (sortAscending) base.sortedBy { it.modifiedAt } else base.sortedByDescending { it.modifiedAt }
            SortField.SIZE -> if (sortAscending) base.sortedBy { it.sizeBytes } else base.sortedByDescending { it.sizeBytes }
        }
        sorted
    }

    val totalUsedBytes = remember(files) { files.filter { it.trashedAt == null }.sumOf { it.sizeBytes } }

    ModalNavigationDrawer(
        drawerState = drawerState,
        drawerContent = {
            ModalDrawerSheet {
                Row(
                    modifier = Modifier.padding(horizontal = 24.dp, vertical = 20.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    GramDriveLogo(size = 32.dp)
                    Column {
                        Text("GramDrive", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
                        Text(
                            if (isConnected) store.activeChannelTitle else "Telegram Cloud Drive",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                HorizontalDivider(Modifier.padding(bottom = 8.dp))

                val drawerItems = listOf(
                    Triple(DriveSection.HOME, "Home", Icons.Outlined.Home),
                    Triple(DriveSection.FILES, "My Drive", Icons.Outlined.Folder),
                    Triple(DriveSection.STARRED, "Starred", Icons.Outlined.StarBorder),
                    Triple(DriveSection.SHARED, "Shared links", Icons.Outlined.Group),
                    Triple(DriveSection.ENCRYPTED, "Encrypted Vault", Icons.Outlined.Lock),
                    Triple(DriveSection.TRASH, "Trash", Icons.Outlined.DeleteOutline),
                    Triple(DriveSection.STORAGE, "Storage", Icons.Outlined.CloudQueue),
                )
                drawerItems.forEach { (sec, title, icon) ->
                    NavigationDrawerItem(
                        label = { Text(title) },
                        selected = section == sec,
                        onClick = {
                            section = sec
                            if (sec == DriveSection.FILES) currentFolderId = null
                            scope.launch { drawerState.close() }
                        },
                        icon = { Icon(icon, null) },
                        modifier = Modifier.padding(NavigationDrawerItemDefaults.ItemPadding),
                    )
                }

                HorizontalDivider(Modifier.padding(vertical = 10.dp))
                NavigationDrawerItem(
                    label = { Text("Settings & Telegram") },
                    selected = false,
                    onClick = {
                        showSettings = true
                        scope.launch { drawerState.close() }
                    },
                    icon = { Icon(Icons.Outlined.Settings, null) },
                    modifier = Modifier.padding(NavigationDrawerItemDefaults.ItemPadding),
                )
                Column(Modifier.padding(horizontal = 24.dp, vertical = 14.dp)) {
                    LinearProgressIndicator(
                        progress = { (totalUsedBytes.toFloat() / (15f * 1024f * 1024f * 1024f)).coerceIn(0.05f, 1f) },
                        modifier = Modifier.fillMaxWidth().height(5.dp).clip(CircleShape),
                    )
                    Spacer(Modifier.height(6.dp))
                    Text(
                        "${DriveFormatters.formatBytes(totalUsedBytes)} used · ∞ Telegram",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        },
    ) {
        Scaffold(
            containerColor = MaterialTheme.colorScheme.background,
            snackbarHost = { SnackbarHost(snackbarHostState) },
            topBar = {
                Surface(
                    modifier = Modifier
                        .fillMaxWidth()
                        .statusBarsPadding()
                        .padding(horizontal = 16.dp, vertical = 8.dp)
                        .height(52.dp),
                    shape = CircleShape,
                    color = MaterialTheme.colorScheme.surfaceContainer,
                ) {
                    Row(
                        modifier = Modifier.fillMaxSize().padding(horizontal = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        IconButton(onClick = { scope.launch { drawerState.open() } }) {
                            Icon(Icons.Filled.Menu, "Menu")
                        }
                        TextField(
                            value = searchQuery,
                            onValueChange = { searchQuery = it },
                            placeholder = { Text("Search in Drive") },
                            singleLine = true,
                            colors = TextFieldDefaults.colors(
                                focusedContainerColor = Color.Transparent,
                                unfocusedContainerColor = Color.Transparent,
                                focusedIndicatorColor = Color.Transparent,
                                unfocusedIndicatorColor = Color.Transparent,
                            ),
                            modifier = Modifier.weight(1f),
                        )
                        if (searchQuery.isNotEmpty()) {
                            IconButton(onClick = { searchQuery = "" }) { Icon(Icons.Filled.Close, "Clear") }
                        } else if (isConnected) {
                            IconButton(onClick = { syncFromTelegram() }) {
                                Icon(Icons.Filled.Sync, "Sync")
                            }
                        }
                        Box(
                            modifier = Modifier
                                .padding(end = 6.dp)
                                .size(34.dp)
                                .clip(CircleShape)
                                .background(if (isConnected) Color(0xFF146C2E) else MaterialTheme.colorScheme.primary)
                                .clickable { showSettings = true },
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                if (store.connectedUserName.isNotBlank()) store.connectedUserName.take(1).uppercase() else "G",
                                color = Color.White,
                                fontWeight = FontWeight.Bold,
                            )
                        }
                    }
                }
            },
            bottomBar = {
                NavigationBar(containerColor = MaterialTheme.colorScheme.surfaceContainerLow) {
                    listOf(
                        DriveSection.HOME to (Icons.Filled.Home to Icons.Outlined.Home),
                        DriveSection.STARRED to (Icons.Filled.Star to Icons.Outlined.StarBorder),
                        DriveSection.SHARED to (Icons.Filled.Group to Icons.Outlined.Group),
                        DriveSection.FILES to (Icons.Filled.Folder to Icons.Outlined.Folder),
                    ).forEach { (tab, icons) ->
                        val selected = section == tab
                        NavigationBarItem(
                            selected = selected,
                            onClick = {
                                section = tab
                                if (tab == DriveSection.FILES) currentFolderId = null
                            },
                            icon = { Icon(if (selected) icons.first else icons.second, tab.label) },
                            label = { Text(tab.label) },
                        )
                    }
                }
            },
            floatingActionButton = {
                ExtendedFloatingActionButton(
                    onClick = { showNewSheet = true },
                    shape = RoundedCornerShape(18.dp),
                    containerColor = MaterialTheme.colorScheme.primaryContainer,
                    contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
                    icon = { Icon(Icons.Filled.Add, null) },
                    text = { Text("New") },
                )
            },
        ) { innerPadding ->
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding)
                    .padding(horizontal = 16.dp),
            ) {
                // Header / Breadcrumbs + Layout / Sort / Transfer buttons
                Row(
                    modifier = Modifier.fillMaxWidth().padding(top = 4.dp, bottom = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Row(
                        modifier = Modifier.weight(1f).horizontalScroll(rememberScrollState()),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        if (section == DriveSection.FILES && currentFolderId != null) {
                            IconButton(onClick = {
                                currentFolderId = folders.find { it.id == currentFolderId }?.parentId
                            }) {
                                Icon(Icons.Filled.ArrowBack, "Back")
                            }
                            Text(
                                "My Drive",
                                style = MaterialTheme.typography.titleMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.clickable { currentFolderId = null },
                            )
                            breadcrumbFolders.forEachIndexed { idx, fld ->
                                Icon(Icons.Filled.ChevronRight, null, modifier = Modifier.size(18.dp))
                                Text(
                                    fld.name,
                                    style = MaterialTheme.typography.titleMedium,
                                    fontWeight = if (idx == breadcrumbFolders.lastIndex) FontWeight.SemiBold else FontWeight.Normal,
                                    modifier = Modifier.clickable { currentFolderId = fld.id },
                                )
                            }
                        } else {
                            Text(
                                when (section) {
                                    DriveSection.HOME -> "Welcome to GramDrive"
                                    DriveSection.FILES -> "My Drive"
                                    else -> section.label
                                },
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                    }

                    if (transfers.isNotEmpty() || uploadProgress.isNotEmpty()) {
                        IconButton(onClick = { showTransfersSheet = true }) {
                            Icon(Icons.Outlined.CloudUpload, "Transfers", tint = MaterialTheme.colorScheme.primary)
                        }
                    }
                    if (section != DriveSection.STORAGE) {
                        IconButton(onClick = { showSortSheet = true }) {
                            Icon(Icons.Outlined.Sort, "Sort")
                        }
                        IconButton(onClick = {
                            isGridView = !isGridView
                            store.isGridView = isGridView
                        }) {
                            Icon(if (isGridView) Icons.Outlined.ViewList else Icons.Outlined.GridView, "Layout")
                        }
                    }
                }

                // Connect Telegram Banner when signed out on Home
                if (!isConnected && section == DriveSection.HOME) {
                    Surface(
                        shape = RoundedCornerShape(18.dp),
                        color = MaterialTheme.colorScheme.primaryContainer,
                        modifier = Modifier.fillMaxWidth().padding(bottom = 10.dp).clickable { showSettings = true },
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            GramDriveLogo(size = 28.dp)
                            Column(Modifier.weight(1f)) {
                                Text("Connect Telegram Cloud", fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium)
                                Text("One-tap QR sign-in for unlimited storage", style = MaterialTheme.typography.bodySmall)
                            }
                            Icon(Icons.Filled.ChevronRight, null)
                        }
                    }
                }

                // Filter chips
                if (section != DriveSection.STORAGE) {
                    LazyRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.padding(bottom = 10.dp),
                    ) {
                        item {
                            FilterChip(
                                selected = categoryFilter != null,
                                onClick = {
                                    categoryFilter = when (categoryFilter) {
                                        null -> FileCategory.IMAGE
                                        FileCategory.IMAGE -> FileCategory.VIDEO
                                        FileCategory.VIDEO -> FileCategory.DOCUMENT
                                        FileCategory.DOCUMENT -> FileCategory.PDF
                                        else -> null
                                    }
                                },
                                label = { Text(categoryFilter?.name?.lowercase()?.replaceFirstChar { it.uppercase() } ?: "Type") },
                            )
                        }
                        item {
                            FilterChip(
                                selected = modifiedFilter != ModifiedFilter.ALL,
                                onClick = {
                                    val entries = ModifiedFilter.entries
                                    modifiedFilter = entries[(modifiedFilter.ordinal + 1) % entries.size]
                                },
                                label = { Text(if (modifiedFilter == ModifiedFilter.ALL) "Modified" else modifiedFilter.label) },
                            )
                        }
                        item {
                            FilterChip(
                                selected = encryptionFilter != EncryptionFilter.ALL,
                                onClick = {
                                    val entries = EncryptionFilter.entries
                                    encryptionFilter = entries[(encryptionFilter.ordinal + 1) % entries.size]
                                },
                                label = { Text(if (encryptionFilter == EncryptionFilter.ALL) "Encryption" else encryptionFilter.label) },
                                leadingIcon = if (encryptionFilter == EncryptionFilter.ENCRYPTED) {
                                    { Icon(Icons.Filled.Lock, null, modifier = Modifier.size(15.dp)) }
                                } else null,
                            )
                        }
                    }
                }

                // Trash Banner
                if (section == DriveSection.TRASH && (visibleFiles.isNotEmpty() || visibleFolders.isNotEmpty())) {
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = MaterialTheme.colorScheme.errorContainer,
                        modifier = Modifier.fillMaxWidth().padding(bottom = 10.dp),
                    ) {
                        Row(
                            Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Text("Deleted after 30 days", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onErrorContainer)
                            TextButton(onClick = {
                                scope.launch {
                                    val msgIds = files.filter { it.trashedAt != null }.mapNotNull { it.telegramMessageId }
                                    if (isConnected) tdEngine.deleteMessages(msgIds)
                                    persist(folders.filter { it.trashedAt == null }, files.filter { it.trashedAt == null })
                                    toast("Trash emptied")
                                }
                            }) { Text("Empty trash") }
                        }
                    }
                }

                // Content Area (with Material 3 Pull-to-Refresh)
                if (syncing) {
                    LinearProgressIndicator(
                        modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp).height(3.dp).clip(CircleShape),
                    )
                }
                if (section == DriveSection.STORAGE) {
                    StorageAnalyticsContent(
                        files = files,
                        connected = isConnected,
                        channelTitle = store.activeChannelTitle,
                        onConnectClick = { showSettings = true },
                        onEmptyTrash = {
                            scope.launch {
                                val msgIds = files.filter { it.trashedAt != null }.mapNotNull { it.telegramMessageId }
                                if (isConnected) tdEngine.deleteMessages(msgIds)
                                persist(folders.filter { it.trashedAt == null }, files.filter { it.trashedAt == null })
                                toast("Trash emptied")
                            }
                        },
                        onClearCache = {
                            context.cacheDir.listFiles()?.forEach { it.deleteRecursively() }
                            toast("Local cache cleared")
                        },
                    )
                } else {
                    PullToRefreshBox(
                        isRefreshing = syncing,
                        onRefresh = { syncFromTelegram() },
                        modifier = Modifier.fillMaxSize(),
                    ) {
                    if (visibleFolders.isEmpty() && visibleFiles.isEmpty()) {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            GramDriveLogo(size = 56.dp)
                            Text(
                                if (section == DriveSection.TRASH) "Trash is empty" else "No files here yet",
                                style = MaterialTheme.typography.titleMedium,
                            )
                            if (section != DriveSection.TRASH) {
                                Button(onClick = { uploadLauncher.launch(arrayOf("*/*")) }) {
                                    Icon(Icons.Outlined.UploadFile, null, modifier = Modifier.size(18.dp))
                                    Spacer(Modifier.width(8.dp))
                                    Text("Upload files")
                                }
                            }
                        }
                    }
                } else if (isGridView) {
                    LazyVerticalGrid(
                        columns = GridCells.Fixed(2),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                        contentPadding = PaddingValues(bottom = 110.dp),
                    ) {
                        items(visibleFolders, key = { "fld-${it.id}" }) { folder ->
                            Surface(
                                shape = RoundedCornerShape(14.dp),
                                color = MaterialTheme.colorScheme.surfaceContainerLow,
                                modifier = Modifier.fillMaxWidth().clickable {
                                    if (section == DriveSection.TRASH) actionFolder = folder
                                    else {
                                        section = DriveSection.FILES
                                        currentFolderId = folder.id
                                    }
                                },
                            ) {
                                Row(
                                    modifier = Modifier.padding(12.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Icon(Icons.Filled.Folder, null, tint = Color(folder.color.hex), modifier = Modifier.size(24.dp))
                                    Text(folder.name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
                                    if (folder.starred) Icon(Icons.Filled.Star, null, tint = Color(0xFFFBBC04), modifier = Modifier.size(15.dp))
                                    IconButton(onClick = { actionFolder = folder }, modifier = Modifier.size(24.dp)) {
                                        Icon(Icons.Filled.MoreVert, null, modifier = Modifier.size(18.dp))
                                    }
                                }
                            }
                        }
                        items(visibleFiles, key = { "file-${it.id}" }) { file ->
                            Surface(
                                shape = RoundedCornerShape(14.dp),
                                color = MaterialTheme.colorScheme.surfaceContainerLow,
                                modifier = Modifier.fillMaxWidth().clickable { previewFile = file },
                            ) {
                                Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                        FileTypeIcon(file.category, size = 18.dp)
                                        Text(file.name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
                                        IconButton(onClick = { actionFile = file }, modifier = Modifier.size(24.dp)) {
                                            Icon(Icons.Filled.MoreVert, null, modifier = Modifier.size(16.dp))
                                        }
                                    }
                                    Box(
                                        modifier = Modifier.fillMaxWidth().height(98.dp).clip(RoundedCornerShape(10.dp)).background(MaterialTheme.colorScheme.surface),
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        FileTypeIcon(file.category, boxed = true, size = 28.dp)
                                        if (file.encrypted) {
                                            Surface(
                                                shape = CircleShape,
                                                color = Color.Black.copy(alpha = 0.65f),
                                                modifier = Modifier.align(Alignment.TopEnd).padding(6.dp),
                                            ) {
                                                Row(Modifier.padding(horizontal = 6.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                                                    Icon(Icons.Filled.Lock, null, tint = Color.White, modifier = Modifier.size(10.dp))
                                                    Text("E2EE", color = Color.White, style = MaterialTheme.typography.labelSmall)
                                                }
                                            }
                                        }
                                    }
                                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                        Text(DriveFormatters.formatRelativeTime(file.modifiedAt), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                            if (file.starred) Icon(Icons.Filled.Star, null, tint = Color(0xFFFBBC04), modifier = Modifier.size(12.dp))
                                            Text(file.sizeLabel, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                        }
                                    }
                                }
                            }
                        }
                    }
                } else {
                    LazyColumn(contentPadding = PaddingValues(bottom = 110.dp)) {
                        items(visibleFolders, key = { "fld-${it.id}" }) { folder ->
                            ListItem(
                                headlineContent = { Text(folder.name, maxLines = 1, overflow = TextOverflow.Ellipsis, fontWeight = FontWeight.Medium) },
                                supportingContent = { Text("Modified ${DriveFormatters.formatRelativeTime(folder.modifiedAt)}") },
                                leadingContent = { Icon(Icons.Filled.Folder, null, tint = Color(folder.color.hex), modifier = Modifier.size(30.dp)) },
                                trailingContent = {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        if (folder.starred) Icon(Icons.Filled.Star, null, tint = Color(0xFFFBBC04), modifier = Modifier.size(18.dp))
                                        IconButton(onClick = { actionFolder = folder }) { Icon(Icons.Filled.MoreVert, null) }
                                    }
                                },
                                modifier = Modifier.clip(RoundedCornerShape(12.dp)).clickable {
                                    if (section == DriveSection.TRASH) actionFolder = folder
                                    else {
                                        section = DriveSection.FILES
                                        currentFolderId = folder.id
                                    }
                                },
                            )
                        }
                        items(visibleFiles, key = { "file-${it.id}" }) { file ->
                            ListItem(
                                headlineContent = { Text(file.name, maxLines = 1, overflow = TextOverflow.Ellipsis, fontWeight = FontWeight.Medium) },
                                supportingContent = {
                                    Text("${file.sizeLabel} · ${DriveFormatters.formatRelativeTime(file.modifiedAt)}${if (file.partCount > 1) " · ${file.partCount} parts" else ""}")
                                },
                                leadingContent = { FileTypeIcon(file.category, size = 24.dp) },
                                trailingContent = {
                                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                                        if (file.encrypted) Icon(Icons.Filled.Lock, null, tint = Color(0xFF9334E6), modifier = Modifier.size(16.dp))
                                        if (file.starred) Icon(Icons.Filled.Star, null, tint = Color(0xFFFBBC04), modifier = Modifier.size(17.dp))
                                        IconButton(onClick = { actionFile = file }) { Icon(Icons.Filled.MoreVert, null) }
                                    }
                                },
                                modifier = Modifier.clip(RoundedCornerShape(12.dp)).clickable { previewFile = file },
                            )
                        }
                    }
                    }
                    }
                }
            }
        }
    }

    // New Action Sheet
    if (showNewSheet) {
        ModalBottomSheet(onDismissRequest = { showNewSheet = false }) {
            Column(Modifier.padding(bottom = 28.dp)) {
                Text("Create new", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = 24.dp, vertical = 8.dp))
                ListItem(
                    headlineContent = { Text("New folder") },
                    leadingContent = { Icon(Icons.Outlined.CreateNewFolder, null) },
                    modifier = Modifier.clickable {
                        showNewSheet = false
                        showCreateFolderDialog = true
                    },
                )
                ListItem(
                    headlineContent = { Text("Upload file") },
                    supportingContent = { Text(if (isConnected) "Direct to Telegram (unlimited size)" else "Saved on device until Telegram is connected") },
                    leadingContent = { Icon(Icons.Outlined.UploadFile, null) },
                    modifier = Modifier.clickable {
                        showNewSheet = false
                        uploadLauncher.launch(arrayOf("*/*"))
                    },
                )
                ListItem(
                    headlineContent = { Text("New Markdown note") },
                    leadingContent = { Icon(Icons.Outlined.NoteAdd, null) },
                    modifier = Modifier.clickable {
                        showNewSheet = false
                        showCreateNoteDialog = true
                    },
                )
            }
        }
    }

    // Sort Sheet
    if (showSortSheet) {
        ModalBottomSheet(onDismissRequest = { showSortSheet = false }) {
            Column(Modifier.padding(bottom = 28.dp)) {
                Text("Sort by", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = 24.dp, vertical = 8.dp))
                SortField.entries.forEach { field ->
                    ListItem(
                        headlineContent = { Text(field.label) },
                        trailingContent = {
                            if (sortField == field) Icon(if (sortAscending) Icons.Filled.ArrowUpward else Icons.Filled.ArrowDownward, null, tint = MaterialTheme.colorScheme.primary)
                        },
                        modifier = Modifier.clickable {
                            if (sortField == field) sortAscending = !sortAscending
                            else {
                                sortField = field
                                sortAscending = field == SortField.NAME
                            }
                            showSortSheet = false
                        },
                    )
                }
            }
        }
    }

    // Transfers Sheet
    if (showTransfersSheet) {
        ModalBottomSheet(onDismissRequest = { showTransfersSheet = false }) {
            Column(Modifier.padding(horizontal = 20.dp, vertical = 8.dp).padding(bottom = 28.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text("Transfers", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                    TextButton(onClick = { transfers = transfers.filter { it.status == TransferStatus.ACTIVE } }) { Text("Clear done") }
                }
                transfers.take(10).forEach { tx ->
                    Surface(shape = RoundedCornerShape(14.dp), color = MaterialTheme.colorScheme.surfaceContainerLow, modifier = Modifier.fillMaxWidth()) {
                        Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Icon(if (tx.status == TransferStatus.COMPLETED) Icons.Filled.CheckCircle else if (tx.status == TransferStatus.FAILED) Icons.Filled.Error else Icons.Outlined.CloudUpload, null, tint = if (tx.status == TransferStatus.FAILED) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)
                            Column(Modifier.weight(1f)) {
                                Text(tx.fileName, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                                Text(tx.error ?: "${DriveFormatters.formatBytes(tx.totalBytes)} · ${tx.status.name.lowercase()}", style = MaterialTheme.typography.labelSmall)
                            }
                        }
                    }
                }
            }
        }
    }

    // File Action Sheet
    actionFile?.let { file ->
        ModalBottomSheet(onDismissRequest = { actionFile = null }) {
            Column(Modifier.padding(bottom = 28.dp)) {
                ListItem(
                    headlineContent = { Text(file.name, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    supportingContent = { Text("${file.sizeLabel} · ${file.mimeType}${if (file.encrypted) " · E2EE" else ""}") },
                    leadingContent = { FileTypeIcon(file.category, boxed = true, size = 20.dp) },
                )
                HorizontalDivider()
                if (file.trashedAt != null) {
                    ListItem(headlineContent = { Text("Restore") }, leadingContent = { Icon(Icons.Outlined.Restore, null) }, modifier = Modifier.clickable {
                        val updated = file.copy(trashedAt = null, modifiedAt = System.currentTimeMillis())
                        persist(nextFiles = files.map { if (it.id == file.id) updated else it })
                        scope.launch { if (isConnected) tdEngine.updateFileCaption(updated) }
                        actionFile = null
                    })
                    ListItem(headlineContent = { Text("Delete forever", color = MaterialTheme.colorScheme.error) }, leadingContent = { Icon(Icons.Outlined.DeleteForever, null, tint = MaterialTheme.colorScheme.error) }, modifier = Modifier.clickable {
                        scope.launch {
                            if (isConnected) file.telegramMessageId?.let { tdEngine.deleteMessages(listOf(it)) }
                            persist(nextFiles = files.filter { it.id != file.id })
                            toast("Deleted permanently")
                        }
                        actionFile = null
                    })
                } else {
                    ListItem(headlineContent = { Text("Preview / Edit") }, leadingContent = { Icon(Icons.Outlined.Visibility, null) }, modifier = Modifier.clickable { previewFile = file; actionFile = null })
                    ListItem(headlineContent = { Text("Open with… / Download") }, leadingContent = { Icon(Icons.Outlined.Download, null) }, modifier = Modifier.clickable { openOrShareFile(file, false); actionFile = null })
                    ListItem(headlineContent = { Text("Share") }, leadingContent = { Icon(Icons.Outlined.Share, null) }, modifier = Modifier.clickable { openOrShareFile(file, true); actionFile = null })
                    ListItem(headlineContent = { Text("Rename") }, leadingContent = { Icon(Icons.Outlined.Edit, null) }, modifier = Modifier.clickable { renameTarget = true to (file.id to file.name); actionFile = null })
                    ListItem(headlineContent = { Text("Move") }, leadingContent = { Icon(Icons.Outlined.DriveFileMove, null) }, modifier = Modifier.clickable { moveTarget = true to file.id; actionFile = null })
                    ListItem(
                        headlineContent = { Text(if (file.starred) "Remove star" else "Add to Starred") },
                        leadingContent = { Icon(if (file.starred) Icons.Filled.Star else Icons.Outlined.StarBorder, null) },
                        modifier = Modifier.clickable {
                            val updated = file.copy(starred = !file.starred, modifiedAt = System.currentTimeMillis())
                            persist(nextFiles = files.map { if (it.id == file.id) updated else it })
                            scope.launch { if (isConnected) tdEngine.updateFileCaption(updated) }
                            actionFile = null
                        },
                    )
                    ListItem(headlineContent = { Text("Move to Trash", color = MaterialTheme.colorScheme.error) }, leadingContent = { Icon(Icons.Outlined.DeleteOutline, null, tint = MaterialTheme.colorScheme.error) }, modifier = Modifier.clickable {
                        val updated = file.copy(trashedAt = System.currentTimeMillis(), modifiedAt = System.currentTimeMillis())
                        persist(nextFiles = files.map { if (it.id == file.id) updated else it })
                        scope.launch { if (isConnected) tdEngine.updateFileCaption(updated) }
                        toast("Moved to Trash")
                        actionFile = null
                    })
                }
            }
        }
    }

    // Folder Action Sheet (includes Folder Color Swatches!)
    actionFolder?.let { folder ->
        ModalBottomSheet(onDismissRequest = { actionFolder = null }) {
            Column(Modifier.padding(bottom = 28.dp)) {
                ListItem(
                    headlineContent = { Text(folder.name, fontWeight = FontWeight.SemiBold) },
                    leadingContent = { Icon(Icons.Filled.Folder, null, tint = Color(folder.color.hex), modifier = Modifier.size(30.dp)) },
                )
                HorizontalDivider()
                if (folder.trashedAt != null) {
                    ListItem(headlineContent = { Text("Restore folder") }, leadingContent = { Icon(Icons.Outlined.Restore, null) }, modifier = Modifier.clickable {
                        val next = folders.map { if (it.id == folder.id) it.copy(trashedAt = null) else it }
                        persist(nextFolders = next)
                        scope.launch { if (isConnected) tdEngine.pushFolders(next) }
                        actionFolder = null
                    })
                    ListItem(headlineContent = { Text("Delete forever", color = MaterialTheme.colorScheme.error) }, leadingContent = { Icon(Icons.Outlined.DeleteForever, null, tint = MaterialTheme.colorScheme.error) }, modifier = Modifier.clickable {
                        val next = folders.filter { it.id != folder.id }
                        persist(nextFolders = next)
                        scope.launch { if (isConnected) tdEngine.pushFolders(next) }
                        actionFolder = null
                    })
                } else {
                    Text("Folder color", style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(horizontal = 24.dp, vertical = 10.dp))
                    LazyRow(contentPadding = PaddingValues(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        items(FolderColor.entries) { color ->
                            Box(
                                modifier = Modifier
                                    .size(30.dp)
                                    .clip(CircleShape)
                                    .background(Color(color.hex))
                                    .clickable {
                                        val next = folders.map { if (it.id == folder.id) it.copy(color = color, modifiedAt = System.currentTimeMillis()) else it }
                                        persist(nextFolders = next)
                                        scope.launch { if (isConnected) tdEngine.pushFolders(next) }
                                        actionFolder = null
                                    },
                                contentAlignment = Alignment.Center,
                            ) {
                                if (folder.color == color) Icon(Icons.Filled.Check, null, tint = Color.White, modifier = Modifier.size(16.dp))
                            }
                        }
                    }
                    Spacer(Modifier.height(6.dp))
                    ListItem(headlineContent = { Text("Rename") }, leadingContent = { Icon(Icons.Outlined.Edit, null) }, modifier = Modifier.clickable { renameTarget = false to (folder.id to folder.name); actionFolder = null })
                    ListItem(headlineContent = { Text("Move") }, leadingContent = { Icon(Icons.Outlined.DriveFileMove, null) }, modifier = Modifier.clickable { moveTarget = false to folder.id; actionFolder = null })
                    ListItem(
                        headlineContent = { Text(if (folder.starred) "Remove star" else "Add to Starred") },
                        leadingContent = { Icon(if (folder.starred) Icons.Filled.Star else Icons.Outlined.StarBorder, null) },
                        modifier = Modifier.clickable {
                            val next = folders.map { if (it.id == folder.id) it.copy(starred = !it.starred) else it }
                            persist(nextFolders = next)
                            scope.launch { if (isConnected) tdEngine.pushFolders(next) }
                            actionFolder = null
                        },
                    )
                    ListItem(headlineContent = { Text("Move to Trash", color = MaterialTheme.colorScheme.error) }, leadingContent = { Icon(Icons.Outlined.DeleteOutline, null, tint = MaterialTheme.colorScheme.error) }, modifier = Modifier.clickable {
                        val next = folders.map { if (it.id == folder.id) it.copy(trashedAt = System.currentTimeMillis()) else it }
                        persist(nextFolders = next)
                        scope.launch { if (isConnected) tdEngine.pushFolders(next) }
                        actionFolder = null
                    })
                }
            }
        }
    }

    // Create Folder Dialog
    if (showCreateFolderDialog) {
        var name by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showCreateFolderDialog = false },
            title = { Text("New folder") },
            text = { OutlinedTextField(value = name, onValueChange = { name = it }, label = { Text("Folder name") }, singleLine = true) },
            confirmButton = {
                Button(enabled = name.isNotBlank(), onClick = {
                    val created = DriveFolder(UUID.randomUUID().toString(), name.trim(), if (section == DriveSection.FILES) currentFolderId else null)
                    val next = folders + created
                    persist(nextFolders = next)
                    scope.launch { if (isConnected) tdEngine.pushFolders(next) }
                    recordActivity("Created folder", created.name)
                    showCreateFolderDialog = false
                }) { Text("Create") }
            },
            dismissButton = { TextButton(onClick = { showCreateFolderDialog = false }) { Text("Cancel") } },
        )
    }

    // Create Note Dialog
    if (showCreateNoteDialog) {
        var name by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showCreateNoteDialog = false },
            title = { Text("New Markdown note") },
            text = { OutlinedTextField(value = name, onValueChange = { name = it }, label = { Text("Note title") }, singleLine = true) },
            confirmButton = {
                Button(enabled = name.isNotBlank(), onClick = {
                    val fileName = if (name.trim().contains('.')) name.trim() else "${name.trim()}.md"
                    val id = UUID.randomUUID().toString()
                    val starter = "# ${name.trim()}\n\n"
                    store.saveNoteContent(id, starter)
                    val newFile = DriveFile(id, fileName, if (section == DriveSection.FILES) currentFolderId else null, "", "text/markdown", starter.toByteArray().size.toLong())
                    persist(nextFiles = listOf(newFile) + files)
                    previewFile = newFile
                    showCreateNoteDialog = false
                }) { Text("Create") }
            },
            dismissButton = { TextButton(onClick = { showCreateNoteDialog = false }) { Text("Cancel") } },
        )
    }

    // Rename Dialog
    renameTarget?.let { (isFile, idAndName) ->
        val (id, oldName) = idAndName
        var nextName by remember(id) { mutableStateOf(oldName) }
        AlertDialog(
            onDismissRequest = { renameTarget = null },
            title = { Text("Rename") },
            text = { OutlinedTextField(value = nextName, onValueChange = { nextName = it }, singleLine = true) },
            confirmButton = {
                Button(enabled = nextName.isNotBlank(), onClick = {
                    val trimmed = nextName.trim()
                    if (isFile) {
                        val next = files.map { if (it.id == id) it.copy(name = trimmed, modifiedAt = System.currentTimeMillis()) else it }
                        persist(nextFiles = next)
                        next.find { it.id == id }?.let { f -> scope.launch { if (isConnected) tdEngine.updateFileCaption(f) } }
                    } else {
                        val next = folders.map { if (it.id == id) it.copy(name = trimmed, modifiedAt = System.currentTimeMillis()) else it }
                        persist(nextFolders = next)
                        scope.launch { if (isConnected) tdEngine.pushFolders(next) }
                    }
                    toast("Renamed to $trimmed")
                    renameTarget = null
                }) { Text("Save") }
            },
            dismissButton = { TextButton(onClick = { renameTarget = null }) { Text("Cancel") } },
        )
    }

    // Move Dialog
    moveTarget?.let { (isFile, id) ->
        val targets = folders.filter { it.trashedAt == null && (isFile || !DriveFormatters.wouldCreateCycle(id, it.id, folders)) }
        AlertDialog(
            onDismissRequest = { moveTarget = null },
            title = { Text("Move to folder") },
            text = {
                Column(Modifier.heightIn(max = 280.dp)) {
                    ListItem(
                        headlineContent = { Text("My Drive (root)") },
                        leadingContent = { Icon(Icons.Filled.Folder, null, tint = Color(FolderColor.BLUE.hex)) },
                        modifier = Modifier.clickable {
                            if (isFile) {
                                val next = files.map { if (it.id == id) it.copy(folderId = null, folderPath = "") else it }
                                persist(nextFiles = next)
                                next.find { it.id == id }?.let { f -> scope.launch { if (isConnected) tdEngine.updateFileCaption(f) } }
                            } else {
                                val next = folders.map { if (it.id == id) it.copy(parentId = null) else it }
                                persist(nextFolders = next)
                                scope.launch { if (isConnected) tdEngine.pushFolders(next) }
                            }
                            moveTarget = null
                        },
                    )
                    targets.forEach { fld ->
                        ListItem(
                            headlineContent = { Text(fld.name) },
                            leadingContent = { Icon(Icons.Filled.Folder, null, tint = Color(fld.color.hex)) },
                            modifier = Modifier.clickable {
                                if (isFile) {
                                    val path = DriveFormatters.buildFolderPath(fld.id, folders)
                                    val next = files.map { if (it.id == id) it.copy(folderId = fld.id, folderPath = path) else it }
                                    persist(nextFiles = next)
                                    next.find { it.id == id }?.let { f -> scope.launch { if (isConnected) tdEngine.updateFileCaption(f) } }
                                } else {
                                    val next = folders.map { if (it.id == id) it.copy(parentId = fld.id) else it }
                                    persist(nextFolders = next)
                                    scope.launch { if (isConnected) tdEngine.pushFolders(next) }
                                }
                                moveTarget = null
                            },
                        )
                    }
                }
            },
            confirmButton = { TextButton(onClick = { moveTarget = null }) { Text("Close") } },
        )
    }

    // In-App Preview / Editor Dialog
    previewFile?.let { file ->
        val editable = DriveFormatters.isTextEditable(file.mimeType, file.name)
        var text by remember(file.id) { mutableStateOf(if (editable) store.readNoteContent(file.id) else "") }
        AlertDialog(
            onDismissRequest = { previewFile = null },
            title = { Text(file.name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        FileTypeIcon(file.category, boxed = true, size = 20.dp)
                        Column {
                            Text(file.sizeLabel, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                            Text(
                                "${file.mimeType}${if (file.encrypted) " · AES-256-GCM" else ""}",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                    if (editable) {
                        OutlinedTextField(
                            value = text,
                            onValueChange = { text = it },
                            modifier = Modifier.fillMaxWidth().height(200.dp),
                        )
                    }
                }
            },
            confirmButton = {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (editable) {
                        Button(onClick = {
                            store.saveNoteContent(file.id, text)
                            persist(nextFiles = files.map { if (it.id == file.id) it.copy(sizeBytes = text.toByteArray().size.toLong(), modifiedAt = System.currentTimeMillis()) else it })
                            toast("Saved ${file.name}")
                            previewFile = null
                        }) { Text("Save") }
                    } else {
                        Button(onClick = { openOrShareFile(file, false); previewFile = null }) { Text("Open") }
                    }
                }
            },
            dismissButton = {
                TextButton(onClick = { openOrShareFile(file, true); previewFile = null }) { Text("Share") }
            },
        )
    }

    // Full Settings Dialog
    if (showSettings) {
        SettingsDialog(
            store = store,
            authState = authState,
            connectionLabel = connectionLabel,
            themeMode = themeMode,
            accent = accent,
            dynamicColor = dynamicColor,
            encryptUploads = encryptUploads,
            onThemeChange = onThemeChange,
            onAccentChange = onAccentChange,
            onDynamicColorChange = onDynamicColorChange,
            onEncryptToggle = {
                encryptUploads = it
                store.encryptUploads = it
            },
            onRequestQr = { scope.launch { runCatching { tdEngine.requestQrCode() }.onFailure { toast(it.message ?: "QR failed") } } },
            onOpenQrLink = { link -> runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(link))) } },
            onSubmitPhone = { p -> scope.launch { runCatching { tdEngine.submitPhoneNumber(p) }.onFailure { toast(it.message ?: "Failed") } } },
            onSubmitCode = { c -> scope.launch { runCatching { tdEngine.submitCode(c) }.onFailure { toast(it.message ?: "Invalid code") } } },
            onSubmitPassword = { pwd -> scope.launch { runCatching { tdEngine.submitPassword(pwd) }.onFailure { toast(it.message ?: "Wrong 2FA password") } } },
            onSyncNow = { syncFromTelegram() },
            onSignOut = { scope.launch { tdEngine.signOut(); toast("Signed out from Telegram") } },
            onMessage = { toast(it) },
            onDismiss = { showSettings = false },
        )
    }
}
