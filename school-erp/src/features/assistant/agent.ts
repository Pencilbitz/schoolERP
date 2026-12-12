import 'server-only';

import Anthropic from '@anthropic-ai/sdk';

import {
  ASSISTANT_DEFAULT_EFFORT,
  ASSISTANT_DEFAULT_MODEL,
  ASSISTANT_HISTORY_MESSAGES,
  ASSISTANT_MAX_TOKENS,
  ASSISTANT_TOOL_ROUNDS,
  assistantApiKey,
} from '@/features/assistant/config';
import type { AssistantCaller } from '@/features/assistant/context';
import { learnFromExchange, readCorrections } from '@/features/assistant/learn';
import { readMemories } from '@/features/assistant/memory';
import { buildSystem } from '@/features/assistant/prompt';
import { runTool, toolDefinitions, toolsFor } from '@/features/assistant/tools';
import { schoolToday } from '@/lib/school-time';
import { createClient } from '@/lib/supabase/server';
import type {
  AssistantAudience,
  AssistantEffort,
  AssistantSettingsRow,
  AssistantToolCall,
} from '@/types/database';

/**
 * One turn: the loop, the transcript, and the learning pass.
 *
 * ── Why this is a generator ────────────────────────────────────────────────
 * The route turns each yielded event into one NDJSON line. Keeping the loop
 * here and the framing there means this module has no idea it is being
 * streamed — which is what makes it readable, and what lets the learning pass
 * run as the last event rather than as a second request from the browser.
 *
 * ── What is persisted, and when ────────────────────────────────────────────
 * The question is written before the model is called, and the answer's row is
 * opened empty the moment the model starts speaking and completed when the
 * stream ends. A tab closed half way through therefore leaves a question and a
 * partial answer in the transcript rather than a question with nothing after
 * it — the difference between a thread somebody can make sense of later and one
 * that looks like the product lost their message.
 */

export type AssistantEvent =
  | { t: 'thread'; id: string }
  /** A summary of what it is working on, between tool calls. */
  | { t: 'think'; v: string }
  | { t: 'text'; v: string }
  | { t: 'tool'; name: string; ok?: boolean; ms?: number }
  | { t: 'done'; messageId: string | null; stop: string | null }
  | { t: 'learned'; kept: string[]; dropped: string[] }
  | { t: 'error'; v: string };

export interface TurnInput {
  caller: AssistantCaller;
  settings: Pick<
    AssistantSettingsRow,
    'is_enabled' | 'model' | 'effort' | 'daily_message_cap' | 'memory_enabled'
  >;
  question: string;
  threadId: string | null;
  pagePath: string | null;
  audience: AssistantAudience;
}

/**
 * The beta message shape, not the plain one.
 *
 * The loop calls `client.beta.messages.stream` (for the server-side refusal
 * fallback), and a beta response's content blocks are a WIDER union than the
 * stable `MessageParam` accepts — an advisor block has no stable equivalent. So
 * the history this builds has to be typed as the beta shape it is actually fed
 * back into, rather than cast at the one line that pushes an assistant turn.
 */
type Turn = Anthropic.Beta.BetaMessageParam;

export async function* runAssistantTurn(input: TurnInput): AsyncGenerator<AssistantEvent> {
  const key = assistantApiKey();
  if (!key) {
    yield { t: 'error', v: 'The assistant is not configured on this deployment.' };
    return;
  }

  const supabase = await createClient();
  const { caller, settings } = input;

  /* ── The daily stop ───────────────────────────────────────────────────────
     Counted per person, against their own rows, which RLS already narrows to
     them — so this is a cheap `head` count and not a privileged read. */
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);

  const { count } = await supabase
    .from('assistant_messages')
    .select('id', { count: 'exact', head: true })
    .eq('profile_id', caller.profileId)
    .eq('role', 'user')
    .gte('created_at', since.toISOString());

  if ((count ?? 0) >= settings.daily_message_cap) {
    yield {
      t: 'error',
      v: `You have reached today’s limit of ${settings.daily_message_cap} questions. It resets at midnight.`,
    };
    return;
  }

  /* ── The thread ─────────────────────────────────────────────────────────── */
  const thread = await openThread(input);
  if ('error' in thread) {
    yield { t: 'error', v: thread.error };
    return;
  }
  yield { t: 'thread', id: thread.id };

  /* ── What it knows, and what it has been told it got wrong ─────────────── */
  const [history, memories, corrections] = await Promise.all([
    readHistory(thread.id),
    readMemories(caller.profileId, caller.schoolId, settings.memory_enabled),
    readCorrections(caller.profileId),
  ]);

  const tools = toolsFor(caller, { memoryEnabled: settings.memory_enabled });
  const system = buildSystem({
    caller,
    memories,
    corrections,
    pagePath: input.pagePath,
    today: schoolToday(),
  });

  /* ── The question, recorded before it is answered ─────────────────────── */
  let seq = thread.nextSeq;
  const questionId = await writeMessage(input, thread.id, seq, {
    role: 'user',
    body: input.question,
  });
  seq += 1;

  const messages: Turn[] = [
    ...history,
    { role: 'user', content: input.question },
  ];

  const client = new Anthropic({ apiKey: key });
  const model = settings.model || ASSISTANT_DEFAULT_MODEL;
  const effort: AssistantEffort = settings.effort || ASSISTANT_DEFAULT_EFFORT;

  const startedAt = Date.now();
  const toolCalls: AssistantToolCall[] = [];
  let answer = '';
  let reasoning = '';
  let stopReason: string | null = null;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let answerId: string | null = null;

  try {
    for (let round = 0; round < ASSISTANT_TOOL_ROUNDS; round += 1) {
      const stream = client.beta.messages.stream({
        model,
        max_tokens: ASSISTANT_MAX_TOKENS,
        system,
        messages,
        tools: toolDefinitions(tools),
        /*
          Summarized rather than omitted — the default on this model family is
          to return thinking blocks with empty text, which to a reader watching
          a panel is a long pause before anything appears. The summary is what
          the panel shows as "Checking the fee card…", and it is a SUMMARY: the
          raw chain of thought is never returned by these models.
        */
        thinking: { type: 'adaptive', display: 'summarized' },
        output_config: { effort },
        /*
          A safety classifier can decline a request on this model. Without a
          fallback that is simply a dead end for the person asking; with it the
          API re-runs the same request on the recommended model inside the same
          call and answers. `'default'` rather than a pinned model so the choice
          follows the refusal category and does not become a migration the day
          that model is retired.
        */
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
      });

      for await (const event of stream) {
        if (event.type !== 'content_block_delta') continue;

        if (event.delta.type === 'text_delta') {
          answer += event.delta.text;
          yield { t: 'text', v: event.delta.text };
        } else if (event.delta.type === 'thinking_delta') {
          reasoning += event.delta.thinking;
          yield { t: 'think', v: event.delta.thinking };
        }
      }

      const message = await stream.finalMessage();
      stopReason = message.stop_reason ?? null;
      inputTokens += message.usage.input_tokens ?? 0;
      outputTokens += message.usage.output_tokens ?? 0;
      cacheReadTokens += message.usage.cache_read_input_tokens ?? 0;

      /* The answer's row is opened as soon as there is anything to keep. */
      if (!answerId && (answer.length > 0 || stopReason === 'refusal')) {
        answerId = await writeMessage(input, thread.id, seq, {
          role: 'assistant',
          body: answer,
          model,
          effort,
        });
        seq += 1;
      }

      if (stopReason === 'refusal') {
        answer =
          answer ||
          'I cannot answer that one. If it is about this school’s records, try asking it a different way.';
        break;
      }

      if (stopReason !== 'tool_use') break;

      /* ── The tools it asked for ──────────────────────────────────────────
         Every block is executed and EVERY result goes back in one user
         message. Splitting them across messages teaches the model to stop
         asking for several at once, which costs a round trip per lookup. */
      const requests = message.content.filter(
        (block): block is Anthropic.Beta.BetaToolUseBlock => block.type === 'tool_use',
      );

      if (requests.length === 0) break;

      messages.push({ role: 'assistant', content: message.content });

      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];

      for (const request of requests) {
        yield { t: 'tool', name: request.name };

        const args = (request.input ?? {}) as Record<string, unknown>;
        const at = Date.now();
        const outcome = await runTool(tools, request.name, args, caller);
        const ms = Date.now() - at;

        toolCalls.push({
          name: request.name,
          input: args as AssistantToolCall['input'],
          ok: outcome.ok,
          ms,
          ...(outcome.ok ? { rows: outcome.rows } : { error: outcome.error }),
        });

        yield { t: 'tool', name: request.name, ok: outcome.ok, ms };

        results.push({
          type: 'tool_result',
          tool_use_id: request.id,
          content: outcome.ok ? JSON.stringify(outcome.data) : outcome.error,
          /* A failed tool is reported AS a failure rather than dropped. The
             model can then say what it could not read; a dropped result makes
             it answer as though the lookup had succeeded and returned nothing. */
          ...(outcome.ok ? {} : { is_error: true }),
        });
      }

      messages.push({ role: 'user', content: results });
    }

    if (!answer.trim()) {
      answer =
        toolCalls.some((call) => !call.ok)
          ? 'I could not complete that lookup. Please try again in a moment.'
          : 'I do not have an answer for that one.';
    }

    answerId = await completeAnswer({
      input,
      threadId: thread.id,
      seq,
      answerId,
      body: answer,
      reasoning,
      toolCalls,
      model,
      effort,
      stopReason,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      latencyMs: Date.now() - startedAt,
    });

    yield { t: 'done', messageId: answerId, stop: stopReason };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The assistant could not answer.';
    console.error('[assistant] turn failed:', message);

    await completeAnswer({
      input,
      threadId: thread.id,
      seq,
      answerId,
      body: answer,
      reasoning,
      toolCalls,
      model,
      effort,
      stopReason,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      latencyMs: Date.now() - startedAt,
      error: message,
    });

    yield { t: 'error', v: friendlyFailure(error) };
    return;
  }

  /* ── The learning pass ────────────────────────────────────────────────────
     After `done`, so the panel has already unlocked and the reader is not
     waiting on it. Its own failures are swallowed inside `learnFromExchange`;
     a turn that teaches nothing is the normal case. */
  if (settings.memory_enabled && stopReason !== 'refusal') {
    const learned = await learnFromExchange({
      caller,
      question: input.question,
      answer,
      toolsUsed: [...new Set(toolCalls.filter((call) => call.ok).map((call) => call.name))],
      existing: memories.map((note) => ({ subject: note.subject, detail: note.detail })),
      messageId: answerId ?? questionId,
      model,
    });

    if (learned && (learned.kept.length > 0 || learned.dropped.length > 0)) {
      yield { t: 'learned', kept: learned.kept, dropped: learned.dropped };
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Transcript                                                                 */
/* -------------------------------------------------------------------------- */

async function openThread(
  input: TurnInput,
): Promise<{ id: string; nextSeq: number } | { error: string }> {
  const supabase = await createClient();

  if (input.threadId) {
    /*
      The thread is re-read rather than trusted.

      RLS already refuses somebody else's thread, so this is not the security
      check — it is the AUDIENCE check: a thread started in the parent portal
      must not be continued with the staff tool set by the same person after
      they sign in at the desk, because the transcript the model is shown would
      then be a family's and the tools would be the school's.
    */
    const { data } = await supabase
      .from('assistant_threads')
      .select('id, audience, message_count')
      .eq('id', input.threadId)
      .maybeSingle();

    if (!data) return { error: 'That conversation could not be found.' };
    if (data.audience !== input.audience) {
      return { error: 'That conversation belongs to a different part of the product.' };
    }
    return { id: data.id, nextSeq: data.message_count + 1 };
  }

  const { data, error } = await supabase
    .from('assistant_threads')
    .insert({
      profile_id: input.caller.profileId,
      school_id: input.caller.schoolId,
      audience: input.audience,
    })
    .select('id')
    .single();

  if (error || !data) return { error: 'The conversation could not be started.' };
  return { id: data.id, nextSeq: 1 };
}

/** The last few messages, oldest first — what the model replays. */
async function readHistory(threadId: string): Promise<Turn[]> {
  const supabase = await createClient();

  const { data } = await supabase
    .from('assistant_messages')
    .select('role, body')
    .eq('thread_id', threadId)
    .order('seq', { ascending: false })
    .limit(ASSISTANT_HISTORY_MESSAGES);

  if (!data) return [];

  /*
    Tool calls are NOT replayed, only the text either side of them.

    Replaying them would mean re-sending every row the tools returned — a fee
    card and a month of attendance per turn — to answer a follow-up that
    usually needs one figure. The model re-reads what it needs, which is also
    the only way the second answer is about today rather than about whatever
    the tool said an hour ago.
  */
  return data
    .reverse()
    .filter((row) => row.body.trim().length > 0)
    .map((row) => ({ role: row.role, content: row.body }) as Turn);
}

async function writeMessage(
  input: TurnInput,
  threadId: string,
  seq: number,
  fields: {
    role: 'user' | 'assistant';
    body: string;
    model?: string;
    effort?: string;
  },
): Promise<string | null> {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from('assistant_messages')
    .insert({
      thread_id: threadId,
      school_id: input.caller.schoolId,
      profile_id: input.caller.profileId,
      seq,
      role: fields.role,
      body: fields.body,
      model: fields.model ?? null,
      effort: fields.effort ?? null,
      page_path: input.pagePath,
    })
    .select('id')
    .single();

  if (error) {
    console.error('[assistant] could not write a message:', error.message);
    return null;
  }
  return data?.id ?? null;
}

/** Completes the answer's row — or opens it, when the model said nothing at all. */
async function completeAnswer(args: {
  input: TurnInput;
  threadId: string;
  seq: number;
  answerId: string | null;
  body: string;
  reasoning: string;
  toolCalls: AssistantToolCall[];
  model: string;
  effort: string;
  stopReason: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  latencyMs: number;
  error?: string;
}): Promise<string | null> {
  const supabase = await createClient();

  const payload = {
    body: args.body,
    reasoning: args.reasoning.trim() ? args.reasoning.slice(0, 8_000) : null,
    tool_calls: args.toolCalls,
    model: args.model,
    effort: args.effort,
    stop_reason: args.stopReason,
    input_tokens: args.inputTokens,
    output_tokens: args.outputTokens,
    cache_read_tokens: args.cacheReadTokens,
    latency_ms: args.latencyMs,
    error: args.error ?? null,
  };

  if (args.answerId) {
    const { error } = await supabase
      .from('assistant_messages')
      .update(payload)
      .eq('id', args.answerId);

    if (error) console.error('[assistant] could not complete the answer:', error.message);
    return args.answerId;
  }

  const { data, error } = await supabase
    .from('assistant_messages')
    .insert({
      thread_id: args.threadId,
      school_id: args.input.caller.schoolId,
      profile_id: args.input.caller.profileId,
      seq: args.seq,
      role: 'assistant',
      page_path: args.input.pagePath,
      ...payload,
    })
    .select('id')
    .single();

  if (error) console.error('[assistant] could not write the answer:', error.message);
  return data?.id ?? null;
}

/**
 * The sentence the reader sees when the API itself failed.
 *
 * Typed SDK errors rather than string matching, and three of them are worth
 * telling apart: a rate limit is "try again", a credential fault is "tell the
 * office", and anything else is a plain failure. Everything else collapses,
 * because a reader cannot act on the difference.
 */
function friendlyFailure(error: unknown): string {
  if (error instanceof Anthropic.RateLimitError) {
    return 'The assistant is busy right now. Please try again in a few seconds.';
  }
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return 'The assistant is not set up correctly on this deployment. Please tell the school office.';
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return 'The assistant could not be reached. Please check the connection and try again.';
  }
  return 'The assistant could not answer that. Please try again.';
}
