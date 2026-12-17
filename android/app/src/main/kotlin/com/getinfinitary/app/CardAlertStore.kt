package com.getinfinitary.app

import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.PhonePushHeld
import java.io.File

/**
 * What card alerts keep (`PhonePushHeld`): each kept computer's sealing key, the FCM token and the relay's grant, in
 * one file in the app's no-backup folder, sealed with AES-256-GCM under a key Android Keystore makes and never lets
 * out. Neither a backup nor a move to a new phone carries a sealing key along. The file is written whole and renamed
 * into place.
 */
class CardAlertStore(folder: File) {
    private val file = File(folder, "alerts.sealed")
    private val staged = File(folder, "alerts.sealed.new")
    private val seal = KeystoreSeal(ALIAS)

    /**
     * The kept record, or null when none is kept. A record the Keystore key no longer opens, such as after Android
     * cleared the app's keys, reads as none and is let go: each computer then gets a new key at its next welcome.
     * Any other failure throws, and the caller asks again later.
     */
    fun read(): PhonePushHeld? {
        if (!file.exists()) return null
        val plain = seal.open(file.readBytes()) ?: run { file.delete(); return null }
        return PhoneJson.format.decodeFromString(PhonePushHeld.serializer(), plain.decodeToString())
    }

    fun write(held: PhonePushHeld) {
        staged.writeBytes(seal.seal(PhoneJson.format.encodeToString(PhonePushHeld.serializer(), held).encodeToByteArray()))
        if (!staged.renameTo(file)) error("The card alert record could not be saved")
    }

    private companion object {
        const val ALIAS = "infinitary-card-alerts"
    }
}
