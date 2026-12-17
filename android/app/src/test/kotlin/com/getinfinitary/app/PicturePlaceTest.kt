package com.getinfinitary.app

import android.app.Application
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.getinfinitary.kit.PhoneCardAssets
import com.getinfinitary.kit.PhoneError
import com.getinfinitary.kit.StandInComputer.Companion.json
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * INF-14149: in Arabic the picture viewer's count read "2 من ٣", its place in Latin digits beside a total in Arabic ones.
 * Both are in the digits the phone's own region writes: Egypt's Arabic ones and the Emirates' Latin ones.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [35])
class PicturePlaceTest : PhoneScreenFixture() {
    /** A merge card's three pictures, as its body hands them over (`src/shared/plugins/framePictureScript.ts`). */
    private val pictures = json(mapOf("type" to "image", "index" to 0, "pictures" to listOf("light", "dark", "arabic").map {
        mapOf("src" to "app-frame://images/$it.png", "alt" to "The picture viewer", "width" to 640, "height" to 1280)
    }))

    @Test @Config(qualifiers = "ar-rEG") fun egyptsPlaceAndTotalAreBothInArabicDigits() = reads("١ من ٣", "٢ من ٣")

    @Test @Config(qualifiers = "ar-rAE") fun theEmiratesPlaceAndTotalAreBothInLatinDigits() = reads("1 من 3", "2 من 3")

    private fun reads(first: String, second: String) {
        val assets = PhoneCardAssets(read = { _, _ -> throw PhoneError.InvalidReply }, font = { null })
        compose.setContent { PhoneLook(dark = false) { CardPictureViewer(pictures, assets, onClose = {}) } }
        compose.onNodeWithTag("picture-position").assertTextEquals(first)
        compose.onNodeWithTag("picture-next").performClick()
        compose.onNodeWithTag("picture-position").assertTextEquals(second)
    }
}
