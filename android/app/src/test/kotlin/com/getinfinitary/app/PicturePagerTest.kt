package com.getinfinitary.app

import android.app.Application
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.text.TextLayoutResult
import com.getinfinitary.kit.PhoneCardAssets
import com.getinfinitary.kit.PhoneError
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.StandInComputer.Companion.json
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
 * INF-14142: on a phone 320 dp wide the picture viewer's Next picture read "Next / pict / ure". Its Previous and Next keep
 * every word whole there, in each language the catalog has, at the phone's usual text size and at its largest.
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35])
class PicturePagerTest(language: String, textSize: Float) : PhoneScreenFixture() {
    // Set as the test is made, before the Compose rule opens its window, so that window has this size too.
    init {
        RuntimeEnvironment.setQualifiers((if ('-' in language) "b+${language.replace('-', '+')}" else language) + "-w320dp-h640dp-xhdpi")
        RuntimeEnvironment.setFontScale(textSize)
    }

    /** A merge card's Before and After, as its body hands the pictures over (`src/shared/plugins/framePictureScript.ts`). */
    private val pictures = json(mapOf("type" to "image", "index" to 0, "pictures" to listOf("Before", "After").map {
        mapOf("src" to "app-frame://images/${it.lowercase()}.png", "alt" to "The harbour chart at high tide", "width" to 640, "height" to 1280, "where" to it)
    }))

    @Test fun previousAndNextKeepTheirWordsWhole() {
        val assets = PhoneCardAssets(read = { _, _ -> throw PhoneError.InvalidReply }, font = { null })
        compose.setContent { PhoneLook(dark = false) { CardPictureViewer(pictures, assets, onClose = {}) } }
        val drawn = mapOf(
            "picture-previous" to PhoneMessages.`phoneMediaPreviousPicture`(), "picture-next" to PhoneMessages.`phoneMediaNextPicture`(),
        ).map { (tag, label) ->
            val laid = mutableListOf<TextLayoutResult>()
            compose.onNode(hasText(label) and hasAnyAncestor(hasTestTag(tag)), useUnmergedTree = true)
                .performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(laid) }
            val text = laid.single()
            // Chinese, Japanese and Korean may break after any letter, so a line is read by the letter it ends on.
            val lines = (0 until text.lineCount).map { label.substring(text.getLineStart(it), text.getLineEnd(it)) }
            label to lines.dropLast(1).filterNot { it.last().isWhitespace() }
        }
        assertEquals("Lines that end inside a word", drawn.map { (label, _) -> label to emptyList<String>() }, drawn)
    }

    companion object {
        @JvmStatic
        @Parameters(name = "{0} at {1}")
        fun cases(): List<Array<Any>> = File(System.getProperty("infinitary.catalog") ?: error("The build names the catalog folder"))
            .list()!!.sorted().flatMap { language -> listOf(arrayOf<Any>(language, 1f), arrayOf<Any>(language, 2f)) }
    }
}
