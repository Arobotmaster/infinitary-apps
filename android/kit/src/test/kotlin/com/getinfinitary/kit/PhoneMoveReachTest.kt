package com.getinfinitary.kit

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import mockwebserver3.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.PrivateKey
import java.security.cert.X509Certificate
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.concurrent.thread

/**
 * Outside request #386 (the iPhone's `PhoneMoveReachTests`): a computer's window was left empty after a move its home
 * could reach but that computer could not. The phone checks the computer a move goes to as every other device does, and
 * while its computer is out of reach it takes another address, kept only once that computer's own key answered there.
 * Data: real TLS 1.3 handshakes against listeners holding a key of their own, the way the computer's reach listener does.
 */
class PhoneMoveReachTest {
    private val computer = HeldCertificate.Builder().ecdsa256().commonName("computer").build()
    private val other = HeldCertificate.Builder().ecdsa256().commonName("another").build()
    private val held = HeldCertificate.Builder().ecdsa256().commonName("phone").build()
    private val phone = object : PhoneIdentity {
        override val privateKey: PrivateKey = held.keyPair.private
        override val certificate: X509Certificate = held.certificate
    }
    private val pin = PhonePin.of(computer.certificate)!!
    private val servers = mutableListOf<MockWebServer>()
    private lateinit var silent: ServerSocket
    private val accepted = CopyOnWriteArrayList<Socket>()

    @Before fun open() {
        silent = ServerSocket(0, 50, InetAddress.getLoopbackAddress())
        thread(isDaemon = true) { while (!silent.isClosed) runCatching { accepted += silent.accept() } }
    }

    @After fun close() {
        servers.forEach { runCatching { it.close() } }
        silent.close()
        accepted.forEach { runCatching { it.close() } }
    }

    private fun listener(key: HeldCertificate): Int {
        val server = MockWebServer()
        val tls = HandshakeCertificates.Builder().heldCertificate(key).addTrustedCertificate(held.certificate).build()
        server.useHttps(tls.sslSocketFactory())
        server.requireClientAuth()
        server.start()
        servers += server
        return server.port
    }

    private fun closedPort(): Int = ServerSocket(0, 1, InetAddress.getLoopbackAddress()).use { it.localPort }

    private val dial = PhoneMoveReach.Dial { address, pin ->
        val transport = PinnedTransport(pin, phone, PinnedTransport.Purpose.Connection)
        try { transport.dial(address, 1_000) } finally { transport.close() }
    }

    private fun frame(id: String = "ask-1", device: String = "phone", channel: String = "inf:devices:reach", addresses: List<String>, pin: String) =
        JsonObject(mapOf(
            "id" to JsonPrimitive(id), "deviceId" to JsonPrimitive(device), "channel" to JsonPrimitive(channel),
            "args" to JsonArray(listOf(JsonObject(mapOf("addresses" to JsonArray(addresses.map(::JsonPrimitive)), "pin" to JsonPrimitive(pin))))),
        ))

    /**
     * The phone answers every address the home asked: the computer's own key reached, another computer's key, a port
     * nothing listens on, and one that takes the connection but never answers, each with the computer's own why.
     */
    @Test fun answersEachAddressTheHomeAsked() = runBlocking {
        val addresses = listOf("127.0.0.1:${listener(computer)}", "127.0.0.1:${listener(other)}", "127.0.0.1:${closedPort()}", "127.0.0.1:${silent.localPort}")
        val ask = PhoneMoveReach.ask(frame(addresses = addresses, pin = pin), "phone")!!
        val answer = PhoneMoveReach.answer(ask, dial)
        assertEquals(JsonPrimitive("ask-1"), answer[0])
        val body = answer[1] as JsonObject
        assertEquals(JsonPrimitive(true), body["ok"])
        val rows = ((body["result"] as JsonObject)["addresses"] as JsonArray).map { it as JsonObject }
        assertEquals(
            listOf(
                JsonObject(mapOf("address" to JsonPrimitive(addresses[0]))),
                JsonObject(mapOf("address" to JsonPrimitive(addresses[1]), "why" to JsonPrimitive("other-key"))),
                JsonObject(mapOf("address" to JsonPrimitive(addresses[2]), "why" to JsonPrimitive("refused"))),
                JsonObject(mapOf("address" to JsonPrimitive(addresses[3]), "why" to JsonPrimitive("no-answer"))),
            ),
            rows,
        )
    }

    /** Only the reach check meant for this phone is answered; any other ask, or one the home's schema refuses, is not. */
    @Test fun readsOnlyItsOwnReachCheck() {
        val fine = listOf("192.168.1.30:47623")
        assertNotNull(PhoneMoveReach.ask(frame(addresses = fine, pin = pin), "phone"))
        assertNull(PhoneMoveReach.ask(frame(device = "air", addresses = fine, pin = pin), "phone"))
        assertNull(PhoneMoveReach.ask(frame(channel = "inf:settings:get", addresses = fine, pin = pin), "phone"))
        assertNull(PhoneMoveReach.ask(frame(addresses = emptyList(), pin = pin), "phone"))
        assertNull(PhoneMoveReach.ask(frame(addresses = listOf("192.168.1.30"), pin = pin), "phone"))
        assertNull(PhoneMoveReach.ask(frame(addresses = fine, pin = ""), "phone"))
    }

    /** What a person types: a host alone takes the computer's port, `host:port` and `[v6]:port` stand, a bare v6 is bracketed. */
    @Test fun typedAddressesTakeThePortOrKeepTheirOwn() {
        assertEquals("192.168.1.30:47623", PhoneMoveReach.typed("192.168.1.30"))
        assertEquals("mac.local:5000", PhoneMoveReach.typed("  mac.local:5000 "))
        assertEquals("[fe80::1]:5000", PhoneMoveReach.typed("[fe80::1]:5000"))
        assertEquals("[fd7a:115c::1]:47623", PhoneMoveReach.typed("fd7a:115c::1"))
        assertNull(PhoneMoveReach.typed("not an address"))
        assertNull(PhoneMoveReach.typed("host:99999"))
        assertNull(PhoneMoveReach.typed(""))
    }

    /** Try it keeps an address first only when that computer's own key answered there; every other answer keeps nothing. */
    @Test fun anAddressIsKeptOnlyWhereTheComputersOwnKeyAnswered() = runBlocking {
        val mac = JoinedMac(addresses = listOf("10.0.0.5:47623"), pin = pin, deviceId = "phone", name = "Test Mac")
        val mine = "127.0.0.1:${listener(computer)}"
        val (reached, kept) = PhoneMoveReach.tryAddress(mine, mac, dial)
        assertEquals(PhoneMoveReach.Outcome.Reached(mine), reached)
        assertEquals(listOf(mine, "10.0.0.5:47623"), kept?.addresses)

        val wrong = "127.0.0.1:${listener(other)}"
        assertEquals(PhoneMoveReach.Outcome.OtherKey(wrong) to null, PhoneMoveReach.tryAddress(wrong, mac, dial))
        val gone = "127.0.0.1:${closedPort()}"
        assertEquals(PhoneMoveReach.Outcome.NoAnswer(gone) to null, PhoneMoveReach.tryAddress(gone, mac, dial))
        assertEquals(PhoneMoveReach.Outcome.NotAnAddress to null, PhoneMoveReach.tryAddress("::: nope", mac, dial))
    }
}
