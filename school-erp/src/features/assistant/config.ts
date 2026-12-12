import 'server-only';

import type { AssistantEffort } from '@/types/database';

/**
 * The assistant's fixed numbers, and the one credential it needs.
 *
 * ── Why the feature is optional at the deployment level ────────────────────
 * Same shape as Firebase and GlitchTip in this project: with no
 * `ANTHROPIC_API_KEY` the assistant is never initialised, no launcher is
 * rendered on any shell, and `/api/assistant/chat` refuses with a sentence that
 * says why. A checkout that has not set the key behaves exactly as it did
 * before the feature existed — which is what makes it safe to ship into a
 * repository four schools are already running on.
 */

/** The model a school gets unless `assistant_settings.model` says otherwise. */
export const ASSISTANT_DEFAULT_MODEL = 'claude-opus-5';

/**
 * How hard it thinks, by default.
 *
 * `low` because these are lookups against one school's data behind tools that
 * have already decided what may be read — the depth that helps a long
 * refactor does not help "what is 7-B's attendance today", and the reader is
 * waiting. A school that wants more can raise it; the column is there.
 */
export const ASSISTANT_DEFAULT_EFFORT: AssistantEffort = 'low';

/**
 * The output ceiling for one turn — thinking AND answer, which share it.
 *
 * Thinking is on by default on this model family, so a tight ceiling does not
 * buy a shorter answer, it buys a TRUNCATED one: the budget goes on reasoning
 * and the reply stops mid-sentence. 16k leaves room for both at `low` effort
 * and is well inside the SDK's non-streaming timeout, which this path does not
 * rely on anyway — every request streams.
 */
export const ASSISTANT_MAX_TOKENS = 16_000;

/**
 * How many times one question may come back for more data.
 *
 * Each round is another model request, so this is the stop against a loop that
 * keeps asking and never answers. Five is generous for the shape of question
 * this assistant gets — "the fees, then the receipts, then the dates" is three.
 */
export const ASSISTANT_TOOL_ROUNDS = 5;

/** Earlier messages replayed to the model. Beyond this the thread is trimmed. */
export const ASSISTANT_HISTORY_MESSAGES = 16;

/** Durable notes loaded into one prompt, most-used first. */
export const ASSISTANT_MEMORY_BUDGET = 12;

/** Characters one question may carry. A pasted spreadsheet is not a question. */
export const ASSISTANT_QUESTION_MAX = 2_000;

/** Rows any one tool may hand back, so a tool result cannot fill the window. */
export const ASSISTANT_TOOL_ROWS = 50;

/**
 * The credential, or null.
 *
 * Read through a function rather than a module constant so a key added to the
 * environment takes effect on the next request instead of at the next boot —
 * which matters on Vercel, where a changed environment variable is a redeploy,
 * and matters in dev, where it is a saved `.env.local`.
 */
export function assistantApiKey(): string | null {
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  return key && key.length > 0 ? key : null;
}

/** Whether this deployment can answer at all. The launcher asks before rendering. */
export function assistantReady(): boolean {
  return assistantApiKey() !== null;
}
