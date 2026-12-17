package com.getinfinitary.app

import android.app.Application
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.text.TextLayoutResult
import com.getinfinitary.kit.PhoneMessages
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.ParameterizedRobolectricTestRunner.Parameters
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * INF-14150: with the phone's text at 200% on a phone 320 dp wide, a viewer's title was cut and drawn under its Done.
 * There each title the app gives a viewer or sheet stands clear of Done and reads whole, in every language the catalog has.
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35])
class ViewerHeadTest(language: String) : PhoneScreenFixture() {
    // Set as the test is made, before the Compose rule opens its window, so that window has this size too.
    init {
        RuntimeEnvironment.setQualifiers((if ('-' in language) "b+${language.replace('-', '+')}" else language) + "-w320dp-h640dp-xhdpi")
        RuntimeEnvironment.setFontScale(2f)
    }

    @Test fun aTitleStandsClearOfDoneAndReadsWhole() {
        val titles = listOf(
            PhoneMessages.`phoneMediaTitlePicture`(), PhoneMessages.`phoneMediaTitleDiagram`(), PhoneMessages.`phoneMediaTitleRecording`(),
            PhoneMessages.`sentPicturesViewerTitle`(), PhoneMessages.`uiLogReaderUntitled`(), PhoneMessages.`phoneCardRisk`(),
            PhoneMessages.`composerPicturesNotSent`(),
        )
        compose.setContent {
            PhoneLook(dark = false) { Column(Modifier.verticalScroll(rememberScrollState())) { for (title in titles) ViewerHead(title, onDone = {}) } }
        }
        val drawn = compose.onAllNodesWithTag("viewer-title").fetchSemanticsNodes()
        val done = compose.onAllNodesWithTag("viewer-done").fetchSemanticsNodes()
        assertEquals("A title or a Done left the head", listOf(titles.size, titles.size), listOf(drawn.size, done.size))
        val faults = titles.indices.associate { titles[it] to faults(titles[it], drawn[it], done[it]) }
        assertEquals(titles.associateWith { emptyList<String>() }, faults)
    }

    private fun faults(title: String, drawn: SemanticsNode, done: SemanticsNode): List<String> {
        val laid = mutableListOf<TextLayoutResult>()
        drawn.config[SemanticsActions.GetTextLayoutResult].action!!(laid)
        val text = laid.single()
        val between = (0 until text.lineCount - 1).map { title.substring(text.getLineStart(it), text.getLineEnd(it)) }
        return buildList {
            if (drawn.boundsInRoot.overlaps(done.boundsInRoot)) add("runs into Done")
            if (text.hasVisualOverflow) add("is cut")
            // Chinese and Japanese break a line after any letter, so only a word written with spaces around it can be split.
            if (' ' in title) between.filterNot { it.last().isWhitespace() }.forEach { add("breaks inside a word after $it") }
        }
    }

    companion object {
        @JvmStatic
        @Parameters(name = "{0}")
        fun cases(): List<Array<Any>> = File(System.getProperty("infinitary.catalog") ?: error("The build names the catalog folder"))
            .list()!!.sorted().map { arrayOf(it) }
    }
}
