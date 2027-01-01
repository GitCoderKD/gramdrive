package com.gramdrive.android.domain.model

import kotlinx.serialization.Serializable

@Serializable
enum class FileCategory {
    IMAGE, VIDEO, AUDIO, PDF, DOCUMENT, SPREADSHEET, ARCHIVE, CODE, OTHER
}

@Serializable
enum class FolderColor(val hex: Long, val label: String) {
    DEFAULT(0xFF5F6368, "Slate"),
    BLUE(0xFF1A73E8, "Blue"),
    TEAL(0xFF00897B, "Teal"),
    GREEN(0xFF188038, "Green"),
    YELLOW(0xFFF9AB00, "Yellow"),
    ORANGE(0xFFE8710A, "Orange"),
    RED(0xFFD93025, "Red"),
    PINK(0xFFD01884, "Pink"),
    PURPLE(0xFF9334E6, "Purple"),
    SLATE(0xFF475569, "Charcoal"),
}

@Serializable
data class DriveFolder(
    val id: String,
    val name: String,
    val parentId: String? = null,
    val color: FolderColor = FolderColor.BLUE,
    val starred: Boolean = false,
    val trashedAt: Long? = null,
    val createdAt: Long = System.currentTimeMillis(),
    val modifiedAt: Long = System.currentTimeMillis(),
    val description: String = "",
)

@Serializable
data class DriveFile(
    val id: String,
    val name: String,
    val folderId: String? = null,
    val folderPath: String = "",
    val mimeType: String = "application/octet-stream",
    val sizeBytes: Long = 0L,
    val starred: Boolean = false,
    val shared: Boolean = false,
    val shareUrl: String? = null,
    val encrypted: Boolean = false,
    val trashedAt: Long? = null,
    val createdAt: Long = System.currentTimeMillis(),
    val modifiedAt: Long = System.currentTimeMillis(),
    val lastOpenedAt: Long = System.currentTimeMillis(),
    val telegramMessageId: Long? = null,
    val telegramFileId: Int? = null,
    val localPath: String? = null,
    val partCount: Int = 1,
    val description: String = "",
    val isSample: Boolean = false,
) {
    val category: FileCategory get() = DriveFormatters.classify(mimeType, name)
    val sizeLabel: String get() = DriveFormatters.formatBytes(sizeBytes)
}

@Serializable
data class ActivityEvent(
    val id: String,
    val title: String,
    val itemName: String,
    val timestamp: Long = System.currentTimeMillis(),
)

data class TransferItem(
    val id: String,
    val fileName: String,
    val isUpload: Boolean,
    val transferredBytes: Long = 0L,
    val totalBytes: Long = 0L,
    val status: TransferStatus = TransferStatus.ACTIVE,
    val error: String? = null,
)

enum class TransferStatus { ACTIVE, COMPLETED, FAILED }

enum class SortField(val label: String) {
    NAME("Name"),
    MODIFIED("Last modified"),
    SIZE("File size"),
}

enum class ModifiedFilter(val label: String) {
    ALL("Any time"),
    TODAY("Today"),
    WEEK("Last 7 days"),
    MONTH("Last 30 days"),
}

enum class EncryptionFilter(val label: String) {
    ALL("All files"),
    ENCRYPTED("Encrypted"),
    PLAIN("Unencrypted"),
}

object DriveFormatters {
    fun formatBytes(bytes: Long): String {
        if (bytes <= 0L) return "0 B"
        val units = arrayOf("B", "KB", "MB", "GB", "TB")
        var value = bytes.toDouble()
        var idx = 0
        while (value >= 1024.0 && idx < units.lastIndex) {
            value /= 1024.0
            idx++
        }
        return if (value < 10 && idx > 0) String.format("%.1f %s", value, units[idx])
        else "${value.toLong()} ${units[idx]}"
    }

    fun formatRelativeTime(timestamp: Long): String {
        val diff = System.currentTimeMillis() - timestamp
        val min = 60_000L
        val hour = 60 * min
        val day = 24 * hour
        return when {
            diff < min -> "Just now"
            diff < hour -> "${diff / min}m ago"
            diff < day -> "${diff / hour}h ago"
            diff < 7 * day -> "${diff / day}d ago"
            else -> java.text.SimpleDateFormat("MMM d", java.util.Locale.getDefault())
                .format(java.util.Date(timestamp))
        }
    }

    fun classify(mimeType: String, fileName: String): FileCategory {
        val m = mimeType.lowercase()
        val ext = fileName.substringAfterLast('.', "").lowercase()
        return when {
            m.startsWith("image/") || ext in setOf("jpg", "jpeg", "png", "webp", "gif", "svg", "heic") -> FileCategory.IMAGE
            m.startsWith("video/") || ext in setOf("mp4", "mkv", "webm", "mov", "avi", "m4v") -> FileCategory.VIDEO
            m.startsWith("audio/") || ext in setOf("mp3", "m4a", "flac", "wav", "ogg", "opus") -> FileCategory.AUDIO
            m == "application/pdf" || ext == "pdf" -> FileCategory.PDF
            m.contains("spreadsheet") || m.contains("excel") || ext in setOf("csv", "xlsx", "xls") -> FileCategory.SPREADSHEET
            m.contains("zip") || m.contains("tar") || m.contains("gzip") || ext in setOf("zip", "rar", "7z", "tar", "gz", "apk") -> FileCategory.ARCHIVE
            ext in setOf("kt", "java", "ts", "tsx", "js", "jsx", "py", "go", "rs", "json", "xml", "yaml", "yml", "sql", "html", "css", "sh") -> FileCategory.CODE
            m.startsWith("text/") || ext in setOf("txt", "md", "doc", "docx", "rtf", "odt") -> FileCategory.DOCUMENT
            else -> FileCategory.OTHER
        }
    }

    fun mimeForName(fileName: String): String = when (fileName.substringAfterLast('.', "").lowercase()) {
        "mp4", "m4v" -> "video/mp4"
        "mkv" -> "video/x-matroska"
        "webm" -> "video/webm"
        "mov" -> "video/quicktime"
        "mp3" -> "audio/mpeg"
        "m4a" -> "audio/mp4"
        "flac" -> "audio/flac"
        "wav" -> "audio/wav"
        "ogg", "opus" -> "audio/ogg"
        "jpg", "jpeg" -> "image/jpeg"
        "png" -> "image/png"
        "webp" -> "image/webp"
        "gif" -> "image/gif"
        "svg" -> "image/svg+xml"
        "pdf" -> "application/pdf"
        "txt" -> "text/plain"
        "md" -> "text/markdown"
        "csv" -> "text/csv"
        "json" -> "application/json"
        "zip" -> "application/zip"
        "apk" -> "application/vnd.android.package-archive"
        else -> "application/octet-stream"
    }

    fun isTextEditable(mimeType: String, fileName: String): Boolean {
        val ext = fileName.substringAfterLast('.', "").lowercase()
        return mimeType.startsWith("text/") || ext in setOf("md", "txt", "json", "csv", "kt", "js", "ts", "py", "xml", "yaml", "yml", "log")
    }

    fun wouldCreateCycle(folderId: String, targetParentId: String?, folders: List<DriveFolder>): Boolean {
        if (targetParentId == null) return false
        if (folderId == targetParentId) return true
        val map = folders.associateBy { it.id }
        val seen = mutableSetOf<String>()
        var cur: String? = targetParentId
        while (cur != null) {
            if (cur == folderId || !seen.add(cur)) return true
            cur = map[cur]?.parentId
        }
        return false
    }

    fun buildFolderPath(folderId: String?, folders: List<DriveFolder>): String {
        if (folderId == null) return ""
        val map = folders.associateBy { it.id }
        val parts = mutableListOf<String>()
        val seen = mutableSetOf<String>()
        var cur = map[folderId]
        while (cur != null && seen.add(cur.id)) {
            parts.add(0, cur.name)
            cur = cur.parentId?.let { map[it] }
        }
        return parts.joinToString("/")
    }
}

object SampleDriveData {
    val folders: List<DriveFolder>
        get() {
            val now = System.currentTimeMillis()
            val h = 3_600_000L
            return listOf(
                DriveFolder("fld-docs", "Documents", color = FolderColor.BLUE, starred = true, modifiedAt = now - 2 * h),
                DriveFolder("fld-media", "Media & Photos", color = FolderColor.TEAL, modifiedAt = now - 24 * h),
                DriveFolder("fld-code", "Engineering", color = FolderColor.PURPLE, modifiedAt = now - 6 * h),
                DriveFolder("fld-vault", "Private Vault", color = FolderColor.ORANGE, starred = true, modifiedAt = now - 72 * h),
            )
        }

    val files: List<DriveFile>
        get() {
            val now = System.currentTimeMillis()
            val h = 3_600_000L
            return listOf(
                DriveFile("f-1", "Welcome to GramDrive.md", null, "", "text/markdown", 1420, starred = true, modifiedAt = now - 25 * 60_000L, lastOpenedAt = now - 10 * 60_000L, description = "Tap Connect Telegram to sign in with QR code or Phone OTP.", isSample = true),
                DriveFile("f-2", "GramDrive Architecture.svg", null, "", "image/svg+xml", 3180, starred = true, modifiedAt = now - 2 * h, isSample = true),
                DriveFile("f-3", "Free Hosting Breakdown.csv", "fld-docs", "Documents", "text/csv", 612, shared = true, modifiedAt = now - 6 * h, isSample = true),
                DriveFile("f-4", "RemoteFileManifest.kt", "fld-code", "Engineering", "text/x-kotlin", 940, starred = true, modifiedAt = now - 18 * h, isSample = true),
                DriveFile("f-5", "Recovery Checklist.txt", "fld-vault", "Private Vault", "text/plain", 220, encrypted = true, modifiedAt = now - 72 * h, isSample = true),
            )
        }
}
