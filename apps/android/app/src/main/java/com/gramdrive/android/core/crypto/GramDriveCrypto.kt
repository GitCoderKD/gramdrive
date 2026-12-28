package com.gramdrive.android.core.crypto

import android.util.Base64
import com.gramdrive.android.core.protocol.ProtocolConstants
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

/**
 * Exact TeleDrive v1.6+ compatible AES-256-GCM cryptography:
 * - TDE1: 1 MiB chunked file stream with per-block nonce & AAD
 * - tde1: encrypted manifest captions
 * - TDFS: sealed teledrive.folders.json
 * - TDKB: PBKDF2-HMAC-SHA256 passphrase key backup
 */
object GramDriveCrypto {
    private val TDE1_MAGIC = "TDE1".toByteArray(Charsets.US_ASCII)
    private val TDFS_MAGIC = "TDFS".toByteArray(Charsets.US_ASCII)
    private val TDKB_MAGIC = "TDKB".toByteArray(Charsets.US_ASCII)
    private const val VERSION: Byte = 1
    private const val CHUNK_SIZE = 1024 * 1024
    private const val SALT_BYTES = 8
    private const val KEYBACKUP_SALT_BYTES = 16
    private const val NONCE_BYTES = 12
    private const val TAG_BITS = 128
    private const val FINAL_FLAG = 0x80000000.toInt()
    private const val DEFAULT_ITERATIONS = 310_000
    private val random = SecureRandom()

    fun generateContentKey(): ByteArray = ByteArray(32).also { random.nextBytes(it) }

    private fun blockNonce(salt: ByteArray, index: Int): ByteArray =
        ByteBuffer.allocate(NONCE_BYTES).order(ByteOrder.BIG_ENDIAN).apply {
            put(salt, 0, SALT_BYTES)
            putInt(index)
        }.array()

    private fun blockAad(index: Int, isLast: Boolean): ByteArray =
        ByteBuffer.allocate(9).order(ByteOrder.BIG_ENDIAN).apply {
            putInt(VERSION.toInt())
            putInt(index)
            put(if (isLast) 1 else 0)
        }.array()

    fun encryptTde1(key: ByteArray, plaintext: ByteArray): ByteArray {
        val salt = ByteArray(SALT_BYTES).also { random.nextBytes(it) }
        val keySpec = SecretKeySpec(key, "AES")
        val out = ByteArrayOutputStream()
        out.write(TDE1_MAGIC)
        out.write(VERSION.toInt())
        out.write(salt)

        val totalBlocks = maxOf(1, (plaintext.size + CHUNK_SIZE - 1) / CHUNK_SIZE)
        for (i in 0 until totalBlocks) {
            val start = i * CHUNK_SIZE
            val end = minOf(plaintext.size, start + CHUNK_SIZE)
            val isLast = i == totalBlocks - 1
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, keySpec, GCMParameterSpec(TAG_BITS, blockNonce(salt, i)))
            cipher.updateAAD(blockAad(i, isLast))
            val encrypted = cipher.doFinal(plaintext, start, end - start)
            val lenHeader = ByteBuffer.allocate(4).order(ByteOrder.BIG_ENDIAN)
                .putInt(if (isLast) encrypted.size or FINAL_FLAG else encrypted.size)
                .array()
            out.write(lenHeader)
            out.write(encrypted)
        }
        return out.toByteArray()
    }

    fun decryptTde1(key: ByteArray, payload: ByteArray): ByteArray {
        require(payload.size >= 13 + 4 + 16) { "Encrypted payload too short" }
        require(payload.copyOfRange(0, 4).contentEquals(TDE1_MAGIC)) { "Invalid TDE1 header" }
        val salt = payload.copyOfRange(5, 13)
        val keySpec = SecretKeySpec(key, "AES")
        val out = ByteArrayOutputStream()

        var offset = 13
        var blockIndex = 0
        var sawLast = false
        while (offset < payload.size) {
            val rawLen = ByteBuffer.wrap(payload, offset, 4).order(ByteOrder.BIG_ENDIAN).int
            offset += 4
            val isLast = (rawLen and FINAL_FLAG) != 0
            val cipherLen = rawLen and FINAL_FLAG.inv()
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, keySpec, GCMParameterSpec(TAG_BITS, blockNonce(salt, blockIndex)))
            cipher.updateAAD(blockAad(blockIndex, isLast))
            out.write(cipher.doFinal(payload, offset, cipherLen))
            offset += cipherLen
            blockIndex += 1
            if (isLast) {
                sawLast = true
                break
            }
        }
        check(sawLast) { "TDE1 stream missing final block marker" }
        return out.toByteArray()
    }

    fun encryptManifestCaption(key: ByteArray, rawManifestJson: String): String {
        val sealed = sealSmall(key, rawManifestJson.toByteArray(Charsets.UTF_8))
        return ProtocolConstants.ENCRYPTED_MANIFEST_PREFIX + Base64.encodeToString(sealed, Base64.NO_WRAP)
    }

    fun decryptManifestCaption(key: ByteArray, caption: String): String {
        val b64 = caption.removePrefix(ProtocolConstants.ENCRYPTED_MANIFEST_PREFIX)
        val plain = openSmall(key, Base64.decode(b64, Base64.DEFAULT))
        return String(plain, Charsets.UTF_8)
    }

    fun sealFolderState(key: ByteArray, json: String): ByteArray {
        val sealed = sealSmall(key, json.toByteArray(Charsets.UTF_8))
        return TDFS_MAGIC + sealed
    }

    fun openFolderState(key: ByteArray?, blob: ByteArray): String {
        return if (blob.size >= 4 && blob.copyOfRange(0, 4).contentEquals(TDFS_MAGIC)) {
            requireNotNull(key) { "Encryption key required to decrypt teledrive.folders.json" }
            String(openSmall(key, blob.copyOfRange(4, blob.size)), Charsets.UTF_8)
        } else {
            String(blob, Charsets.UTF_8)
        }
    }

    fun encodeKeyBackup(
        contentKey: ByteArray,
        passphrase: String,
        hint: String = "",
        iterations: Int = DEFAULT_ITERATIONS,
    ): ByteArray {
        val salt = ByteArray(KEYBACKUP_SALT_BYTES).also { random.nextBytes(it) }
        val kek = deriveKey(passphrase, salt, iterations)
        val sealed = sealSmall(kek, contentKey)
        val hintBytes = hint.take(128).toByteArray(Charsets.UTF_8)
        val header = ByteBuffer.allocate(4 + 1 + 4 + KEYBACKUP_SALT_BYTES + 2)
            .order(ByteOrder.BIG_ENDIAN)
            .put(TDKB_MAGIC)
            .put(VERSION)
            .putInt(iterations)
            .put(salt)
            .putShort(hintBytes.size.toShort())
            .array()
        return header + hintBytes + sealed
    }

    private fun deriveKey(passphrase: String, salt: ByteArray, iterations: Int): ByteArray {
        val spec = PBEKeySpec(passphrase.toCharArray(), salt, iterations, 256)
        return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
    }

    private fun sealSmall(key: ByteArray, plain: ByteArray): ByteArray {
        val nonce = ByteArray(NONCE_BYTES).also { random.nextBytes(it) }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG_BITS, nonce))
        return nonce + cipher.doFinal(plain)
    }

    private fun openSmall(key: ByteArray, blob: ByteArray): ByteArray {
        val nonce = blob.copyOfRange(0, NONCE_BYTES)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG_BITS, nonce))
        return cipher.doFinal(blob, NONCE_BYTES, blob.size - NONCE_BYTES)
    }
}
