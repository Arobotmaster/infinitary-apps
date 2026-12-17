package com.getinfinitary.kit

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * The settings folded under a reply on a card's back, as the Mac's `settingsRows` and the iPhone's: a question reads as what
 * was picked and the words written in; a staged snapshot opens into one row per leaf, keyed by its dotted path, the
 * answer's name in front when the reply carries more than one answer.
 */
object PhoneThreadSettings {
    data class Row(val key: String, val value: String)

    fun rows(answers: List<JsonElement>): List<Row> {
        val rows = mutableListOf<Row>()
        for (answer in answers) {
            val name = answer["name"].text ?: ""
            val values = answer["values"].list.mapNotNull { it.text }
            if (!answer["json"].flag) {
                val labels = answer["labels"].list.map { it.text }
                val picked = values.mapIndexed { index, value -> labels.getOrNull(index)?.takeIf { it.isNotEmpty() } ?: value }.toMutableList()
                answer["written"].text?.let { picked += "“$it”" }
                rows += Row(name, if (picked.isEmpty()) PhoneMessages.`phoneCardNoAnswer`() else picked.joinToString(", "))
                continue
            }
            val raw = values.firstOrNull() ?: ""
            val before = rows.size
            runCatching { PhoneJson.parse(raw) }.getOrNull()?.let { leaves(it, if (answers.size > 1) name else "", rows) }
            if (rows.size == before) rows += Row(name, raw)
        }
        return rows
    }

    private fun leaves(value: JsonElement, path: String, rows: MutableList<Row>) {
        if (value is JsonObject) {
            for ((key, inner) in value.entries.sortedBy { it.key }) leaves(inner, if (path.isEmpty()) key else "$path.$key", rows)
            return
        }
        if (path.isEmpty()) return
        rows += Row(path, when {
            value is JsonNull -> "null"
            value is JsonArray -> PhoneJson.write(value)
            value.text != null -> value.text!!
            value.bool != null -> value.bool.toString()
            else -> value.numeric?.let { if (Math.rint(it) == it) it.toLong().toString() else it.toString() } ?: (value as JsonPrimitive).content
        })
    }
}
