import 'server-only';

import { createClient } from '@/lib/supabase/server';

/**
 * What has happened to one exit, in the school's own view.
 *
 * ── Why this exists ───────────────────────────────────────────────────────
 * Cancelling a certificate and correcting a leaving date both write an audit
 * row, and until now the only thing that could read one was the platform
 * console at /master. So the school that cancelled TC0007 and issued TC0009 in
 * its place had no way to see that from the exit — the row simply showed the
 * new number, and the old one existed only somewhere a school operator cannot
 * reach.
 *
 * That matters most in exactly the case this was asked about: a child who
 * left, whose certificate was cancelled, and who came back. The roll is
 * correct either way — `clear_student_deactivation` sees to that — but "was a
 * certificate ever issued to this child, and what happened to it" is a
 * question about the past, and the past is only in the log.
 *
 * ── Why it reads with the CALLER's client ────────────────────────────────
 * `audit_logs` is already gated: its policy is this school's rows AND the
 * `audit_logs` grant. Reading it with the service role would hand the history
 * to anybody who can open an exit, which is a wider audience than the school
 * chose. A reader without the grant sees an empty list, which is the right
 * answer — not an error, and not somebody else's log.
 */

export interface ExitHistoryEntry {
  id: string;
  /** What was done, in the log's own vocabulary. */
  action: string;
  /** The sentence written at the time, including whoever's reason. */
  summary: string | null;
  /** The certificate number this entry was about, where it named one. */
  label: string | null;
  who: string | null;
  role: string | null;
  at: string;
}

export async function loadExitHistory(exitId: string): Promise<ExitHistoryEntry[]> {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from('audit_logs')
    .select('id, action, summary, entity_label, actor_name, actor_role, created_at')
    .eq('entity_type', 'student_exit')
    .eq('entity_id', exitId)
    .order('created_at', { ascending: false })
    .limit(50);

  // Silent on purpose: a reader without the grant is not an error to report on
  // a page about a child leaving, and the section simply does not appear.
  if (error) return [];

  return (data ?? []).map((row) => ({
    id: row.id,
    action: row.action,
    summary: row.summary,
    label: row.entity_label,
    who: row.actor_name,
    role: row.actor_role,
    at: row.created_at,
  }));
}
