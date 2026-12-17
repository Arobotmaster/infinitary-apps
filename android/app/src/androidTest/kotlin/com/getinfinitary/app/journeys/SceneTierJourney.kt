package com.getinfinitary.app.journeys

import android.app.ActivityManager
import android.hardware.display.DisplayManager
import android.view.Display
import android.view.ViewConfiguration
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import org.json.JSONObject
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `scene-tier` part (scripts/android-test-plan.ts), approved Android plan part android-device-tiers (INF-10381) and
 * item 4 of docs/android.md's "Quality without a phone of our own": the crew scene runs on each emulator shape and holds the
 * level that shape names, low Lean or better, mid Light or better, and high, foldable and tablet Full.
 *
 * Fixture: the emulator the runner made for the shape (scripts/android-devices.ts), whose memory, refresh rate and width
 * class the journey first checks against what the runner was told, then the app joined to a test home with twenty-four
 * crewmates (`tests/helpers/phoneSceneDrift.ts`, as `scene-drift`), the scene on the stage for a minute, in a process that
 * read the animator scale while animations were still off.
 * Completion: the level the scene keeps at the end is the shape's floor or better, and the last windows of frames the
 * renderer logs (`CrewScene`, `FrameTally`) show the shape's frame budget held. A pass says the scene's pacing and level logic
 * holds on that memory, screen and rate with the emulator's software graphics driver and no heat; it says nothing of a real
 * phone's graphics chip (docs/android.md, "What a pass proves").
 */
@RunWith(AndroidJUnit4::class)
class SceneTierJourney : Journey() {
    private val levels = listOf("full", "light", "lean")

    @Test fun theSceneHoldsItsTierLevelOnTheEmulatorShape() {
        val shape = requireNotNull(argument("shape")) { "shape names the emulator shape" }
        val floor = requireNotNull(argument("sceneFloor")) { "$shape names no scene floor; this part runs on the tiers only" }
        val problems = emulatorIsTheShape(shape)

        // The journey runs in the app's own process, which reaches the window manager here, while animations are still
        // off, as the app's own start can before a person turns them on: a scene that read the process's copy of the
        // animator scale rather than the setting would then stand still for the whole minute (docs/android.md,
        // "The crew scene").
        ViewConfiguration.get(instrumentation.targetContext)
        // The emulator action turns animations off for steady journeys; the scene draws nothing then, so give them back.
        for (scale in listOf("animator_duration_scale", "transition_animation_scale", "window_animation_scale")) {
            device.executeShellCommand("settings put global $scale 1")
        }
        device.executeShellCommand("logcat -c")
        launchFresh()
        join()
        pressDriftCard(home("scene-drift-card"))
        requireVisible(By.res("crew-scene"), "the crew scene")
        val until = SystemClock.uptimeMillis() + WATCH_MS
        while (SystemClock.uptimeMillis() < until) SystemClock.sleep(1_000)

        val log = device.executeShellCommand("logcat -d -s CrewScene:I")
        val windows = log.lines().mapNotNull { Window.of(it) }
        val kept = log.lines().mapNotNull { Regex("kept (\\w+)").find(it)?.groupValues?.get(1) }
        println("SCENE TIER $shape floor $floor, kept changes $kept")
        for (window in windows) println("SCENE TIER $shape $window")
        if (windows.size < 6) fail("The scene logged only ${windows.size} windows of frames in a minute\n$problems\n$log")

        val final = windows.last().level
        if (levels.indexOf(final) !in 0..levels.indexOf(floor)) problems += "$shape kept $final; its floor is $floor (changes $kept)"
        // The first two windows hold the pen's warm-up and the step down to Lean: measured runs reach 1.6 s there.
        val steady = windows.drop(2)
        val slowest = steady.maxOf { it.workP95Us }
        val budget = argument("workP95BudgetUs")?.toLongOrNull()
        if (budget != null && slowest > budget) problems += "$shape's frame work p95 reached $slowest us, over its budget of $budget us"
        // Every problem is read from the same run, so a shape built wrong and a scene that misses its floor show together.
        if (problems.isNotEmpty()) fail(problems.joinToString("\n") + "\n$log")
    }

    /** What is wrong with the emulator as the shape it was dealt: a mislabeled emulator would make the level a pass says false. */
    private fun emulatorIsTheShape(shape: String): MutableList<String> {
        val context = instrumentation.targetContext
        val memory = ActivityManager.MemoryInfo().also { context.getSystemService(ActivityManager::class.java).getMemoryInfo(it) }
        val wanted = argument("memoryMb")!!.toLong()
        val seen = memory.totalMem / (1024 * 1024)
        val rate = context.getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY).refreshRate
        val width = context.resources.configuration.smallestScreenWidthDp
        println("SCENE TIER $shape memory $seen MiB of $wanted, $width dp wide, $rate Hz of ${argument("refreshHz")}")
        val problems = mutableListOf<String>()
        if (seen !in (wanted * 8 / 10)..wanted) problems += "$shape has $seen MiB of the $wanted MiB it was made with"
        if (argument("wide")!!.toBoolean() != width >= 600) problems += "$shape is $width dp wide, which is the wrong width class"
        // Measured on the runner: a made rate of 90 reads 45 and 120 reads 60, so the emulator's display never reaches
        // the rate a phone with that panel would; the reading is printed, not asserted.
        return problems
    }

    /** Presses the raised card's one choice, which leaves the stage to the scene. */
    private fun pressDriftCard(fixture: JSONObject) {
        val title = fixture.getString("title")
        requireVisible(By.res("card-title").text(title), "The card $title", 20_000)
        requireVisible(By.res("card-action-${fixture.getString("action")}").enabled(true), "The card's Got it can be pressed").click()
        if (!waitForGone(By.res("card-title").text(title), 20_000)) fail("The card $title never left\n${dump()}")
    }

    /** One logged window: the level the scene kept and how its frames went. */
    private data class Window(val level: String, val drawn: Int, val late: Int, val workP50Us: Long, val workP95Us: Long, val workMaxUs: Long) {
        companion object {
            fun of(line: String): Window? {
                val match = Regex("frames level=(\\w+) hz=\\S+ drawn=(\\d+) late=(\\d+) workP50Us=(\\d+) workP95Us=(\\d+) workMaxUs=(\\d+)").find(line) ?: return null
                val (level, drawn, late, p50, p95, max) = match.destructured
                return Window(level, drawn.toInt(), late.toInt(), p50.toLong(), p95.toLong(), max.toLong())
            }
        }
    }

    private companion object {
        const val WATCH_MS = 60_000L
    }
}
