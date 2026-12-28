package com.gramdrive.android.domain.model

enum class FileCategory {
    IMAGE, VIDEO, AUDIO, PDF, DOCUMENT, SPREADSHEET, ARCHIVE, CODE, OTHER
}

data class DriveFolder(
    val id: String,
    val name: String,
    val parentId: String? = null,
    val colorHex: Long = 0xFF1A73E8,
    val starred: Boolean = false,
    val trashedAt: Long? = null,
    val modifiedLabel: String = "Today",
)

data class DriveFile(
    val id: String,
    val name: String,
    val folderId: String? = null,
    val folderPath: String = "",
    val mimeType: String,
    val sizeLabel: String,
    val sizeBytes: Long,
    val category: FileCategory,
    val starred: Boolean = false,
    val shared: Boolean = false,
    val encrypted: Boolean = false,
    val trashedAt: Long? = null,
    val modifiedLabel: String = "Today",
    val telegramMessageId: Long? = null,
    val partCount: Int = 1,
)

object SampleDriveData {
    val folders = listOf(
        DriveFolder("fld-docs", "Documents", colorHex = 0xFF1A73E8, starred = true, modifiedLabel = "2h ago"),
        DriveFolder("fld-media", "Media & Photos", colorHex = 0xFF00897B, modifiedLabel = "Yesterday"),
        DriveFolder("fld-code", "Engineering", colorHex = 0xFF9334E6, modifiedLabel = "6h ago"),
        DriveFolder("fld-vault", "Private Vault", colorHex = 0xFFE8710A, starred = true, modifiedLabel = "3d ago"),
    )

    val files = listOf(
        DriveFile("f-1", "Welcome to GramDrive.md", null, "", "text/markdown", "1.4 KB", 1420, FileCategory.DOCUMENT, starred = true, modifiedLabel = "25m ago"),
        DriveFile("f-2", "GramDrive Architecture.svg", null, "", "image/svg+xml", "3.1 KB", 3180, FileCategory.IMAGE, starred = true, modifiedLabel = "2h ago"),
        DriveFile("f-3", "Free Hosting Breakdown.csv", "fld-docs", "Documents", "text/csv", "612 B", 612, FileCategory.SPREADSHEET, shared = true, modifiedLabel = "6h ago"),
        DriveFile("f-4", "RemoteFileManifest.kt", "fld-code", "Engineering", "text/x-kotlin", "940 B", 940, FileCategory.CODE, starred = true, modifiedLabel = "18h ago"),
        DriveFile("f-5", "Recovery Checklist.txt", "fld-vault", "Private Vault", "text/plain", "220 B", 220, FileCategory.DOCUMENT, encrypted = true, modifiedLabel = "3d ago"),
        DriveFile("f-6", "4k-trip-highlights.mp4", "fld-media", "Media & Photos", "video/mp4", "2.6 GB", 2_726_297_600, FileCategory.VIDEO, starred = true, modifiedLabel = "4d ago", partCount = 6),
    )
}
