package com.getinfinitary.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The approved Android plan's stylus part (INF-10381, part 8): while a stylus is in use the message box moves to the top,
 * as docs/ios.md describes for Apple Pencil, with this device's own switch, on from the start and shown only once a stylus
 * was seen. These replay the iPhone's `PhonePencilTests` against Android's move rule and saved switch.
 */
class PhoneStylusTest {
    @Test fun switchStartsOnAndKeepsEachChoiceAndTheSeenStylusAcrossReads() {
        val saved = MemorySaved()
        val first = PhoneFoldPrefs(saved)
        assertTrue(first.stylusTop.value)
        assertFalse(first.stylusSeen.value)
        first.sawStylus()
        for (top in listOf(false, true, false)) {
            PhoneFoldPrefs(saved).stylusTop(top)
            // A fresh reader of the same store stands in for the next launch.
            val next = PhoneFoldPrefs(saved)
            assertTrue(next.stylusTop.value == top)
            assertTrue(next.stylusSeen.value)
        }
    }

    @Test fun stylusMovesTheBoxUpAndAFingerFocusPutsItBack() {
        val placement = PhoneStylusPlacement()
        assertFalse(placement.top)
        placement.stylus()
        assertTrue(placement.top)
        placement.focused(PhoneStylusPlacement.Input.Other)
        assertFalse(placement.top)
        placement.unfocused()
        assertFalse(placement.top)
    }

    @Test fun nothingMovesWhileTheBoxHoldsStylusFocus() {
        val placement = PhoneStylusPlacement()
        placement.stylus()
        placement.focused(PhoneStylusPlacement.Input.Stylus)
        assertTrue(placement.top)
        placement.unfocused()
        assertTrue(placement.top)
    }

    @Test fun aFirstStylusTouchOnTheBoxAtTheFootWaitsUntilFocusEnds() {
        val placement = PhoneStylusPlacement()
        placement.stylus(onField = true)
        assertFalse(placement.top)
        placement.focused(PhoneStylusPlacement.Input.Stylus)
        placement.stylus(onField = true)
        assertFalse(placement.top)
        placement.unfocused()
        assertTrue(placement.top)
    }

    @Test fun aStylusTouchWhileAFingerTypesWaitsForTheKeyboardToLetGo() {
        val placement = PhoneStylusPlacement()
        placement.focused(PhoneStylusPlacement.Input.Other)
        placement.stylus()
        assertFalse(placement.top)
        placement.unfocused()
        assertTrue(placement.top)
    }
}
