package com.getinfinitary.app

import android.view.View
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.InterceptPlatformTextInput
import androidx.compose.ui.platform.PlatformTextInputInterceptor
import androidx.compose.ui.platform.PlatformTextInputMethodRequest
import androidx.compose.ui.platform.PlatformTextInputSession
import androidx.core.view.SoftwareKeyboardControllerCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * How long after a field asked for the keyboard the app looks whether it is up. A keyboard that comes shows within about
 * 0.2 s on the small phone's emulator and 0.6 s on the tablet's; asking again while a slower one is still on its way only
 * brings it up.
 */
private const val ASKED_AGAIN_MS = 700L

/** The software keyboard as a window's view reaches it. */
internal interface SoftKeyboard {
    fun up(view: View): Boolean
    fun hide(view: View)
    fun show(view: View)
}

private object SystemSoftKeyboard : SoftKeyboard {
    override fun up(view: View) = ViewCompat.getRootWindowInsets(view)?.isVisible(WindowInsetsCompat.Type.ime()) == true
    override fun hide(view: View) = SoftwareKeyboardControllerCompat(view).hide()
    override fun show(view: View) = SoftwareKeyboardControllerCompat(view).show()
}

/**
 * Brings up the keyboard a text field under `content`, in this window or one it opens, asked for and Android lost
 * (INF-14080). Android 16 removes a closed keyboard's surface half a second after it closed, and a field that takes the
 * focus about a quarter of a second after that can start the keyboard's input with the keyboard never drawn. Android then
 * holds the ask as granted, so another tap or another show changes nothing; only a hide lets the next show through.
 *
 * Moving the focus off the closing field later or sooner does not prevent it, and a field that kept the focus gets its
 * keyboard every time, so each field's input is watched from its start and no later tap on it is.
 *
 * A field that asks sooner after the removal can have its window's insets report the keyboard up for a moment, from the
 * control of the removed surface the window still holds, and down again with no keyboard drawn (INF-14149). So only the
 * keyboard as it stands when the wait is over counts, never one seen up before that.
 */
@Composable
internal fun KeyboardComesUp(keyboard: SoftKeyboard = SystemSoftKeyboard, content: @Composable () -> Unit) =
    InterceptPlatformTextInput(remember(keyboard) { AsksAgain(keyboard) }, content)

/** Looks at each field's keyboard once, `ASKED_AGAIN_MS` after it asked, unless the field let go of its input before. */
private class AsksAgain(private val keyboard: SoftKeyboard) : PlatformTextInputInterceptor {
    override suspend fun interceptStartInputMethod(request: PlatformTextInputMethodRequest, nextHandler: PlatformTextInputSession): Nothing = coroutineScope {
        launch {
            delay(ASKED_AGAIN_MS)
            val view = nextHandler.view
            if (!keyboard.up(view) && view.hasWindowFocus()) {
                keyboard.hide(view)
                keyboard.show(view)
            }
        }
        nextHandler.startInputMethod(request)
    }
}
