import type { Metadata } from 'next';

import { ShieldCheck } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { canApprove, canView } from '@/lib/auth/permissions';
import { requireTenant } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { getLeaveDocumentsFor, type LeaveDocument } from '@/features/leave/attachments';
import { LeaveApprovals } from '@/features/leave/leave-approvals';
import { dayCount, leaveDateRange, LeaveStatusChip } from '@/features/leave/leave-display';
import { LeaveRequestRowButton } from '@/features/leave/leave-request-dialog';
import { PersonAvatar } from '@/features/leave/person-avatar';
import {
  getAllPendingRequests,
  getLeaveBalancesFor,
  getMyStaffId,
  getRecentlyDecided,
  getRequestsAwaitingMe,
  type LeaveRequestWithNames,
} from '@/features/leave/queries';
import { formatRelative } from '@/lib/format';

export const metadata: Metadata = { title: 'Leave Approvals' };

/**
 * The heading over each block, with the number of rows under it.
 *
 * The same shape as the students' approvals screen: two sections whose titles
 * used to be "Awaiting your decision" and "All other pending requests" — both
 * of which describe the page rather than the block, and neither of which says
 * how many. A count on the heading is what lets somebody decide whether to
 * scroll before they start scrolling.
 */
function SectionHeading({
  title,
  hint,
  count,
  unit = 'waiting',
}: {
  title: string;
  hint: string;
  count: number;
  unit?: string;
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <div>
        <h2 className="text-sm font-semibold tracking-tight">{title}</h2>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
      <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium tabular-nums text-muted-foreground">
        {count} {unit}
      </span>
    </div>
  );
}

/**
 * ── Why this page does not sit behind `leave_management` ─────────────────────
 * Because being the approver a request is WAITING ON is not administering the
 * leave module, and the two were conflated here until 2026-11-25 — the same
 * wall, on the staff queue, that `students/leave/approvals` had taken down a
 * day earlier and that `/staff/leave` itself had taken down for the apply
 * form.
 *
 * `requirePage('leave_management')` guarded the whole route, and `requirePage`
 * REDIRECTS: a reporting head, a department head or a `staff`-strategy named
 * approver who holds no HR key was sent to `/dashboard?denied=leave_management`
 * when they opened the queue their own name was in. `starting_role_grants()`
 * (0482) gives the Teacher role no `leave_management` row at all, so on every
 * school built from the template a request routed to a non-HR head stalled for
 * ever in the browser — while the phone decided it happily, because 0591's
 * `leave_queue_staff()` and 0262's `decide_leave_approval` both authorise on
 * the CHAIN ROW rather than on a page key.
 *
 * Nothing is widened by dropping it. `leave_requests_select` (0170) already
 * lets a named approver read the requests their name is on — that policy exists
 * for exactly this person, "somebody named at level 2 who holds no HR grant
 * still has to be able to OPEN what they are being asked to decide" — and
 * `leave_request_approvals_select` does the same for the chain. The school-wide
 * "Everyone else" section below still requires the grant, and
 * `decide_leave_approval` re-checks the level either way. What this page now
 * decides is WHAT IS ON IT.
 *
 * ── Two things an approver without the HR key needed, and where they went ────
 * Both were outside this route and both have since been fixed, so neither is a
 * caveat on this page any more. `withNames` (features/leave/queries) resolved
 * the applicant from the `staff` table, which selects behind the `staff` page
 * key, and every applicant read "Unknown staff" for a Teacher approver — it now
 * falls back to 0591's `leave_queue_staff()` definer for the names the table
 * read could not return. And `decideLeaveRequest` asked for
 * `requirePage('leave_management','view')`, which redirected the very person
 * this gate was opened for; it opens on `requireTenant()` now and leaves who
 * may decide to `decide_leave_approval`.
 */
export default async function LeaveApprovalsPage() {
  const session = await requireTenant();
  const supabase = await createClient();

  // Through 0583's definer, not the `staff` table: `staff_select` wants the
  // `staff` page key, which a Teacher does not hold either, so a named approver
  // reading her OWN row got null back — and that null was then read as "no
  // queue", which would have kept the screen empty even with the gate open.
  const myStaffId = await getMyStaffId(supabase);

  const ctx = { role: session.role, permissions: session.permissions };
  /*
   * `approve`, not `edit || approve`.
   *
   * The "Everyone else" block below is the OVERRIDE queue, and the override
   * branch of `decide_leave_approval` (0262:609) tests `approve` specifically.
   * Reading it as "edit or approve" handed the whole school's pending queue,
   * with live Approve and Refuse buttons, to a custom role carrying
   * `leave_management` view+edit and no approve — and every one of those
   * buttons came back "This request is not waiting on you". That is the queue
   * of buttons that fail which 0585's own header warns against; the fix is to
   * ask for the grant the RPC actually requires.
   */
  const isOverride = canApprove(ctx, 'leave_management');
  /*
   * Who may look back at decided leave, and how far.
   *
   * Somebody holding `leave_management:view` sees the school's latest, whoever
   * decided them — an administrator asked "who approved Ravi's leave?" must be
   * able to open it even when another administrator or a head signed it.
   * Everybody else sees the requests whose chain names them.
   */
  const schoolWide = canView(ctx, 'leave_management');

  const [mine, all, decided] = await Promise.all([
    myStaffId ? getRequestsAwaitingMe(supabase, session.schoolId, myStaffId) : Promise.resolve([]),
    isOverride ? getAllPendingRequests(supabase, session.schoolId) : Promise.resolve([]),
    getRecentlyDecided(supabase, session.schoolId, {
      staffId: myStaffId,
      schoolWide,
    }),
  ]);

  const mineIds = new Set(mine.map((row) => row.id));
  /*
   * Nobody decides their own leave, so nobody is shown a button to.
   *
   * `decide_leave_approval` refuses the applicant outright (0262:594,
   * "Somebody else has to decide your own leave"), but `getAllPendingRequests`
   * returns every pending row in the school with no `staff_id <> me` filter —
   * so an HR administrator who had applied for her own leave found her own
   * application filed under "Everyone else" with Approve and Refuse on it.
   * This is the same pair of conditions 0591's `leave_queue_staff()` computes
   * for the phone, which is why the phone draws no such button.
   */
  const others = all.filter((row) => !mineIds.has(row.id) && row.staff_id !== myStaffId);

  // Both sections in one query. A decider's certificate is usually the basis of
  // the decision, so it is fetched with the queue rather than on opening a row.
  // And what each applicant has left of the type they asked for — deciding a
  // request without the balance behind it is guesswork (0645).
  const queueIds = [...mine, ...others].map((row) => row.id);
  const [documentEntries, balances] = await Promise.all([
    getLeaveDocumentsFor([...queueIds, ...decided.map((row) => row.id)], 'staff'),
    getLeaveBalancesFor(supabase, queueIds),
  ]);
  const documents = Object.fromEntries(documentEntries);

  return (
    <>
      <PageHeader
        title="Leave Approvals"
        description="Check leave requests that still need a decision. When you approve one, the days come out of that person’s leave balance."
        breadcrumbs={[
          { label: 'Staff Room', href: '/staff' },
          { label: 'Staff Leave', href: '/staff/leave' },
          { label: 'Approvals' },
        ]}
      />

      <div className="space-y-8">
        {mine.length === 0 && others.length === 0 ? (
          <EmptyState
            icon={ShieldCheck}
            title="Nothing waiting for a decision"
            description="See leave requests from staff who report to you or work in a department you manage."
          />
        ) : (
          <div className="space-y-6">
            {mine.length > 0 && (
              <section className="space-y-3">
                <SectionHeading
                  title="Your people"
                  hint="You are the approver the chain is waiting on for these."
                  count={mine.length}
                />
                <LeaveApprovals rows={mine} documents={documents} balances={balances} />
              </section>
            )}

            {others.length > 0 && (
              <section className="space-y-3">
                <SectionHeading
                  title="Everyone else"
                  hint="Other school requests still waiting for a decision. You can decide them here."
                  count={others.length}
                />
                <LeaveApprovals rows={others} documents={documents} balances={balances} />
              </section>
            )}
          </div>
        )}

        {decided.length > 0 && (
          <section className="space-y-3">
            <SectionHeading
              title="Recently decided"
              hint={
                schoolWide
                  ? 'The latest leave settled across the school, whoever decided it. Open one to see who approved it and when.'
                  : 'Leave you were asked to approve. Open one to see who decided each level and when.'
              }
              count={decided.length}
              unit="shown"
            />
            <DecidedList rows={decided} documents={documents} />
          </section>
        )}
      </div>
    </>
  );
}

/**
 * Settled leave, one openable row each. The row says the outcome and who gave
 * it; the dialog it opens has the whole trail, level by level.
 */
function DecidedList({
  rows,
  documents,
}: {
  rows: LeaveRequestWithNames[];
  documents: Record<string, LeaveDocument[]>;
}) {
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      {rows.map((row) => (
        <li key={row.id}>
          <LeaveRequestRowButton request={row} documents={documents[row.id]} className="px-4 py-3">
            <PersonAvatar name={row.staff_name} />
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="truncate font-medium">{row.staff_name}</p>
              <p className="text-sm text-muted-foreground">
                {row.leave_type} · {leaveDateRange(row.start_date, row.end_date)} ·{' '}
                {dayCount(Number(row.total_days ?? row.days))}
              </p>
              <p className="text-xs text-muted-foreground">{decidedLine(row)}</p>
            </div>
            <LeaveStatusChip status={row.status} />
          </LeaveRequestRowButton>
        </li>
      ))}
    </ul>
  );
}

/** "Approved by Asha Menon · 2 days ago" — the answer to "who approved this?". */
function decidedLine(row: LeaveRequestWithNames): string {
  if (row.status === 'cancelled') {
    const by = row.cancelled_by_name ? ` by ${row.cancelled_by_name}` : '';
    const verb = row.decided_at ? 'Cancelled' : 'Withdrawn';
    return `${verb}${by}${row.cancelled_at ? ` · ${formatRelative(row.cancelled_at)}` : ''}`;
  }
  const verb = row.status === 'approved' ? 'Approved' : 'Not approved';
  const by = row.final_decider_name ? ` by ${row.final_decider_name}` : '';
  return `${verb}${by}${row.decided_at ? ` · ${formatRelative(row.decided_at)}` : ''}`;
}
