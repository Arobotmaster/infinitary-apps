package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.LocalDateTime
import java.time.ZoneId

/**
 * The iPhone's `PhoneShortcutTests` on Android (part android-shortcuts of INF-10381's approved plan; docs/android.md,
 * "App shortcuts"): what Check what's waiting says, read from the widget's record of the board the desktop records for the
 * project filter (`PhoneProjectFocus.generated.json`), what Message your first mate says for each way a send ends, and
 * where Open a waiting card leads. The record's own counts and rows are `PhoneGlanceTest`'s.
 */
class PhoneShortcutTest {
    @Before fun words() = EnglishWords.use()

    private val home by lazy { iosFixture("PhoneProjectFocus.generated.json") }

    private fun record(at: Double) = PhoneGlance.of(
        PhoneGlance.Computer("9f2c41d0", "Studio"), PhoneBoard.read(home["board"]!!), PhoneCard.list(home["cards"]!!), at, null,
    )

    // The plan: "says the counts and titles". The counts are the Filter's totals the fixture records; seven cards are open,
    // so the four titles the record keeps are named and the three cards beyond them are counted. The list's joining words
    // are the locale's, which `PhoneFormats.list` owns.
    @Test fun aLiveCheckSaysTheCountsAndTheTitles() {
        val now = 1_793_984_400_000.0
        val waiting = home["pills"]["waiting"].whole
        val working = home["pills"]["working"].whole
        val cards = PhoneFormats.list(listOf("Answer the harbour master", "Relight the lamp", "First mate's note", "Ring the bell", "3 more cards"))
        assertEquals(
            "$waiting tasks wait on you on Studio. Waiting: $cards. $working tasks are working.",
            PhoneShortcut.said(record(now), live = true, now = now),
        )
    }

    // The plan: "otherwise answering from the record with its time". The record was written at 9:00 the same day, so the
    // time alone is said, as this machine's locale writes a short time.
    @Test fun aCheckFromTheRecordSaysWhenItsFactsWereTrue() {
        val written = LocalDateTime.of(2026, 11, 29, 9, 0).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli().toDouble()
        val now = written + 40 * 60_000
        val said = PhoneShortcut.said(record(written), live = false, now = now)
        val nine = PhoneFormats.time(written)
        assertTrue(said, said.startsWith("Studio is out of reach. As of $nine: 4 tasks wait on you on Studio."))
    }

    // A phone that shows no computer says what the widget says.
    @Test fun aCheckWithNoComputerSaysToJoin() {
        assertEquals("Open Infinitary to join your computer", PhoneShortcut.said(null, live = false))
        assertEquals("Open Infinitary to join your computer", PhoneShortcut.said(PhoneGlance.none(0.0, null), live = true))
    }

    // The plan: "confirms only after the computer accepts, gives up at 15 seconds saying nothing was sent".
    @Test fun eachEndOfASendSaysWhatHappened() {
        assertEquals("Sent to Studio.", PhoneShortcut.said(PhoneShortcut.Sent.Accepted, "Studio"))
        assertEquals("Studio is out of reach. Nothing was sent.", PhoneShortcut.said(PhoneShortcut.Sent.OutOfReach, "Studio"))
        assertEquals(
            "Studio did not answer in time, so the message may not have arrived. Check it before sending again.",
            PhoneShortcut.said(PhoneShortcut.Sent.Unconfirmed, "Studio"),
        )
    }

    // The brief: Open a waiting card opens "the first card in the record ... through the widget's card link; with none
    // waiting it opens Home and says so", and with no computer joined says to join one.
    @Test fun openingLeadsToTheFirstCardHomeOrTheJoinLine() {
        val opened = PhoneShortcut.opening(record(1.0))
        assertEquals(PhoneShortcut.Opening.Card(PhoneGlanceLink.Card("card-1", "9f2c41d0"), "Answer the harbour master"), opened)
        assertEquals("infinitary://open/card/card-1?computer=9f2c41d0", (opened as PhoneShortcut.Opening.Card).link.url)
        val empty = PhoneGlance.make(PhoneGlance.Computer("9f2c41d0", "Studio"), 1.0, 0, 2, 0, emptyList(), emptyList(), null)
        assertEquals(PhoneShortcut.Opening.NoneWaiting, PhoneShortcut.opening(empty))
        assertEquals(PhoneShortcut.Opening.Join, PhoneShortcut.opening(null))
        assertEquals(PhoneShortcut.Opening.Join, PhoneShortcut.opening(PhoneGlance.none(1.0, null)))
    }

    // The brief: "one of the waiting cards as a dynamic shortcut". Each of the record's cards is offered in Home's order
    // under an id naming its computer, and a record naming no computer, as after Leave, offers none.
    @Test fun theRecordsCardsAreOfferedAsCardShortcuts() {
        val offered = PhoneShortcut.cardShortcuts(record(1.0))
        assertEquals(listOf("Answer the harbour master", "Relight the lamp", "First mate's note", "Ring the bell"), offered.map { it.title })
        assertEquals("card:9f2c41d0:card-1", offered.first().id)
        assertEquals(PhoneGlanceLink.Card("card-5", "9f2c41d0"), offered[1].link)
        assertTrue(offered.all { PhoneShortcut.isCardShortcut(it.id) })
        assertEquals(emptyList<PhoneShortcut.CardShortcut>(), PhoneShortcut.cardShortcuts(PhoneGlance.none(1.0, null)))
    }
}
