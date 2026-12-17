package com.getinfinitary.kit

/**
 * A card thread's reply split at the addresses it writes as words, as the computer splits it (`splitCardBodyUrls` in
 * src/shared/linkify.ts) and the iPhone kit's `PhoneLinkedWords` does. The pattern, punctuation and hosts are the
 * computer's own, generated into [PhoneAddressRule]; the trimming and opener logic are twins of
 * `trimTrailingUrlPunctuation` and `isSafeCardHref`, held to the computer's split of the same replies by
 * `PhoneLinkedWordsTest`.
 */
object PhoneLinkedWords {
    sealed interface Part {
        data class Text(val value: String) : Part
        data class Address(val value: String) : Part
    }

    /** The reply's words in order, each address the opener takes a part of its own; positions count UTF-16 units. */
    fun parts(text: String): List<Part> {
        val parts = mutableListOf<Part>()
        var cursor = 0
        val matcher = pattern.matcher(text)
        while (matcher.find()) {
            val start = matcher.start()
            val raw = matcher.group()
            val address = trimmed(raw)
            if (address.isEmpty() || !opens(address)) continue
            if (start > cursor) parts += Part.Text(text.substring(cursor, start))
            parts += Part.Address(address)
            cursor = start + address.length
        }
        if (cursor < text.length) parts += Part.Text(text.substring(cursor))
        return parts
    }

    // JavaScript's `\s` is Unicode whitespace and Java's is ASCII. Android refuses Java's UNICODE_CHARACTER_CLASS flag,
    // so the rule's `\s`, which stands only inside a bracketed class, becomes JavaScript's own whitespace spelled out.
    private val pattern = java.util.regex.Pattern.compile(
        PhoneAddressRule.pattern.replace("\\s", JS_SPACE), java.util.regex.Pattern.CASE_INSENSITIVE,
    )

    private const val JS_SPACE = "\\t\\n\\x0B\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff"

    /** The address without the sentence's punctuation after it, and without a closing bracket it never opened. */
    internal fun trimmed(raw: String): String {
        var address = raw
        while (address.isNotEmpty()) {
            val last = address.last()
            val opener = PhoneAddressRule.closers[last]
            if (!(PhoneAddressRule.trailing.contains(last) || (opener != null && unmatched(address, opener, last)))) break
            address = address.dropLast(1)
        }
        return address
    }

    private fun unmatched(value: String, open: Char, close: Char): Boolean {
        var depth = 0
        for (character in value) if (character == open) depth++ else if (character == close) depth--
        return depth < 0
    }

    /**
     * The safe opener's rule and the thread's length cap: any https address, and http only to this device's own loopback
     * names. The length counts UTF-16 units, as the computer's string length does.
     */
    fun opens(address: String): Boolean {
        if (address.length > PhoneAddressRule.openMax) return false
        val schemeEnd = address.indexOf("://").takeIf { it > 0 } ?: return false
        val scheme = address.substring(0, schemeEnd).lowercase()
        // A web address's authority ends where its path starts, and the computer's URL parser starts a path at a backslash
        // too, so `http://evil.example\@localhost` reaches evil.example, never localhost.
        val authority = address.substring(schemeEnd + 3).takeWhile { it != '/' && it != '\\' && it != '?' && it != '#' }.substringAfterLast('@')
        // A bracket that never closes is no address at all, which the computer refuses to open.
        if (authority.startsWith("[") && !authority.contains(']')) return false
        val host = (if (authority.startsWith("[")) authority.substringBefore(']') + "]" else authority.substringBefore(':')).lowercase()
        if (host.isEmpty() || host == "[]") return false
        if (scheme == "https") return true
        return scheme == "http" && (host in PhoneAddressRule.loopbackHosts || host.endsWith(PhoneAddressRule.localhostSuffix))
    }
}
