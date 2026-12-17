package com.getinfinitary.app

import android.app.Application
import android.view.KeyEvent as NativeKeyEvent
import androidx.compose.ui.input.key.KeyEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import androidx.test.core.app.ApplicationProvider
import com.getinfinitary.kit.PhoneWords
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The approved Android plan's keyboard part (INF-10381, part 8): the commands Android lacked against docs/keyboard.md and
 * the iPhone, and Android's own shortcut list filled from the same table the app's keys read.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [35])
class PhoneKeyCommandTest {
    private val context = ApplicationProvider.getApplicationContext<Application>()

    @Before fun words() { PhoneWords.source = ResourceWords(context.resources, context.packageName) }

    private fun press(code: Int, vararg meta: Int) =
        KeyEvent(NativeKeyEvent(0, 0, NativeKeyEvent.ACTION_DOWN, code, 0, meta.fold(0) { all, m -> all or m }))

    private val ctrl = NativeKeyEvent.META_CTRL_ON or NativeKeyEvent.META_CTRL_LEFT_ON
    private val meta = NativeKeyEvent.META_META_ON or NativeKeyEvent.META_META_LEFT_ON
    private val shift = NativeKeyEvent.META_SHIFT_ON or NativeKeyEvent.META_SHIFT_LEFT_ON
    private val alt = NativeKeyEvent.META_ALT_ON or NativeKeyEvent.META_ALT_LEFT_ON

    @Test fun eachNewChordMakesItsOwnCommand() {
        assertEquals(PhoneKeyCommand.PutAside, PhoneKeyCommand.of(press(NativeKeyEvent.KEYCODE_M, ctrl, shift)))
        assertEquals(PhoneKeyCommand.HideKeyboard, PhoneKeyCommand.of(press(NativeKeyEvent.KEYCODE_K, ctrl, shift)))
        assertEquals(PhoneKeyCommand.Back, PhoneKeyCommand.of(press(NativeKeyEvent.KEYCODE_LEFT_BRACKET, ctrl)))
        assertEquals(PhoneKeyCommand.NextNewCard, PhoneKeyCommand.of(press(NativeKeyEvent.KEYCODE_RIGHT_BRACKET, ctrl, alt, shift)))
        assertEquals(PhoneKeyCommand.NextCard, PhoneKeyCommand.of(press(NativeKeyEvent.KEYCODE_RIGHT_BRACKET, ctrl, shift)))
        assertEquals(PhoneKeyCommand.ShowAllProjects, PhoneKeyCommand.of(press(NativeKeyEvent.KEYCODE_P, ctrl, alt, shift)))
        assertEquals(PhoneKeyCommand.FocusProject, PhoneKeyCommand.of(press(NativeKeyEvent.KEYCODE_P, meta, shift)))
    }

    @Test fun stopAnswersCtrlAloneAndAPlainKeyNoCommand() {
        assertEquals(PhoneKeyCommand.Stop, PhoneKeyCommand.of(press(NativeKeyEvent.KEYCODE_C, ctrl)))
        assertNull(PhoneKeyCommand.of(press(NativeKeyEvent.KEYCODE_C, meta)))
        assertNull(PhoneKeyCommand.of(press(NativeKeyEvent.KEYCODE_M, shift)))
        assertNull(PhoneKeyCommand.of(press(NativeKeyEvent.KEYCODE_LEFT_BRACKET)))
    }

    @Test fun noTwoCommandsShareAChord() {
        val chords = PhoneKeyCommand.entries.groupBy { listOf(it.key, it.shift, it.alt) }.filterValues { it.size > 1 }
        // Stop's Ctrl+C and Browse crew's Ctrl+Shift+C differ by Shift, so only a chord named twice would show here.
        assertEquals(emptyMap<Any, Any>(), chords)
    }

    @Test fun androidsShortcutListNamesEveryCommandWithItsChord() {
        val group = PhoneKeyCommand.group("Infinitary")
        assertEquals("Infinitary", group.label)
        assertEquals(PhoneKeyCommand.entries.size, group.items.size)
        val aside = group.items[PhoneKeyCommand.PutAside.ordinal]
        assertEquals("Put card aside", aside.label)
        assertEquals(NativeKeyEvent.KEYCODE_M, aside.keycode)
        assertEquals(NativeKeyEvent.META_CTRL_ON or NativeKeyEvent.META_SHIFT_ON, aside.modifiers)
        val fresh = group.items[PhoneKeyCommand.NextNewCard.ordinal]
        assertEquals("Show the next new card", fresh.label)
        assertEquals(NativeKeyEvent.META_CTRL_ON or NativeKeyEvent.META_SHIFT_ON or NativeKeyEvent.META_ALT_ON, fresh.modifiers)
    }
}
