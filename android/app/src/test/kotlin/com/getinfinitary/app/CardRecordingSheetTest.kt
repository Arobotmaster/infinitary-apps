package com.getinfinitary.app

import android.app.Application
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneCardAssets
import com.getinfinitary.kit.StandInComputer.Companion.json
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * INF-14150: an upright recording of a phone's screen filled the recording sheet, which left its Play no height and drew
 * it under Done. Play is scrolled to and pressed there, and Done stays in view.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class CardRecordingSheetTest : PhoneScreenFixture() {
    @Test fun anUprightRecordingKeepsItsPlayAndDoneInReach() {
        val kept = "t-3001-09090909090909090909090909090909"
        val recording = json(mapOf(
            "type" to "demo", "src" to "app-frame://media/$kept.gif", "caption" to "The ferry reaches the harbour at high tide", "play" to false,
            "poster" to mapOf("src" to "app-frame://images/$kept.png", "width" to 1080, "height" to 2400),
        ))
        // "R0lGODlh" is a GIF's first six bytes, all the sheet needs to take the file for one; no web view draws it here.
        val assets = PhoneCardAssets(read = { _, _ -> json(mapOf("size" to 6, "data" to "R0lGODlh", "contentType" to "image/gif")) }, font = { null })
        compose.setContent { PhoneLook(dark = false) { CardRecordingSheet(recording, assets, onClose = {}) } }
        until { compose.onAllNodesWithTag("recording-gif-toggle").fetchSemanticsNodes().isNotEmpty() }

        compose.onNodeWithTag("recording-gif-toggle").performScrollTo().assertIsDisplayed().assertHeightIsAtLeast(48.dp).performClick()
        compose.onNodeWithTag("recording-gif-toggle").assertTextEquals("Stop recording")
        compose.onNodeWithTag("viewer-done").assertIsDisplayed()
    }
}
