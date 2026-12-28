package com.gramdrive.android.core.telegram

import com.gramdrive.android.domain.model.DriveFile
import com.gramdrive.android.domain.model.DriveFolder

/**
 * Clean Architecture boundary isolating TDLib types from the rest of the app
 * (matching Mahmud0808/TeleDrive's encapsulation rule).
 */
sealed interface TelegramAuthState {
    data object Unauthenticated : TelegramAuthState
    data object WaitingForCode : TelegramAuthState
    data object WaitingForPassword : TelegramAuthState
    data class Authenticated(val userName: String, val channelTitle: String) : TelegramAuthState
}

interface TelegramDriveClient {
    suspend fun configureCredentials(apiId: Int, apiHash: String)
    suspend fun sendPhoneCode(phoneNumber: String)
    suspend fun submitCode(code: String)
    suspend fun submitPassword(password: String)
    suspend fun syncChannel(): Pair<List<DriveFolder>, List<DriveFile>>
    suspend fun uploadFile(
        fileName: String,
        mimeType: String,
        folderId: String?,
        encrypted: Boolean,
        bytes: ByteArray,
    ): DriveFile
    suspend fun updateCaptionManifest(file: DriveFile)
    suspend fun deleteMessages(messageIds: List<Long>)
}
