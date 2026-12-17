package com.getinfinitary.app

import android.app.Application
import android.content.ComponentName
import android.content.Context
import android.content.res.Resources
import android.util.TypedValue
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * INF-13707: Android draws the launch window from the app's theme before any Kotlin runs, and that theme was Android's
 * dark Material one, so a light phone opened the app on dark gray for seconds. The launch window is the app's own void
 * in the phone's appearance (the design skill's PhoneView page), behind the icon on Android 12's splash screen too, with
 * bar icons that read on it. The theme is read from the installed package, as Android reads it.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [35])
class LaunchWindowTest {
    @Test fun aLightPhoneOpensOnTheLightVoidWithDarkBarIcons() = opensOnTheVoid(lightBars = true)

    @Test @Config(qualifiers = "+night") fun aDarkPhoneOpensOnTheDarkVoidWithLightBarIcons() = opensOnTheVoid(lightBars = false)

    private fun opensOnTheVoid(lightBars: Boolean) {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val activity = context.packageManager.getActivityInfo(ComponentName(context, MainActivity::class.java), 0)
        val theme = context.resources.newTheme().apply { applyStyle(activity.themeResource, true) }
        // The generator writes launch_background for each appearance from the design skill's --bg-0.
        val void = context.getColor(R.color.launch_background)
        assertEquals("the launch window's background", hex(void), hex(color(theme, android.R.attr.windowBackground)))
        assertEquals("the splash screen's background", hex(void), hex(color(theme, android.R.attr.windowSplashScreenBackground)))
        assertEquals("dark status bar icons", lightBars, flag(theme, android.R.attr.windowLightStatusBar))
        assertEquals("dark navigation bar icons", lightBars, flag(theme, android.R.attr.windowLightNavigationBar))
    }

    private fun color(theme: Resources.Theme, attribute: Int): Int {
        val value = TypedValue()
        check(theme.resolveAttribute(attribute, value, true)) { "the theme names no ${theme.resources.getResourceEntryName(attribute)}" }
        check(value.type in TypedValue.TYPE_FIRST_COLOR_INT..TypedValue.TYPE_LAST_COLOR_INT) {
            "${theme.resources.getResourceEntryName(attribute)} is not one color"
        }
        return value.data
    }

    private fun flag(theme: Resources.Theme, attribute: Int): Boolean {
        val value = TypedValue()
        check(theme.resolveAttribute(attribute, value, true)) { "the theme names no ${theme.resources.getResourceEntryName(attribute)}" }
        return value.data != 0
    }

    private fun hex(color: Int) = "#%08X".format(color)
}
