package com.getinfinitary.app

import android.app.Application
import android.view.KeyEvent
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.requestFocus
import com.getinfinitary.kit.PhoneCardRequest
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * docs/keyboard.md, "A new control is reached with Tab", and docs/android.md, "Keyboard": Tab from a text field of several
 * lines goes on to the next control instead of typing a tab (INF-13771). Compose's own field kept Tab, so a hardware
 * keyboard never got past a card's reply, on its face or its back, to the choices and the pager after it, nor past the
 * message box or the Steer box to their send. Home and the record read a stand-in computer through the real session.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class FieldTabTest : PhoneScreenFixture() {
    private val window get() = (compose as AndroidComposeTestRule<*, *>).activity.window.decorView

    private fun tab() = press(window, KeyEvent.KEYCODE_TAB)

    private fun shiftTab() = press(window, KeyEvent.KEYCODE_TAB, KeyEvent.META_SHIFT_ON or KeyEvent.META_SHIFT_LEFT_ON)

    private fun focusedNode(): SemanticsNode? =
        compose.onAllNodes(isRoot().not(), useUnmergedTree = true).fetchSemanticsNodes()
            .singleOrNull { it.config.getOrNull(SemanticsProperties.Focused) == true }

    /** The focused control's tag and the card side holding it, such as `card-action-hold in card-c-chart`. */
    private fun focused(): String {
        val node = focusedNode() ?: return "nothing"
        val tag = node.config.getOrNull(SemanticsProperties.TestTag) ?: "an untagged control"
        val side = generateSequence(node.parent) { it.parent }.mapNotNull { it.config.getOrNull(SemanticsProperties.TestTag) }
            .firstOrNull { it.startsWith("card-") && it != "card-scroll" }
        return if (side == null) tag else "$tag in $side"
    }

    private fun inPager(): Boolean =
        generateSequence(focusedNode()) { it.parent }.any { it.config.getOrNull(SemanticsProperties.TestTag) == "card-pager" }

    private fun words(matcher: SemanticsMatcher): String =
        compose.onNode(matcher).fetchSemanticsNode().config.getOrNull(SemanticsProperties.EditableText)?.text.orEmpty()

    private fun shows(tag: String) = compose.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private val ofChart = hasAnyAncestor(hasTestTag("card-c-chart"))

    private val chartReply = hasTestTag("card-reply") and ofChart

    /** The fixture's chart card with one line in its thread, so its face shows the thread cue and it has a back. */
    private fun chartWithThread() {
        val thread = StandInComputer.json(mapOf("cardId" to "c-chart", "messages" to listOf(
            mapOf("who" to "firstmate", "text" to "Should the chart mark the new buoy at the bar?", "at" to 1_793_000_100_000),
        )))
        val computer = StandInComputer(mapOf(PhoneCardRequest.`thread`.raw to thread))
        inReach(computer)
        until { computer.answer(); shows("thread-cue") }
        leaveTouchMode(window)
        compose.onNode(chartReply).performScrollTo().requestFocus().assertIsFocused()
    }

    @Test fun tabLeavesTheFacesReplyForTheControlsAfterItAndShiftTabForTheThreadCue() {
        chartWithThread()
        shiftTab()
        assertEquals("thread-cue in card-c-chart", focused())
        tab()
        assertEquals("card-reply in card-c-chart", focused())
        tab()
        assertEquals("reply-photos in card-c-chart", focused())
        tab()
        assertEquals("card-action-hold in card-c-chart", focused())
        picture("field-tab-face-choice")
        tab()
        assertEquals("card-action-publish in card-c-chart", focused())
        // The next card's controls come next, turning the row to it, and then the pager's arrows.
        repeat(10) { if (!inPager()) tab() }
        assertTrue("Tab reached the pager, focus is on ${focused()}", inPager())
        assertEquals("", words(chartReply))
    }

    @Test fun tabLeavesTheBacksReplyForItsChoices() {
        chartWithThread()
        // Ctrl+backslash turns the card over, and the focus in the face's reply goes on to the back's.
        press(window, KeyEvent.KEYCODE_BACKSLASH, KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON)
        // The turn has finished once the face, and its title with it, has left the keys.
        until { shows("card-back") && compose.onAllNodes(hasTestTag("card-title") and ofChart).fetchSemanticsNodes().isEmpty() }
        assertEquals("card-reply in card-back", focused())
        tab()
        assertEquals("reply-photos in card-back", focused())
        tab()
        assertEquals("card-action-hold in card-back", focused())
        tab()
        assertEquals("card-action-publish in card-back", focused())
        assertEquals("", words(hasTestTag("card-reply") and hasAnyAncestor(hasTestTag("card-back"))))
    }

    @Test fun tabLeavesTheMessageBoxForSend() {
        inReach(StandInComputer())
        val typed = "Check the tide table"
        compose.onNodeWithTag("message-input").performTextInput(typed)
        leaveTouchMode(window)
        compose.onNodeWithTag("message-input").requestFocus().assertIsFocused()
        tab()
        assertEquals("send-button", focused())
        assertEquals(typed, words(hasTestTag("message-input")))
    }

    @Test fun tabLeavesTheSteerBoxForSteer() {
        val board = StandInComputer.recorded("PhoneTaskList.generated.json")["readings"].list
            .single { it["name"].text == "several projects" }["board"]!!
        val task = board["tasks"].list.first { it["activity"].text == "running" && it["waitingCardId"].text == null }
        inReach(StandInComputer(mapOf(PhoneRequest.`board`.raw to board, PhoneRequest.`detail`.raw to task)))
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onNodeWithTag("task-${task["id"].text}").performClick()
        compose.onNodeWithTag("record-tab-crewmate").performClick()
        val typed = "Count the ones by the breakwater first."
        compose.onNodeWithTag("steer-box").performTextInput(typed)
        leaveTouchMode(window)
        compose.onNodeWithTag("steer-box").requestFocus().assertIsFocused()
        tab()
        assertEquals("steer-task", focused())
        assertEquals(typed, words(hasTestTag("steer-box")))
    }
}
