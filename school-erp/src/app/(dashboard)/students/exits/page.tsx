import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { UrlPager } from '@/components/shared/url-pager';
import { ExitRegister, type ExitCounts, type RegisterExit } from '@/features/students/exit-register';
import { BulkExitDialog } from '@/features/students/bulk-exit-dialog';
import { InitiateExitDialog } from '@/features/students/initiate-exit-dialog';
import { outstandingFor } from '@/features/students/exit-print';
import type { ClassOption } from '@/features/students/student-filters';
import { canApprove, canPrint, canView } from '@/lib/auth/permissions';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { formatCurrency, fullName } from '@/lib/format';
import { likeOperand } from '@/lib/db/filter-text';
import { createClient } from '@/lib/supabase/server';
import type { ExitStatus } from '@/types/database';

export const metadata: Metadata = { title: 'Student exits' };

/**
 * Leaving, from request to certificate.
 *
 * ── Why it opens on what is open ────────────────────────────────────────────
 * The rows that need somebody are the ones waiting for a decision and the ones
 * approved but not yet issued — a family that has been told they may leave and
 * has not been given the paper. Issued and refused rows are history.
 *
 * ── Why the balance is computed per row ─────────────────────────────────────
 * One fee-card computation per open exit, which is a handful. It is on the row
 * because the person approving needs it BEFORE they agree, and because a stale
 * figure on this particular screen costs a school real money.
 *
 * ── Why the counts are their own queries ───────────────────────────────────
 * The tabs carry them, and a tab that says "3 waiting" has to be right whatever
 * page of whatever filter is on screen. Four head-only counts cost one round
 * trip between them and are the reason nobody has to open a tab to find out
 * whether it is empty.
 */
const SIZES = [15, 25, 50, 100];
const STATUSES: ExitStatus[] = ['requested', 'approved', 'rejected', 'issued'];

export default async function StudentExitsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; page?: string; size?: string; q?: string }>;
}) {
  const session = await requirePage('students');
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
   * Started here and awaited further down, alongside the register.
   *
   * Neither the approval route nor the class lists depend on which exits are on
   * the page, but they used to be read one after another AFTER the register and
   * its name lookups — three more round trips stacked on the end of a page that
   * already waits on a fee calculation per open exit. Begun now, they overlap
   * all of that instead. (The same early-start the dashboard layout uses for
   * `brandingForHost`.)
   */
  const routePromise = supabase
    .from('approval_routes')
    .select('approver_ids')
    .eq('school_id', session.schoolId)
    .eq('action_key', 'student_exit')
    .maybeSingle()
    .then(async ({ data: route }) => {
      const approvers = route?.approver_ids ?? [];
      const { data: approverProfiles } = approvers.length
        ? await supabase.from('profiles').select('id, full_name, email').in('id', approvers)
        : { data: [] };
      return { approvers, approverProfiles: approverProfiles ?? [] };
    });
  const classListsPromise = Promise.all([
    supabase.from('classes').select('id, name, academic_session_id').order('sort_order').order('name'),
    supabase.from('sections').select('id, name, class_id').order('sort_order').order('name'),
  ]);

  /*
   * Searching happens on the students table and comes back as a set of ids.
   *
   * The exit row holds no name — it holds a student id — so a register that
   * cannot be searched by name is a register a clerk with a parent at the
   * counter cannot use. An empty result set is a real answer here, not a
   * missing filter: `matched` staying an empty array is what makes the page
   * show nothing rather than everything.
   */
  const matched = search
    ? ((
        await supabase
          .from('students')
          .select('id')
          .or(
            `first_name.ilike.${like},last_name.ilike.${like},admission_no.ilike.${like}`,
          )
          .limit(500)
      ).data ?? []).map((row) => row.id)
    : null;

  let query = supabase
    .from('student_exits')
    .select(
      'id, student_id, leaving_date, reason, destination, status, tc_no, issued_on, dues_at_issue, dues_waived_reason, requested_by, decided_by, decision_note',
      { count: 'exact' },
    );

  if (filter === 'open') query = query.in('status', ['requested', 'approved']);
  else if (STATUSES.includes(filter as ExitStatus)) {
    query = query.eq('status', filter as ExitStatus);
  }
  if (matched) query = query.in('student_id', matched.length ? matched : ['-']);

  const counted = (status: ExitStatus) =>
    supabase
      .from('student_exits')
      .select('id', { count: 'exact', head: true })
      .eq('status', status);

  const [
    { data: rows, count },
    { count: requested },
    { count: approved },
    { count: issuedCount },
    { count: rejected },
  ] = await Promise.all([
    query.order('requested_at', { ascending: false }).range((page - 1) * size, page * size - 1),
    counted('requested'),
    counted('approved'),
    counted('issued'),
    counted('rejected'),
  ]);

  const counts: ExitCounts = {
    requested: requested ?? 0,
    approved: approved ?? 0,
    issued: issuedCount ?? 0,
    rejected: rejected ?? 0,
  };

  const exits = rows ?? [];

  const studentIds = [...new Set(exits.map((row) => row.student_id))];
  const people = [
    ...new Set(
      exits.flatMap((row) => [row.requested_by, row.decided_by].filter(Boolean) as string[]),
    ),
  ];

  const mayReadFees = canView({ role: session.role, permissions: session.permissions }, 'fees');

  /*
   * One wave for everything left: the names on the page, the balance behind
   * each open exit, and the two reads begun at the top of the page.
   *
   * The balances are computed per exit, in parallel. Only for rows that can
   * still be acted on, and only for somebody allowed to see money — a class
   * teacher approving an exit is not thereby entitled to the family's balance.
   */
  const [
    [{ data: students }, { data: profiles }],
    outstandingByExit,
    { approvers, approverProfiles },
    [{ data: classRows }, { data: sectionRows }],
    canEditNowStudents,
    year,
  ] = await Promise.all([
    Promise.all([
      studentIds.length
        ? supabase
            .from('students')
            .select('id, first_name, last_name, admission_no, class_name, section')
            .in('id', studentIds)
        : Promise.resolve({ data: [] }),
      people.length
        ? supabase.from('profiles').select('id, full_name').in('id', people)
        : Promise.resolve({ data: [] }),
    ]),
    Promise.all(
      exits.map((exit) =>
        mayReadFees && (exit.status === 'requested' || exit.status === 'approved')
          ? outstandingFor(exit.student_id)
          : 0,
      ),
    ),
    routePromise,
    classListsPromise,
    canEditNow(session, 'students'),
    getAcademicYear(),
  ]);

  const byStudent = new Map((students ?? []).map((row) => [row.id, row]));
  const byProfile = new Map((profiles ?? []).map((row) => [row.id, row.full_name]));

  /*
   * Whether this school routes exits to particular people (0085), and whether
   * the person reading this is one of them.
   *
   * The buttons are withheld rather than shown and then refused: an Approve
   * button that always fails teaches staff that the register is broken, and the
   * row says whose decision it is instead.
   */
  const routedTo = approverProfiles
    .map((row) => row.full_name ?? row.email)
    .filter((name): name is string => Boolean(name));

  const mayDecide =
    canApprove({ role: session.role, permissions: session.permissions }, 'students') &&
    (approvers.length === 0 || approvers.includes(session.userId));

  // The classes a bulk exit can be raised for: this year's, as everywhere else.
  const classes: ClassOption[] = (classRows ?? [])
    .filter((row) => !year.selected || row.academic_session_id === year.selected.id)
    .map((row) => ({
      id: row.id,
      name: row.name,
      sections: (sectionRows ?? [])
        .filter((section) => section.class_id === row.id)
        .map((section) => ({ id: section.id, name: section.name })),
    }));

  const items: RegisterExit[] = exits.map((exit, index) => {
    const student = byStudent.get(exit.student_id);

    return {
      id: exit.id,
      studentId: exit.student_id,
      studentName: student ? fullName(student.first_name, student.last_name) : 'Unknown',
      admissionNo: student?.admission_no ?? null,
      classSection: student
        ? [student.class_name, student.section].filter(Boolean).join(' - ') || null
        : null,
      leavingDate: exit.leaving_date,
      reason: exit.reason,
      destination: exit.destination,
      status: exit.status as ExitStatus,
      tcNo: exit.tc_no,
      issuedOn: exit.issued_on,
      duesAtIssue: exit.dues_at_issue === null ? null : Number(exit.dues_at_issue),
      duesWaivedReason: exit.dues_waived_reason,
      requestedByName: exit.requested_by ? (byProfile.get(exit.requested_by) ?? null) : null,
      decidedByName: exit.decided_by ? (byProfile.get(exit.decided_by) ?? null) : null,
      decisionNote: exit.decision_note,
      outstanding: outstandingByExit[index],
      ownRequest: exit.requested_by === session.userId,
    };
  });

  const owed = items
    .filter((item) => item.status === 'requested' || item.status === 'approved')
    .reduce((sum, item) => sum + item.outstanding, 0);

  return (
    <>
      <PageHeader
        title="Student exits"
        description="From the request up to the transfer certificate, including any amount still owed."
        breadcrumbs={[{ label: 'Student Hub', href: '/students' }, { label: 'Exits' }]}
        actions={
          canEditNowStudents ? (
            <>
              <BulkExitDialog classes={classes} />
              <InitiateExitDialog />
            </>
          ) : undefined
        }
      />

      {/* The status figures are the register's own tabs now — see `Filters` in
          exit-register. What is owed is not a status, so it is this sentence,
          shown only when there is something to say. */}
      {owed > 0 && (
        <p className="rounded-lg border border-warning/40 bg-warning/5 px-4 py-3 text-sm">
          <strong>{formatCurrency(owed)}</strong> is outstanding across the students on this page
          who are leaving. A transfer certificate is the last document that reliably brings a
          family back to the counter.
        </p>
      )}

      <ExitRegister
        exits={items}
        counts={counts}
        canDecide={mayDecide}
        routedTo={routedTo}
        canPrint={canPrint({ role: session.role, permissions: session.permissions }, 'students')}
      />

      <div className="rounded-lg border border-border">
        <UrlPager page={page} size={size} total={count ?? 0} />
      </div>
    </>
  );
}
