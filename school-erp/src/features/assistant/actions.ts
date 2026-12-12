'use server';

import { z } from 'zod';

import { listMemories } from '@/features/assistant/memory';
import { listMyThreads, loadThread } from '@/features/assistant/queries';
import { failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { getSession } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type {
  AssistantAudience,
  AssistantMemoryRow,
  AssistantMessageRow,
  AssistantThreadRow,
} from '@/types/database';

/**
 * Everything the panel does that is not asking a question.
 *
 * ── Why these do not go through `requirePage` ──────────────────────────────
 * Every one of them touches the CALLER'S OWN rows and nothing else — their
 * threads, their notes, their verdict on an answer they were given. There is no
 * page key that would mean anything here (0619's header explains why the
 * assistant has none), and `requirePage` would additionally redirect a portal
 * login, which holds no `role_id` at all. The authorisation is the row's owner,
 * enforced by RLS: a thread id belonging to somebody else matches nothing.
 *
 * All of them therefore check one thing — that there IS a session — and let the
 * database decide the rest.
 */

async function requireAnyLogin(): Promise<{ profileId: string; schoolId: string | null } | null> {
  const session = await getSession();
  if (!session) return null;
  return { profileId: session.userId, schoolId: session.profile.school_id ?? null };
}

const audienceSchema = z.enum(['staff', 'family', 'operator']);
const idSchema = z.string().uuid();

/** The conversation list in the panel's history drawer. */
export async function listAssistantThreads(
  audience: AssistantAudience,
): Promise<ActionResult<Pick<AssistantThreadRow, 'id' | 'title' | 'message_count' | 'last_message_at'>[]>> {
  const parsed = audienceSchema.safeParse(audience);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const who = await requireAnyLogin();
    if (!who) return failed(new Error('Your session has ended. Please sign in again.'));

    return ok(await listMyThreads(parsed.data));
  } catch (error) {
    return failed(error, { action: 'listAssistantThreads' });
  }
}

/** Re-opens one conversation. */
export async function openAssistantThread(threadId: string): Promise<
  ActionResult<{
    thread: AssistantThreadRow;
    messages: Pick<AssistantMessageRow, 'id' | 'seq' | 'role' | 'body' | 'tool_calls' | 'error' | 'created_at'>[];
  }>
> {
  const parsed = idSchema.safeParse(threadId);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const who = await requireAnyLogin();
    if (!who) return failed(new Error('Your session has ended. Please sign in again.'));

    const { thread, messages } = await loadThread(parsed.data);
    if (!thread) return failed(new Error('That conversation could not be found.'));

    return ok({
      thread,
      messages: messages.map((row) => ({
        id: row.id,
        seq: row.seq,
        role: row.role,
        body: row.body,
        tool_calls: row.tool_calls,
        error: row.error,
        created_at: row.created_at,
      })),
    });
  } catch (error) {
    return failed(error, { action: 'openAssistantThread' });
  }
}

/**
 * Deletes a conversation.
 *
 * A real delete, not an archive flag. A person clearing a conversation they
 * asked a private question in has to be able to actually remove it — and the
 * cascade takes its messages with it, which is the behaviour the delete policy
 * in 0619 was written for. The platform console loses it too; that is the
 * correct trade and it is why the console is for diagnosis rather than for
 * record-keeping.
 */
export async function deleteAssistantThread(threadId: string): Promise<ActionResult<null>> {
  const parsed = idSchema.safeParse(threadId);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const who = await requireAnyLogin();
    if (!who) return failed(new Error('Your session has ended. Please sign in again.'));

    const supabase = await createClient();
    const { error } = await supabase.from('assistant_threads').delete().eq('id', parsed.data);
    if (error) return failed(error, { action: 'deleteAssistantThread' });

    return ok(null);
  } catch (error) {
    return failed(error, { action: 'deleteAssistantThread' });
  }
}

const verdictSchema = z.object({
  messageId: idSchema,
  verdict: z.enum(['up', 'down']),
  /** What was wrong, when they say. It is read back into the next prompt. */
  note: z.string().trim().max(500).nullish(),
});

/**
 * Thumbs on one answer.
 *
 * ── Why this is not just a counter ────────────────────────────────────────
 * A thumbs-down WITH a note is the one signal in the whole feature that comes
 * from the person who knows whether the answer was right. `readCorrections` in
 * `learn.ts` reads the last few back into that person's next prompt, so the
 * same wrong shape of answer is not given to them twice. A rating with no note
 * still counts on the console; it just cannot teach anything.
 */
export async function rateAssistantAnswer(input: {
  messageId: string;
  verdict: 'up' | 'down';
  note?: string | null;
}): Promise<ActionResult<null>> {
  const parsed = verdictSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const who = await requireAnyLogin();
    if (!who) return failed(new Error('Your session has ended. Please sign in again.'));

    const supabase = await createClient();

    /*
      One verdict per person per answer — `unique (message_id, profile_id)` in
      0619, so a reader changing their mind updates rather than stacking.
      PostgREST needs the column list to resolve the conflict target.
    */
    const { error } = await supabase.from('assistant_feedback').upsert(
      {
        message_id: parsed.data.messageId,
        profile_id: who.profileId,
        school_id: who.schoolId,
        verdict: parsed.data.verdict,
        note: parsed.data.note?.trim() || null,
      },
      { onConflict: 'message_id,profile_id' },
    );

    if (error) return failed(error, { action: 'rateAssistantAnswer' });
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'rateAssistantAnswer' });
  }
}

/** What the assistant currently remembers about the caller — the whole list. */
export async function listAssistantMemories(): Promise<ActionResult<AssistantMemoryRow[]>> {
  try {
    const who = await requireAnyLogin();
    if (!who) return failed(new Error('Your session has ended. Please sign in again.'));

    return ok(await listMemories(who.profileId));
  } catch (error) {
    return failed(error, { action: 'listAssistantMemories' });
  }
}

/**
 * Removes one note.
 *
 * By id rather than by subject, unlike the model's own `forget` tool: the
 * person is looking at a list and pointing at a row, and matching their click
 * back to a string would delete the wrong note the moment two notes shared a
 * subject across schools.
 */
export async function forgetAssistantMemory(memoryId: string): Promise<ActionResult<null>> {
  const parsed = idSchema.safeParse(memoryId);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const who = await requireAnyLogin();
    if (!who) return failed(new Error('Your session has ended. Please sign in again.'));

    const supabase = await createClient();
    const { error } = await supabase.from('assistant_memories').delete().eq('id', parsed.data);
    if (error) return failed(error, { action: 'forgetAssistantMemory' });

    return ok(null);
  } catch (error) {
    return failed(error, { action: 'forgetAssistantMemory' });
  }
}
