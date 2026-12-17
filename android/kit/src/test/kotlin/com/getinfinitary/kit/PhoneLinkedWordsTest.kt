package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * INF-13695, as the iPhone kit's `PhoneLinkedWordsTests` (INF-7045's plan, part 2): Android links a thread reply's
 * addresses exactly where the computer does. Each reading is a reply and the computer's own split of it
 * (`splitCardBodyUrls`, written by scripts/generate-phone-scene.ts).
 */
class PhoneLinkedWordsTest {
    @Test fun splitsEachReplyAsTheComputerDoes() {
        val readings = iosFixture("PhoneLinkedWords.generated.json").list
        assertTrue(readings.isNotEmpty())
        for (reading in readings) {
            val text = reading["text"].text!!
            val expected = reading["parts"].list.map {
                val value = it["value"].text!!
                if (it["type"].text == "url") PhoneLinkedWords.Part.Address(value) else PhoneLinkedWords.Part.Text(value)
            }
            assertEquals(text, expected, PhoneLinkedWords.parts(text))
        }
    }

    /**
     * The safe opener's own rule on addresses the split's readings hold none of, each with what the computer's URL parser
     * (`isSafeCardHref`) makes of it: a backslash ends the host, so the first is plain http to evil.example; an unclosed
     * bracket is no address; a closed one and localhost with a port are this device's own.
     */
    @Test fun opensOnlyWhatTheComputersParserReadsAsSafe() {
        assertFalse(PhoneLinkedWords.opens("http://evil.example\\@localhost"))
        assertFalse(PhoneLinkedWords.opens("http://[::1"))
        assertFalse(PhoneLinkedWords.opens("https://[::1"))
        assertTrue(PhoneLinkedWords.opens("http://[::1]:8080/x"))
        assertTrue(PhoneLinkedWords.opens("http://localhost:3000/a"))
    }

    /**
     * JavaScript's `\s`, which the computer's rule reads, is Unicode whitespace: a no-break space ends an address there,
     * and on Android, whose regular expressions refuse Java's Unicode-classes flag.
     */
    @Test fun endsAnAddressAtANoBreakSpaceAsTheComputerDoes() {
        assertEquals(
            listOf(
                PhoneLinkedWords.Part.Text("see "),
                PhoneLinkedWords.Part.Address("https://charts.example.org/north"),
                PhoneLinkedWords.Part.Text("\u00a0now"),
            ),
            PhoneLinkedWords.parts("see https://charts.example.org/north\u00a0now"),
        )
    }
}
