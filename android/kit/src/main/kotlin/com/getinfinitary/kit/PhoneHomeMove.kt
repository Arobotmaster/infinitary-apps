package com.getinfinitary.kit

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/**
 * The phone's side of moving the first mate to another computer, ported from the iPhone's `PhoneHomeMove`
 * (docs/devices.md, "Moving the first mate"; `src/shared/contract-changes/home-move.md`): the home's number rides each
 * welcome, a move sends `inf:home:moved` with the new home's addresses, and a home with a lower number than one already
 * heard is one a move left behind.
 */
object PhoneHomeMove {
    /** The live frame a home sends every device as its move finishes (`HOME_MOVED_LIVE`). */
    const val MOVED_CHANNEL = "inf:home:moved"

    /** A home that never moved, and the number a home from before the change is read as. */
    const val FIRST_HOME_NUMBER = 1

    /** The number a welcome says, or the first home's when it says none. */
    fun number(welcome: JsonElement?): Int = welcome["homeNumber"].whole ?: FIRST_HOME_NUMBER

    /** Whether a welcome comes from a home this phone may follow: never one lower than the highest it heard. */
    fun accepts(welcome: Int, known: Int?): Boolean = welcome >= (known ?: FIRST_HOME_NUMBER)

    /** The joined record after a welcome it accepted: the higher number kept, nothing else changed; null when not higher. */
    fun kept(mac: JoinedMac, welcome: Int): JoinedMac? {
        if (welcome <= (mac.homeNumber ?: FIRST_HOME_NUMBER)) return null
        return mac.copy(homeNumber = welcome)
    }

    /**
     * The joined record after a move's live frame: its number and the new home's addresses first, the old ones kept
     * behind them, and the same pinned key, since the new home shows the key the phone joined. Null when the frame is not
     * a move to a higher number than this phone heard, or names no address the phone could dial.
     */
    fun followed(mac: JoinedMac, payload: JsonElement?): JoinedMac? {
        val moved = payload as? JsonObject ?: return null
        val number = moved["homeNumber"].whole ?: return null
        if (number <= (mac.homeNumber ?: FIRST_HOME_NUMBER)) return null
        val addresses = moved["addresses"] as? JsonArray ?: return null
        val routes = PhoneAddresses.preferred(addresses.mapNotNull { it.text })
        if (routes.isEmpty()) return null
        return mac.copy(
            homeNumber = number,
            // A move made the new home, never a takeover.
            takeOver = null,
            addresses = (routes + mac.addresses.filter { it !in routes }).take(25),
            name = moved["name"].text?.takeIf { it.isNotEmpty() } ?: mac.name,
        )
    }
}
