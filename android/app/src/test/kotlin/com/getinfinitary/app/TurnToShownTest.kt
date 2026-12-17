package com.getinfinitary.app

import android.app.Application
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.test.ComposeUiTestConfig
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneShown
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * An alert's tap shows its card (`docs/android.md`, "Card alerts"), and so does a row on another screen: Home's row comes
 * to rest on the card shown. The cards that came while the app was away reach the row in the same frame as an alert's
 * ask, and the window coming back for the tap can measure the row only after the turn starts, so the test checks every
 * way a row of up to three cards can change around the ask, on the row's real turn (`TurnToShown`) and a pager keyed by
 * card as Home's is.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [35])
class TurnToShownTest {
    // Turns end at their next frame, so the whole bound runs in seconds; an animation's length decides nothing here. The
    // v2 rule queues a resumed turn as the app's main dispatcher does; the older rule runs it at once, even inside the
    // measure pass that let it go on, where its scroll cannot measure the row.
    @get:Rule val compose = createComposeRule(ComposeUiTestConfig(effectContext = object : MotionDurationScale { override val scaleFactor = 0f }))

    /**
     * How the row's change and the ask reach Home: in one frame, measured before the turn starts or only after it, as
     * with an alert's tap, or either one a frame first.
     */
    private enum class Order { Together, TogetherMeasuredLate, AskFirst, RowFirst }

    /**
     * One case: the row was `before`, resting on its card at `page`; it becomes `after` and `card` is shown. The row keeps
     * the card it rested on, may lose any of its other cards, and gains up to two new ones anywhere, in their order.
     */
    private data class Case(val before: List<String>, val page: Int, val after: List<String>, val card: String, val order: Order) {
        override fun toString() = "$order: $before on ${before[page]} becomes $after, showing $card"
    }

    private fun cases(): List<Case> {
        fun placed(row: List<String>, new: List<String>): List<List<String>> =
            if (new.isEmpty()) listOf(row)
            else placed(row, new.dropLast(1)).flatMap { start ->
                val from = new.dropLast(1).lastOrNull()?.let { start.indexOf(it) + 1 } ?: 0
                (from..start.size).map { at -> start.take(at) + new.last() + start.drop(at) }
            }
        return (1..3).flatMap { size ->
            val before = List(size) { "b$it" }
            before.indices.flatMap { page ->
                val others = before - before[page]
                (0 until (1 shl others.size)).flatMap { lost ->
                    val kept = before.filter { card -> others.indexOf(card).let { it < 0 || (lost and (1 shl it)) == 0 } }
                    (0..2).flatMap { gained -> placed(kept, List(gained) { "n$it" }) }.flatMap { after ->
                        after.flatMap { card -> Order.entries.map { order -> Case(before, page, after, card, order) } }
                    }
                }
            }
        }
    }

    @Test fun theRowComesToRestOnTheShownCardWhateverCardsCameWithIt() {
        val cases = cases()
        // Every row of up to three cards, its resting card kept, any others lost and up to two gained: 571 changes, each
        // showing each card of the new row, in each of the four orders.
        assertEquals(571 * Order.entries.size, cases.size)
        var case by mutableIntStateOf(0)
        var row by mutableStateOf(emptyList<String>())
        var shown by mutableStateOf<PhoneShown?>(null)
        var measures by mutableStateOf(true)
        var start = 0
        lateinit var pager: PagerState
        compose.setContent {
            MeasuredWhile({ measures }) {
                // Each case has a row and pager of its own, resting on its starting page.
                key(case) {
                    val ids = row
                    val state = rememberPagerState(initialPage = start) { ids.size }
                    pager = state
                    HorizontalPager(
                        state, Modifier.size(360.dp, 120.dp), contentPadding = PaddingValues(horizontal = 16.dp), pageSpacing = 8.dp, key = { ids[it] },
                    ) { Box(Modifier.fillMaxSize()) }
                    TurnToShown(state, ids, shown)
                }
            }
        }
        val missed = cases.mapIndexedNotNull { n, c ->
            Snapshot.withMutableSnapshot { row = c.before; shown = null; start = c.page; case = n + 1 }
            compose.waitForIdle()
            val ask = PhoneShown(c.card, n + 1L)
            when (c.order) {
                Order.Together -> Snapshot.withMutableSnapshot { row = c.after; shown = ask }
                Order.TogetherMeasuredLate -> {
                    measures = false
                    compose.waitForIdle()
                    Snapshot.withMutableSnapshot { row = c.after; shown = ask }
                    compose.waitForIdle()
                    measures = true
                }
                Order.AskFirst -> { shown = ask; compose.waitForIdle(); row = c.after }
                Order.RowFirst -> { row = c.after; compose.waitForIdle(); shown = ask }
            }
            compose.waitForIdle()
            val rests = c.after.getOrNull(pager.currentPage)
            "$c, rests on $rests".takeIf { rests != c.card || pager.isScrollInProgress }
        }
        assertTrue("${missed.size} of ${cases.size} cases rest elsewhere:\n${missed.take(20).joinToString("\n")}", missed.isEmpty())
    }
}

/**
 * Measures and places `content` only while `measures` holds, as a window that has not measured since it came back does
 * not. The content is measured as it is placed, so while it is held nothing measures it unless it asks for a measure of
 * its own, as a scroll does. The hold starts a frame before the change it holds back: a pass measures every node waiting
 * for a measure before it places any, so content that changes in the frame the hold starts is still measured.
 */
@Composable
internal fun MeasuredWhile(measures: () -> Boolean, content: @Composable () -> Unit) = Layout(content) { measurables, constraints ->
    layout(constraints.maxWidth, constraints.maxHeight) {
        if (measures()) measurables.forEach { it.measure(constraints).place(0, 0) }
    }
}
