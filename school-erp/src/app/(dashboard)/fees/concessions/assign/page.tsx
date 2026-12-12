import { Info, Percent, Users } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/shared/states';
import {
  ConcessionAssign,
  type AssignedRow,
  type AssignStudent,
  type ConcessionOption,
} from '@/features/fees/concession-assign';
import { ConcessionTabs } from '@/features/fees/concession-tabs';
import { loadApprovalBands, loadBandCandidates } from '@/features/fees/approval-bands';
import { LedgerMeta, LedgerScreen } from '@/features/fees/ui';
import { loadFeePolicy } from '@/features/fees/collection-rules-data';
import { describeConcessionRules } from '@/features/fees/concession-rules';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { formatNumber, fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';
import type { ConcessionKind, FeeConcessionRow, StudentFeeConcessionRow } from '@/types/database';

import { applyStudentOrder } from '@/lib/students/order';
import { inFeeYear } from '@/features/fees/year-scope';
export const metadata: Metadata = { title: 'Assign concession' };

export default async function AssignConcessionPage({
  searchParams,
}: {
  searchParams: Promise<{ class?: string }>;
}) {
  const session = await requirePage('fees');
  const supabase = await createClient();
  const year = await getAcademicYear();
  // Whether a concession waits for a second signature. Every sentence in the
  // assign dialog turns on it, so the screen cannot be written as though the
  // answer were always yes.
  /* The policy, the amount scale, and the people on it — one round, because
     the assign dialog has to say who signs for the concession being picked and
     that answer comes from all three (0272). */
  const [policy, bandSet, approvers] = await Promise.all([
    loadFeePolicy(session.schoolId),
    loadApprovalBands(session.schoolId),
    loadBandCandidates(session.schoolId),
  ]);
  const { class: classParam } = await searchParams;
  const sessionId = year.selected?.id ?? null;

  const { data: classData } = sessionId
    ? await supabase
        .from('classes')
        .select('id, name')
        .eq('academic_session_id', sessionId)
        .order('sort_order')
        .order('name')
    : { data: null };

  const classes = (classData ?? []) as { id: string; name: string }[];
  const activeClass = classes.find((row) => row.id === classParam) ?? classes[0] ?? null;

  // Bounded to one class deliberately. The reference screen loads a class at a
  // time and pages within it; asking for every student in the school would hit
  // the 1000-row cap and quietly show a subset as though it were the roll.
  const { data: studentData } = activeClass
    ? await applyStudentOrder(
        supabase
          .from('students')
          .select('id, first_name, last_name, admission_no, fee_category_id')
          .eq('class_id', activeClass.id)
          .eq('status', 'active'),
      )
    : { data: null };

  const students = (studentData ?? []) as {
    id: string;
    first_name: string;
    last_name: string | null;
    admission_no: string | null;
    fee_category_id: string | null;
  }[];

  const [{ data: categories }, { data: assigned }, { data: concessionData }] = await Promise.all([
    inFeeYear(
      supabase.from('student_fee_categories').select('id, name').is('archived_at', null),
      sessionId,
    ),
    students.length > 0
      ? supabase
          .from('student_fee_concessions')
          .select('id, student_id, concession_id, status')
          .in(
            'student_id',
            students.map((row) => row.id),
          )
      : Promise.resolve({ data: null }),
    // Only active concessions are offered. An inactive one already assigned
    // still shows on the student's row — withdrawing what the school has
    // retired is a different decision from being unable to see it.
    //
    // NOT filtered to the catalogue: this list both offers schemes AND names
    // the chips on students who already hold one, and a one-off counter
    // discount (0334) has to be nameable there. `options` below drops them;
    // `chipOptions` keeps them.
    inFeeYear(
      supabase.from('fee_concessions').select('*').is('archived_at', null),
      sessionId,
    ).order('name'),
  ]);

  const categoryName = new Map((categories ?? []).map((row) => [row.id, row.name]));

  const rows: AssignedRow[] = (
    (assigned ?? []) as Pick<
      StudentFeeConcessionRow,
      'id' | 'student_id' | 'concession_id' | 'status'
    >[]
  ).map((row) => ({
    id: row.id,
    studentId: row.student_id,
    concessionId: row.concession_id,
    status: row.status,
  }));

  const allConcessions = (concessionData ?? []) as FeeConcessionRow[];
  // A one-off raised at a counter is a scheme of exactly one assignment. It is
  // not something to assign to somebody else (0334).
  const options: ConcessionOption[] = allConcessions
    .filter((row) => row.is_active && !row.is_adhoc)
    .map((row) => ({
      id: row.id,
      name: row.name,
      kind: (row.kind ?? 'general') as ConcessionKind,
      percent: row.concession_type === 'percent',
      value: Number(row.value),
    }));

  // The chips read from the same map, so a retired concession still names
  // itself on a student who was given it before it was retired.
  const chipOptions: ConcessionOption[] = allConcessions.map((row) => ({
    id: row.id,
    name: row.name,
    kind: (row.kind ?? 'general') as ConcessionKind,
    percent: row.concession_type === 'percent',
    value: Number(row.value),
  }));

  const people: AssignStudent[] = students.map((student) => ({
    id: student.id,
    name: fullName(student.first_name, student.last_name),
    admissionNo: student.admission_no,
    category: student.fee_category_id
      ? (categoryName.get(student.fee_category_id) ?? 'Unknown')
      : null,
  }));

  const canEdit = await canEditNow(session, 'fees');

  /* What this school's concession rules come to, in words — see the banner. */
  const concessionRuleLines = describeConcessionRules(policy.concessions);

  // Counted per student rather than per row: a child holding a staff and a
  // sibling concession is one student on something, not two.
  const holders = new Set(
    rows.filter((row) => row.status === 'approved').map((row) => row.studentId),
  );
  const waiting = new Set(
    rows.filter((row) => row.status === 'pending').map((row) => row.studentId),
  );

  /**
   * The class picker.
   *
   * Links, not client state: the class a screen is showing belongs in the URL,
   * so a shared link opens the same roll and the back button steps between
   * classes. Built here and handed to the table's toolbar, which is where it
   * reads as one of the three ways this list is narrowed rather than as a
   * separate band of chips above it.
   */
  const classPicker = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="text-[0.65rem] font-semibold tracking-[0.1em] text-muted-foreground uppercase">
        Class
      </span>
      <nav aria-label="Class" className="flex min-w-0 flex-wrap gap-1.5">
        {classes.map((klass) => (
          <Link
            key={klass.id}
            href={`/fees/concessions/assign?class=${klass.id}`}
            aria-current={klass.id === activeClass?.id ? 'true' : undefined}
            className={cn(
              'rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors',
              'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              klass.id === activeClass?.id
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            {klass.name}
          </Link>
        ))}
      </nav>
    </div>
  );

  return (
    <LedgerScreen
      eyebrow="Fees"
      title="Assign concession"
      description={
        policy.approvals.concession_approval
          ? 'Who is receiving what. A concession is a request until it has been approved.'
          : 'Who is receiving what. This school grants a concession as it is assigned — no second signature is asked for.'
      }
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Concessions', href: '/fees/concessions' },
        { label: 'Assign' },
      ]}
      meta={
        people.length > 0 && (
          <LedgerMeta
            items={[
              { label: activeClass?.name ?? 'Class', value: formatNumber(people.length) },
              { label: 'Holding', value: formatNumber(holders.size) },
              {
                label: 'Awaiting',
                value: formatNumber(waiting.size),
                tone: waiting.size > 0 ? 'warning' : 'default',
              },
            ]}
          />
        )
      }
    >
      <ConcessionTabs active="assign" />

      {/*
        The school's own rules, stated before anybody assigns anything (0350).
        `assignConcession` refuses against these, and a screen that lets somebody
        tick forty students and then refuses each one in a toast has told them the
        rule forty times too late. `describeConcessionRules` is the same function
        the settings tab prints, so the two cannot drift.
      */}
      {concessionRuleLines.length > 0 && (
        <p className="mb-3 flex items-start gap-2 rounded-lg border border-info/45 bg-info-subtle/45 p-3 text-sm text-info-strong">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            <strong>This school limits concessions.</strong>{' '}
            {concessionRuleLines.join(' ')}{' '}
            <Link
              href="/settings/fee-collection?tab=concessions"
              className="font-medium underline underline-offset-2"
            >
              Change the rules
            </Link>
            .
          </span>
        </p>
      )}

      {classes.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No classes in this academic year"
          description="Add classes under Academics before assigning concessions."
        />
      ) : options.length === 0 && rows.length === 0 ? (
        <EmptyState
          icon={Percent}
          title="No concessions to assign"
          description="Create the discounts your school grants before assigning them to students."
          action={
            <Button asChild size="sm" variant="outline">
              <Link href="/fees/concessions">Go to concessions</Link>
            </Button>
          }
        />
      ) : (
        <>
          {people.length === 0 ? (
            <EmptyState
              icon={Users}
              title={`No active students in ${activeClass?.name ?? 'this class'}`}
              description="Students appear here once they are enrolled in the selected session."
            />
          ) : (
            <ConcessionAssign
              students={people}
              rows={rows}
              concessions={chipOptions}
              assignable={options}
              classNav={classPicker}
              canEdit={canEdit}
              needsApproval={policy.approvals.concession_approval}
              /* Where a school has set bands, the bands decide and the switch
                 is only the fallback — so the screen reads both rather than
                 describing every assignment the same way. */
              bands={bandSet.fee_concession}
              approverNames={Object.fromEntries(
                approvers.map((person) => [person.id, person.name]),
              )}
            />
          )}
        </>
      )}
    </LedgerScreen>
  );
}
