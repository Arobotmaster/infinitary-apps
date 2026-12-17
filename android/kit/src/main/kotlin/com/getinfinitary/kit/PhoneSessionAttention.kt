package com.getinfinitary.kit

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive

/**
 * Which cards [PhoneSession]'s person has been told of and has read: the new-card notice and the sightings owed to the
 * computer. The session builds one and is its only caller. Used on the session's one thread.
 */
internal class PhoneSessionAttention(
    private val scope: CoroutineScope,
    private val sessionContact: () -> PhoneReach,
    private val sessionCanChange: () -> Boolean,
    private val intents: () -> List<PhoneIntent>,
    private val change: suspend (PhoneIntent.Kind, PhoneCardRequest, List<JsonElement>) -> Unit,
    private val syncedCards: () -> List<PhoneCard>,
) {
    private val contact: PhoneReach get() = sessionContact()
    private val canChange: Boolean get() = sessionCanChange()

    private val _notice = MutableStateFlow<PhoneNotice?>(null)
    val notice: StateFlow<PhoneNotice?> = _notice.asStateFlow()
    /** Each card the phone has heard of, by id, and whether it waited on its author then. */
    private var notified: Map<String, Boolean> = emptyMap()
    /** Cards that waited on the author's answer, so one that comes back is that answer, not a new card. */
    private var awaited: Set<String> = emptySet()
    /** The first cards read since the phone joined or the computer reloaded were learned, not announced. */
    private var primed = false
    /**
     * Sightings the computer did not take, sent again the next time it comes back in reach (INF-7399), as the iPhone's
     * `owedSightings`: without them a card the person read stayed new on the phone.
     */
    private val owedSightings = mutableSetOf<PhoneIntent.Kind.Seen>()

    fun withdrawNotice() { _notice.value = null }

    fun clear() {
        owedSightings.clear()
        _notice.value = null; unprime()
    }

    /** The person opened or dismissed the new card's notice; a newer card's notice that replaced it stays. */
    fun dismissNotice(notice: PhoneNotice) {
        if (_notice.value == notice) _notice.value = null
    }

    /**
     * Raises the notice for the newest card that arrived since the last snapshot, as the iPhone's `observeCards` does.
     * The first snapshot after joining or a reload only learns the cards; a card put aside is not news; a card that comes
     * back after waiting on its author is that author's answer, which the notice names as a reply. The computer's
     * Notifications switch covers only computers, so this notice does not read it.
     */
    fun observeCards(snapshot: List<PhoneCard>) {
        val live = snapshot.filter { it.awaiting == null || it.sentBackAt != null }
        val news = live.filter { !it.minimized && primed && (notified[it.id] == null || (notified[it.id] == true && it.awaiting == null)) }
        val newest = news.lastOrNull()
        // A card back from waiting on its author after the captain's reply, kept on the stage or awaited off it, is a reply.
        val reply = newest != null && (notified[newest.id] == true || newest.id in awaited)
        notified = live.associate { it.id to (it.awaiting != null) }
        awaited = snapshot.filter { it.awaiting == "answer" || (it.awaiting != null && it.id in awaited) }.mapTo(HashSet()) { it.id }
        primed = true
        if (newest == null || contact != PhoneReach.InReach || newest.currentUpdateSeen) return
        _notice.value = PhoneNotice(newest.id, newest.title, reply)
    }

    fun unprime() { primed = false; notified = emptyMap(); awaited = emptySet() }

    /**
     * The person read this card's current update: its body drew while it was shown at rest. N new and the row's marks
     * skip it at once, before the home's own mark returns.
     */
    fun markSeen(card: PhoneCard) {
        if (_notice.value?.cardId == card.id) _notice.value = null
        val update = card.currentUpdateId ?: return
        val lifecycle = card.lifecycleId ?: return
        if (card.currentUpdateSeen || !canChange) return
        sendSighting(PhoneIntent.Kind.Seen(card.id, lifecycle, update))
    }

    /** Sends a sighting shown at once; one the computer did not take leaves the card new and is owed until it is back in reach. */
    private fun sendSighting(kind: PhoneIntent.Kind.Seen) {
        if (intents().any { it.kind == kind }) return
        scope.launch {
            // Checked again where the intent is added, with no suspension between, so a sighting goes once at a time.
            if (intents().any { it.kind == kind }) return@launch
            try {
                change(kind, PhoneCardRequest.`seenUpdate`, listOf(JsonPrimitive(kind.card), JsonPrimitive(kind.lifecycle), JsonPrimitive(kind.update)))
                owedSightings -= kind
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Throwable) {
                owedSightings += kind
            }
        }
    }

    /** A sighting owed for an update the card no longer shows, or one the computer has marked since, is let go. */
    fun sendOwedSightings() {
        val owed = owedSightings.toList()
        owedSightings.clear()
        for (kind in owed) {
            val card = syncedCards().firstOrNull { it.id == kind.card } ?: continue
            if (card.lifecycleId != kind.lifecycle || card.currentUpdateId != kind.update || card.currentUpdateSeen) continue
            sendSighting(kind)
        }
    }
}

/** A card's arrival, which the in-app notice names by the card's title: a new card, or with `reply` one back from its author. */
data class PhoneNotice(val cardId: String, val title: String, val reply: Boolean)
