package com.getinfinitary.app.pictures

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.getinfinitary.app.LocalPalette
import com.getinfinitary.app.PhoneLook
import com.getinfinitary.app.ShortcutPanel
import com.getinfinitary.kit.PhoneBoard
import com.getinfinitary.kit.PhoneCard
import com.getinfinitary.kit.PhoneGlance
import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneShortcut
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import java.io.File

/**
 * The app shortcuts' panel (docs/android.md, "App shortcuts") over the app's own background, standing in for the app in
 * use under it: Message asking for words, sending them, its answer once the computer accepted and words it cannot send,
 * and Check while it tries the computer and its longest answer.
 */
@Composable
private fun OverApp(content: @Composable () -> Unit) = PhoneLook {
    Box(Modifier.fillMaxSize().background(LocalPalette.current.background)) { content() }
}

@Composable
fun ShortcutMessagePicture() = OverApp {
    ShortcutPanel(
        title = PhoneMessages.`phoneShortcutMessageTitle`(), state = ShortcutPanel.Asking,
        words = "Ship the release notes after the checks pass", onClose = {},
    )
}

@Composable
fun ShortcutSendingPicture() = OverApp {
    ShortcutPanel(
        title = PhoneMessages.`phoneShortcutMessageTitle`(), state = ShortcutPanel.Sending,
        words = "Ship the release notes after the checks pass", onClose = {},
    )
}

@Composable
fun ShortcutSentPicture() = OverApp {
    ShortcutPanel(
        title = PhoneMessages.`phoneShortcutMessageTitle`(),
        state = ShortcutPanel.Answered(PhoneShortcut.said(PhoneShortcut.Sent.Accepted, "Studio")), onClose = {},
    )
}

/** Message keeping words it cannot send, saying why under them. */
@Composable
fun ShortcutProblemPicture() = OverApp {
    ShortcutPanel(
        title = PhoneMessages.`phoneShortcutMessageTitle`(), state = ShortcutPanel.Asking,
        words = "Ship the release notes after the checks pass", problem = PhoneMessages.`phoneComposerTooLong`(), onClose = {},
    )
}

/** Check's panel while it tries the computer. */
@Composable
fun ShortcutCheckingPicture() = OverApp {
    ShortcutPanel(title = PhoneMessages.`phoneShortcutCheckTitle`(), state = ShortcutPanel.Checking, onClose = {})
}

/**
 * Check's longest answer: from the record while the computer is out of reach, with its time, the counts, four waiting
 * cards' titles and how many more wait, from the iPhone's board fixture the widget's pictures draw.
 */
@Composable
fun ShortcutCheckAnswerPicture() = OverApp {
    val home = PhoneJson.parse(File(System.getProperty("infinitary.iosFixtures"), "PhoneProjectFocus.generated.json").readText())
    val board = PhoneBoard.read(home["board"]!!)
    val cards = home["cards"].list.map(PhoneCard::read)
    val glance = PhoneGlance.of(PhoneGlance.Computer("c2VwYXJhdGUtc3R1ZGlvLXBpbg", "Studio"), board, cards, AT, null)
    ShortcutPanel(
        title = PhoneMessages.`phoneShortcutCheckTitle`(),
        state = ShortcutPanel.Answered(PhoneShortcut.said(glance, live = false, now = AT + AN_HOUR)),
        onClose = {},
    )
}

/** When the pictured facts were true, as the widget's pictures have them, and an hour after, when Check reads them. */
private const val AT = 1_793_984_400_000.0
private const val AN_HOUR = 3_600_000.0
