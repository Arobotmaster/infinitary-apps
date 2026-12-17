package com.getinfinitary.app

import android.app.Application
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import com.getinfinitary.kit.PhoneReach
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneTask
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A crewmate's summary across a quick reconnect, one the phone's words never show. The session decodes on the main
 * looper, and from the cut on the summary's clock moves only a frame at a time, so where its reads fall is the test's to say.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class CrewSummaryReachTest : PhoneScreenFixture() {
    /**
     * Found beside SentRowsJourney's lost press, where the task record lagged the same way (`TaskRecordReachTest`): the
     * summary's reads while contact was cut failed and left it on the board row, with no Now, and after a reconnect the
     * words never left In reach for it read again only at its next second. It reads at once on each return, as the
     * iPhone's summary does on its contact (`PhoneCrewSummary`).
     */
    @Test fun theSummaryReadsTheRecordAgainAtOnceWhenTheComputerComesBack() {
        val cases = StandInComputer.recorded("PhoneTaskFacts.generated.json")["cases"].list
        // One task as the board holds it, and as its record reads.
        val row = PhoneTask.read(cases.single { it["name"].text == "working before its record answers" }["row"]!!)
        val record = cases.single { it["name"].text == "working with its record, plan and checks" }
        val now = record["facts"]["now"]["text"].text!!
        val served = mapOf(PhoneRequest.`detail`.raw to record["row"]!!)
        val first = StandInComputer(served)
        var dialed = first
        val session = PhoneSession(mac, { dialed }, scope, "1.0.0", decoding = Dispatchers.Main)
        compose.setContent { PhoneLook(dark = false) { CrewSummary(session, row, listOf(row), show = {}, open = {}) } }
        session.start()
        until { first.sent.isNotEmpty() }
        first.welcome(seq = 0, catchUp = "reload")
        fun saysNow() = compose.onAllNodes(hasTestTag("crew-summary-now") and hasText(now)).fetchSemanticsNodes().isNotEmpty()
        until { first.answer(); session.reach.value == PhoneReach.InReach && saysNow() }

        compose.mainClock.autoAdvance = false
        val second = StandInComputer(served)
        dialed = second
        first.cancel(1001)
        // Now goes as a read ends, so the summary's own next read is a whole second of its clock away.
        assertTrue("A read while contact is cut leaves the summary on the board row, with no Now", frames(TWO_SECONDS) { !saysNow() })

        val reached = session.reachCount.value
        until { second.sent.isNotEmpty() }
        second.welcome(seq = 0, catchUp = "reload")
        until { second.answer(); session.reachCount.value > reached }
        assertEquals("The words stay In reach through the reconnect", PhoneReach.InReach, session.reach.value)
        val back = frames(QUARTER_SECOND) { second.answer(); saysNow() }
        picture("crew-summary-back-in-reach")
        assertTrue("The summary still stands on the board row a quarter of a second after the computer came back", back)
    }

    private companion object {
        /** Twice the second the summary waits between its reads (`CrewSummary`). */
        const val TWO_SECONDS = 2_000 / FRAME_MS
        const val QUARTER_SECOND = 250 / FRAME_MS
    }
}
