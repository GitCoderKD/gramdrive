package com.gramdrive.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.gramdrive.android.domain.model.DriveFile
import com.gramdrive.android.domain.model.DriveFolder
import com.gramdrive.android.domain.model.FileCategory
import com.gramdrive.android.domain.model.SampleDriveData
import kotlinx.coroutines.launch

enum class DriveTab(val label: String) {
    HOME("Home"),
    STARRED("Starred"),
    SHARED("Shared"),
    FILES("Files"),
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GramDriveApp() {
    val drawerState = rememberDrawerState(DrawerValue.Closed)
    val scope = rememberCoroutineScope()

    var currentTab by remember { mutableStateOf(DriveTab.HOME) }
    var isGridView by remember { mutableStateOf(false) }
    var searchQuery by remember { mutableStateOf("") }
    var currentFolderId by remember { mutableStateOf<String?>(null) }

    var folders by remember { mutableStateOf(SampleDriveData.folders) }
    var files by remember { mutableStateOf(SampleDriveData.files) }

    var showNewSheet by remember { mutableStateOf(false) }
    var showSettingsDialog by remember { mutableStateOf(false) }
    var selectedFileForSheet by remember { mutableStateOf<DriveFile?>(null) }
    var showTrashView by remember { mutableStateOf(false) }
    var apiIdInput by remember { mutableStateOf("") }
    var apiHashInput by remember { mutableStateOf("") }
    var phoneInput by remember { mutableStateOf("") }

    val visibleFolders = remember(currentTab, searchQuery, currentFolderId, folders, showTrashView) {
        if (showTrashView) folders.filter { it.trashedAt != null }
        else folders.filter { f ->
            f.trashedAt == null &&
                (searchQuery.isBlank() || f.name.contains(searchQuery, ignoreCase = true)) &&
                when (currentTab) {
                    DriveTab.HOME -> true
                    DriveTab.STARRED -> f.starred
                    DriveTab.SHARED -> false
                    DriveTab.FILES -> f.parentId == currentFolderId
                }
        }
    }

    val visibleFiles = remember(currentTab, searchQuery, currentFolderId, files, showTrashView) {
        if (showTrashView) files.filter { it.trashedAt != null }
        else files.filter { f ->
            f.trashedAt == null &&
                (searchQuery.isBlank() || f.name.contains(searchQuery, ignoreCase = true)) &&
                when (currentTab) {
                    DriveTab.HOME -> true
                    DriveTab.STARRED -> f.starred
                    DriveTab.SHARED -> f.shared
                    DriveTab.FILES -> f.folderId == currentFolderId
                }
        }
    }

    ModalNavigationDrawer(
        drawerState = drawerState,
        drawerContent = {
            ModalDrawerSheet {
                Spacer(Modifier.height(16.dp))
                Row(
                    modifier = Modifier.padding(horizontal = 24.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Icon(Icons.Filled.Cloud, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                    Text("GramDrive", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
                }
                HorizontalDivider(Modifier.padding(vertical = 8.dp))
                NavigationDrawerItem(
                    label = { Text("Recent") },
                    selected = !showTrashView && currentTab == DriveTab.HOME,
                    onClick = {
                        showTrashView = false
                        currentTab = DriveTab.HOME
                        scope.launch { drawerState.close() }
                    },
                    icon = { Icon(Icons.Outlined.Schedule, null) },
                    modifier = Modifier.padding(NavigationDrawerItemDefaults.ItemPadding),
                )
                NavigationDrawerItem(
                    label = { Text("Trash") },
                    selected = showTrashView,
                    onClick = {
                        showTrashView = true
                        scope.launch { drawerState.close() }
                    },
                    icon = { Icon(Icons.Outlined.DeleteOutline, null) },
                    modifier = Modifier.padding(NavigationDrawerItemDefaults.ItemPadding),
                )
                NavigationDrawerItem(
                    label = { Text("Telegram & Encryption") },
                    selected = false,
                    onClick = {
                        showSettingsDialog = true
                        scope.launch { drawerState.close() }
                    },
                    icon = { Icon(Icons.Outlined.Settings, null) },
                    modifier = Modifier.padding(NavigationDrawerItemDefaults.ItemPadding),
                )
                HorizontalDivider(Modifier.padding(vertical = 12.dp))
                Column(Modifier.padding(horizontal = 24.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(Icons.Outlined.CloudQueue, null, tint = MaterialTheme.colorScheme.primary)
                        Text("Storage", style = MaterialTheme.typography.titleSmall)
                    }
                    Spacer(Modifier.height(8.dp))
                    LinearProgressIndicator(
                        progress = { 0.12f },
                        modifier = Modifier.fillMaxWidth().height(5.dp).clip(CircleShape),
                    )
                    Spacer(Modifier.height(6.dp))
                    Text(
                        "∞ Unlimited via Telegram MTProto",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        },
    ) {
        Scaffold(
            containerColor = MaterialTheme.colorScheme.background,
            topBar = {
                // Authentic Google Drive Material 3 Pill Search Bar
                Surface(
                    modifier = Modifier
                        .fillMaxWidth()
                        .statusBarsPadding()
                        .padding(horizontal = 16.dp, vertical = 10.dp)
                        .height(52.dp),
                    shape = RoundedCornerShape(26.dp),
                    color = MaterialTheme.colorScheme.surfaceContainer,
                ) {
                    Row(
                        modifier = Modifier.fillMaxSize().padding(horizontal = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        IconButton(onClick = { scope.launch { drawerState.open() } }) {
                            Icon(Icons.Filled.Menu, contentDescription = "Menu")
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
                            IconButton(onClick = { searchQuery = "" }) {
                                Icon(Icons.Filled.Close, contentDescription = "Clear")
                            }
                        }
                        Box(
                            modifier = Modifier
                                .padding(end = 6.dp)
                                .size(34.dp)
                                .clip(CircleShape)
                                .background(MaterialTheme.colorScheme.primary)
                                .clickable { showSettingsDialog = true },
                            contentAlignment = Alignment.Center,
                        ) {
                            Text("G", color = MaterialTheme.colorScheme.onPrimary, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            },
            bottomBar = {
                NavigationBar(containerColor = MaterialTheme.colorScheme.surfaceContainerLow) {
                    DriveTab.entries.forEach { tab ->
                        val selected = !showTrashView && currentTab == tab
                        NavigationBarItem(
                            selected = selected,
                            onClick = {
                                showTrashView = false
                                currentTab = tab
                                if (tab == DriveTab.FILES) currentFolderId = null
                            },
                            icon = {
                                Icon(
                                    imageVector = when (tab) {
                                        DriveTab.HOME -> if (selected) Icons.Filled.Home else Icons.Outlined.Home
                                        DriveTab.STARRED -> if (selected) Icons.Filled.Star else Icons.Outlined.StarBorder
                                        DriveTab.SHARED -> if (selected) Icons.Filled.Group else Icons.Outlined.Group
                                        DriveTab.FILES -> if (selected) Icons.Filled.Folder else Icons.Outlined.Folder
                                    },
                                    contentDescription = tab.label,
                                )
                            },
                            label = { Text(tab.label) },
                        )
                    }
                }
            },
            floatingActionButton = {
                FloatingActionButton(
                    onClick = { showNewSheet = true },
                    shape = RoundedCornerShape(16.dp),
                    containerColor = MaterialTheme.colorScheme.primaryContainer,
                    contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
                ) {
                    Icon(Icons.Filled.Add, contentDescription = "New")
                }
            },
        ) { innerPadding ->
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding)
                    .padding(horizontal = 16.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    val headerText = when {
                        showTrashView -> "Trash"
                        currentTab == DriveTab.FILES && currentFolderId != null ->
                            folders.find { it.id == currentFolderId }?.name ?: "Folder"
                        else -> currentTab.label
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        if (currentTab == DriveTab.FILES && currentFolderId != null && !showTrashView) {
                            IconButton(onClick = { currentFolderId = null }) {
                                Icon(Icons.Filled.ArrowBack, contentDescription = "Back")
                            }
                        }
                        Text(headerText, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Medium)
                    }
                    IconButton(onClick = { isGridView = !isGridView }) {
                        Icon(
                            if (isGridView) Icons.Outlined.ViewList else Icons.Outlined.GridView,
                            contentDescription = "Toggle layout",
                        )
                    }
                }

                if (isGridView) {
                    LazyVerticalGrid(
                        columns = GridCells.Fixed(2),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                        contentPadding = PaddingValues(bottom = 96.dp),
                    ) {
                        items(visibleFolders, key = { it.id }) { folder ->
                            FolderGridCard(folder) {
                                currentTab = DriveTab.FILES
                                currentFolderId = folder.id
                            }
                        }
                        items(visibleFiles, key = { it.id }) { file ->
                            FileGridCard(file) { selectedFileForSheet = file }
                        }
                    }
                } else {
                    LazyColumn(contentPadding = PaddingValues(bottom = 96.dp)) {
                        items(visibleFolders, key = { it.id }) { folder ->
                            FolderListRow(folder) {
                                currentTab = DriveTab.FILES
                                currentFolderId = folder.id
                            }
                        }
                        items(visibleFiles, key = { it.id }) { file ->
                            FileListRow(file) { selectedFileForSheet = file }
                        }
                    }
                }
            }
        }
    }

    if (showNewSheet) {
        ModalBottomSheet(onDismissRequest = { showNewSheet = false }) {
            Column(Modifier.padding(bottom = 28.dp)) {
                Text(
                    "Create new",
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier.padding(horizontal = 24.dp, vertical = 8.dp),
                )
                ListItem(
                    headlineContent = { Text("New folder") },
                    leadingContent = { Icon(Icons.Outlined.CreateNewFolder, null) },
                    modifier = Modifier.clickable {
                        val nextIdx = folders.size + 1
                        folders = folders + DriveFolder(
                            id = "fld-new-$nextIdx",
                            name = "New Folder $nextIdx",
                            parentId = if (currentTab == DriveTab.FILES) currentFolderId else null,
                        )
                        showNewSheet = false
                    },
                )
                ListItem(
                    headlineContent = { Text("Upload file to Telegram") },
                    supportingContent = { Text("Splits >2 GB into 512 MiB parts automatically") },
                    leadingContent = { Icon(Icons.Outlined.UploadFile, null) },
                    modifier = Modifier.clickable {
                        showNewSheet = false
                        showSettingsDialog = true
                    },
                )
            }
        }
    }

    selectedFileForSheet?.let { file ->
        ModalBottomSheet(onDismissRequest = { selectedFileForSheet = null }) {
            Column(Modifier.padding(bottom = 28.dp)) {
                ListItem(
                    headlineContent = { Text(file.name, fontWeight = FontWeight.SemiBold) },
                    supportingContent = {
                        Text("${file.sizeLabel} · ${file.mimeType}${if (file.encrypted) " · AES-256-GCM" else ""}")
                    },
                    leadingContent = { FileIcon(file.category) },
                )
                HorizontalDivider()
                ListItem(
                    headlineContent = { Text(if (file.starred) "Remove from Starred" else "Add to Starred") },
                    leadingContent = { Icon(if (file.starred) Icons.Filled.Star else Icons.Outlined.StarBorder, null) },
                    modifier = Modifier.clickable {
                        files = files.map { if (it.id == file.id) it.copy(starred = !it.starred) else it }
                        selectedFileForSheet = null
                    },
                )
                ListItem(
                    headlineContent = { Text(if (file.trashedAt != null) "Restore" else "Move to Trash") },
                    leadingContent = {
                        Icon(if (file.trashedAt != null) Icons.Outlined.Restore else Icons.Outlined.DeleteOutline, null)
                    },
                    modifier = Modifier.clickable {
                        val nextTrash = if (file.trashedAt != null) null else System.currentTimeMillis()
                        files = files.map { if (it.id == file.id) it.copy(trashedAt = nextTrash) else it }
                        selectedFileForSheet = null
                    },
                )
            }
        }
    }

    if (showSettingsDialog) {
        AlertDialog(
            onDismissRequest = { showSettingsDialog = false },
            title = { Text("Connect Telegram (TDLib)") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        "Enter your own api_id and api_hash from my.telegram.org. Compatible with TeleDrive (td1: / TDE1 / TDFS).",
                        style = MaterialTheme.typography.bodySmall,
                    )
                    OutlinedTextField(value = apiIdInput, onValueChange = { apiIdInput = it }, label = { Text("api_id") }, singleLine = true)
                    OutlinedTextField(value = apiHashInput, onValueChange = { apiHashInput = it }, label = { Text("api_hash") }, singleLine = true)
                    OutlinedTextField(value = phoneInput, onValueChange = { phoneInput = it }, label = { Text("Phone (+1...)") }, singleLine = true)
                }
            },
            confirmButton = {
                Button(onClick = { showSettingsDialog = false }) { Text("Save") }
            },
            dismissButton = {
                TextButton(onClick = { showSettingsDialog = false }) { Text("Close") }
            },
        )
    }
}

@Composable
private fun FolderListRow(folder: DriveFolder, onClick: () -> Unit) {
    ListItem(
        headlineContent = { Text(folder.name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        supportingContent = { Text("Modified ${folder.modifiedLabel}") },
        leadingContent = { Icon(Icons.Filled.Folder, null, tint = Color(folder.colorHex), modifier = Modifier.size(30.dp)) },
        trailingContent = { if (folder.starred) Icon(Icons.Filled.Star, null, tint = Color(0xFFFBBC04), modifier = Modifier.size(18.dp)) },
        modifier = Modifier.clip(RoundedCornerShape(12.dp)).clickable(onClick = onClick),
    )
}

@Composable
private fun FileListRow(file: DriveFile, onClick: () -> Unit) {
    ListItem(
        headlineContent = { Text(file.name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        supportingContent = {
            Text("${file.sizeLabel} · ${file.modifiedLabel}${if (file.partCount > 1) " · ${file.partCount} parts" else ""}")
        },
        leadingContent = { FileIcon(file.category) },
        trailingContent = {
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                if (file.encrypted) Icon(Icons.Filled.Lock, null, tint = Color(0xFF9334E6), modifier = Modifier.size(16.dp))
                if (file.starred) Icon(Icons.Filled.Star, null, tint = Color(0xFFFBBC04), modifier = Modifier.size(18.dp))
                IconButton(onClick = onClick) { Icon(Icons.Filled.MoreVert, null) }
            }
        },
        modifier = Modifier.clip(RoundedCornerShape(12.dp)).clickable(onClick = onClick),
    )
}

@Composable
private fun FolderGridCard(folder: DriveFolder, onClick: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick),
    ) {
        Row(
            modifier = Modifier.padding(14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Icon(Icons.Filled.Folder, null, tint = Color(folder.colorHex))
            Text(folder.name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
        }
    }
}

@Composable
private fun FileGridCard(file: DriveFile, onClick: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick),
    ) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FileIcon(file.category)
                Text(file.name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Medium)
            }
            Box(
                modifier = Modifier.fillMaxWidth().height(92.dp).clip(RoundedCornerShape(10.dp)).background(MaterialTheme.colorScheme.surface),
                contentAlignment = Alignment.Center,
            ) {
                FileIcon(file.category)
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text(file.modifiedLabel, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(file.sizeLabel, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun FileIcon(category: FileCategory) {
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
    Icon(icon, contentDescription = null, tint = tint)
}
