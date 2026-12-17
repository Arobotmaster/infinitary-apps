package com.getinfinitary.kit

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * Message your first mate's ends over every order of reach, answer, loss and limit (part android-shortcuts of INF-10381's
 * approved plan: "Check the send's ends over every order of answer, loss and limit with a bounded check"). Each case runs
 * the real `PhoneShortcut.send` on virtual time against a computer that comes in reach at one moment and answers the one
 * send in one way after one delay. The expected answer of each case is worked out from the brief's words:
 *
 * - it says Sent only after the computer accepted;
 * - it says nothing was sent when the computer stayed out of reach, or the send failed before it left;
 * - it says to check before sending again when the message left and no answer came within the limit, or the answer was lost;
 * - it waits at most 15 seconds, and never queues or retries: the words go at most once, even after it answered.
 *
 * Reach and answer moments fall on a grid around the limit, both sides of it and on it. Where an end lands exactly on the
 * limit either answer is allowed, so those cases hold only the rules that bind both.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class PhoneShortcutSendRulesTest {
    @Before fun words() = EnglishWords.use()

    private enum class Answer { Accepts, Refuses, FailsBeforeLeaving, Lost, Never }

    private val limit = PhoneShortcut.SEND_LIMIT_MS

    /** When the computer comes in reach, in ms from the shortcut's start; null when it never does. */
    private val reachMoments: List<Long?> = listOf(0L, 100L, 7_000L, 14_900L, 15_000L, 20_000L, null)

    /** How long after the send the computer's answer comes. */
    private val answerDelays: List<Long> = listOf(0L, 50L, 100L, 5_000L, 15_000L, 20_000L)

    /** A computer the shortcut reaches: in reach from `reachAt`, answering the send after `delayMs` in the way `answer` says. */
    private class Computer(
        private val test: TestScope,
        private val outliving: CoroutineScope,
        private val reachAt: Long?,
        private val answer: Answer,
        private val delayMs: Long,
    ) : PhoneShortcut.Sender {
        var sends = 0
        var accepted = false

        override val canMessage: Boolean get() = reachAt != null && test.currentTime >= reachAt

        override fun send(words: String): Deferred<Unit> {
            sends += 1
            return outliving.async {
                if (answer == Answer.Never) awaitCancellation()
                delay(delayMs)
                when (answer) {
                    Answer.Accepts -> accepted = true
                    Answer.Refuses -> throw PhoneError.Refused(REFUSAL)
                    Answer.FailsBeforeLeaving -> throw PhoneError.Unavailable
                    Answer.Lost -> throw PhoneError.Unconfirmed
                    Answer.Never -> Unit
                }
            }
        }
    }

    @Test fun everyOrderOfReachAnswerAndLimitEndsAsTheRulesSay() {
        var cases = 0
        var strict = 0
        for (reachAt in reachMoments) for (answer in Answer.entries) for (delayMs in answerDelays) {
            cases += 1
            val case = "reach at $reachAt, $answer after $delayMs ms"
            runTest {
                // The app sends in its MainScope, a supervisor, so a failed send stays in its result and fails nothing else.
                val outliving = CoroutineScope(backgroundScope.coroutineContext + SupervisorJob(backgroundScope.coroutineContext[Job]))
                val computer = Computer(this, outliving, reachAt, answer, delayMs)
                var said: PhoneShortcut.Sent? = null
                var saidAt = -1L
                val shortcut = launch { said = PhoneShortcut.send(WORDS, computer); saidAt = currentTime }
                advanceTimeBy(limit + 1)
                runCurrent()
                val ended = said ?: error("$case: no answer by the limit")
                assertTrue(shortcut.isCompleted)
                assertTrue("$case: answered at $saidAt, after the limit", saidAt <= limit)
                // Long after the answer, nothing went again.
                advanceTimeBy(60_000)
                runCurrent()
                assertTrue("$case: sent ${computer.sends} times", computer.sends <= 1)

                // The rules that bind every case, the limit's own moments included.
                if (ended == PhoneShortcut.Sent.Accepted) assertTrue("$case: Sent without the computer accepting", computer.accepted)
                if (ended == PhoneShortcut.Sent.OutOfReach) {
                    assertTrue("$case: nothing-sent after the message left", computer.sends == 0 || answer == Answer.FailsBeforeLeaving)
                }
                if (ended == PhoneShortcut.Sent.Unconfirmed) assertEquals("$case: check-before-sending with nothing sent", 1, computer.sends)

                // Away from the limit's own moments, each case has one answer.
                val sentAt = reachAt?.takeIf { it < limit }
                val answeredAt = sentAt?.plus(delayMs)
                if (reachAt == limit || answeredAt == limit) return@runTest
                strict += 1
                val expected = when {
                    sentAt == null -> PhoneShortcut.Sent.OutOfReach
                    answer == Answer.Never || answeredAt!! > limit -> PhoneShortcut.Sent.Unconfirmed
                    answer == Answer.Accepts -> PhoneShortcut.Sent.Accepted
                    answer == Answer.Refuses -> PhoneShortcut.Sent.Refused(REFUSAL)
                    answer == Answer.FailsBeforeLeaving -> PhoneShortcut.Sent.OutOfReach
                    else -> PhoneShortcut.Sent.Unconfirmed
                }
                assertEquals(case, expected, ended)
                assertEquals("$case: sends", if (sentAt == null) 0 else 1, computer.sends)
                val expectedAt = if (sentAt == null || answer == Answer.Never || answeredAt!! > limit) limit else answeredAt
                assertEquals("$case: answered at", expectedAt, saidAt)
            }
        }
        // 7 reach moments, 5 ways to answer, 6 delays; a send in reach at the limit (30) or answered on it (10) leaves 170 with one answer.
        assertEquals(210, cases)
        assertEquals(170, strict)
    }

    // Words the computer could never take go nowhere and say why at once.
    @Test fun noWordsAndTooManyWordsAreNeverSent() = runTest {
        for ((words, expected) in listOf(
            "" to PhoneShortcut.Sent.NoWords,
            " \n\t " to PhoneShortcut.Sent.NoWords,
            "a".repeat(PhoneLimits.text + 1) to PhoneShortcut.Sent.TooLong,
        )) {
            val computer = Computer(this, backgroundScope, 0L, Answer.Accepts, 0L)
            assertEquals(expected, PhoneShortcut.send(words, computer))
            assertEquals(0, computer.sends)
            assertEquals(0L, currentTime)
        }
        val atTheLimit = Computer(this, backgroundScope, 0L, Answer.Accepts, 0L)
        assertEquals(PhoneShortcut.Sent.Accepted, PhoneShortcut.send("a".repeat(PhoneLimits.text), atTheLimit))
        assertEquals(1, atTheLimit.sends)
    }

    private companion object {
        const val WORDS = "Ask the harbour master when the night ferry sails."
        const val REFUSAL = "Changes are off while this phone only reads."
    }
}
