package com.gramdrive.android.core.telegram

import android.content.Context
import android.os.Build
import com.gramdrive.android.BuildConfig
import com.gramdrive.android.core.crypto.GramDriveCrypto
import com.gramdrive.android.core.protocol.ManifestCodec
import com.gramdrive.android.core.protocol.ProtocolConstants
import com.gramdrive.android.core.protocol.RemoteFileManifest
import com.gramdrive.android.core.protocol.RemoteFolderEntry
import com.gramdrive.android.core.protocol.RemoteFolderState
import com.gramdrive.android.data.local.DriveStore
import com.gramdrive.android.domain.model.DriveFile
import com.gramdrive.android.domain.model.DriveFolder
import com.gramdrive.android.domain.model.DriveFormatters
import com.gramdrive.android.domain.model.FolderColor
import java.io.File
import java.util.Locale
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.drinkless.tdlib.Client
import org.drinkless.tdlib.TdApi

sealed interface TdAuthState {
    data object Idle : TdAuthState
    data object Initializing : TdAuthState
    data object WaitPhoneOrQr : TdAuthState
    data class WaitQrScan(val link: String) : TdAuthState
    data object WaitCode : TdAuthState
    data class WaitPassword(val hint: String = "") : TdAuthState
    data class Authorized(val userName: String, val channelId: Long, val channelTitle: String) : TdAuthState
    data class Error(val message: String) : TdAuthState
}

/**
 * Production TDLib client engine for Android (uses official com.github.tdlibx:td:1.8.56).
 *
 * Uses default credentials from BuildConfig (29847780) unless the user configures custom keys.
 * Wire-compatible with GramDrive Web, Mahmud0808/TeleDrive, and Teldra.
 */
class TdLibEngine(
    private val context: Context,
    private val store: DriveStore,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = false }

    @Volatile
    private var client: Client? = null

    @Volatile
    private var currentChatId: Long = store.activeChannelId

    private val _authState = MutableStateFlow<TdAuthState>(TdAuthState.Idle)
    val authState: StateFlow<TdAuthState> = _authState.asStateFlow()

    private val _connectionLabel = MutableStateFlow("Offline")
    val connectionLabel: StateFlow<String> = _connectionLabel.asStateFlow()

    private val _uploadProgress = MutableStateFlow<Map<Int, Pair<Long, Long>>>(emptyMap())
    val uploadProgress: StateFlow<Map<Int, Pair<Long, Long>>> = _uploadProgress.asStateFlow()

    private val _downloadProgress = MutableStateFlow<Map<Int, Pair<Long, Long>>>(emptyMap())
    val downloadProgress: StateFlow<Map<Int, Pair<Long, Long>>> = _downloadProgress.asStateFlow()

    fun startIfNeeded() {
        if (client != null) return
        _authState.value = TdAuthState.Initializing
        runCatching { Client.execute(TdApi.SetLogVerbosityLevel(1)) }
        client = Client.create(
            { obj -> handleUpdate(obj) },
            { err -> _authState.value = TdAuthState.Error(err.message ?: "TDLib error") },
            { err -> _authState.value = TdAuthState.Error(err.message ?: "TDLib exception") },
        )
    }

    private fun handleUpdate(update: TdApi.Object) {
        when (update) {
            is TdApi.UpdateAuthorizationState -> handleAuth(update.authorizationState)
            is TdApi.UpdateConnectionState -> {
                _connectionLabel.value = when (update.state) {
                    is TdApi.ConnectionStateReady -> "Connected"
                    is TdApi.ConnectionStateWaitingForNetwork -> "Waiting for network"
                    is TdApi.ConnectionStateUpdating -> "Syncing…"
                    else -> "Connecting…"
                }
            }
            is TdApi.UpdateFile -> {
                val f = update.file
                if (f.remote.isUploadingActive) {
                    _uploadProgress.value = _uploadProgress.value + (f.id to (f.remote.uploadedSize to f.expectedSize))
                } else if (f.remote.isUploadingCompleted && _uploadProgress.value.containsKey(f.id)) {
                    _uploadProgress.value = _uploadProgress.value - f.id
                }
                if (f.local.isDownloadingActive) {
                    _downloadProgress.value = _downloadProgress.value + (f.id to (f.local.downloadedSize to f.expectedSize))
                } else if (f.local.isDownloadingCompleted && _downloadProgress.value.containsKey(f.id)) {
                    _downloadProgress.value = _downloadProgress.value - f.id
                }
            }
        }
    }

    private fun handleAuth(state: TdApi.AuthorizationState) {
        when (state) {
            is TdApi.AuthorizationStateWaitTdlibParameters -> scope.launch { sendParameters() }
            is TdApi.AuthorizationStateWaitPhoneNumber -> _authState.value = TdAuthState.WaitPhoneOrQr
            is TdApi.AuthorizationStateWaitOtherDeviceConfirmation -> _authState.value = TdAuthState.WaitQrScan(state.link)
            is TdApi.AuthorizationStateWaitCode -> _authState.value = TdAuthState.WaitCode
            is TdApi.AuthorizationStateWaitPassword -> _authState.value = TdAuthState.WaitPassword(state.passwordHint)
            is TdApi.AuthorizationStateReady -> scope.launch { onAuthorized() }
            is TdApi.AuthorizationStateLoggingOut,
            is TdApi.AuthorizationStateClosing,
            is TdApi.AuthorizationStateClosed -> {
                client = null
                _authState.value = TdAuthState.Idle
            }
        }
    }

    private fun sendParameters() {
        val active = client ?: return
        val base = File(context.filesDir, "tdlib")
        val params = TdApi.SetTdlibParameters().apply {
            useTestDc = false
            databaseDirectory = File(base, "db").absolutePath
            filesDirectory = File(base, "files").absolutePath
            databaseEncryptionKey = store.getOrCreateTdlibDbKey()
            useFileDatabase = true
            useChatInfoDatabase = true
            useMessageDatabase = true
            useSecretChats = false
            apiId = store.effectiveApiId
            apiHash = store.effectiveApiHash
            systemLanguageCode = Locale.getDefault().toLanguageTag()
            deviceModel = "${Build.MANUFACTURER} ${Build.MODEL}"
            systemVersion = "Android ${Build.VERSION.RELEASE}"
            applicationVersion = BuildConfig.VERSION_NAME
        }
        active.send(params) { result ->
            if (result is TdApi.Error) {
                if (result.code == 400 && result.message.contains("encryption key", ignoreCase = true)) {
                    base.deleteRecursively()
                    scope.launch { sendParameters() }
                } else {
                    _authState.value = TdAuthState.Error(result.message)
                }
            }
        }
    }

    private suspend fun onAuthorized() {
        val userName = runCatching {
            val me = send<TdApi.User>(TdApi.GetMe())
            listOf(me.firstName, me.lastName).filter { it.isNotBlank() }.joinToString(" ").ifBlank { "Telegram User" }
        }.getOrDefault("Telegram User")

        val chatId = runCatching { ensureStorageChannel() }.getOrDefault(store.activeChannelId)
        currentChatId = chatId
        store.activeChannelId = chatId
        store.connectedUserName = userName
        _authState.value = TdAuthState.Authorized(userName, chatId, store.activeChannelTitle)
    }

    suspend fun requestQrCode() {
        startIfNeeded()
        send<TdApi.Ok>(TdApi.RequestQrCodeAuthentication(LongArray(0)))
    }

    suspend fun submitPhoneNumber(phone: String) {
        startIfNeeded()
        val clean = phone.trim().replace(Regex("[^+0-9]"), "").let { if (it.startsWith("+")) it else "+$it" }
        send<TdApi.Ok>(
            TdApi.SetAuthenticationPhoneNumber(
                clean,
                TdApi.PhoneNumberAuthenticationSettings(),
            ),
        )
    }

    suspend fun submitCode(code: String) {
        send<TdApi.Ok>(TdApi.CheckAuthenticationCode(code.trim()))
    }

    suspend fun submitPassword(password: String) {
        send<TdApi.Ok>(TdApi.CheckAuthenticationPassword(password))
    }

    suspend fun signOut() {
        runCatching { send<TdApi.Ok>(TdApi.LogOut()) }
        store.connectedUserName = ""
        store.activeChannelId = 0L
        currentChatId = 0L
        _authState.value = TdAuthState.Idle
    }

    private suspend fun ensureStorageChannel(): Long {
        if (currentChatId != 0L) {
            val exists = runCatching { send<TdApi.Chat>(TdApi.GetChat(currentChatId)) }.isSuccess
            if (exists) return currentChatId
        }
        val searched = runCatching {
            send<TdApi.Chats>(TdApi.SearchChatsOnServer("TeleDrive", 20))
        }.getOrNull()?.chatIds ?: LongArray(0)

        for (id in searched) {
            val chat = runCatching { send<TdApi.Chat>(TdApi.GetChat(id)) }.getOrNull() ?: continue
            val type = chat.type as? TdApi.ChatTypeSupergroup ?: continue
            if (type.isChannel && chat.title.contains("teledrive", ignoreCase = true)) {
                store.activeChannelTitle = chat.title
                return chat.id
            }
        }

        val created = send<TdApi.Chat>(
            TdApi.CreateNewSupergroupChat(
                "TeleDrive",
                false,
                true,
                ProtocolConstants.CHANNEL_STORAGE_MARKER,
                null,
                0,
                false,
            ),
        )
        store.activeChannelTitle = created.title
        return created.id
    }

    suspend fun syncChannel(): Pair<List<DriveFolder>, List<DriveFile>> {
        val chatId = ensureStorageChannel()
        currentChatId = chatId

        val messages = mutableListOf<TdApi.Message>()
        var fromMessageId = 0L
        repeat(10) {
            val batch = runCatching {
                send<TdApi.FoundChatMessages>(
                    TdApi.SearchChatMessages(
                        chatId,
                        null,
                        "",
                        null,
                        fromMessageId,
                        0,
                        100,
                        TdApi.SearchMessagesFilterDocument(),
                    ),
                )
            }.getOrNull()?.messages ?: emptyArray()
            if (batch.isEmpty()) return@repeat
            messages += batch
            val nextId = batch.last().id
            if (nextId == fromMessageId) return@repeat
            fromMessageId = nextId
        }

        val filesById = LinkedHashMap<String, DriveFile>()
        var latestFolderMsg: TdApi.Message? = null
        val encKey = store.contentKey

        for (msg in messages) {
            val docContent = msg.content as? TdApi.MessageDocument ?: continue
            val doc = docContent.document
            val fileName = doc.fileName
            val caption = docContent.caption?.text.orEmpty()

            if (fileName.equals(ProtocolConstants.FOLDERS_FILE_NAME, ignoreCase = true) ||
                caption.startsWith(ProtocolConstants.FOLDERS_MARKER)
            ) {
                if (latestFolderMsg == null || msg.id > latestFolderMsg.id) {
                    latestFolderMsg = msg
                }
                continue
            }
            if (fileName.startsWith("teledrive.") || caption.startsWith("#teledrive-")) continue

            var manifest = ManifestCodec.decode(caption)
            var isEncrypted = false
            if (manifest == null && caption.startsWith(ProtocolConstants.ENCRYPTED_MANIFEST_PREFIX) && encKey != null) {
                manifest = runCatching {
                    ManifestCodec.decode(GramDriveCrypto.decryptManifestCaption(encKey, caption))
                }.getOrNull()
                isEncrypted = true
            }

            val id = manifest?.fileId ?: "tg-$chatId-${msg.id}"
            val ts = msg.date.toLong() * 1000L
            val existing = filesById[id]
            if (existing != null) {
                filesById[id] = existing.copy(partCount = existing.partCount + 1)
            } else {
                filesById[id] = DriveFile(
                    id = id,
                    name = manifest?.name ?: fileName,
                    folderId = manifest?.folderId,
                    folderPath = manifest?.folderPath.orEmpty(),
                    mimeType = manifest?.mimeType ?: doc.mimeType.ifBlank { DriveFormatters.mimeForName(fileName) },
                    sizeBytes = manifest?.sizeBytes ?: doc.document.size,
                    starred = manifest?.favorite ?: false,
                    encrypted = manifest?.encrypted ?: isEncrypted,
                    trashedAt = manifest?.trashedAt,
                    createdAt = manifest?.createdAt ?: ts,
                    modifiedAt = manifest?.modifiedAt ?: ts,
                    lastOpenedAt = manifest?.modifiedAt ?: ts,
                    telegramMessageId = msg.id,
                    telegramFileId = doc.document.id,
                    partCount = manifest?.partCount?.coerceAtLeast(1) ?: 1,
                )
            }
        }

        val remoteFolders = latestFolderMsg?.let { msg ->
            runCatching {
                val doc = (msg.content as TdApi.MessageDocument).document.document
                val downloaded = send<TdApi.File>(TdApi.DownloadFile(doc.id, 16, 0, 0, true))
                val bytes = File(downloaded.local.path).readBytes()
                val text = GramDriveCrypto.openFolderState(encKey, bytes)
                val state = json.decodeFromString<RemoteFolderState>(text)
                state.folders.map { e ->
                    DriveFolder(
                        id = e.id,
                        name = e.name,
                        parentId = e.parentId,
                        color = e.color?.let { c -> runCatching { FolderColor.valueOf(c.uppercase()) }.getOrNull() } ?: FolderColor.BLUE,
                        starred = e.favorite,
                        trashedAt = e.trashedAt,
                        createdAt = e.createdAt,
                        modifiedAt = e.modifiedAt,
                    )
                }
            }.getOrNull()
        } ?: store.loadFolders().filter { it.id !in setOf("fld-docs", "fld-media", "fld-code", "fld-vault") }

        return remoteFolders to filesById.values.toList()
    }

    suspend fun uploadLocalFile(
        localFile: File,
        displayName: String,
        mimeType: String,
        folderId: String?,
        folderPath: String,
        encrypt: Boolean,
    ): DriveFile {
        val chatId = ensureStorageChannel()
        val encKey = store.contentKey
        val shouldEncrypt = encrypt && encKey != null
        val uploadTarget = if (shouldEncrypt && encKey != null) {
            val sealedFile = File(context.cacheDir, "enc_${System.currentTimeMillis()}.enc")
            sealedFile.writeBytes(GramDriveCrypto.encryptTde1(encKey, localFile.readBytes()))
            sealedFile
        } else {
            localFile
        }

        val id = java.util.UUID.randomUUID().toString()
        val now = System.currentTimeMillis()
        val manifest = RemoteFileManifest(
            fileId = id,
            name = displayName,
            folderPath = folderPath,
            folderId = folderId,
            mimeType = mimeType,
            sizeBytes = localFile.length(),
            encrypted = shouldEncrypt,
            createdAt = now,
            modifiedAt = now,
        )
        val rawCaption = ManifestCodec.encode(manifest)
        val caption = if (shouldEncrypt && encKey != null) {
            GramDriveCrypto.encryptManifestCaption(encKey, rawCaption)
        } else {
            rawCaption
        }

        val msg = send<TdApi.Message>(
            TdApi.SendMessage(
                chatId,
                null,
                null,
                null,
                null,
                TdApi.InputMessageDocument(
                    TdApi.InputFileLocal(uploadTarget.absolutePath),
                    null,
                    true,
                    TdApi.FormattedText(caption, emptyArray()),
                ),
            ),
        )

        val doc = (msg.content as? TdApi.MessageDocument)?.document
        return DriveFile(
            id = id,
            name = displayName,
            folderId = folderId,
            folderPath = folderPath,
            mimeType = mimeType,
            sizeBytes = localFile.length(),
            encrypted = shouldEncrypt,
            createdAt = now,
            modifiedAt = now,
            lastOpenedAt = now,
            telegramMessageId = msg.id,
            telegramFileId = doc?.document?.id,
            localPath = localFile.absolutePath,
        )
    }

    suspend fun downloadFile(file: DriveFile, priority: Int = 32): File? {
        val tgFileId = file.telegramFileId ?: return file.localPath?.let { File(it) }?.takeIf { it.exists() }
        // Priority 32 = max TDLib streaming priority for instant media playback
        val result = send<TdApi.File>(TdApi.DownloadFile(tgFileId, priority, 0, 0, true))
        val path = result.local.path
        if (path.isBlank()) return null
        val src = File(path)
        if (!src.exists()) return null
        return if (file.encrypted && store.contentKey != null) {
            val out = File(context.cacheDir, file.name)
            out.writeBytes(GramDriveCrypto.decryptTde1(store.contentKey!!, src.readBytes()))
            out
        } else {
            src
        }
    }

    /** Triggers TDLib background prefetch of the first 2 MiB of a video for instant playback. */
    suspend fun prefetchFileHead(file: DriveFile) {
        val tgFileId = file.telegramFileId ?: return
        runCatching {
            send<TdApi.File>(TdApi.DownloadFile(tgFileId, 16, 0, 2 * 1024 * 1024, false))
        }
    }

    suspend fun updateFileCaption(file: DriveFile) {
        val msgId = file.telegramMessageId ?: return
        val chatId = ensureStorageChannel()
        val raw = ManifestCodec.encode(
            RemoteFileManifest(
                fileId = file.id,
                name = file.name,
                folderPath = file.folderPath,
                folderId = file.folderId,
                mimeType = file.mimeType,
                sizeBytes = file.sizeBytes,
                favorite = file.starred,
                trashedAt = file.trashedAt,
                encrypted = file.encrypted,
                createdAt = file.createdAt,
                modifiedAt = file.modifiedAt,
            ),
        )
        val caption = if (file.encrypted && store.contentKey != null) {
            GramDriveCrypto.encryptManifestCaption(store.contentKey!!, raw)
        } else {
            raw
        }
        runCatching {
            send<TdApi.Message>(
                TdApi.EditMessageCaption(chatId, msgId, null, TdApi.FormattedText(caption, emptyArray()), false),
            )
        }
    }

    suspend fun deleteMessages(messageIds: List<Long>) {
        if (messageIds.isEmpty() || currentChatId == 0L) return
        runCatching {
            send<TdApi.Ok>(TdApi.DeleteMessages(currentChatId, messageIds.toLongArray(), true))
        }
    }

    suspend fun pushFolders(folders: List<DriveFolder>) {
        if (currentChatId == 0L) return
        val state = RemoteFolderState(
            version = 1,
            folders = folders.map {
                RemoteFolderEntry(
                    id = it.id,
                    parentId = it.parentId,
                    name = it.name,
                    createdAt = it.createdAt,
                    modifiedAt = it.modifiedAt,
                    updatedClock = it.modifiedAt,
                    color = it.color.name.lowercase(),
                    favorite = it.starred,
                    trashedAt = it.trashedAt,
                )
            },
        )
        val rawJson = json.encodeToString(state)
        val bytes = store.contentKey?.let { GramDriveCrypto.sealFolderState(it, rawJson) }
            ?: rawJson.toByteArray(Charsets.UTF_8)
        val file = File(context.cacheDir, ProtocolConstants.FOLDERS_FILE_NAME)
        file.writeBytes(bytes)
        runCatching {
            send<TdApi.Message>(
                TdApi.SendMessage(
                    currentChatId,
                    null,
                    null,
                    null,
                    null,
                    TdApi.InputMessageDocument(
                        TdApi.InputFileLocal(file.absolutePath),
                        null,
                        true,
                        TdApi.FormattedText("${ProtocolConstants.FOLDERS_MARKER} ${System.currentTimeMillis()}", emptyArray()),
                    ),
                ),
            )
        }
    }

    @Suppress("UNCHECKED_CAST")
    private suspend fun <T : TdApi.Object> send(function: TdApi.Function<*>): T =
        suspendCancellableCoroutine { cont ->
            val active = client
            if (active == null) {
                cont.resumeWithException(IllegalStateException("Telegram client is not started."))
                return@suspendCancellableCoroutine
            }
            active.send(function) { result ->
                if (!cont.isActive) return@send
                if (result is TdApi.Error) {
                    cont.resumeWithException(IllegalStateException("${result.code}: ${result.message}"))
                } else {
                    cont.resume(result as T)
                }
            }
        }
}
