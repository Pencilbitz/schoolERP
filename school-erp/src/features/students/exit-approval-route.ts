import 'server-only';

import type { ApproverCandidate } from '@/features/access/approval-actions';
import type { createClient } from '@/lib/supabase/server';

export interface ExitApprovalRoute {
  /** Ids on the `student_exit` route today. Empty: anyone with the approve grant. */
  named: string[];
  /** Everybody holding the approve grant on students — who may be named. */
  candidates: ApproverCandidate[];
  /**
   * Named people who no longer hold the grant, or have left. The route — and
   * so the database guard — still waits on them, so the card flags them for
   * removal rather than hiding them.
   */
  stranded: { id: string; name: string }[];
  /** Everyone named, by name, in route order: for screens that only say who. */
  namedNames: string[];
}

/**
 * Who decides a child's exit, and who could.
 *
 * One reader for the two screens that carry the approver picker — Settings →
 * Exits & certificates and the Students setup walk — so they cannot show a
 * school two different routes.
 *
 * Candidates come from the `approval_candidates` RPC directly rather than the
 * `approvalCandidates` action, which is gated on the settings grant: a students
 * clerk who can see this card should still see who could be named, even when
 * only an administrator may name them.
 */
export async function loadExitApprovalRoute(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
): Promise<ExitApprovalRoute> {
  const [{ data: route }, { data: candidateRows }] = await Promise.all([
    supabase
      .from('approval_routes')
      .select('approver_ids')
      .eq('school_id', schoolId)
      .eq('action_key', 'student_exit')
      .maybeSingle(),
    supabase.rpc('approval_candidates', { p_school_id: schoolId, p_page_key: 'students' }),
  ]);

  const named = route?.approver_ids ?? [];
  const candidates: ApproverCandidate[] = (candidateRows ?? []).map((row) => ({
    id: row.id,
    name: row.full_name ?? row.email ?? 'Unnamed account',
    isAdmin: row.is_admin,
  }));

  const strandedIds = named.filter((id) => !candidates.some((person) => person.id === id));
  const { data: strandedProfiles } = strandedIds.length
    ? await supabase.from('profiles').select('id, full_name, email').in('id', strandedIds)
    : { data: [] };

  const stranded = strandedIds.map((id) => {
    const row = (strandedProfiles ?? []).find((profile) => profile.id === id);
    return { id, name: row?.full_name ?? row?.email ?? 'A removed account' };
  });

  const nameOf = (id: string) =>
    candidates.find((person) => person.id === id)?.name ??
    stranded.find((person) => person.id === id)?.name ??
    'A removed account';

  return { named, candidates, stranded, namedNames: named.map(nameOf) };
}
