package com.getinfinitary.app

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneContract
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneMoveReach
import com.getinfinitary.kit.PhoneSession
import kotlinx.coroutines.launch

/**
 * Reach <name> at another address, in the computer's own row on Your computer while it is out of reach, under the
 * out-of-reach line it answers (docs/android.md, "Reaching a computer at another address"; the iPhone's
 * `PhoneReachAnother`). A link opens a field, Cancel and Try it in the row: the typed address is dialed once, pinned to
 * the kept key, and kept first only when that computer answered there. Escape or Cancel closes the field.
 */
@Composable
internal fun ReachAnother(session: PhoneSession, name: String) {
    val palette = LocalPalette.current
    var open by remember { mutableStateOf(false) }
    var typed by remember { mutableStateOf("") }
    var trying by remember { mutableStateOf(false) }
    var said by remember { mutableStateOf<Pair<String, Boolean>?>(null) }
    val field = remember { FocusRequester() }
    val scope = rememberCoroutineScope()
    // The words about the address sit above the field, which the keyboard would cover on a small screen.
    val keyboard = LocalSoftwareKeyboardController.current
    // The words about an address typed before go once the text changes.
    LaunchedEffect(typed) { said = null }
    LaunchedEffect(open) { if (open) runCatching { field.requestFocus() } }

    fun close() {
        if (trying) return
        open = false; said = null
    }

    fun tryIt() {
        if (trying || typed.isBlank()) return
        keyboard?.hide()
        trying = true; said = null
        scope.launch {
            val outcome = session.reachAt(typed)
            trying = false
            said = when (outcome) {
                PhoneMoveReach.Outcome.NotAnAddress -> PhoneMessages.`phoneReachNotAddress`() to false
                is PhoneMoveReach.Outcome.Reached -> PhoneMessages.`phoneReachReached`(`address` = outcome.address, `name` = name) to true
                is PhoneMoveReach.Outcome.OtherKey -> PhoneMessages.`phoneReachOtherKey`(`address` = outcome.address, `name` = name) to false
                is PhoneMoveReach.Outcome.NoAnswer -> PhoneMessages.`phoneReachNoAnswer`(`address` = outcome.address) to false
            }
        }
    }

    Column(
        Modifier.fillMaxWidth().semantics { testTagsAsResourceId = true }.testTag("reach-another"),
        verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2),
    ) {
        if (!open) {
            Text(
                PhoneMessages.`phoneReachHeading`(`name` = name), style = PhoneFonts.callout, color = palette.accent,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("reach-another-open")
                    .clickable(role = Role.Button) { said = null; open = true },
            )
        } else {
            said?.let { (words, reached) ->
                Text(words, style = PhoneFonts.caption, color = if (reached) palette.text else palette.warning, modifier = Modifier.testTag("reach-another-said"))
            }
            PhoneField(
                typed, { typed = it }, PhoneMessages.`phoneReachPlaceholder`(),
                modifier = Modifier.focusRequester(field).onPreviewKeyEvent { event ->
                    if (event.type == KeyEventType.KeyDown && event.key == Key.Escape) { close(); true } else false
                },
                tag = "reach-another-address", singleLine = true,
                keyboard = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go),
                onDone = ::tryIt, label = PhoneMessages.`phoneReachLabel`(`name` = name),
            )
            Text(
                PhoneMessages.`phoneReachHint`(`name` = name, `port` = PhoneContract.connectionPort.toString()),
                style = PhoneFonts.caption, color = palette.secondary,
            )
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
                PhoneButton(PhoneMessages.`phoneCommonCancel`(), enabled = !trying, tag = "reach-another-cancel") { close() }
                PhoneButton(
                    if (trying) PhoneMessages.`phoneReachTrying`() else PhoneMessages.`phoneReachTry`(),
                    primary = true, enabled = !trying && typed.isNotBlank(), tag = "reach-another-try",
                ) { tryIt() }
            }
        }
    }
}
