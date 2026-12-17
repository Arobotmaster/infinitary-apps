package com.getinfinitary.app

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PixelMap
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.ComposeTestRule
import kotlin.math.abs

/**
 * A text field as drawn, read pixel by pixel to find where its words and its cursor stand, in rows from the field's top.
 * The field's far end, which the words these tests type never reach, is its surface.
 */
internal class FieldPixels(private val pixels: PixelMap) {
    private val surface = pixels[pixels.width - 1, 0]

    private fun far(x: Int, y: Int): Float {
        val color = pixels[x, y]
        return maxOf(abs(color.red - surface.red), abs(color.green - surface.green), abs(color.blue - surface.blue))
    }

    /**
     * The columns holding ink anywhere. A pixel counts when it is at least half as far from the surface as the furthest
     * one, so the hint's muted words and darker typed words count the same edges of the same letters.
     */
    fun inkColumns(): IntRange = inked(0 until pixels.width, 0 until pixels.height, byRow = false)

    /** The rows holding ink in `columns`, counted as [inkColumns] counts it. */
    fun inkRows(columns: IntRange): IntRange = inked(columns, 0 until pixels.height, byRow = true)

    private fun inked(columns: IntRange, rows: IntRange, byRow: Boolean): IntRange {
        val furthest = columns.maxOf { x -> rows.maxOf { y -> far(x, y) } }
        val found = if (byRow) rows.filter { y -> columns.any { x -> far(x, y) * 2 >= furthest } }
        else columns.filter { x -> rows.any { y -> far(x, y) * 2 >= furthest } }
        require(found.isNotEmpty() && furthest > 0f) { "the field shows no ink" }
        return found.first()..found.last()
    }

    /** The rows holding pixels of `color`, such as the cursor's, which the words and the hint never take. */
    fun rowsOf(color: Color): IntRange {
        val found = (0 until pixels.height).filter { y ->
            (0 until pixels.width).any { x ->
                val seen = pixels[x, y]
                maxOf(abs(seen.red - color.red), abs(seen.green - color.green), abs(seen.blue - color.blue)) < 0.06f
            }
        }
        require(found.isNotEmpty()) { "the field shows no pixel of $color" }
        return found.first()..found.last()
    }

    companion object {
        /** The field tagged `tag` as the window draws it now, the hint drawn over it included. */
        fun of(compose: ComposeTestRule, tag: String) =
            FieldPixels(compose.onNode(hasTestTag(tag), useUnmergedTree = true).captureToImage().toPixelMap())
    }
}

/** The middle of a range of pixel rows, as a fractional row. */
internal val IntRange.middle: Float get() = (first + last + 1) / 2f
