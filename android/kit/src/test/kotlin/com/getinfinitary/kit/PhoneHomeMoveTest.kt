package com.getinfinitary.kit

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonElement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * Following the first mate to another computer (docs/devices.md, "Every device follows"; docs/android.md, "Several
 * computers"), as the iPhone's `PhoneHomeMoveTests` holds it: the phone follows the move to its new computer with no new
 * link or code, keeps the key it joined, and refuses the home the move left behind.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class PhoneHomeMoveTest {
    private val pin = "a".repeat(43)
    private val paired = JoinedMac(listOf("192.168.1.20:47213"), pin, "phone", "MacBook Pro")

    @Before fun words() = EnglishWords.use()

    /** The live frame's payload in `homeMovedSchema`'s shape, as `src/core/connection/connection.ts` sends it. */
    private fun moved(number: Int?, addresses: List<String>?, name: String? = "Mac mini"): JsonElement =
        json(buildMap {
            number?.let { put("homeNumber", it) }
            addresses?.let { put("addresses", it) }
            put("to", "mini")
            name?.let { put("name", it) }
        })

    @Test fun followsTheMoveToTheNewHome() {
        val followed = PhoneHomeMove.followed(paired, moved(2, listOf("192.168.1.30:47213")))!!
        assertEquals(2, followed.homeNumber)
        assertEquals(listOf("192.168.1.30:47213", "192.168.1.20:47213"), followed.addresses)
        assertEquals("Mac mini", followed.name)
        assertEquals(pin, followed.pin)
    }

    /** Number 1 is the home that never moved; once 2 was heard, its welcome is refused and nothing is kept from it. */
    @Test fun refusesTheHomeTheMoveLeftBehind() {
        val followed = PhoneHomeMove.followed(paired, moved(2, listOf("192.168.1.30:47213")))!!
        assertFalse(PhoneHomeMove.accepts(PhoneHomeMove.number(json(mapOf("t" to "welcome"))), followed.homeNumber))
        assertFalse(PhoneHomeMove.accepts(1, 2))
        assertTrue(PhoneHomeMove.accepts(2, 2))
        assertTrue(PhoneHomeMove.accepts(1, null))
        assertNull(PhoneHomeMove.followed(followed, moved(2, listOf("10.0.0.9:47213"))))
    }

    /** A home from before says no number, which reads as 1 (`src/shared/contract-changes/home-move.md`). */
    @Test fun takesAHomeFromBeforeAfterHearingTheFirstNumber() {
        assertTrue(PhoneHomeMove.accepts(PhoneHomeMove.number(json(mapOf("t" to "welcome"))), 1))
        assertNull(PhoneHomeMove.kept(paired, 1))
        assertEquals(3, PhoneHomeMove.kept(paired, 3)?.homeNumber)
    }

    // The rule, checked on every sequence of up to four welcomes and moves (bounded check): a phone follows a move only
    // to a home number higher than any it heard, keeps the key it joined, puts the new home's dialable addresses first
    // (Tailscale's range before the rest) with the old ones after them in their order, at most 25, and never takes a
    // welcome from a number lower than the highest it heard. A welcome that names no number is number 1.

    private sealed interface Event
    private data class Welcome(val number: Int?) : Event
    private data class Move(val number: Int?, val addresses: List<String>?) : Event

    /** Each pool entry's dialable addresses, labelled by hand: a host and port the phone can dial, in the shape `dialAddressSchema` takes. */
    private val pool: List<Pair<List<String>?, List<String>>> = listOf(
        listOf("192.168.1.30:47213") to listOf("192.168.1.30:47213"),
        listOf("192.168.1.31:47623", "100.101.1.2:47623") to listOf("100.101.1.2:47623", "192.168.1.31:47623"),
        // The old home's own address again: it moves to the front, never kept twice.
        listOf("192.168.1.20:47213") to listOf("192.168.1.20:47213"),
        listOf("not an address") to emptyList(),
        emptyList<String>() to emptyList(),
        null to emptyList(),
    )

    private val events: List<Event> =
        listOf(null, 1, 2, 3).map(::Welcome) + listOf(null, 1, 2, 3, 4).flatMap { n -> pool.map { Move(n, it.first) } }

    @Test fun followsOnlyAHigherHomeAndKeepsTheKeyOnEverySequence() {
        var sequences = 0
        fun walk(mac: JoinedMac, highest: Int?, path: List<Event>) {
            sequences += 1
            if (path.size == 4) return
            for (event in events) {
                val trail = path + event
                when (event) {
                    is Welcome -> {
                        val said = event.number ?: 1
                        val takes = said >= (highest ?: 1)
                        val number = PhoneHomeMove.number(json(buildMap { put("t", "welcome"); event.number?.let { put("homeNumber", it) } }))
                        assertEquals("$trail", takes, PhoneHomeMove.accepts(number, mac.homeNumber))
                        if (!takes) { walk(mac, highest, trail); continue }
                        val kept = PhoneHomeMove.kept(mac, number)
                        if (said > (highest ?: 1)) {
                            assertEquals("$trail", mac.copy(homeNumber = said), kept)
                            walk(kept!!, said, trail)
                        } else {
                            assertNull("$trail", kept)
                            walk(mac, highest, trail)
                        }
                    }
                    is Move -> {
                        val dialable = pool.single { it.first == event.addresses }.second
                        val follows = event.number != null && event.number > (highest ?: 1) && dialable.isNotEmpty()
                        val next = PhoneHomeMove.followed(mac, moved(event.number, event.addresses))
                        if (!follows) { assertNull("$trail", next); walk(mac, highest, trail); continue }
                        assertNotNull("$trail", next)
                        next!!
                        assertEquals("$trail", pin, next.pin)
                        assertEquals("$trail", mac.deviceId, next.deviceId)
                        assertEquals("$trail", event.number, next.homeNumber)
                        assertNull("$trail", next.takeOver)
                        assertEquals("$trail", dialable + mac.addresses.filter { it !in dialable }, next.addresses)
                        assertTrue("$trail", next.addresses.size <= 25)
                        walk(next, event.number, trail)
                    }
                }
            }
        }
        // The paired record starts out made by a takeover, which no move keeps.
        walk(paired.copy(takeOver = "7e6d5c4b-3a2f-4e1d-9c8b-7a6f5e4d3c2b"), null, emptyList())
        // 1 + 34 + 34² + 34³ + 34⁴ sequences, each walked from the paired record.
        assertEquals(1 + 34 + 34 * 34 + 34 * 34 * 34 + 34 * 34 * 34 * 34, sequences)
    }

    @Test fun keepsAtMostTwentyFiveAddressesWithTheNewOnesFirst() {
        val crowded = paired.copy(addresses = (1..30).map { "192.168.2.$it:47213" })
        val next = PhoneHomeMove.followed(crowded, moved(2, listOf("192.168.1.30:47213")))!!
        assertEquals(listOf("192.168.1.30:47213") + (1..24).map { "192.168.2.$it:47213" }, next.addresses)
    }

    // The session: the move's frame ends the connection and the next dial goes to the new home first, pinned to the same
    // key; a welcome from the home the move left behind is refused.

    private class Dials(val test: TestScope, mac: JoinedMac) {
        val dialed = mutableListOf<String>()
        val homes = mutableMapOf<String, ArrayDeque<StandInComputer>>()
        val session = PhoneSession(
            mac = mac,
            dialer = { address -> dialed += address; homes[address]?.removeFirstOrNull() ?: throw PhoneSocketEnded(null) },
            scope = test.backgroundScope,
            appVersion = "1.0.0",
            now = { test.testScheduler.currentTime },
            wall = { test.testScheduler.currentTime },
            random = { 1.0 },
            decoding = StandardTestDispatcher(test.testScheduler),
        )

        fun home(address: String) = StandInComputer().also { homes.getOrPut(address) { ArrayDeque() } += it }
    }

    @Test fun theSessionFollowsTheMoveAndDialsTheNewHome() = runTest {
        val d = Dials(this, paired)
        val old = d.home("192.168.1.20:47213")
        val new = d.home("192.168.1.30:47213")
        d.session.start()
        runCurrent()
        old.welcome(0, "reload", name = "MacBook Pro"); runCurrent()
        old.answer(); runCurrent()
        assertEquals(PhoneReach.InReach, d.session.reach.value)

        d.dialed.clear()
        old.frame("t" to "live", "channel" to PhoneHomeMove.MOVED_CHANNEL,
            "payload" to mapOf("homeNumber" to 2, "addresses" to listOf("192.168.1.30:47213"), "to" to "mini", "name" to "Mac mini"))
        runCurrent()
        assertNotNull("The old home's connection ends", old.cancelled)
        assertEquals(listOf("192.168.1.30:47213", "192.168.1.20:47213"), d.session.mac.value.addresses)
        assertEquals(pin, d.session.mac.value.pin)
        assertEquals(2, d.session.mac.value.homeNumber)
        assertEquals("192.168.1.30:47213", d.dialed.first())
        assertEquals("hello", new.sent.first()["t"].text)

        new.frame("t" to "welcome", "epoch" to "e2", "seq" to 0, "catchUp" to "reload", "access" to "full", "name" to "Mac mini",
            "homeNumber" to 2, "protocolVersion" to PhoneContract.version, "changes" to listOf(PhoneContract.catchUpShown))
        runCurrent()
        new.answer(); runCurrent()
        assertEquals(PhoneReach.InReach, d.session.reach.value)
        assertEquals("Mac mini", d.session.mac.value.name)
    }

    @Test fun theSessionRefusesTheHomeTheMoveLeftBehind() = runTest {
        val d = Dials(this, paired.copy(homeNumber = 2))
        val old = d.home("192.168.1.20:47213")
        d.session.start()
        runCurrent()
        // The old home starts again with no number: a home from before the move, number 1.
        old.welcome(0, "reload", name = "MacBook Pro"); runCurrent()
        assertNotNull("The phone ends the left-behind home's connection", old.cancelled)
        assertTrue("Nothing of the old home's reads was asked", old.invokes.isEmpty())
        assertTrue(d.session.reach.value != PhoneReach.InReach)
        assertEquals(2, d.session.mac.value.homeNumber)
    }
}
