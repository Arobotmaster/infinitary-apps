package com.getinfinitary.app

import android.os.SystemClock
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.PointerId
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.changedToDownIgnoreConsumed
import androidx.compose.ui.input.pointer.pointerInput

/**
 * Where the message box stands with a stylus about, by the iPhone's move rule for Apple Pencil (`PhonePencilPlacement`,
 * docs/ios.md, "Native shell and component ownership"). A stylus touch or hover anywhere wants the top; focus a finger or
 * a hardware key gives a text field wants the foot at once. Nothing moves while a field holds focus or while the stylus
 * writes on a field, where Android's handwriting focuses the field only once the stroke has moved: the wanted place waits
 * until it lets go. It is held only while the app runs, never saved.
 */
class PhoneStylusPlacement {
    enum class Input { Stylus, Other }

    /** Whether the message box stands at the top now. */
    var top = false
        private set
    private var wanted = false
    private var focus: Input? = null
    private var writingOnField = false

    /** A stylus touched or hovered anywhere in the window; `onField` when it came down on a text field. */
    fun stylus(onField: Boolean = false) {
        wanted = true
        writingOnField = onField
        settle()
    }

    /**
     * A text field took focus, from the stylus or from a finger or key. Any but the stylus puts the box back at the foot,
     * and the box keeps its place while the field holds focus.
     */
    fun focused(by: Input) {
        focus = by
        writingOnField = false
        if (by == Input.Other) { wanted = false; top = false }
    }

    /** No text field holds focus any longer, so a waiting move applies. */
    fun unfocused() {
        focus = null
        writingOnField = false
        settle()
    }

    private fun settle() {
        if (focus == null && !writingOnField) top = wanted
    }
}

/**
 * The window's stylus watch: the move rule's state as Compose state, the last press and what made it, so a field's focus
 * knows whether the stylus gave it, and the field a stylus came down on. `saw` notes that this device has met a stylus.
 */
class PhoneStylus(private val saw: () -> Unit = {}) {
    private val placement = PhoneStylusPlacement()
    var top by mutableStateOf(false)
        private set
    private var lastDown: Pair<Boolean, Long>? = null
    private var onField: PointerId? = null
    private var fieldsFocused = 0

    /** A press came down, or a stylus hovered; read after every field under it heard it. */
    internal fun pointer(id: PointerId, stylus: Boolean, down: Boolean) {
        if (down) lastDown = stylus to SystemClock.uptimeMillis()
        if (!stylus) return
        saw()
        placement.stylus(onField = down && onField == id)
        top = placement.top
    }

    /** Whether one of the app's text fields holds the focus, so a command never takes a key the field needs. */
    val fieldFocused: Boolean get() = fieldsFocused > 0

    /** A stylus came down on one of the app's text fields. */
    internal fun downOnField(id: PointerId) { onField = id }

    /** One of the app's text fields took or let go of focus. */
    internal fun field(focused: Boolean) {
        fieldsFocused = (fieldsFocused + if (focused) 1 else -1).coerceAtLeast(0)
        if (focused) {
            // The stylus gives a field focus once its stroke has moved, well within a second of its touch.
            val last = lastDown
            val byStylus = last != null && last.first && SystemClock.uptimeMillis() - last.second < FOCUS_WINDOW_MS
            placement.focused(if (byStylus) PhoneStylusPlacement.Input.Stylus else PhoneStylusPlacement.Input.Other)
        } else if (fieldsFocused == 0) placement.unfocused()
        top = placement.top
    }

    private companion object {
        const val FOCUS_WINDOW_MS = 1_000L
    }
}

/** The window's stylus watch, where the workspace provides one. */
val LocalStylus = staticCompositionLocalOf<PhoneStylus?> { null }

private fun PointerType.isStylus() = this == PointerType.Stylus || this == PointerType.Eraser

/**
 * Watches every press and stylus hover in the element without taking any. It reads in the Main pass, which reaches it
 * after the fields inside it, so a field's own mark of a stylus touch is already there.
 */
internal fun Modifier.watchesStylus(stylus: PhoneStylus): Modifier = pointerInput(stylus) {
    awaitPointerEventScope {
        while (true) {
            val event = awaitPointerEvent(PointerEventPass.Main)
            for (change in event.changes) {
                val isStylus = change.type.isStylus()
                when {
                    change.changedToDownIgnoreConsumed() -> stylus.pointer(change.id, isStylus, down = true)
                    isStylus && !change.pressed && (event.type == PointerEventType.Enter || event.type == PointerEventType.Move) ->
                        stylus.pointer(change.id, stylus = true, down = false)
                }
            }
        }
    }
}

/**
 * One of the app's text fields, as the move rule hears it: its focus, and a stylus coming down on it. Marked in the
 * Initial pass, which reaches the field before the window's watch reads the touch in the Main pass.
 */
internal fun Modifier.stylusField(stylus: PhoneStylus?): Modifier = if (stylus == null) this else composed {
    // Kept across recompositions, so a field leaving while focused still tells the watch it let go.
    val held = remember { booleanArrayOf(false) }
    DisposableEffect(stylus) { onDispose { if (held[0]) { held[0] = false; stylus.field(false) } } }
    onFocusChanged { state ->
        if (state.isFocused != held[0]) { held[0] = state.isFocused; stylus.field(held[0]) }
    }.pointerInput(stylus) {
        awaitPointerEventScope {
            while (true) {
                val event = awaitPointerEvent(PointerEventPass.Initial)
                event.changes.firstOrNull { it.changedToDownIgnoreConsumed() && it.type.isStylus() }?.let { stylus.downOnField(it.id) }
            }
        }
    }
}

/** The message box stands at the top for a stylus, so a card's reply keeps four lines of room too. */
val LocalStylusRoom = staticCompositionLocalOf { false }
