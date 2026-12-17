package com.getinfinitary.app.scene

/**
 * The frames the scene drew over one window of time: how many, how many were late, and how long their work took. The
 * renderer logs each window (`CrewScene`), which the emulator tiers read to hold the scene to its frame budget
 * (docs/android.md, "Emulator tiers"). Pure, with no Android types.
 */
class FrameTally {
    data class Window(val drawn: Int, val late: Int, val workP50Us: Long, val workP95Us: Long, val workMaxUs: Long)

    private val work = LongArray(CAPACITY)
    private var drawn = 0
    private var late = 0

    fun add(workNanos: Long, wasLate: Boolean) {
        if (drawn < CAPACITY) work[drawn] = workNanos
        drawn++
        if (wasLate) late++
    }

    val count: Int get() = drawn

    /** The window so far, then an empty one; a window of more than [CAPACITY] frames reports its first [CAPACITY]'s work. */
    fun take(): Window {
        val kept = work.copyOf(minOf(drawn, CAPACITY)).also { it.sort() }
        fun at(share: Double) = if (kept.isEmpty()) 0L else kept[minOf(kept.size - 1, (share * kept.size).toInt())] / 1000
        val window = Window(drawn, late, at(0.5), at(0.95), if (kept.isEmpty()) 0L else kept.last() / 1000)
        drawn = 0
        late = 0
        return window
    }

    private companion object {
        /** Five seconds of frames at 120 Hz is 600. */
        const val CAPACITY = 1024
    }
}
