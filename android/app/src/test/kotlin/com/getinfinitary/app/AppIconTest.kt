package com.getinfinitary.app

import android.app.Application
import android.content.ComponentName
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.PorterDuff
import android.graphics.drawable.AdaptiveIconDrawable
import android.graphics.drawable.Drawable
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.math.abs

/**
 * INF-13687: the app named no icon, so the home screen, the app list, recent apps and Android's settings drew Android's
 * default one. The icon is read as a launcher reads it, from the installed app's own window.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35])
class AppIconTest {
    // Robolectric answers getApplicationIcon from a table of its own; getActivityIcon reads the manifest, as on a phone.
    private val icon: Drawable
        get() {
            val context = ApplicationProvider.getApplicationContext<Application>()
            return context.packageManager.getActivityIcon(ComponentName(context, MainActivity::class.java))
        }

    @Test fun theLauncherDrawsInfinitarysIcon() {
        val adaptive = icon as AdaptiveIconDrawable
        val drawn = unmasked(adaptive.background, adaptive.foreground)
        // The iPhone's icon, the design skill's app-icon.svg drawn flat at 1024 pixels.
        val expected = requireNotNull(BitmapFactory.decodeFile(System.getProperty("infinitary.appIcon")))
        assertEquals(SIZE, expected.width)
        var difference = 0L
        for (y in 0 until SIZE) for (x in 0 until SIZE) {
            val a = drawn.getPixel(x, y)
            val b = expected.getPixel(x, y)
            difference += abs(Color.red(a) - Color.red(b)) + abs(Color.green(a) - Color.green(b)) + abs(Color.blue(a) - Color.blue(b))
        }
        val mean = difference / (SIZE * SIZE * 3.0)
        println("the launcher icon differs from the app icon by $mean a channel")
        assertTrue("The launcher icon differs from the app icon by $mean a channel", mean < 2)
    }

    @Test fun aThemedIconIsTheMarkAlone() {
        val mark = (icon as AdaptiveIconDrawable).monochrome
        assertNotNull("No layer for themed icons", mark)
        // A launcher tints the layer by its alpha, so anything of the tile in it would fill the whole icon with the tint.
        mark!!.setColorFilter(Color.GREEN, PorterDuff.Mode.SRC_IN)
        val drawn = unmasked(mark)
        assertEquals("the centre dot", Color.GREEN, drawn.getPixel(512, 512))
        assertEquals("the outer ring's top corner", Color.GREEN, drawn.getPixel(512, 130))
        assertEquals("the inner ring's top side", Color.GREEN, drawn.getPixel(512, 335))
        assertEquals("between the rings", Color.TRANSPARENT, drawn.getPixel(512, 240))
        assertEquals("between the inner ring and the dot", Color.TRANSPARENT, drawn.getPixel(512, 410))
        assertEquals("the tile's corner", Color.TRANSPARENT, drawn.getPixel(20, 20))
    }

    /** The layers' middle 72 of 108 dp, which is what every mask cuts from, at the app icon's own 1024 pixels. */
    private fun unmasked(vararg layers: Drawable): Bitmap {
        val bitmap = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val margin = SIZE / 4
        for (layer in layers) {
            layer.setBounds(-margin, -margin, SIZE + margin, SIZE + margin)
            layer.draw(canvas)
        }
        return bitmap
    }

    private companion object {
        const val SIZE = 1024
    }
}
