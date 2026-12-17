package com.getinfinitary.kit

import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * The phone's side of a move's reach check and of Reach it at another address, ported from the iPhone's
 * `PhoneMoveReach` (`src/shared/contract-changes/home-move-reach-phone.md`): every dial is one TLS 1.3 handshake pinned
 * to a computer's key, and an address counts as reached only once that handshake finished with that key.
 */
object PhoneMoveReach {
    /** Why an address was not reached, as the computer's check names it (`homeDialWhySchema`). */
    enum class Why(val raw: String) { NoAnswer("no-answer"), Refused("refused"), OtherKey("other-key") }

    /** One pinned dial: null once the computer with `pin` answered at `address`, or why it did not. */
    fun interface Dial {
        suspend fun dial(address: String, pin: String): Why?
    }

    /** The live frame the home asks a window or phone by (`WINDOW_ASK_LIVE`). */
    const val ASK_CHANNEL = "inf:view:ask"
    /** The ask a move's reach check sends (`inf:devices:reach`). */
    const val REACH_CHANNEL = "inf:devices:reach"
    /** Each dial's own limit, the computer's `REACH_DIAL_MS`; the home waits twice as long for the whole answer. */
    const val DIAL_MS = 5_000
    /** The most addresses an ask names (`PAIRING_LINK_ALSO_MAX` + 1). */
    const val MAX_ADDRESSES = 9

    data class Ask(val id: String, val addresses: List<String>, val pin: String)

    /**
     * The reach check in a live `inf:view:ask` frame's payload meant for this phone; null for any other ask, one for
     * another device, or one whose shape the computer's schema would refuse.
     */
    fun ask(payload: JsonElement?, deviceId: String): Ask? {
        val frame = payload as? JsonObject ?: return null
        val id = (frame["id"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return null
        if (id.length !in 1..64) return null
        if ((frame["deviceId"] as? JsonPrimitive)?.content != deviceId) return null
        if ((frame["channel"] as? JsonPrimitive)?.content != REACH_CHANNEL) return null
        val args = frame["args"] as? JsonArray ?: return null
        val first = args.singleOrNull() as? JsonObject ?: return null
        if (first.keys != setOf("addresses", "pin")) return null
        val addresses = (first["addresses"] as? JsonArray)?.map { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content ?: return null }
            ?: return null
        if (addresses.size !in 1..MAX_ADDRESSES || addresses.any { split(it) == null }) return null
        val pin = (first["pin"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return null
        if (pin.length !in 1..128) return null
        return Ask(id, addresses, pin)
    }

    /** The `inf:view:answer` arguments: every address dialed at once, each with why where that key did not answer. */
    suspend fun answer(ask: Ask, dial: Dial): List<JsonElement> {
        val found = coroutineScope { ask.addresses.map { async { dial.dial(it, ask.pin) } }.awaitAll() }
        val addresses = ask.addresses.zip(found).map { (address, why) ->
            if (why == null) PhoneJson.obj("address" to JsonPrimitive(address))
            else PhoneJson.obj("address" to JsonPrimitive(address), "why" to JsonPrimitive(why.raw))
        }
        return listOf(
            JsonPrimitive(ask.id),
            PhoneJson.obj("ok" to JsonPrimitive(true), "result" to PhoneJson.obj("addresses" to JsonArray(addresses))),
        )
    }

    /** What Try it found at the address typed, as the computer's own Try it names it (`ReachAtAnswer`). */
    sealed interface Outcome {
        data object NotAnAddress : Outcome
        data class Reached(val address: String) : Outcome
        data class OtherKey(val address: String) : Outcome
        data class NoAnswer(val address: String) : Outcome
    }

    /**
     * The address a person typed, as a dial address (`typedDialAddress`): `host` alone takes `port`, `host:port` and
     * `[v6]:port` stand as typed, and a bare IPv6 address takes `port` in brackets.
     */
    fun typed(text: String, port: Int = PhoneContract.connectionPort): String? {
        val typed = text.trim()
        if (typed.isEmpty() || typed.length > 260) return null
        if (split(typed) != null) return typed
        val bare = if (typed.contains(':')) "[$typed]:$port" else "$typed:$port"
        return bare.takeIf { split(it) != null }
    }

    /** The paired record once `at` answered with its key: `at` first, then every address it kept before. */
    fun kept(mac: JoinedMac, at: String): JoinedMac =
        mac.copy(addresses = (listOf(at) + mac.addresses.filter { it != at }).take(25))

    /**
     * Try it: the typed address is dialed once, pinned to the kept pin. Only an address that answered with that key comes
     * back with a record to keep; another key, no answer or text that names no address keeps nothing.
     */
    suspend fun tryAddress(text: String, mac: JoinedMac, dial: Dial): Pair<Outcome, JoinedMac?> {
        val at = typed(text) ?: return Outcome.NotAnAddress to null
        return when (dial.dial(at, mac.pin)) {
            null -> Outcome.Reached(at) to kept(mac, at)
            Why.OtherKey -> Outcome.OtherKey(at) to null
            Why.NoAnswer, Why.Refused -> Outcome.NoAnswer(at) to null
        }
    }

    /** `host:port` as the computer's `splitDialAddress` reads it; null for anything else. */
    fun split(text: String): Pair<String, Int>? {
        val host: String
        val portText: String
        if (text.startsWith("[")) {
            val close = text.indexOf(']')
            if (close < 0 || !text.startsWith(":", close + 1)) return null
            host = text.substring(1, close)
            portText = text.substring(close + 2)
            if (host.length !in 2..45 || !host.contains(':') || !host.all { it.isHex() || it == ':' || it == '.' }) return null
        } else {
            val parts = text.split(':')
            if (parts.size != 2) return null
            host = parts[0]; portText = parts[1]
            if (host.length !in 1..253 || host.contains('[') || host.contains(']') || !host.split('.').all(::isLabel)) return null
        }
        if (portText.length !in 1..5 || !portText.all { it in '0'..'9' }) return null
        val port = portText.toInt()
        return if (port in 1..65_535) host to port else null
    }

    private fun Char.isHex() = this in '0'..'9' || this in 'a'..'f' || this in 'A'..'F'
    private fun Char.isAsciiAlnum() = this in '0'..'9' || this in 'a'..'z' || this in 'A'..'Z'
    private fun isLabel(label: String) = label.length in 1..63 && label.first().isAsciiAlnum() && label.last().isAsciiAlnum() &&
        label.all { it.isAsciiAlnum() || it == '-' }
}
