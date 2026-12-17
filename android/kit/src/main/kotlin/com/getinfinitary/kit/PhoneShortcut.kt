package com.getinfinitary.kit

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withTimeoutOrNull

/**
 * What the three app shortcuts send and say (docs/android.md, "App shortcuts"; the iPhone's `PhoneShortcut`), apart from
 * Android so the kit's tests reach it. Message your first mate sends over the phone's own pinned connection; Check
 * what's waiting and Open a waiting card read the home screen widget's record (`PhoneGlance`).
 */
object PhoneShortcut {
    /** How long Message your first mate tries before it says nothing was sent, the iPhone's `sendLimit`. */
    const val SEND_LIMIT_MS = 15_000L

    /** How long Check what's waiting tries the computer before it answers from the record, the iPhone's `checkLimit`. */
    const val CHECK_LIMIT_MS = 8_000L

    /**
     * How often a wait looks again. The facts a wait reads are not all observable (`PhoneSession.readsCurrent`), and a
     * shortcut lives seconds, so it looks rather than observes.
     */
    const val LOOK_MS = 100L

    sealed interface Sent {
        /** The computer accepted the message. */
        data object Accepted : Sent

        /** The computer was not reached within the limit, or the send failed before it left: nothing left the phone. */
        data object OutOfReach : Sent

        /** The message left the phone and no answer came back within the limit: it may or may not have arrived. */
        data object Unconfirmed : Sent

        /** The computer, or the phone's own rule, refused it, with the words saying why. */
        data class Refused(val reason: String) : Sent

        data object NoWords : Sent
        data object TooLong : Sent
    }

    /** What a send reaches: the computer shown's session, or a test's stand-in. */
    interface Sender {
        /** Whether the computer takes a message now (`PhoneSession.canMessage`). */
        val canMessage: Boolean

        /**
         * Sends `words` once, as the message box sends words alone, in a scope that outlives the shortcut's wait, so the
         * session still settles what it shows when the wait ends first. The result completes once the computer answered.
         */
        fun send(words: String): Deferred<Unit>
    }

    /**
     * Sends `words` to the first mate once and answers only once the computer accepted or refused, or `limitMs` passed.
     * It never queues, keeps or sends the words again: `sender.send` is called at most once.
     */
    suspend fun send(words: String, sender: Sender, limitMs: Long = SEND_LIMIT_MS): Sent {
        if (words.isBlank()) return Sent.NoWords
        // The message box's own limit, counted as the computer counts it, in UTF-16 units.
        if (words.length > PhoneLimits.text) return Sent.TooLong
        var sending: Deferred<Unit>? = null
        val answer = withTimeoutOrNull(limitMs) {
            while (!sender.canMessage) delay(LOOK_MS)
            val started = sender.send(words).also { sending = it }
            try {
                started.await()
                Sent.Accepted
            } catch (refused: PhoneError.Refused) {
                Sent.Refused(refused.reason)
            } catch (_: PhoneError.Unavailable) {
                // The session refuses before sending when contact went between the wait and the send.
                Sent.OutOfReach
            } catch (cancelled: CancellationException) {
                // The limit cancels this wait, never the send; a send cancelled on its own leaves its outcome unknown.
                if (!currentCoroutineContext().isActive) throw cancelled
                Sent.Unconfirmed
            } catch (_: Exception) {
                Sent.Unconfirmed
            }
        }
        return answer ?: if (sending == null) Sent.OutOfReach else Sent.Unconfirmed
    }

    /** What a send says, naming the computer. */
    fun said(sent: Sent, computer: String): String = when (sent) {
        Sent.Accepted -> PhoneMessages.`phoneShortcutSent`(computer)
        Sent.OutOfReach -> PhoneMessages.`phoneShortcutOutOfReach`(computer)
        Sent.Unconfirmed -> PhoneMessages.`phoneShortcutUnconfirmed`(computer)
        is Sent.Refused -> sent.reason
        Sent.NoWords -> PhoneMessages.`phoneShortcutNoWords`()
        Sent.TooLong -> PhoneMessages.`phoneComposerTooLong`()
    }

    /**
     * What Check what's waiting says of the record: how many tasks wait and work, the waiting cards' titles, and, when the
     * computer was not reached, that these facts are from the record's time. A record that names no computer says to open
     * Infinitary, as the widget does.
     */
    fun said(glance: PhoneGlance?, live: Boolean, now: Double = System.currentTimeMillis().toDouble()): String {
        val computer = glance?.computer ?: return PhoneMessages.`phoneWidgetJoin`()
        val lines = mutableListOf<String>()
        if (!live) lines += PhoneMessages.`phoneShortcutFrom`(computer.name, PhoneFormats.since(glance.at, now))
        // As the widget lists them: while any task waits or any card is open.
        if (glance.waiting > 0 || glance.cards.isNotEmpty()) {
            lines += PhoneMessages.`phoneShortcutWaiting`(computer.name, glance.waiting)
            val titles = glance.cards.map { it.title }.toMutableList()
            val more = glance.open - glance.cards.size
            if (more > 0) titles += PhoneMessages.`phoneShortcutMoreCards`(more)
            if (titles.isNotEmpty()) lines += PhoneMessages.`phoneShortcutCards`(PhoneFormats.list(titles))
        } else {
            lines += PhoneMessages.`phoneShortcutNothingWaiting`(computer.name)
        }
        lines += PhoneMessages.`phoneShortcutWorking`(glance.working)
        return lines.joinToString(" ")
    }

    /** Where Open a waiting card leads from the record. */
    sealed interface Opening {
        /** No computer shows: it says to open Infinitary and join one, and opens nothing. */
        data object Join : Opening

        /** No card waits: it opens Home and says so. */
        data object NoneWaiting : Opening

        /** The record's first waiting card, through the widget's card link. */
        data class Card(val link: PhoneGlanceLink.Card, val title: String) : Opening
    }

    fun opening(glance: PhoneGlance?): Opening {
        val computer = glance?.computer ?: return Opening.Join
        val card = glance.cards.firstOrNull() ?: return Opening.NoneWaiting
        return Opening.Card(PhoneGlanceLink.Card(card.id, computer.pin), card.title)
    }

    /** A waiting card offered as a dynamic shortcut: its title, and the widget's link to it. */
    data class CardShortcut(val id: String, val title: String, val link: PhoneGlanceLink.Card)

    /**
     * The record's waiting cards as dynamic shortcuts, in Home's order. Each id names the computer and the card, so a card
     * of one computer never stands for another's of the same id. A record that names no computer offers none.
     */
    fun cardShortcuts(glance: PhoneGlance?): List<CardShortcut> {
        val computer = glance?.computer ?: return emptyList()
        return glance.cards.map { card ->
            CardShortcut("$CARD_PREFIX${computer.pin}:${card.id}", card.title, PhoneGlanceLink.Card(card.id, computer.pin))
        }
    }

    /** Whether a shortcut id is a waiting card's, as `cardShortcuts` names them, never one of the three fixed ones. */
    fun isCardShortcut(id: String): Boolean = id.startsWith(CARD_PREFIX)

    // i18n-exempt: a shortcut id, never shown
    private const val CARD_PREFIX = "card:"
}
