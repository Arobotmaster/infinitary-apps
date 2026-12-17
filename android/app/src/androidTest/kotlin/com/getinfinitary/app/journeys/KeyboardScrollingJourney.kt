package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `keyboard-scrolling` part (scripts/android-test-plan.ts), what the iPhone's `testKeyboardOverScrollingCard` checks
 * for INF-2568, the same report as `keyboard-pinned`, and the captain's added ask: "scrolling a card should dismiss the
 * keyboard if keyboard is up".
 *
 * Data: the merge card, whose facts and required actions make the whole card scroll with its reply inside, with the
 * first mate's reading note beside it. Completion: a reply growing to three lines stays above the card's lower edge,
 * upright and on its side; a flick of the card with the keyboard up, from the reply or the message box, closes the
 * keyboard. Android draws no separate fact strip in the card's foot, so none is waited for.
 */
@RunWith(AndroidJUnit4::class)
class KeyboardScrollingJourney : KeyboardJourney() {
    @Test fun closesTheKeyboardWhenTheCardScrolls() {
        launchFresh()
        join()
        home("empty-cards")
        val merge = home("merge-card").getString("title")
        cardTitle(merge)
        withANeighbour(merge)
        waitForShownBodyRevealed()
        try {
            revealForProbe("card-reply")
            focus("card-reply"); viewportProbe("reply, merge card", "card-reply")
            typeInto("card-reply", "one\ntwo\nthree")
            viewportProbe("reply, merge card, three lines", "card-reply")
            keyboardAfterScroll("reply focused, flick the card up")
            focus("message-input")
            keyboardAfterScroll("message box focused, flick the card up")
            turn(onItsSide = true)
            keepsCard(merge)
            revealForProbe("card-reply")
            press("card-reply"); viewportProbe("reply, merge card, three lines, on its side", "card-reply")
            dismissKeyboard()
            turn(onItsSide = false)
        } finally {
            upright()
        }
        finishKeyboardChecks()
    }

    /**
     * The captain's added ask: "scrolling a card should dismiss the keyboard if keyboard is up". One short flick up from
     * the card's lower part, as a person scrolls to read on, ending above the keyboard; records the flick that leaves the
     * keyboard up, then puts it down with Back so the next situation starts as the iPhone's does.
     *
     * A flick with no keyboard up closes nothing, yet would read as closing it, so the flick waits for a keyboard that is up
     * and holds still, and the situation fails when that wait ends with none up.
     */
    private fun keyboardAfterScroll(situation: String) {
        // The layout moves up for the keyboard after the first reading, so the flick starts from a reading taken once it is steady.
        val look = steadyWithKeyboard { it.scroller }.first
        val scroller = look?.scroller
        if (look?.keyTop == null || scroller == null) {
            val lost = listOfNotNull(
                "the keyboard is down".takeIf { look?.keyTop == null },
                "the card's scroller is gone".takeIf { scroller == null },
            )
            fail("$situation: before the flick, ${lost.joinToString("; ")}\n${dump()}")
            return
        }
        val x = scroller.centerX()
        drag(x, scroller.top + scroller.height() * 7 / 10, x, scroller.top + scroller.height() * 2 / 10, millis = 80)
        val closed = waitForLookOrNull(5_000) { it.keyTop == null } != null
        val line = "KEYBOARD SCROLL $situation: keyboard " + if (closed) "closed" else "stayed up"
        note(line)
        picture("keyboard scroll $situation")
        if (!closed) {
            failed(line)
            dismissKeyboard()
        }
    }
}
