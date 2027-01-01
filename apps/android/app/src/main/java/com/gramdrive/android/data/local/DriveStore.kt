package com.gramdrive.android.data.local

import android.content.Context
import android.util.Base64
import com.gramdrive.android.BuildConfig
import com.gramdrive.android.domain.model.ActivityEvent
import com.gramdrive.android.domain.model.DriveFile
import com.gramdrive.android.domain.model.DriveFolder
import com.gramdrive.android.domain.model.SampleDriveData
import com.gramdrive.android.ui.theme.AccentPalette
import com.gramdrive.android.ui.theme.ThemeMode
import java.security.SecureRandom
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

/**
 * Lightweight, reliable local store backed by app-private SharedPreferences + kotlinx.serialization.
 * Persists theme, accent, Telegram credentials override, active drive channel, encryption key,
 * Cloudflare Worker settings, and offline file/folder index across app restarts.
 */
class DriveStore(context: Context) {
    private val prefs = context.getSharedPreferences("gramdrive_store_v1", Context.MODE_PRIVATE)
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    var themeMode: ThemeMode
        get() = runCatching { ThemeMode.valueOf(prefs.getString("theme_mode", ThemeMode.SYSTEM.name)!!) }
            .getOrDefault(ThemeMode.SYSTEM)
        set(value) = prefs.edit().putString("theme_mode", value.name).apply()

    var accent: AccentPalette
        get() = runCatching { AccentPalette.valueOf(prefs.getString("accent", AccentPalette.BLUE.name)!!) }
            .getOrDefault(AccentPalette.BLUE)
        set(value) = prefs.edit().putString("accent", value.name).apply()

    var dynamicColor: Boolean
        get() = prefs.getBoolean("dynamic_color", false)
        set(value) = prefs.edit().putBoolean("dynamic_color", value).apply()

    var isGridView: Boolean
        get() = prefs.getBoolean("is_grid_view", true)
        set(value) = prefs.edit().putBoolean("is_grid_view", value).apply()

    var useCustomApiCreds: Boolean
        get() = prefs.getBoolean("use_custom_api_creds", false)
        set(value) = prefs.edit().putBoolean("use_custom_api_creds", value).apply()

    var customApiId: Int
        get() = prefs.getInt("custom_api_id", 0)
        set(value) = prefs.edit().putInt("custom_api_id", value).apply()

    var customApiHash: String
        get() = prefs.getString("custom_api_hash", "").orEmpty()
        set(value) = prefs.edit().putString("custom_api_hash", value).apply()

    val effectiveApiId: Int
        get() = if (useCustomApiCreds && customApiId > 0) customApiId else BuildConfig.DEFAULT_TG_API_ID

    val effectiveApiHash: String
        get() = if (useCustomApiCreds && customApiHash.length >= 16) customApiHash else BuildConfig.DEFAULT_TG_API_HASH

    var workerUrl: String
        get() = prefs.getString("worker_url", BuildConfig.DEFAULT_WORKER_URL).orEmpty()
        set(value) = prefs.edit().putString("worker_url", value).apply()

    var ownerToken: String
        get() = prefs.getString("owner_token", "").orEmpty()
        set(value) = prefs.edit().putString("owner_token", value).apply()

    var encryptUploads: Boolean
        get() = prefs.getBoolean("encrypt_uploads", false)
        set(value) = prefs.edit().putBoolean("encrypt_uploads", value).apply()

    var activeChannelId: Long
        get() = prefs.getLong("active_channel_id", 0L)
        set(value) = prefs.edit().putLong("active_channel_id", value).apply()

    var activeChannelTitle: String
        get() = prefs.getString("active_channel_title", "TeleDrive").orEmpty()
        set(value) = prefs.edit().putString("active_channel_title", value).apply()

    var connectedUserName: String
        get() = prefs.getString("connected_user_name", "").orEmpty()
        set(value) = prefs.edit().putString("connected_user_name", value).apply()

    fun getOrCreateTdlibDbKey(): ByteArray {
        val existing = prefs.getString("tdlib_db_key_b64", null)
        if (!existing.isNullOrBlank()) {
            return Base64.decode(existing, Base64.NO_WRAP)
        }
        val key = ByteArray(32).also { SecureRandom().nextBytes(it) }
        prefs.edit().putString("tdlib_db_key_b64", Base64.encodeToString(key, Base64.NO_WRAP)).apply()
        return key
    }

    var contentKey: ByteArray?
        get() = prefs.getString("content_key_b64", null)?.let {
            runCatching { Base64.decode(it, Base64.NO_WRAP) }.getOrNull()
        }
        set(value) {
            val encoded = value?.let { Base64.encodeToString(it, Base64.NO_WRAP) }
            prefs.edit().putString("content_key_b64", encoded).apply()
        }

    fun loadFolders(): List<DriveFolder> {
        val raw = prefs.getString("folders_json", null) ?: return SampleDriveData.folders
        return runCatching { json.decodeFromString<List<DriveFolder>>(raw) }.getOrDefault(SampleDriveData.folders)
    }

    fun saveFolders(folders: List<DriveFolder>) {
        prefs.edit().putString("folders_json", json.encodeToString(folders)).apply()
    }

    fun loadFiles(): List<DriveFile> {
        val raw = prefs.getString("files_json", null) ?: return SampleDriveData.files
        return runCatching { json.decodeFromString<List<DriveFile>>(raw) }.getOrDefault(SampleDriveData.files)
    }

    fun saveFiles(files: List<DriveFile>) {
        prefs.edit().putString("files_json", json.encodeToString(files)).apply()
    }

    fun loadActivity(): List<ActivityEvent> {
        val raw = prefs.getString("activity_json", null) ?: return emptyList()
        return runCatching { json.decodeFromString<List<ActivityEvent>>(raw) }.getOrDefault(emptyList())
    }

    fun saveActivity(events: List<ActivityEvent>) {
        prefs.edit().putString("activity_json", json.encodeToString(events.take(80))).apply()
    }

    fun readNoteContent(fileId: String): String {
        return prefs.getString("note_$fileId", null)
            ?: when (fileId) {
                "f-1" -> "# Welcome to GramDrive\n\nGramDrive uses Telegram as an unlimited cloud file server with Material 3 Expressive design.\n\n• Sign in with QR Code or Phone OTP (no API keys required!).\n• Upload files of any size (auto-split > 2 GB).\n• Optional AES-256-GCM end-to-end encryption compatible with Web & TeleDrive."
                "f-3" -> "Category,Platform,Cost\nWeb Hosting,Cloudflare Pages,$0\nAPI & Shares,Cloudflare Workers + D1,$0\nFile Storage,Telegram MTProto,$0"
                "f-5" -> "1. Store your encryption recovery passphrase safely.\n2. Never delete your private TeleDrive Telegram channel."
                else -> ""
            }
    }

    fun saveNoteContent(fileId: String, text: String) {
        prefs.edit().putString("note_$fileId", text).apply()
    }
}
