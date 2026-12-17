package com.getinfinitary.app

import androidx.compose.ui.graphics.Color
import com.getinfinitary.kit.PhoneGlance
import com.getinfinitary.kit.PhoneGlanceSlots
import com.getinfinitary.kit.PhoneLook as LookChoice
import kotlin.math.roundToInt

/**
 * The app's slot of the home screen widget's record (docs/android.md, "The home screen widget"). While a computer shows
 * and its board is read, each change of what Home shows writes the slot and asks the widget to draw again; leaving or
 * forgetting the computer shown, or showing none, writes a record that names no computer, so the widget keeps no card of
 * a computer the phone let go of. The sample writes nothing. Used on the main thread.
 */
class PhoneGlanceWriter(
    private val save: (PhoneGlance) -> Unit,
    private val forgetPushed: () -> Unit,
    private val read: (PhoneGlance.Slot) -> PhoneGlance?,
    private val keepPushed: (PhoneGlance) -> Boolean,
    private val redraw: () -> Unit,
    private val now: () -> Long = System::currentTimeMillis,
) {
    constructor(store: PhoneGlanceStore, redraw: () -> Unit) : this(
        save = { store.save(it, PhoneGlance.Slot.App) },
        forgetPushed = { store.forget(PhoneGlance.Slot.Push) },
        read = store::read,
        keepPushed = store::keepPushed,
        redraw = redraw,
    )

    /** The colors last drawn, kept for a record that names no computer. */
    var colors: PhoneGlance.Colors? = null
        private set
    /** The record last written, so the same facts at the same time ask for no redraw. */
    private var last: PhoneGlance? = null

    /**
     * Writes `facts`, what Home shows of the computer shown, stamped with when that computer was last heard (`heard`, in
     * ms since 1970): a write made while it is out of reach, or as the app leaves, never tells the widget old facts were
     * true just now. A board the session never heard has no time its facts were true, so the last record stays.
     */
    fun shown(facts: PhoneGlance, heard: Long?) {
        facts.colors?.let { colors = it }
        heard ?: return
        val record = facts.copy(at = minOf(heard, now()).toDouble())
        if (record == last) return
        keep { save(record); last = record }
    }

    /** No computer shows: the widget says to open Infinitary, and the push slot is emptied (`PhoneGlanceSlots.showNone`). */
    fun none() {
        keep {
            val none = PhoneGlance.none(now().toDouble(), colors)
            PhoneGlanceSlots.showNone(none, save, forgetPushed)
            last = none
        }
    }

    /** A computer the app does not show was forgotten: the widget's record lets go of it (`PhoneGlanceSlots.forgot`). */
    fun forgot(pin: String) {
        runCatching {
            PhoneGlanceSlots.forgot(pin, { read(PhoneGlance.Slot.App) }, { read(PhoneGlance.Slot.Push) }, ::none) {
                forgetPushed(); redraw()
            }
        }
    }

    /** A sealed push's facts for the computer shown (`PhoneGlanceSlots.keepPushed`), drawn when they were kept. */
    fun pushed(glance: PhoneGlance) {
        if (runCatching { keepPushed(glance) }.getOrDefault(false)) redraw()
    }

    private fun keep(write: () -> Unit) {
        // A write that fails, such as when the disk is full, is tried again at the next change.
        if (runCatching(write).isFailure) { last = null; return }
        redraw()
    }

    companion object {
        /**
         * The app's colors in each base, as the window draws them under the phone's own look: a look that sets its base
         * draws in that base whatever the system's setting, so both of the record's palettes hold it.
         */
        fun colors(appearance: PhoneAppearance, look: LookChoice): PhoneGlance.Colors {
            fun palette(systemDark: Boolean): PhoneGlance.Palette {
                val p = appearance.palette(look, systemDark)
                return PhoneGlance.Palette(
                    background = hex(p.background), surface = hex(p.surface), line = hex(p.line), text = hex(p.text),
                    secondary = hex(p.secondary), muted = hex(p.muted), accent = hex(p.accent), hot = hex(p.hot),
                    wire = hex(p.wire), wireDim = hex(p.wireDim),
                )
            }
            return PhoneGlance.Colors(dark = palette(true), light = palette(false))
        }

        fun hex(color: Color): String {
            fun byte(x: Float) = "%02x".format((x.coerceIn(0f, 1f) * 255).roundToInt())
            return "#" + byte(color.red) + byte(color.green) + byte(color.blue) + byte(color.alpha)
        }
    }
}
