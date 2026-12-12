import type { Metadata } from 'next';

import { canApprove, canEdit } from '@/lib/auth/permissions';
import { getAcademicYear } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { getMessageApprovalSettings } from '@/features/communication/approval-settings';
import { approvalRoutes } from '@/features/access/approval-actions';
import type { CommunicationApprovalEventRow, CommunicationRow } from '@/types/database';
import { ApprovalsWorkspace } from './approvals-workspace';

export const metadata: Metadata = { title: 'Message approvals' };

/**
 * The queue (0303).
 *
 * ── Why decided messages stay on the screen ───────────────────────────────
 * A queue that empties as it is worked leaves the approver with no way to
 * answer the only question they get asked afterwards — "what did you do with
 * the fee reminder?" — and no way to notice that a message they approved on
 * Monday has still not been sent. Both live in the tabs beside Waiting.
 *
 * ── Why everybody can open it ─────────────────────────────────────────────
 * An author needs to see where their own message got to, and being told "you
 * do not have permission to know" about their own words is the fastest way to
 * make a school switch approval off. The decision BUTTONS are what the approve
 * grant guards, and the actions behind them check it again.
 */
export default async function MessageApprovalsPage() {
  const session = await requirePage('communication');
  const supabase = await createClient();
  const access = { role: session.role, permissions: session.permissions };

  /**
   * The year the decided tabs are filed under (0509) — and why Waiting is not.
   *
   * A decision is a record of something that happened: "what did you do with
   * the fee reminder?" is always asked about a particular year, and Approved
   * and Rejected stacking every year together could not answer it. So both are
   * narrowed to the year in the header, like every other history on this site.
   *
   * Waiting is not a record, it is WORK. An approver who opened last year's
   * figures to check something and then came here must not be shown an empty
   * queue and conclude there is nothing to sign off — that is a notice that
   * never goes out, and nobody ever learns why. So a pending message is in the
   * queue whatever year is selected, which is also true in practice: one
   * composed this morning is filed under this year and could only vanish
   * because the reader had wandered off into another.
   */
  const year = await getAcademicYear();

  const queue = supabase
    .from('communications')
    .select('*')
    .in('approval_status', ['pending', 'approved', 'rejected']);

  const [{ data: messages }, state, routes] = await Promise.all([
    (year.selected
      ? queue.or(`approval_status.eq.pending,academic_session_id.eq.${year.selected.id}`)
      : queue)
      // Waiting first, then whatever was decided most recently — the queue is
      // read top-down and the thing to do belongs at the top of it.
      .order('submitted_at', { ascending: false, nullsFirst: false })
      .limit(150),
    getMessageApprovalSettings(supabase, session.schoolId),
    approvalRoutes(),
  ]);

  const rows = (messages ?? []) as CommunicationRow[];

  /**
   * Names, resolved here and passed as a map.
   *
   * `communications.created_by` points at `profiles`, and that join is refused
   * by RLS for a non-admin — the queue would silently lose the author for
   * exactly the people most likely to be reading it.
   */
  const routed = routes.ok ? (routes.data.message_send ?? []) : [];

  const peopleIds = [
    ...new Set(
      [
        ...rows.flatMap((row) => [row.created_by, row.submitted_by, row.approval_by]),
        // The named approvers too, even when they have decided nothing yet —
        // "waiting for Meera Nair" is the line an author actually wants, and
        // without this it would read "waiting for a named approver".
        ...routed,
      ].filter((id): id is string => Boolean(id)),
    ),
  ];

  const [{ data: people }, { data: events }] = await Promise.all([
    peopleIds.length
      ? supabase.from('profiles').select('id, full_name').in('id', peopleIds)
      : Promise.resolve({ data: [] as { id: string; full_name: string | null }[] }),
    rows.length
      ? supabase
          .from('communication_approval_events')
          .select('*')
          .in(
            'communication_id',
            rows.map((row) => row.id),
          )
          .order('created_at', { ascending: true })
      : Promise.resolve({ data: [] as CommunicationApprovalEventRow[] }),
  ]);

  const names = Object.fromEntries(
    (people ?? []).map((row) => [row.id, row.full_name ?? 'A colleague']),
  );

  return (
    <ApprovalsWorkspace
      messages={rows}
      events={(events ?? []) as CommunicationApprovalEventRow[]}
      names={names}
      settings={state.settings}
      configured={state.configured}
      namedApprovers={routed.map((id) => names[id] ?? 'a named approver')}
      viewerId={session.profile.id}
      canDecide={canApprove(access, 'communication')}
      canEdit={canEdit(access, 'communication')}
    />
  );
}
