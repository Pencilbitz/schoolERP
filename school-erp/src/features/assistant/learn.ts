import 'server-only';

import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';

import { assistantApiKey } from '@/features/assistant/config';
import type { AssistantCaller } from '@/features/assistant/context';
import { forgetFact, rememberFact } from '@/features/assistant/memory';
import { createClient } from '@/lib/supabase/server';

/**
 * The brain each person's assistant keeps, and how it gets better.
 *
 * ── Why there are two writers, not one ─────────────────────────────────────
 * `tools.ts` gives the model a `remember` tool, which covers the case where
 * somebody says something explicitly worth keeping — "I teach 7-B", "always
 * show me rupees without paise". That only fires when the model decides,
 * mid-answer, that it is worth a tool call, and most of what is learnable about
 * a person is never said that plainly.
 *
 * So every answered turn is ALSO read back here, once, by a short second
 * request that does nothing but ask: what did this exchange teach you about
 * this person that will still be true next week — and is anything you already
 * believe now wrong? That is the pass that makes the thing improve by being
 * used rather than only by being instructed.
 *
 * ── One brain per person ───────────────────────────────────────────────────
 * Notes are written against `profile_id` and RLS admits no other row (0619), so
 * two teachers at the same school build two separate brains and neither can
 * read the other's. That is not a privacy nicety bolted on — it is what makes
 * the notes usable at all: "my class" means a different class to each of them.
 *
 * ── What it is not allowed to keep ─────────────────────────────────────────
 * Facts about the SCHOOL's data — a fee balance, an attendance mark, a mark
 * sheet. Those are true for an hour and then wrong, and the assistant has tools
 * that read them live. The extraction prompt says so twice and the writer caps
 * what a note may be; a note that smells like a cached answer is dropped here
 * rather than quietly aged into a wrong one.
 *
 * ── Cost ──────────────────────────────────────────────────────────────────
 * One extra request per answered turn, at `effort: low`, with a 1,200-token
 * ceiling and a structured output — a fraction of the turn it follows. It runs
 * AFTER the answer has been streamed and persisted, so a slow or failed pass
 * costs nobody their answer; the stream is still open only so the panel can be
 * told the brain changed.
 */

/** What the extraction pass is allowed to come back with. */
const LEARNING = z.object({
  notes: z
    .array(
      z.object({
        kind: z.enum(['preference', 'fact', 'workflow']),
        subject: z.string().min(2).max(120),
        detail: z.string().min(2).max(600),
        /** The pass's own confidence. Below `KEEP_ABOVE` nothing is written. */
        confidence: z.number().min(0).max(1),
      }),
    )
    .max(4),
  drop: z.array(z.string().min(2).max(120)).max(4),
});

export type LearningResult = {
  kept: string[];
  dropped: string[];
};

/**
 * Only a note the pass is fairly sure about is kept.
 *
 * Set here rather than in the prompt because "be confident" is not a
 * threshold — it is a hope. A low bar fills a person's brain with things they
 * said once; this one is deliberately high enough that an ordinary question
 * teaches nothing, which is the correct outcome for most questions.
 */
const KEEP_ABOVE = 0.7;

/** The learning model's own ceiling. It writes four short notes at most. */
const LEARN_MAX_TOKENS = 1_200;

const SCHEMA = {
  type: 'object',
  properties: {
    notes: {
      type: 'array',
      maxItems: 4,
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['preference', 'fact', 'workflow'] },
          subject: { type: 'string' },
          detail: { type: 'string' },
          confidence: { type: 'number' },
        },
        required: ['kind', 'subject', 'detail', 'confidence'],
        additionalProperties: false,
      },
    },
    drop: { type: 'array', maxItems: 4, items: { type: 'string' } },
  },
  required: ['notes', 'drop'],
  additionalProperties: false,
} as const;

const INSTRUCTIONS = `You maintain one person's long-term notes inside a school management system.

You are given the last exchange between them and their assistant, plus the notes you already hold about them. Decide what, if anything, to change.

KEEP a note only when it is about THE PERSON and will still be true next week:
- how they want answers (units, brevity, language, rounding)
- their standing role or scope ("teaches 7-B", "handles LKG admissions", "father of two, usually means the younger")
- a task they repeat, and how they want it done

NEVER keep:
- anything you looked up about the school's data — a fee balance, an attendance mark, marks, a date that will pass. The assistant reads those live; a stored copy becomes a confident wrong answer.
- a one-off instruction that applied only to this question
- anything the person did not actually say or imply

DROP a subject you already hold when this exchange shows it is wrong or out of date — including when they corrected the assistant.

Most exchanges teach nothing. Returning empty lists is the normal, correct answer; do not invent a note to look useful. Set confidence below 0.7 for anything you are unsure of, and it will be discarded.`;

/**
 * Reads the exchange back and updates the person's notes.
 *
 * Returns what changed so the panel can say so — a brain that changes silently
 * is one nobody trusts, and the whole list is visible and deletable from the
 * panel for the same reason.
 */
export async function learnFromExchange(input: {
  caller: AssistantCaller;
  question: string;
  answer: string;
  /** Names only — what was read, not what came back. */
  toolsUsed: string[];
  existing: { subject: string; detail: string }[];
  messageId: string | null;
  model: string;
}): Promise<LearningResult | null> {
  const key = assistantApiKey();
  if (!key) return null;

  // Nothing to learn from a refusal, an error, or a one-word exchange.
  if (input.answer.trim().length < 40) return null;

  const client = new Anthropic({ apiKey: key });

  const held =
    input.existing.length > 0
      ? input.existing.map((note) => `- ${note.subject}: ${note.detail}`).join('\n')
      : '(none yet)';

  try {
    const response = await client.messages.create({
      model: input.model,
      max_tokens: LEARN_MAX_TOKENS,
      /* Thinking stays on (it is the default on this model family and the
         judgement here is the whole job) but at the lowest effort: this is a
         short classification, not a piece of reasoning worth paying for. */
      output_config: {
        effort: 'low',
        format: { type: 'json_schema', schema: SCHEMA },
      },
      system: INSTRUCTIONS,
      messages: [
        {
          role: 'user',
          content: [
            `Notes you already hold:\n${held}`,
            `They asked: ${input.question.slice(0, 1_500)}`,
            `The assistant answered: ${input.answer.slice(0, 2_500)}`,
            input.toolsUsed.length > 0
              ? `It read: ${input.toolsUsed.join(', ')}`
              : 'It answered without looking anything up.',
          ].join('\n\n'),
        },
      ],
    });

    if (response.stop_reason === 'refusal') return null;

    const text = response.content
      .filter((block): block is Anthropic.TextBlock => block.type === 'text')
      .map((block) => block.text)
      .join('');

    if (!text.trim()) return null;

    const parsed = LEARNING.safeParse(JSON.parse(text));
    if (!parsed.success) return null;

    const kept: string[] = [];
    const dropped: string[] = [];

    for (const note of parsed.data.notes) {
      if (note.confidence < KEEP_ABOVE) continue;
      const written = await rememberFact(
        input.caller.profileId,
        input.caller.schoolId,
        { kind: note.kind, subject: note.subject, detail: note.detail },
        input.messageId,
      );
      if (written.ok) kept.push(written.subject);
    }

    for (const subject of parsed.data.drop) {
      // Only a subject it actually holds — a drop list naming something that
      // was never there is the pass guessing, and deleting on a guess is how a
      // person loses a note they rely on.
      if (!input.existing.some((note) => note.subject.toLowerCase() === subject.toLowerCase())) {
        continue;
      }
      const removed = await forgetFact(input.caller.profileId, subject);
      if (removed.ok && removed.removed > 0) dropped.push(subject);
    }

    return { kept, dropped };
  } catch (error) {
    // A failed learning pass is a turn that taught nothing. It must never
    // surface as a failed ANSWER — the answer was already streamed and stored.
    console.warn('[assistant] learning pass failed:', error instanceof Error ? error.message : error);
    return null;
  }
}

/**
 * The other half of the loop: what this person has already told the assistant
 * it got wrong.
 *
 * A thumbs-down is the cheapest, most reliable signal there is, and until it is
 * read back it is only a figure on a console. The last few, with whatever the
 * person typed alongside, go into the prompt as corrections to honour — so the
 * same wrong shape of answer is not given to the same person twice.
 *
 * Deliberately capped and deliberately recent: an old complaint about a screen
 * that has since changed is noise, and a long list of grievances in a system
 * prompt makes an assistant that apologises instead of answering.
 */
export async function readCorrections(profileId: string): Promise<string[]> {
  const supabase = await createClient();

  // The note only — not an embed of the message it was left on. The answer that
  // earned the thumbs-down is in the transcript the model is already replaying,
  // and `Relationships: []` on these tables means PostgREST embeds are not
  // typed here anyway.
  const { data } = await supabase
    .from('assistant_feedback')
    .select('note, created_at')
    .eq('profile_id', profileId)
    .eq('verdict', 'down')
    .not('note', 'is', null)
    .order('created_at', { ascending: false })
    .limit(3);

  if (!data) return [];

  return data
    .map((row) => (row.note ?? '').trim())
    .filter((note) => note.length > 0)
    .map((note) => note.slice(0, 300));
}
