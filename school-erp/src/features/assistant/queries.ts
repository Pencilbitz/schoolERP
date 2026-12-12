import 'server-only';

import { createClient } from '@/lib/supabase/server';
import type {
  AssistantAudience,
  AssistantMessageRow,
  AssistantThreadRow,
  AssistantUsageRow,
} from '@/types/database';

/**
 * Readers for the panel's own history and for the platform console.
 *
 * Every one of these is RLS-bound: the panel's queries come back narrowed to
 * the caller's own rows because `assistant_threads_read` admits no others, and
 * the console's come back across every tenant because the same policy admits
 * `is_super_admin()`. One set of readers, two answers, no privileged client —
 * which is why there is no `p_school` argument anywhere in this file to be
 * forged.
 */

/** The conversation list in the panel's sidebar. */
export async function listMyThreads(
  audience: AssistantAudience,
  limit = 20,
): Promise<Pick<AssistantThreadRow, 'id' | 'title' | 'message_count' | 'last_message_at'>[]> {
  const supabase = await createClient();

  const { data } = await supabase
    .from('assistant_threads')
    .select('id, title, message_count, last_message_at')
    .eq('audience', audience)
    .is('archived_at', null)
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(limit);

  return data ?? [];
}

/** One conversation, oldest message first — what the panel re-opens. */
export async function loadThread(threadId: string): Promise<{
  thread: AssistantThreadRow | null;
  messages: AssistantMessageRow[];
}> {
  const supabase = await createClient();

  const [{ data: thread }, { data: messages }] = await Promise.all([
    supabase.from('assistant_threads').select('*').eq('id', threadId).maybeSingle(),
    supabase
      .from('assistant_messages')
      .select('*')
      .eq('thread_id', threadId)
      .order('seq', { ascending: true }),
  ]);

  return { thread: thread ?? null, messages: messages ?? [] };
}

/* -------------------------------------------------------------------------- */
/* The platform console                                                       */
/* -------------------------------------------------------------------------- */

export interface ConsoleThread {
  id: string;
  school_id: string | null;
  schoolName: string;
  audience: AssistantAudience;
  title: string;
  message_count: number;
  last_message_at: string | null;
  created_at: string;
  /** Who had the conversation. A name, because an operator cannot look a uuid up. */
  who: string;
  /** Answers on this thread that failed outright. */
  failures: number;
  /** Answers a safety classifier declined. */
  refusals: number;
  /** Thumbs-down left on this thread. */
  complaints: number;
}

export const CONSOLE_THREAD_CAP = 100;

/**
 * Every conversation, newest first, across every tenant.
 *
 * ── Why the names are resolved separately ──────────────────────────────────
 * `assistant_threads` has no embedded relationship declared (`Relationships:
 * []`), and an operator reading tenant tables through a PostgREST embed is the
 * shape that has bitten this console before: operators hold `school_id = null`,
 * so anything behind `apply_tenant_rls` comes back empty for them. `schools`
 * and `profiles` both admit a super admin by their own policies, so the two
 * lookups are explicit, batched, and obviously scoped.
 */
export async function listConsoleThreads(filters: {
  schoolId?: string;
  audience?: AssistantAudience;
  /** Only threads carrying a failure, a refusal or a thumbs-down. */
  troubleOnly?: boolean;
  search?: string;
} = {}): Promise<ConsoleThread[]> {
  const supabase = await createClient();

  let query = supabase
    .from('assistant_threads')
    .select('id, school_id, profile_id, audience, title, message_count, last_message_at, created_at')
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(CONSOLE_THREAD_CAP);

  if (filters.schoolId) query = query.eq('school_id', filters.schoolId);
  if (filters.audience) query = query.eq('audience', filters.audience);
  if (filters.search && filters.search.trim().length >= 2) {
    query = query.ilike('title', `%${filters.search.trim()}%`);
  }

  const { data: threads } = await query;
  if (!threads || threads.length === 0) return [];

  const threadIds = threads.map((row) => row.id);
  const schoolIds = [...new Set(threads.map((row) => row.school_id).filter(Boolean))] as string[];
  const profileIds = [...new Set(threads.map((row) => row.profile_id))];

  const [{ data: schools }, { data: people }, { data: messages }, { data: feedback }] =
    await Promise.all([
      schoolIds.length > 0
        ? supabase.from('schools').select('id, name').in('id', schoolIds)
        : Promise.resolve({ data: [] as { id: string; name: string }[] }),
      supabase.from('profiles').select('id, full_name, email').in('id', profileIds),
      supabase
        .from('assistant_messages')
        .select('thread_id, error, stop_reason')
        .in('thread_id', threadIds),
      supabase.from('assistant_feedback').select('message_id, verdict').eq('verdict', 'down'),
    ]);

  const schoolName = new Map((schools ?? []).map((row) => [row.id, row.name]));
  const personName = new Map(
    (people ?? []).map((row) => [row.id, row.full_name ?? row.email ?? 'Unknown']),
  );

  const failures = new Map<string, number>();
  const refusals = new Map<string, number>();
  for (const row of messages ?? []) {
    if (row.error) failures.set(row.thread_id, (failures.get(row.thread_id) ?? 0) + 1);
    if (row.stop_reason === 'refusal') {
      refusals.set(row.thread_id, (refusals.get(row.thread_id) ?? 0) + 1);
    }
  }

  const complaints = new Map<string, number>();
  if (feedback && feedback.length > 0) {
    const { data: rated } = await supabase
      .from('assistant_messages')
      .select('id, thread_id')
      .in(
        'id',
        feedback.map((row) => row.message_id),
      );

    for (const row of rated ?? []) {
      complaints.set(row.thread_id, (complaints.get(row.thread_id) ?? 0) + 1);
    }
  }

  const rows: ConsoleThread[] = threads.map((row) => ({
    id: row.id,
    school_id: row.school_id,
    schoolName: row.school_id ? (schoolName.get(row.school_id) ?? 'Unknown school') : 'Platform',
    audience: row.audience,
    title: row.title,
    message_count: row.message_count,
    last_message_at: row.last_message_at,
    created_at: row.created_at,
    who: personName.get(row.profile_id) ?? 'Unknown',
    failures: failures.get(row.id) ?? 0,
    refusals: refusals.get(row.id) ?? 0,
    complaints: complaints.get(row.id) ?? 0,
  }));

  return filters.troubleOnly
    ? rows.filter((row) => row.failures > 0 || row.refusals > 0 || row.complaints > 0)
    : rows;
}

/** The figures the console leads with, over the window it is showing. */
export interface ConsoleSummary {
  questions: number;
  answers: number;
  failures: number;
  refusals: number;
  people: number;
  schools: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  byDay: { day: string; questions: number }[];
}

export async function readConsoleSummary(days = 14): Promise<ConsoleSummary> {
  const supabase = await createClient();
  const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

  const { data } = await supabase
    .from('vw_assistant_usage')
    .select('*')
    .gte('day', since)
    .order('day', { ascending: true });

  const rows: AssistantUsageRow[] = data ?? [];

  const byDay = new Map<string, number>();
  for (const row of rows) {
    byDay.set(row.day, (byDay.get(row.day) ?? 0) + Number(row.questions ?? 0));
  }

  return {
    questions: sum(rows, (row) => row.questions),
    answers: sum(rows, (row) => row.answers),
    failures: sum(rows, (row) => row.failures),
    refusals: sum(rows, (row) => row.refusals),
    /*
      A sum of per-day distinct counts, which over-counts anybody who asked on
      more than one day. Said here rather than left to be discovered: the
      figure answers "how much is this being used" and not "how many people
      use it", and the view cannot give the second without a second query.
    */
    people: sum(rows, (row) => row.people),
    schools: new Set(rows.map((row) => row.school_id).filter(Boolean)).size,
    inputTokens: sum(rows, (row) => row.input_tokens),
    outputTokens: sum(rows, (row) => row.output_tokens),
    cacheReadTokens: sum(rows, (row) => row.cache_read_tokens),
    byDay: [...byDay.entries()].map(([day, questions]) => ({ day, questions })),
  };
}

function sum(
  rows: AssistantUsageRow[],
  pick: (row: AssistantUsageRow) => number | null | undefined,
): number {
  return rows.reduce((total, row) => total + Number(pick(row) ?? 0), 0);
}
