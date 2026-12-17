package com.getinfinitary.app

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import java.security.UnrecoverableKeyException
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * AES-256-GCM under the Android Keystore key `alias`, made on the first seal and never let out; Keystore picks each
 * 12-byte nonce, written ahead of the sealed bytes. The widget's record and the card alerts' record each keep their own
 * alias.
 */
class KeystoreSeal(private val alias: String) : PhoneGlanceStore.Seal {
    override fun seal(plain: ByteArray): ByteArray {
        val cipher = Cipher.getInstance(CIPHER).apply { init(Cipher.ENCRYPT_MODE, key()) }
        return cipher.iv + cipher.doFinal(plain)
    }

    override fun open(sealed: ByteArray): ByteArray? {
        val key = existingKey() ?: return null
        if (sealed.size <= NONCE) return null
        return try {
            Cipher.getInstance(CIPHER).run {
                init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, sealed, 0, NONCE))
                doFinal(sealed, NONCE, sealed.size - NONCE)
            }
        } catch (_: AEADBadTagException) { null }
    }

    private fun store(): KeyStore = KeyStore.getInstance(KeystoreKey.STORE).apply { load(null) }

    private fun existingKey(): SecretKey? = try {
        (store().getEntry(alias, null) as? KeyStore.SecretKeyEntry)?.secretKey
    } catch (_: UnrecoverableKeyException) { null }

    private fun key(): SecretKey = existingKey() ?: KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KeystoreKey.STORE).run {
        init(
            KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        generateKey()
    }

    private companion object {
        const val CIPHER = "AES/GCM/NoPadding"
        const val NONCE = 12
        const val TAG_BITS = 128
    }
}
