package com.getinfinitary.app

import android.app.Application
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneReach
import com.getinfinitary.kit.PhoneRequest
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
 * A task's record across a quick reconnect, one the phone's words never show. The session decodes on the main looper,
 * and from the cut on the record's clock moves only a frame at a time, so where its reads fall is the test's to say.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class TaskRecordReachTest : PhoneScreenFixture() {
    /**
     * SentRowsJourney's lost press on a sent picture (android.yml run 49854728550, job 7 on the compact emulator): the
     * record's reads while contact was cut failed and left it saying the computer is out of reach, and after a reconnect
     * the words never left In reach for it read again only at its next second, so that line left from above the
     * transcript just as a press landed on a picture lit meanwhile. The record reads at once on each return, as the
     * iPhone's record does on its contact (`PhoneTaskRecord`).
     */
    @Test fun theRecordReadsAgainAtOnceWhenTheComputerComesBack() {
        val board = StandInComputer.recorded("PhoneTaskList.generated.json")["readings"].list
            .single { it["name"].text == "several projects" }["board"]!!
        val task = board["tasks"].list.first { it["waitingCardId"].text == null && it["parentId"].text == null }
        val served = mapOf(PhoneRequest.`board`.raw to board, PhoneRequest.`detail`.raw to task)
        val first = StandInComputer(served)
        var dialed = first
        val session = inReach(first, decoding = Dispatchers.Main, dial = { dialed })
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onNodeWithTag("task-${task["id"].text}").performClick()
        until { first.answer(); compose.onAllNodesWithTag("task-record-title").fetchSemanticsNodes().isNotEmpty() }

        compose.mainClock.autoAdvance = false
        val second = StandInComputer(served)
        dialed = second
        first.cancel(1001)
        val outOfReach = hasText(PhoneMessages.`phoneJoinUnavailable`()) and hasAnyAncestor(hasTestTag("task-record"))
        fun saysOutOfReach() = compose.onAllNodes(outOfReach).fetchSemanticsNodes().isNotEmpty()
        // The line shows as a read ends, so the record's own next read is a whole second of its clock away.
        assertTrue("A read while contact is cut says the computer is out of reach", frames(TWO_SECONDS) { saysOutOfReach() })

        val reached = session.reachCount.value
        until { second.sent.isNotEmpty() }
        second.welcome(seq = 0, catchUp = "reload")
        until { second.answer(); session.reachCount.value > reached }
        assertEquals("The words stay In reach through the reconnect", PhoneReach.InReach, session.reach.value)
        val gone = frames(QUARTER_SECOND) { second.answer(); !saysOutOfReach() }
        picture("task-record-back-in-reach")
        assertTrue("The record still says the computer is out of reach a quarter of a second after it came back", gone)
    }

    private companion object {
        /** Twice the second the record waits between its reads (`TaskRecord`). */
        const val TWO_SECONDS = 2_000 / FRAME_MS
        const val QUARTER_SECOND = 250 / FRAME_MS
    }
}
