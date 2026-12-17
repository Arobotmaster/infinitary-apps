package com.getinfinitary.app

import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.KeyInputModifierNode
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.type
import androidx.compose.ui.node.CompositionLocalConsumerModifierNode
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.currentValueOf
import androidx.compose.ui.platform.LocalFocusManager

/**
 * Tab leaves a text field for the next control, as every control is reached with Tab (docs/keyboard.md, docs/android.md
 * "Keyboard"). Compose's text field of several lines types a tab character for Tab and keeps the focus, so a hardware
 * keyboard could never get past it to the controls after it; Shift+Tab already leaves it backwards, so only Tab is taken.
 * It goes on the field's own modifier, where it hears the key before the field does; a field of one line already leaves on
 * Tab and needs none.
 */
internal fun Modifier.tabLeavesField(): Modifier = this then TabLeavesFieldElement

private data object TabLeavesFieldElement : ModifierNodeElement<TabLeavesFieldNode>() {
    override fun create() = TabLeavesFieldNode()

    override fun update(node: TabLeavesFieldNode) = Unit
}

private class TabLeavesFieldNode : Modifier.Node(), KeyInputModifierNode, CompositionLocalConsumerModifierNode {
    override fun onPreKeyEvent(event: KeyEvent): Boolean {
        if (event.type != KeyEventType.KeyDown || event.key != Key.Tab) return false
        if (event.isShiftPressed || event.isCtrlPressed || event.isAltPressed || event.isMetaPressed) return false
        // Taken even where no control follows, so the field never types the tab.
        currentValueOf(LocalFocusManager).moveFocus(FocusDirection.Next)
        return true
    }

    override fun onKeyEvent(event: KeyEvent): Boolean = false
}
