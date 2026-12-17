package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The widget record's slot and link rules (docs/android.md, "The home screen widget"; docs/phone-push.md, "What the
 * widget is told"), each checked over every case up to a small bound on the real kit code. The expected answer of each
 * case is worked out from the rule's own words, never from the code under test.
 */
class PhoneGlanceRulesTest {
    private val pins = listOf("pin-a", "pin-b")
    private val times = listOf(1.0, 2.0, 3.0)

    /** A record of `pin` at `at`, its waiting count telling apart records the rule could mix up. */
    private fun record(pin: String?, at: Double, waiting: Int) =
        PhoneGlance.make(pin?.let { PhoneGlance.Computer(it, "Computer $it") }, at, waiting, 0, 0, emptyList(), emptyList(), null)

    /** Every record of each pin and of no computer, at each time: 9 records. */
    private fun records(waiting: Int) = (pins + listOf<String?>(null)).flatMap { pin -> times.map { record(pin, it, waiting) } }

    // Rule: the widget draws the pushed record only when it names the same computer as the app's record and its facts are
    // newer; otherwise it draws the app's record, and nothing when the app wrote none.
    @Test fun theWidgetDrawsAPushOnlyForTheSameComputerWhenNewer() {
        var cases = 0
        for (app in records(waiting = 1) + listOf(null)) for (push in records(waiting = 2) + listOf(null)) {
            val expected = when {
                app == null -> null
                push != null && app.computer != null && push.computer?.pin == app.computer!!.pin && push.at > app.at -> push
                else -> app
            }
            assertEquals("app $app, push $push", expected, PhoneGlance.shown(app, push))
            cases += 1
        }
        assertEquals(100, cases)
    }

    // Rule: a push's facts are kept only when they name the computer the app's record shows and are newer than what the
    // push slot already holds of that computer.
    @Test fun aPushIsKeptOnlyForTheComputerShownWhenNewer() {
        var cases = 0
        for (glance in records(waiting = 3)) for (shown in records(waiting = 1) + listOf(null)) for (kept in records(waiting = 2) + listOf(null)) {
            val pin = glance.computer?.pin
            val expected = pin != null && shown?.computer?.pin == pin && !(kept?.computer?.pin == pin && kept!!.at >= glance.at)
            var saved: PhoneGlance? = null
            val answer = PhoneGlanceSlots.keepPushed(glance, { shown }, { kept }) { saved = it }
            assertEquals("push $glance, shown $shown, kept $kept", expected, answer)
            assertEquals("push $glance, shown $shown, kept $kept", if (expected) glance else null, saved)
            cases += 1
        }
        assertEquals(900, cases)
    }

    // Rule: every card and task link reads back as the ids it was made from, whatever characters the ids hold.
    @Test fun everyLinkReadsBackAsItsIds() {
        val ids = listOf("card-5", "a card", "a/b", "x?computer=evil", "50%", "1+1", "été", "#top", "&", "=")
        var cases = 0
        for (id in ids) for (computer in ids) {
            for (link in listOf(PhoneGlanceLink.Card(id, computer), PhoneGlanceLink.Task(id, computer))) {
                assertEquals(link.url, link, PhoneGlanceLink.parse(link.url))
                cases += 1
            }
        }
        assertEquals(200, cases)
    }
}
