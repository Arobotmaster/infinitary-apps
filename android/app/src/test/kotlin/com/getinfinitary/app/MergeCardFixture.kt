package com.getinfinitary.app

import com.getinfinitary.kit.PhoneCardRequest
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.StandInComputer.Companion.json
import kotlinx.serialization.json.JsonElement

/**
 * A crewmate's revised merge card as the computer sends it to a phone, in the shape the phone test home's `merge-card`
 * writes it (tests/helpers/phoneHome.ts): its task's key and place, its risk, the harbour office step only the captain can
 * take and the crew's step after the merge, the revision, the captain's message it answers and a browser its crewmate
 * holds. Its thread holds the captain's question with the settings they sent, the crewmate's answer naming an address,
 * and a line another task's crewmate wrote. Times are in UTC on 2025-11-30.
 */
internal object MergeCardFixture {
    const val TASK_ID = "phone-merge"
    const val KEY = "INF-4821"
    const val TITLE = "Merge the north entrance chart"
    const val CARD_ID = "harbour-merge"
    const val SURVEY_LABEL = "INF-4830 crewmate"
    const val CHART_ADDRESS = "https://charts.example.org/north-entrance"
    private const val AT = 1_764_500_000_000L

    val card: Map<String, Any?> = mapOf(
        "id" to CARD_ID, "title" to TITLE, "author" to "crewmate", "taskId" to TASK_ID,
        "model" to "Sonnet 5.5", "place" to "on Mac mini",
        "body" to "<h3>Why</h3><p>You asked for the north entrance to stay clear on the next chart.</p>",
        "lifecycleId" to "life-merge-1", "offerId" to "offer-merge-2",
        "actions" to listOf(
            mapOf("id" to "later", "label" to "Not yet"),
            mapOf("id" to "merge", "label" to "Merge", "default" to true, "effect" to mapOf("kind" to "merge", "after" to "close")),
        ),
        "requiredActions" to listOf(mapOf(
            "id" to "harbour-notice", "target" to "Harbour office", "title" to "Post the new chart at the harbour office",
            "consequence" to "Skippers keep reading the old chart until it is posted.",
            "whyOnlyYou" to "The crew cannot reach the noticeboard inside the harbour office.",
        )),
        "afterMerge" to listOf(mapOf(
            "title" to "Continue: Send the new chart to the pilot boats",
            "goal" to "Every pilot boat carries the chart with the north entrance kept clear.",
        )),
        "risk" to mapOf("declared" to mapOf(
            "blast" to mapOf("level" to "low", "why" to "One chart layer"),
            "behavior" to mapOf("level" to "medium", "why" to "The north entrance reads as kept clear by default"),
            "undo" to mapOf("level" to "low", "why" to "Revert and done"),
            "evidence" to mapOf("level" to "low", "why" to "Shown on the chart at every tide"),
            "sensitivity" to mapOf("level" to "low", "why" to "None"),
            "novelty" to mapOf("level" to "low", "why" to "Edits the existing chart layer"),
            "deps" to mapOf("level" to "high", "why" to "Adds the tide table reader"),
        )),
        "changes" to mapOf("at" to AT + 600_000, "added" to 1, "removed" to 0, "rewritten" to false),
        "asked" to mapOf("at" to AT - 3_600_000, "text" to "Keep the north entrance clear on the next chart, at every tide.", "kind" to "asked"),
        "attachment" to mapOf("kind" to "browser", "taskId" to TASK_ID, "session" to "browser-1", "generation" to 2),
    )

    /** The board row the card's key comes from. */
    val task: Map<String, Any?> = mapOf(
        "id" to TASK_ID, "key" to KEY, "projectId" to "p", "kind" to "work", "title" to "Keep the harbour chart's north entrance clear",
        "status" to "active", "activity" to "idle", "createdAt" to AT - 7_200_000, "updatedAt" to AT, "blockedBy" to emptyList<Any>(),
        "waitingCardId" to CARD_ID,
    )

    /** The task's record: the browser its crewmate opened on the chart's page, held by nobody between turns. */
    val detail: Map<String, Any?> = task + mapOf(
        "browser" to mapOf("session" to "browser-1", "generation" to 2, "site" to "charts.example.org", "state" to "open"),
        "workPosture" to mapOf("state" to "idle"),
    )

    val thread: Map<String, Any?> = mapOf("cardId" to CARD_ID, "messages" to listOf(
        mapOf("who" to "captain", "text" to "Does it cover the evening tide too?", "at" to AT + 60_000,
            "answers" to listOf(mapOf("name" to "tides", "values" to listOf("evening"), "labels" to listOf("The evening tide")))),
        mapOf("who" to "crewmate", "text" to "Yes: the chart keeps it clear at every tide. The tide table is at $CHART_ADDRESS.", "at" to AT + 300_000),
        mapOf("who" to "crewmate", "text" to "The survey boat checked the evening tide marks; they match the chart.", "at" to AT + 420_000,
            "contributor" to mapOf("label" to SURVEY_LABEL)),
    ))

    /** The merge card first, then two of the iPhone kit's Home fixture's cards, so the pager counts three. */
    val cards: JsonElement get() = cardsWith(card)

    /** The row with `first` in the merge card's place. */
    fun cardsWith(first: Map<String, Any?>): JsonElement = json(listOf(first) + StandInComputer.home.let { home -> (0 until 2).map { home[it] } })

    /** The id of the row's second card, the first of the Home fixture's. */
    val secondCardId: String get() = (StandInComputer.home[0] as kotlinx.serialization.json.JsonObject)["id"].let { (it as kotlinx.serialization.json.JsonPrimitive).content }

    fun computer(): StandInComputer = StandInComputer(mapOf(
        PhoneRequest.`board`.raw to json(mapOf("seq" to 1, "tasks" to listOf(task), "projects" to emptyList<Any>())),
        PhoneRequest.`detail`.raw to json(detail),
        PhoneCardRequest.`thread`.raw to json(thread),
    ))

    private operator fun JsonElement.get(index: Int): JsonElement = (this as kotlinx.serialization.json.JsonArray)[index]
}
