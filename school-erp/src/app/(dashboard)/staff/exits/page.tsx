import type { Metadata } from 'next';

// Through the client re-export, not `@/components/icon-set`: these are handed to
// `StatCard`, which is a client component, and a plain function has no wire
// representation. See `components/icons.ts`.
import { CalendarClock, CircleCheck, Clock, LogOut } from '@/components/icons';

import { PageHeader } from '@/components/shared/page-header';
import { StatCard } from '@/components/shared/stat-card';
import { UrlPager } from '@/components/shared/url-pager';
import { canApprove } from '@/lib/auth/permissions';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { fullName } from '@/lib/format';
import { likeOperand } from '@/lib/db/filter-text';
import { createClient } from '@/lib/supabase/server';
import { RaiseStaffExitDialog } from '@/features/staff/raise-exit-dialog';
import { STAFF_EXIT_STARTERS } from '@/features/staff/exit-letter-starters';
import { loadStaffLetterTemplates } from '@/features/staff/letter-print';
import type { ExitLetterDesign } from './exit-letter-dialog';
import {
  StaffExitRegister,
  type RegisterStaffExit,
  type StaffExitCounts,
  type StaffExitStatus,
} from './staff-exit-register';

export const metadata: Metadata = { title: 'Staff exits' };

const SIZES = [15, 25, 50, 100];
const STATUSES: StaffExitStatus[] = ['requested', 'approved', 'rejected', 'relieved'];

/** How far ahead "leaving soon" looks, stated once so the tile and its hint agree. */
const SOON_DAYS = 30;

/**
 * Resignations, and the day somebody actually goes.
 *
 * Opens on what is open — waiting for a decision, or agreed and not yet acted
 * on. A person who has been told they may leave and is still on the timetable
 * is the row that needs somebody; relieved and refused rows are history.
 *
 * ── Why the counts are their own queries ───────────────────────────────────
 * The tabs carry them, and a tab that says "3 waiting" has to be right whatever
 * page of whatever filter is on screen. Four head-only counts cost one round
 * trip between them and are the reason nobody has to open a tab to find out
 * whether it is empty.
 */
export default async function StaffExitsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; page?: string; size?: string; q?: string }>;
}) {
  const session = await requirePage('staff');
  const params = await searchParams;
  const supabase = await createClient();

  const filter = params.status ?? 'open';
  const size = SIZES.includes(Number(params.size)) ? Number(params.size) : 25;
  const page = Math.max(1, Number(params.page) || 1);
  // PostgREST reads `,` and `)` as structure inside an `.or()`, so they never
  // reach the pattern. `likeOperand` quotes it instead of stripping it, so a
  // surname carrying a comma is searched for rather than silently altered.
  const search = (params.q ?? '').trim().slice(0, 60);
  const like = likeOperand(search);

  /*
   * Searching happens on the staff table and comes back as a set of ids.
   *
   * The exit row holds no name — it holds a staff id — so a register that
   * cannot be searched by name is a register an HR clerk with a resignation
   * letter in hand cannot use. An empty result set is a real answer here, not a
   * missing filter: `matched` staying an empty array is what makes the page
   * show nothing rather than everything.
   */
  const matched = search
    ? (
        (
          await supabase
            .from('staff')
            .select('id')
            .or(
              `first_name.ilike.${like},last_name.ilike.${like},employee_no.ilike.${like}`,
            )
            .limit(500)
        ).data ?? []
      ).map((row) => row.id)
    : null;

  let query = supabase
    .from('staff_exits')
    .select(
      'id, staff_id, last_working_day, reason, destination, status, relieved_on, requested_by, decided_by, decision_note',
      { count: 'exact' },
    );

  if (filter === 'open') query = query.in('status', ['requested', 'approved']);
  else if (STATUSES.includes(filter as StaffExitStatus)) {
    query = query.eq('status', filter as StaffExitStatus);
  }
  if (matched) query = query.in('staff_id', matched.length ? matched : ['-']);

  const counted = (status: StaffExitStatus) =>
    supabase
      .from('staff_exits')
      .select('id', { count: 'exact', head: true })
      .eq('status', status);

  const today = new Date();
  const horizon = new Date(today.getTime() + SOON_DAYS * 86_400_000);

  const [
    { data: rows, count },
    { count: requested },
    { count: approved },
    { count: relievedCount },
    { count: rejected },
    { count: soon },
  ] = await Promise.all([
    query.order('requested_at', { ascending: false }).range((page - 1) * size, page * size - 1),
    counted('requested'),
    counted('approved'),
    counted('relieved'),
    counted('rejected'),
    // Approved and still working, whose last day falls inside the window. This
    // is the tile that turns a register into a diary.
    supabase
      .from('staff_exits')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'approved')
      .lte('last_working_day', horizon.toISOString().slice(0, 10)),
  ]);

  const counts: StaffExitCounts = {
    requested: requested ?? 0,
    approved: approved ?? 0,
    relieved: relievedCount ?? 0,
    rejected: rejected ?? 0,
  };

  const exits = rows ?? [];
  const staffIds = [...new Set(exits.map((row) => row.staff_id))];
  const people = [
    ...new Set(
      exits.flatMap((row) => [row.requested_by, row.decided_by].filter(Boolean) as string[]),
    ),
  ];

  const [{ data: staff }, { data: profiles }] = await Promise.all([
    staffIds.length
      ? supabase
          .from('staff')
          .select('id, first_name, last_name, employee_no, department, designation')
          .in('id', staffIds)
      : Promise.resolve({ data: [] }),
    people.length
      ? supabase.from('profiles').select('id, full_name').in('id', people)
      : Promise.resolve({ data: [] }),
  ]);

  const byStaff = new Map((staff ?? []).map((row) => [row.id, row]));
  const byProfile = new Map((profiles ?? []).map((row) => [row.id, row.full_name]));

  /*
   * Whether this school routes staff exits to particular people (0087), and
   * whether the person reading this is one of them. The buttons are withheld
   * rather than shown and refused — an Approve that always fails teaches staff
   * that the register is broken.
   */
  const { data: route } = await supabase
    .from('approval_routes')
    .select('approver_ids')
    .eq('school_id', session.schoolId)
    .eq('action_key', 'staff_exit')
    .maybeSingle();

  const approvers = route?.approver_ids ?? [];
  const { data: approverProfiles } = approvers.length
    ? await supabase.from('profiles').select('id, full_name, email').in('id', approvers)
    : { data: [] };

  const routedTo = (approverProfiles ?? [])
    .map((row) => row.full_name ?? row.email)
    .filter((name): name is string => Boolean(name));

  const mayDecide =
    canApprove({ role: session.role, permissions: session.permissions }, 'staff') &&
    (approvers.length === 0 || approvers.includes(session.userId));

  /*
   * Issuing a letter is an edit on staff, not an approval.
   *
   * Deliberately a weaker gate than `mayDecide`: the office clerk who prints
   * the certificates is rarely the person who approves the resignation, and
   * making the head the only one who can produce a relieving letter is how a
   * teacher ends up waiting a week for a piece of paper.
   */
  const mayIssue = await canEditNow(session, 'staff');

  /*
   * The designs the letter dialog offers, samples first.
   *
   * Read here rather than in the dialog because the dialog is a client
   * component and this is the one place on the page that already knows the
   * school. The three sample names are matched to say WHEN each is issued and
   * to withhold the two that state somebody has already gone; a school's own
   * design matches nothing and is offered at any point, which is correct — the
   * school wrote the words on it.
   */
  const templates = await loadStaffLetterTemplates();
  const sampleOrder = new Map(STAFF_EXIT_STARTERS.map((starter, at) => [starter.name, at]));

  const designs: ExitLetterDesign[] = templates
    .map((template) => {
      const starter = STAFF_EXIT_STARTERS.find((entry) => entry.name === template.name);
      return {
        id: template.id,
        name: template.name,
        sample: Boolean(starter),
        from: starter?.from,
        blurb: starter?.blurb,
        empty: template.html.trim().length === 0,
      };
    })
    .sort(
      (a, b) =>
        (sampleOrder.get(a.name) ?? 99) - (sampleOrder.get(b.name) ?? 99) ||
        a.name.localeCompare(b.name),
    );

  const missingSamples = STAFF_EXIT_STARTERS.filter(
    (starter) => !templates.some((template) => template.name === starter.name),
  ).length;

  const items: RegisterStaffExit[] = exits.map((exit) => {
    const person = byStaff.get(exit.staff_id);
    return {
      id: exit.id,
      staffId: exit.staff_id,
      staffName: person ? fullName(person.first_name, person.last_name) : 'Unknown',
      employeeNo: person?.employee_no ?? null,
      department: person?.department ?? null,
      designation: person?.designation ?? null,
      lastWorkingDay: exit.last_working_day,
      reason: exit.reason,
      destination: exit.destination,
      status: exit.status as StaffExitStatus,
      relievedOn: exit.relieved_on,
      requestedByName: exit.requested_by ? (byProfile.get(exit.requested_by) ?? null) : null,
      decidedByName: exit.decided_by ? (byProfile.get(exit.decided_by) ?? null) : null,
      decisionNote: exit.decision_note,
    };
  });

  const leavingSoon = soon ?? 0;

  return (
    <>
      <PageHeader
        title="Staff exits"
        description="Follow the steps from resignation to the last working day, including removal from the staff list."
        breadcrumbs={[{ label: 'Staff Room', href: '/staff' }, { label: 'Exits' }]}
        actions={mayIssue ? <RaiseStaffExitDialog /> : undefined}
      />

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          index={0}
          label="Waiting for a decision"
          value={counts.requested}
          hint={routedTo.length ? `Routed to ${routedTo.join(' or ')}` : 'Anyone who may approve'}
          icon={Clock}
          tone="warning"
        />
        <StatCard
          index={1}
          label="Approved, still working"
          value={counts.approved}
          hint="Serving notice — on the timetable and on payroll"
          icon={CalendarClock}
          tone="primary"
        />
        <StatCard
          index={2}
          label={`Last day within ${SOON_DAYS} days`}
          value={leavingSoon}
          hint={
            leavingSoon > 0
              ? 'Cover, handover and a relieving letter to arrange'
              : 'Nobody is due to go just yet'
          }
          icon={LogOut}
          tone={leavingSoon > 0 ? 'destructive' : 'neutral'}
        />
        <StatCard
          index={3}
          label="Relieved"
          value={counts.relieved}
          hint="Off the establishment, records kept"
          icon={CircleCheck}
          tone="success"
        />
      </section>

      <StaffExitRegister
        exits={items}
        counts={counts}
        canDecide={mayDecide}
        canIssue={mayIssue}
        designs={designs}
        missingSamples={missingSamples}
        routedTo={routedTo}
      />

      <div className="rounded-lg border border-border">
        <UrlPager page={page} size={size} total={count ?? 0} />
      </div>
    </>
  );
}
