package com.gramdrive.android.core.protocol

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

/**
 * Exact wire-compatible TeleDrive v1.6+ manifest codec shared across GramDrive Web,
 * GramDrive Android, Mahmud0808/TeleDrive, and Teldra.
 */
object ProtocolConstants {
    const val MANIFEST_PREFIX = "td1:"
    const val ENCRYPTED_MANIFEST_PREFIX = "tde1:"
    const val FOLDERS_FILE_NAME = "teledrive.folders.json"
    const val FOLDERS_MARKER = "#teledrive-folders"
    const val KEYBACKUP_FILE_NAME = "teledrive.keybackup"
    const val KEYBACKUP_MARKER = "#teledrive-keybackup"
    const val CHANNEL_STORAGE_MARKER = "#teledrive-storage"
    const val PART_SIZE_BYTES: Long = 512L * 1024L * 1024L
    const val SINGLE_FILE_LIMIT_BYTES: Long = 2000L * 1024L * 1024L
}

@Serializable
data class RemoteFileManifest(
    @SerialName("v") val version: Int = 1,
    @SerialName("id") val fileId: String,
    @SerialName("n") val name: String,
    @SerialName("p") val folderPath: String = "",
    @SerialName("fid") val folderId: String? = null,
    @SerialName("m") val mimeType: String,
    @SerialName("s") val sizeBytes: Long,
    @SerialName("h") val contentHash: String? = null,
    @SerialName("hd") val hidden: Boolean = false,
    @SerialName("ar") val archived: Boolean = false,
    @SerialName("fv") val favorite: Boolean = false,
    @SerialName("tr") val trashedAt: Long? = null,
    @SerialName("e") val encrypted: Boolean = false,
    @SerialName("ct") val createdAt: Long,
    @SerialName("mt") val modifiedAt: Long,
    @SerialName("pc") val partCount: Int = 0,
    @SerialName("pi") val partIndex: Int = 0,
    @SerialName("po") val partOffset: Long = 0,
    @SerialName("ps") val partSize: Long = 0,
) {
    val isSplitPart: Boolean get() = partCount > 1
}

@Serializable
data class RemoteFolderEntry(
    @SerialName("id") val id: String,
    @SerialName("p") val parentId: String? = null,
    @SerialName("n") val name: String,
    @SerialName("ct") val createdAt: Long,
    @SerialName("mt") val modifiedAt: Long,
    @SerialName("ca") val updatedClock: Long = modifiedAt,
    @SerialName("c") val color: String? = null,
    @SerialName("fv") val favorite: Boolean = false,
    @SerialName("tr") val trashedAt: Long? = null,
)

@Serializable
data class RemoteFolderTombstone(
    @SerialName("id") val id: String,
    @SerialName("at") val deletedAt: Long,
)

@Serializable
data class RemoteFolderState(
    @SerialName("v") val version: Int = 1,
    @SerialName("f") val folders: List<RemoteFolderEntry> = emptyList(),
    @SerialName("d") val deleted: List<RemoteFolderTombstone> = emptyList(),
)

object ManifestCodec {
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = false
    }

    fun encode(manifest: RemoteFileManifest): String {
        val normalized = manifest.copy(
            version = if (manifest.partCount > 1) 2 else 1,
            folderPath = manifest.folderPath.trim('/'),
        )
        return ProtocolConstants.MANIFEST_PREFIX + json.encodeToString(normalized)
    }

    fun decode(caption: String): RemoteFileManifest? {
        val trimmed = caption.trim()
        if (!trimmed.startsWith(ProtocolConstants.MANIFEST_PREFIX)) return null
        return runCatching {
            json.decodeFromString<RemoteFileManifest>(
                trimmed.removePrefix(ProtocolConstants.MANIFEST_PREFIX),
            )
        }.getOrNull()
    }
}

data class PartSlice(val partIndex: Int, val offset: Long, val size: Long)

object FileParts {
    fun plan(
        sizeBytes: Long,
        singleLimit: Long = ProtocolConstants.SINGLE_FILE_LIMIT_BYTES,
        partSize: Long = ProtocolConstants.PART_SIZE_BYTES,
    ): List<PartSlice> {
        val safe = sizeBytes.coerceAtLeast(0L)
        if (safe <= singleLimit) return listOf(PartSlice(0, 0L, safe))
        val slices = mutableListOf<PartSlice>()
        var offset = 0L
        var index = 0
        while (offset < safe) {
            val size = minOf(partSize, safe - offset)
            slices += PartSlice(index, offset, size)
            offset += size
            index += 1
        }
        return slices
    }
}
