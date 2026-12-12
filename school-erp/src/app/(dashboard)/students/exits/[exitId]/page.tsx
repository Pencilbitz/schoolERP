import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

// The client re-export: `EmptyState` is a client component and an icon crossing
// that boundary has to be a client reference. See `components/icons.ts`.
import { FileWarning } from '@/components/icons';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import {
  booksOutFor,
  feeDuesFor,
  loadTcTemplate,
  tcPreviewDocument,
} from '@/features/students/exit-print';
import { TcWorkspace } from '@/features/students/tc-workspace';
import { canApprove, canPrint } from '@/lib/auth/permissions';
import { loadExitHistory } from '@/features/students/exit-history';
import { ExitHistory } from '@/features/students/exit-history-panel';
import { ExitCorrections } from '@/features/students/exit-corrections';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import type { ExitStatus } from '@/types/database';

export const metadata: Metadata = { title: 'Transfer certificate' };

/**
 * One certificate, on its own page.
 *
 * ── Why this page exists ────────────────────────────────────────────────────
 * Issuing used to be a dialog that opened a second dialog that opened a third
 * window. The clerk answered "why is this being issued with dues outstanding"
 * in the first, read the certificate in the second, and then the document they
 * had just been reading vanished into a pop-up that printed itself — or into a
 * pop-up blocker, which is the same thing with no certificate at the end of it.
 * Nothing about that sequence let a person do the ordinary thing: look at the
 * paper, type the conduct line, look again, and then decide.
 *
 * So the certificate gets a page. The paper is on it at the size it will print,
 * the lines the record cannot fill are boxes ON that paper, and everything the
 * decision needs — what is owed, who approved it, what happens when you press
 * the button — sits beside it rather than in front of it. Printing and saving
 * happen here too, from a hidden frame, so the document never leaves the screen
 * it was edited on.
 *
 * ── Why it is a route and not a panel on the register ──────────────────────
 * It survives a reload, it can be linked to, and a clerk interrupted halfway
 * through a certificate can come back to the same address and find it. A panel
 * would lose the half-typed conduct line to any refresh.
 */
export default async function TransferCertificatePage({
  params,
}: {
  params: Promise<{ exitId: string }>;
}) {
  const { exitId } = await params;
  const session = await requirePage('students');
  const supabase = await createClient();

  const { data: exit } = await supabase
    .from('student_exits')
    .select(
      'id, student_id, leaving_date, reason, destination, status, tc_no, issued_on, dues_at_issue, dues_waived_reason, certificate_fields, requested_by, decided_by, decision_note',
    )
    .eq('id', exitId)
    .maybeSingle();

  if (!exit) notFound();

  const people = [exit.requested_by, exit.decided_by].filter(Boolean) as string[];

  const [{ data: student }, { data: profiles }, template] = await Promise.all([
    supabase
      .from('students')
      .select('id, first_name, last_name, admission_no, class_name, section')
      .eq('id', exit.student_id)
      .maybeSingle(),
    people.length
      ? supabase.from('profiles').select('id, full_name').in('id', people)
      : Promise.resolve({ data: [] }),
    loadTcTemplate(),
  ]);

  const byProfile = new Map((profiles ?? []).map((row) => [row.id, row.full_name]));
  const name = student ? fullName(student.first_name, student.last_name) : 'This student';

  const header = (
    <PageHeader
      title="Transfer certificate"
      description={`${name}${student?.admission_no ? ` · ${student.admission_no}` : ''}`}
      breadcrumbs={[
        { label: 'Student Hub', href: '/students' },
        { label: 'Exits', href: '/students/exits' },
        { label: name },
      ]}
    />
  );

  /*
   * No design, no page. A TC is a document the school signs and another school
   * files; there is deliberately no stock fallback layout, so the honest thing
   * to show is the door to the designer rather than a certificate nobody chose.
   */
  if (!template) {
    return (
      <>
        {header}
        <EmptyState
          icon={FileWarning}
          title="No transfer certificate has been designed yet"
          description="A transfer certificate is printed on your school's own design. There is no ready-made layout, so design one first. This page will then show the certificate filled in."
          action={
            <Button asChild size="sm">
              <Link href="/settings/transfer-certificate">Design the certificate</Link>
            </Button>
          }
        />
      </>
    );
  }

  /*
   * What is owed RIGHT NOW before issue, and what was owed AT issue afterwards.
   *
   * They are different questions and the page says which one it is answering. A
   * certificate issued last March against a balance since paid must not start
   * claiming the family owed nothing: the certificate carries the figure it was
   * signed with.
   */
  const issued = exit.status === 'issued';

  /*
   * Before issue, the fee-by-fee list behind that figure, and the library's
   * half of "no dues" beside it. The confirmation lists both so the clerk
   * sees what the family owes before the number is minted, not after; and
   * `issueTransferCertificate` refuses on either without a reason, so the
   * screen has to know about the books or that refusal has nowhere to send
   * the clerk.
   */
  const [dues, booksOut] = issued
    ? [null, 0]
    : await Promise.all([feeDuesFor(exit.student_id), booksOutFor(exit.student_id)]);
  const outstanding = dues ? dues.total : Number(exit.dues_at_issue ?? 0);

  const document = await tcPreviewDocument(
    {
      tcNo: exit.tc_no,
      leavingDate: exit.leaving_date,
      reason: exit.reason,
      issuedOn: exit.issued_on,
      duesAtIssue: issued ? Number(exit.dues_at_issue ?? 0) : outstanding,
    },
    exit.student_id,
    template,
    (exit.certificate_fields ?? {}) as Record<string, string>,
  );

  /*
   * Whether this school routes exits to particular people (0085), and whether
   * the person reading this is one of them. Same rule as the register: the
   * button is withheld rather than shown and then refused.
   */
  const history = await loadExitHistory(exit.id);

  const { data: route } = await supabase
    .from('approval_routes')
    .select('approver_ids')
    .eq('school_id', session.schoolId)
    .eq('action_key', 'student_exit')
    .maybeSingle();

  const approvers = route?.approver_ids ?? [];
  const ctx = { role: session.role, permissions: session.permissions };

  const mayIssue =
    (await canEditNow(session, 'students')) &&
    canApprove(ctx, 'students') &&
    (approvers.length === 0 || approvers.includes(session.userId));

  return (
    <>
      {header}

      <TcWorkspace
        exitId={exit.id}
        studentId={exit.student_id}
        studentName={name}
        admissionNo={student?.admission_no ?? null}
        classSection={
          student ? [student.class_name, student.section].filter(Boolean).join(' - ') || null : null
        }
        status={exit.status as ExitStatus}
        tcNo={exit.tc_no}
        issuedOn={exit.issued_on}
        leavingDate={exit.leaving_date}
        reason={exit.reason}
        destination={exit.destination}
        outstanding={outstanding}
        dues={dues}
        booksOut={booksOut}
        duesWaivedReason={exit.dues_waived_reason}
        requestedByName={exit.requested_by ? (byProfile.get(exit.requested_by) ?? null) : null}
        decidedByName={exit.decided_by ? (byProfile.get(exit.decided_by) ?? null) : null}
        decisionNote={exit.decision_note}
        templateName={template.name}
        pageSize={template.page_size}
        document={document}
        mayIssue={mayIssue}
        mayPrint={canPrint(ctx, 'students')}
      />

      {/* ── What has happened to this exit ──────────────────────────────
          Cancelling a certificate and correcting a leaving date both write
          an audit row, and until now the only reader was /master — so a
          school that cancelled TC0007 and issued TC0009 in its place saw
          only the new number, and the old one lived somewhere no school
          operator can reach.

          It matters most for the child who left, whose certificate was
          cancelled, and who came back: the roll is right either way, but
          "was a certificate ever issued, and what became of it" is a
          question only the log can answer.

          Absent rather than empty when there is nothing to show — a
          heading over "No history" on a fresh exit is a section that only
          ever says nothing. */}
      {/* Gated on `mayIssue`, which is the same authority that put the
          certificate out in the first place: `students` edit, plus approve,
          plus being one of this school's named approvers where it has any.
          Withdrawing a document and moving the day a child leaves the roll
          are not lesser acts than issuing it. */}
      {mayIssue && (
        <ExitCorrections
          exitId={exit.id}
          leavingDate={exit.leaving_date}
          issued={issued}
          tcNo={exit.tc_no}
        />
      )}

      {history.length > 0 && <ExitHistory entries={history} />}
    </>
  );
}
