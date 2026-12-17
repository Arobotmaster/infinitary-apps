package com.getinfinitary.app

import android.app.Application
import android.graphics.Bitmap
import android.provider.MediaStore
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The photos a card's reply takes besides Choose photos: a picture pasted from the clipboard, and one the camera takes. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class CardReplyPhotosTest : PhoneScreenFixture() {
    /**
     * INF-10381's part 3, a paste as the message box takes one (INF-11895): a picture copied to the clipboard pastes into a
     * card's reply as one more photo, and the words already typed stay as they are.
     */
    @Test fun aCopiedPicturePastesIntoACardsReplyAsAPhoto() {
        val computer = MergeCardFixture.computer()
        inReach(computer, cards = MergeCardFixture.cards)
        val reply = hasTestTag("card-reply") and hasAnyAncestor(hasTestTag("card-${MergeCardFixture.CARD_ID}"))
        until { computer.answer(MergeCardFixture.cards); compose.onAllNodes(reply).fetchSemanticsNodes().isNotEmpty() }
        copyAScreenshot()
        compose.onNode(reply).performScrollTo().performTextInput("Is this the north entrance?")
        compose.onNode(reply).performSemanticsAction(SemanticsActions.PasteText)
        until { compose.onAllNodesWithTag("reply-photo-chip").fetchSemanticsNodes().size == 1 }
        compose.onNode(reply).assertTextEquals("Is this the north entrance?")
    }

    /**
     * INF-10381's part 3, Take photo as the iPhone's reply offers it: on a phone with a camera, Add photos offers Take photo,
     * and the picture the camera saves joins the reply as one more photo.
     */
    @Test fun aPhotoTakenWithTheCameraJoinsACardsReply() {
        val activity = takingAPhoto(granted = true)
        val capture = requireNotNull(org.robolectric.Shadows.shadowOf(activity).nextStartedActivityForResult)
        assertEquals(MediaStore.ACTION_IMAGE_CAPTURE, capture.intent.action)
        // The camera app writes its picture to the address the reply handed it, then answers.
        val saveTo = requireNotNull(capture.intent.getParcelableExtra(MediaStore.EXTRA_OUTPUT, android.net.Uri::class.java))
        context.contentResolver.openOutputStream(saveTo)!!.use { compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.JPEG, 90, it) }
        org.robolectric.Shadows.shadowOf(activity).receiveResult(capture.intent, android.app.Activity.RESULT_OK, null)
        until { compose.onAllNodesWithTag("reply-photo-chip").fetchSemanticsNodes().size == 1 }
    }

    /** Once Camera is refused, Take photo says where to allow it, as joining does, and adds nothing. */
    @Test fun aRefusedCameraSaysToAllowItInSettings() {
        val activity = takingAPhoto(granted = false)
        val asked = requireNotNull(org.robolectric.Shadows.shadowOf(activity).lastRequestedPermission)
        assertEquals(listOf(android.Manifest.permission.CAMERA), asked.requestedPermissions.toList())
        activity.onRequestPermissionsResult(asked.requestCode, asked.requestedPermissions, intArrayOf(android.content.pm.PackageManager.PERMISSION_DENIED))
        val line = hasTestTag("reply-line") and hasAnyAncestor(hasTestTag("card-${MergeCardFixture.CARD_ID}"))
        until { compose.onAllNodes(line).fetchSemanticsNodes().isNotEmpty() }
        compose.onNode(line).assertTextEquals("Allow Camera for Infinitary in Settings to take a photo.")
        assertEquals(0, compose.onAllNodesWithTag("reply-photo-chip").fetchSemanticsNodes().size)
    }

    private fun takingAPhoto(granted: Boolean): androidx.activity.ComponentActivity {
        val app = context.applicationContext as android.app.Application
        org.robolectric.Shadows.shadowOf(context.packageManager).setSystemFeature(android.content.pm.PackageManager.FEATURE_CAMERA_ANY, true)
        if (granted) org.robolectric.Shadows.shadowOf(app).grantPermissions(android.Manifest.permission.CAMERA)
        else org.robolectric.Shadows.shadowOf(app).denyPermissions(android.Manifest.permission.CAMERA)
        val computer = MergeCardFixture.computer()
        inReach(computer, cards = MergeCardFixture.cards)
        val photos = hasTestTag("reply-photos") and hasAnyAncestor(hasTestTag("card-${MergeCardFixture.CARD_ID}"))
        until { computer.answer(MergeCardFixture.cards); compose.onAllNodes(photos).fetchSemanticsNodes().isNotEmpty() }
        compose.onNode(photos).performScrollTo().performClick()
        until { compose.onAllNodesWithTag("take-photo").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("take-photo").performClick()
        compose.waitForIdle()
        return (compose as androidx.compose.ui.test.junit4.AndroidComposeTestRule<*, *>).activity as androidx.activity.ComponentActivity
    }
}
