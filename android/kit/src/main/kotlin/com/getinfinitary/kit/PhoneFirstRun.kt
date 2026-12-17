package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/**
 * What the computer answers `inf:app:first-run` with, as the iPhone kit's `PhoneFirstRun` reads it: whether its first
 * setup is still open, where its greeting shows and when its first mate had its first turn (docs/first-launch.md).
 */
data class PhoneFirstRun(val gateOpen: Boolean, val greetingState: String?, val firstTurnAt: Double?) {
    /** The stage greeting shows once setup is done, before the first mate's first turn. */
    val showsStageGreeting: Boolean get() = !gateOpen && greetingState == "stage" && firstTurnAt == null

    companion object {
        /** An answer that is not an object, such as an older computer's, holds no greeting. */
        fun read(value: JsonElement?): PhoneFirstRun? {
            val f = PhoneFields.of(value as? JsonObject ?: return null)
            return PhoneFirstRun(f.boolOr("gateOpen") ?: false, f.stringOr("greetingState"), f.doubleOr("firstTurnAt"))
        }
    }
}
