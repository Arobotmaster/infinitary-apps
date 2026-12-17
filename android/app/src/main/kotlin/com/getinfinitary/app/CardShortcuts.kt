package com.getinfinitary.app

import android.content.Context
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.drawable.Icon
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneShortcut
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/**
 * The waiting cards a press and hold on the app's icon offers beside the three fixed shortcuts (docs/android.md, "App
 * shortcuts"): the widget's record's cards in Home's order, each opening its card through the widget's link. They follow
 * each change of the record's waiting cards, so once the phone shows no computer, as after Leave, none is offered. A card
 * shortcut a person placed on the home screen cannot be taken off it by the app, so once its card no longer waits it
 * loses its title and then turns off, and a title stays outside the app only until Android takes that retitle.
 */
object CardShortcuts {
    /**
     * The cards last offered, so a write of the record with the same waiting cards asks nothing of Android: out of the
     * foreground Android allows an app about ten shortcut updates a day, which a write at each board change would spend
     * before a card that closes needs one.
     */
    private var offeredLast: List<PhoneShortcut.CardShortcut>? = null
    private val one = Mutex()

    /**
     * Offers the cards of the record the widget draws now. Android's rate limit refuses an update by answering false
     * rather than throwing, so `offer` turns that answer into a failure, and a refused offer is tried again at the next
     * write.
     */
    suspend fun follow(context: Context) {
        withContext(Dispatchers.IO) {
            one.withLock {
                val offered = PhoneShortcut.cardShortcuts(ShortcutActivity.record(context))
                if (offered != offeredLast && runCatching { offer(context, offered) }.isSuccess) offeredLast = offered
            }
        }
    }

    private fun offer(context: Context, offered: List<PhoneShortcut.CardShortcut>) {
        val shortcuts = context.getSystemService(ShortcutManager::class.java) ?: return
        val ids = offered.map { it.id }.toSet()
        val pinned = shortcuts.pinnedShortcuts.filter { PhoneShortcut.isCardShortcut(it.id) }
        val gone = pinned.filter { it.id !in ids }
        // A placed card shortcut still showing a closed card's title loses it before it turns off, since a turned-off
        // shortcut whose retitle Android refused would keep that title.
        val titled = gone.filter { it.shortLabel?.toString() != PhoneMessages.`phoneShortcutOpenTitle`() }
        if (titled.isNotEmpty()) check(shortcuts.updateShortcuts(titled.map { untitled(context, it.id) }))
        gone.filter { it.isEnabled }.map { it.id }.takeIf { it.isNotEmpty() }
            ?.let { shortcuts.disableShortcuts(it, PhoneMessages.`cardOverlayNothing`()) }
        // A placed card shortcut whose card waits again is offered again.
        pinned.filter { it.id in ids && !it.isEnabled }.map { it.id }.takeIf { it.isNotEmpty() }?.let(shortcuts::enableShortcuts)
        check(shortcuts.setDynamicShortcuts(offered.mapIndexed { rank, card -> shortcut(context, card, rank) }))
    }

    private fun shortcut(context: Context, card: PhoneShortcut.CardShortcut, rank: Int): ShortcutInfo =
        ShortcutInfo.Builder(context, card.id)
            .setShortLabel(card.title)
            .setLongLabel(card.title)
            .setIcon(Icon.createWithResource(context, R.drawable.shortcut_card))
            .setIntent(ShortcutActivity.link(context, card.link))
            .setRank(rank)
            .build()

    /** A placed card shortcut whose card no longer waits, named by the fixed shortcut's words rather than the card's title. */
    private fun untitled(context: Context, id: String): ShortcutInfo =
        ShortcutInfo.Builder(context, id)
            .setShortLabel(PhoneMessages.`phoneShortcutOpenTitle`())
            .setLongLabel(PhoneMessages.`phoneShortcutOpenTitle`())
            .build()
}
