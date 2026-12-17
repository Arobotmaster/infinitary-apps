package com.getinfinitary.app

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.insert
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.test.junit4.createComposeRule
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * INF-13773's review of INF-10381's part 3: a card's reply and a task's steer keep their words in a `TextFieldState` that
 * `rememberFieldState` holds in step with a draft kept elsewhere, which hears each word a frame or more later. A key typed
 * before that echo comes back stays, with the caret after it; a draft changed from outside, such as a send emptying it,
 * still replaces the field's words.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [35])
class FieldStateTest {
    @get:Rule val compose = createComposeRule()

    private lateinit var field: TextFieldState
    private var draft by mutableStateOf("")

    /** A draft that takes each word the field sends one frame later, as a draft kept in a slower owner does. */
    private fun lateDraft() = compose.setContent {
        var heard by remember { mutableStateOf<String?>(null) }
        field = rememberFieldState(draft) { heard = it }
        LaunchedEffect(heard) { heard?.let { withFrameNanos { }; draft = it } }
    }

    private fun type(words: String) = compose.runOnIdle { field.edit { insert(selection.max, words) } }

    /**
     * Moves the clock a frame at a time until the draft holds `words`: the moment the draft has taken the field's last
     * word and its owner has yet to hand it back to the field, when a key typed now is one the echo must not undo.
     */
    private fun untilTheDraftHolds(words: String) {
        repeat(10) {
            if (compose.runOnIdle { draft } == words) return
            compose.mainClock.advanceTimeByFrame()
        }
    }

    /** Moves the clock frame by frame, the field holding every key typed so far at each one. */
    private fun framesKeeping(words: String) = repeat(6) {
        compose.mainClock.advanceTimeByFrame()
        compose.runOnIdle { assertEquals("frame ${it + 1}", words, field.text.toString()) }
    }

    @Test fun aKeyTypedBeforeTheEchoStays() {
        lateDraft()
        compose.mainClock.autoAdvance = false
        type("a")
        untilTheDraftHolds("a")
        type("b")
        framesKeeping("ab")
        compose.runOnIdle { assertEquals("ab", draft) }
    }

    @Test fun theCaretStaysWhereTheKeyWent() {
        lateDraft()
        type("north entrance")
        compose.waitForIdle()
        compose.mainClock.autoAdvance = false
        compose.runOnIdle { field.edit { selection = androidx.compose.ui.text.TextRange(5) } }
        type(" side")
        untilTheDraftHolds("north side entrance")
        type(" of the")
        framesKeeping("north side of the entrance")
        compose.runOnIdle { assertEquals(17, field.selection.max) }
    }

    @Test fun aDraftChangedFromOutsideReplacesTheWords() {
        lateDraft()
        type("Hold it for the morning survey.")
        compose.waitForIdle()
        compose.runOnIdle { draft = "" }
        compose.waitForIdle()
        compose.runOnIdle { assertEquals("", field.text.toString()) }
    }
}
