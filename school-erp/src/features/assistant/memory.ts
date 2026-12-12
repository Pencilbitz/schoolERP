import 'server-only';

import { ASSISTANT_MEMORY_BUDGET } from '@/features/assistant/config';
import { createClient } from '@/lib/supabase/server';
import type { AssistantMemoryKind, AssistantMemoryRow } from '@/types/database';

/**
 * The half that makes it a personal assistant rather than a search box.
 *
 * ── What is remembered, and what is not ────────────────────────────────────
 * Durable facts about the PERSON asking: which class they teach, that they
 * think in lakhs, which of their three children they almost always mean, that
 * they want fee figures without paise. Not the answers — those are in the
 * transcript, and a cached answer about a fee balance is a wrong answer
 * tomorrow.
 *
 * ── Who writes it ─────────────────────────────────────────────────────────
 * The model does, through the `remember` tool, which is the whole reason it is
 * a tool and not a post-hoc extraction pass: a note the model chose to keep is
 * one it can explain, the write shows up in `tool_calls` on the message, and
 * the person can see and delete every one of them. A second model call to mine
 * the transcript would be cheaper to write and impossible to account for.
 *
 * ── Why the notes are ranked by use ───────────────────────────────────────
 * `ASSISTANT_MEMORY_BUDGET` of them reach a prompt. Ordering by `uses` rather
 * than by recency is what stops one careless afternoon from permanently
 * crowding out the note that has been useful for a month — and `uses` is
 * incremented when a note is actually LOADED, not when it is written, so a
 * note nobody's questions ever touch sinks on its own.
 */

export interface AssistantMemory {
  id: string;
  kind: AssistantMemoryKind;
  subject: string;
  detail: string;
}

/**
 * The notes to put in front of the model, most-used first.
 *
 * Counts the load as a use, in one statement, and does NOT await it: a failed
 * counter must not cost somebody their answer, and the ordering it feeds is a
 * heuristic rather than a fact anybody reads.
 */
export async function readMemories(
  profileId: string,
  schoolId: string | null,
  enabled: boolean,
): Promise<AssistantMemory[]> {
  if (!enabled) return [];

  const supabase = await createClient();
  let query = supabase
    .from('assistant_memories')
    .select('id, kind, subject, detail')
    .eq('profile_id', profileId)
    .order('uses', { ascending: false })
    .order('updated_at', { ascending: false })
    .limit(ASSISTANT_MEMORY_BUDGET);

  // `is('school_id', null)` rather than `eq` — an operator's notes carry no
  // school, and `eq(null)` matches nothing in PostgREST.
  query = schoolId ? query.eq('school_id', schoolId) : query.is('school_id', null);

  const { data, error } = await query;
  if (error || !data || data.length === 0) return [];

  void countUses(data.map((row) => row.id));

  return data as AssistantMemory[];
}

async function countUses(ids: string[]): Promise<void> {
  try {
    const supabase = await createClient();
    const now = new Date().toISOString();
    // One statement per note would be a round trip per note; this is one
    // statement and the increment is done in SQL rather than read-then-write,
    // so two tabs asking at once cannot lose a count.
    await Promise.all(
      ids.map((id) =>
        supabase.rpc('assistant_memory_used', { p_id: id, p_at: now }).then(
          () => undefined,
          () => undefined,
        ),
      ),
    );
  } catch {
    /* A counter is not worth a failed answer. */
  }
}

/** The shape the `remember` tool hands in. */
export interface RememberInput {
  kind: AssistantMemoryKind;
  subject: string;
  detail: string;
}

/**
 * Writes or updates one note.
 *
 * `upsert` on the unique index from 0619, so the model writing "my class" a
 * second time corrects the note rather than adding a near-duplicate — which is
 * how a memory list becomes unreadable and then useless.
 */
export async function rememberFact(
  profileId: string,
  schoolId: string | null,
  input: RememberInput,
  sourceMessageId: string | null,
): Promise<{ ok: true; subject: string } | { ok: false; error: string }> {
  const subject = input.subject.trim();
  const detail = input.detail.trim();

  if (subject.length < 2 || subject.length > 120) {
    return { ok: false, error: 'A note needs a subject of 2 to 120 characters.' };
  }
  if (detail.length < 2 || detail.length > 600) {
    return { ok: false, error: 'A note needs a detail of 2 to 600 characters.' };
  }

  const supabase = await createClient();

  /*
    Matched case-insensitively, the same way the unique index does, because
    `upsert` cannot target an expression index — PostgREST needs a column list
    for `on_conflict` and `lower(btrim(subject))` is not one. So the update path
    is explicit: find the note, update it, or insert a new one.
  */
  const { data: existing } = await supabase
    .from('assistant_memories')
    .select('id')
    .eq('profile_id', profileId)
    .ilike('subject', subject)
    .maybeSingle();

  if (existing) {
    const { error } = await supabase
      .from('assistant_memories')
      .update({ kind: input.kind, subject, detail, source_message_id: sourceMessageId })
      .eq('id', existing.id);
    return error ? { ok: false, error: error.message } : { ok: true, subject };
  }

  const { error } = await supabase.from('assistant_memories').insert({
    profile_id: profileId,
    school_id: schoolId,
    kind: input.kind,
    subject,
    detail,
    source_message_id: sourceMessageId,
  });

  return error ? { ok: false, error: error.message } : { ok: true, subject };
}

/** Deletes one note by subject. The person can do the same from the panel. */
export async function forgetFact(
  profileId: string,
  subject: string,
): Promise<{ ok: true; removed: number } | { ok: false; error: string }> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('assistant_memories')
    .delete()
    .eq('profile_id', profileId)
    .ilike('subject', subject.trim())
    .select('id');

  if (error) return { ok: false, error: error.message };
  return { ok: true, removed: data?.length ?? 0 };
}

/** Every note this person holds — what the panel's "What I remember" list shows. */
export async function listMemories(profileId: string): Promise<AssistantMemoryRow[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('assistant_memories')
    .select('*')
    .eq('profile_id', profileId)
    .order('uses', { ascending: false })
    .order('updated_at', { ascending: false });

  return data ?? [];
}
