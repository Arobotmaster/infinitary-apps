package com.getinfinitary.app.pictures

import android.app.Activity
import android.app.Application
import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import android.widget.FrameLayout
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.glance.GlanceId
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.compose
import androidx.glance.appwidget.provideContent
import androidx.test.core.app.ApplicationProvider
import com.getinfinitary.app.GlanceContent
import com.getinfinitary.app.InfinitaryWidget
import com.getinfinitary.app.ResourceWords
import com.getinfinitary.kit.PhoneBoard
import com.getinfinitary.kit.PhoneCard
import com.getinfinitary.kit.PhoneGlance
import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneSampleHome
import com.getinfinitary.kit.PhoneWords
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.github.takahirom.roborazzi.captureRoboImage
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.ParameterizedRobolectricTestRunner.Parameters
import org.robolectric.Robolectric
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.util.Locale
import java.util.TimeZone
import javax.imageio.ImageIO

/**
 * The home screen widget's pictures (docs/android.md, "The home screen widget"): each size, while cards wait, with none
 * waiting and with no computer shown, in light, dark, Arabic and 200% text, and the widget picker's preview from the
 * sample. Glance writes the widget as RemoteViews, so each is composed at its size class, as a resizable widget is, then
 * drawn the way a launcher draws it, in a cell of a phone's size.
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35])
class WidgetPicturesTest(private val size: WidgetSize, private val state: WidgetState, private val variant: PictureVariant) {
    private val zone = TimeZone.getDefault()
    private val locale = Locale.getDefault()

    @After fun end() {
        TimeZone.setDefault(zone)
        Locale.setDefault(locale)
    }

    @Test
    fun picture(): Unit = runBlocking {
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"))
        Locale.setDefault(Locale.forLanguageTag(variant.locale))
        // A phone's window, so the cell fits inside it.
        RuntimeEnvironment.setQualifiers("${variant.locale}-w411dp-h891dp-${if (variant.dark) "night" else "notnight"}-xhdpi")
        RuntimeEnvironment.setFontScale(variant.fontScale)
        val context: Application = ApplicationProvider.getApplicationContext()
        PhoneWords.source = ResourceWords(context.resources, context.packageName)

        val widget = when (state) {
            WidgetState.Preview -> InfinitaryWidget()
            else -> Still(state.glance(), AT)
        }
        val views = if (state == WidgetState.Preview) widget.previewViews(context, size.sizeClass) else widget.compose(context, size = size.sizeClass)
        val window = Robolectric.buildActivity(Activity::class.java).setup().get()
        val cell = FrameLayout(window)
        window.setContentView(cell, ViewGroup.LayoutParams(size.width * PICTURE_DENSITY, size.height * PICTURE_DENSITY))
        cell.addView(views.apply(window, cell), FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        val file = File(PICTURES, "widget-${size.label}-${state.label}-${variant.label}.png")
        cell.captureRoboImage(file)

        // The cell's size reached the drawing: a picture at another size drew some other layout.
        val picture = ImageIO.read(file)
        assertEquals(size.width * PICTURE_DENSITY, picture.width)
        assertEquals(size.height * PICTURE_DENSITY, picture.height)

        // The drawing holds the words its record gives this state: an empty or wrong layout leaves them out.
        val words = texts(cell)
        val expected = state.words(size)
        assertTrue("The $size $state widget draws \"$expected\": $words", expected in words)
        // At 200% text a waiting widget draws fewer cards (docs/android.md, "The home screen widget"): the card each size
        // leaves out there is drawn at every other look.
        state.crowdedOut(size)?.let { card ->
            if (variant == PictureVariant.LargeText) assertFalse("The $size $state widget at 200% leaves out \"$card\": $words", card in words)
            else assertTrue("The $size $state widget draws \"$card\": $words", card in words)
        }
    }

    private fun texts(view: View): List<String> = when (view) {
        is TextView -> listOf(view.text.toString())
        is ViewGroup -> (0 until view.childCount).flatMap { texts(view.getChildAt(it)) }
        else -> emptyList()
    }

    /** The widget drawn from one record at one moment. */
    private class Still(private val glance: PhoneGlance?, private val now: Double) : GlanceAppWidget() {
        override suspend fun provideGlance(context: Context, id: GlanceId) = provideContent { GlanceContent(glance, now) }
    }

    /** The picker's preview, as `providePreview` draws it. */
    private suspend fun GlanceAppWidget.previewViews(context: Context, size: DpSize) =
        PreviewOf(this).compose(context, size = size)

    private class PreviewOf(private val widget: GlanceAppWidget) : GlanceAppWidget() {
        override suspend fun provideGlance(context: Context, id: GlanceId) = widget.providePreview(context, 1)
    }

    /** A launcher cell of a phone's size, with the size class Glance composes it at (`InfinitaryWidget.sizeMode`). */
    enum class WidgetSize(val label: String, val width: Int, val height: Int, val sizeClass: DpSize) {
        Small("small", 170, 170, InfinitaryWidget.SMALL),
        Medium("medium", 350, 170, InfinitaryWidget.MEDIUM),
        Large("large", 350, 370, InfinitaryWidget.LARGE),
    }

    enum class WidgetState(val label: String) {
        /** The iPhone kit's Home fixture: cards wait and crew works. */
        Waiting("waiting"),
        /** The same computer with every card answered: the first mate at rest beside the working crew. */
        Resting("resting"),
        /** No computer shown. */
        Join("join"),
        /** The widget picker's preview, from the sample. */
        Preview("preview");

        /**
         * The words this state's record puts on `size`: the first waiting card's title, the first working task's title
         * beside the resting first mate (the small size says nothing waits instead), the join line, and the sample's first
         * card in the preview. The small size's words while cards wait are the count's label, drawn at every text size.
         */
        fun words(size: WidgetSize): String = when (this) {
            Waiting -> if (size == WidgetSize.Small) PhoneMessages.`phoneWorkStateWaitingOnYou`() else glance()!!.cards.first().title
            Resting -> if (size == WidgetSize.Small) PhoneMessages.`cardOverlayNothing`() else glance()!!.tasks.first().title
            Join -> PhoneMessages.`phoneWidgetJoin`()
            Preview -> PhoneSampleHome().glance().cards.first().title
        }

        /** The waiting card a size draws only when the text has room: the small size's only card, the others' second. */
        fun crowdedOut(size: WidgetSize): String? {
            if (this != Waiting) return null
            val cards = glance()!!.cards
            return if (size == WidgetSize.Small) cards[0].title else cards[1].title
        }

        fun glance(): PhoneGlance? {
            val home = PhoneJson.parse(File(System.getProperty("infinitary.iosFixtures"), "PhoneProjectFocus.generated.json").readText())
            val board = PhoneBoard.read(home["board"]!!)
            val cards = home["cards"].list.map(PhoneCard::read)
            val studio = PhoneGlance.Computer("c2VwYXJhdGUtc3R1ZGlvLXBpbg", "Studio")
            return when (this) {
                Waiting -> PhoneGlance.of(studio, board, cards, AT, null)
                Resting -> PhoneGlance.of(studio, board, emptyList(), AT, null).copy(waiting = 0)
                Join -> PhoneGlance.none(AT, null)
                Preview -> null
            }
        }
    }

    companion object {
        /** When the pictured facts were true: 5:00 PM UTC, the time the widget names. */
        private const val AT = 1_793_984_400_000.0
        private val PICTURES = File("build/outputs/roborazzi")
        private val VARIANTS = listOf(PictureVariant.Light, PictureVariant.Dark, PictureVariant.Arabic, PictureVariant.LargeText)

        @JvmStatic
        @Parameters(name = "{0}-{1}-{2}")
        fun cases(): List<Array<Any>> = WidgetSize.entries.flatMap { size ->
            WidgetState.entries.flatMap { state ->
                val variants = if (state == WidgetState.Preview) listOf(PictureVariant.Light, PictureVariant.Dark) else VARIANTS
                variants.map { arrayOf(size, state, it) }
            }
        }
    }
}
