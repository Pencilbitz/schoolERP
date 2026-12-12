import { Layers, TriangleAlert, Users } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/shared/states';
import {
  AdhocChargeRegister,
  type AdhocChargeStudent,
  type RaisedCharge,
} from '@/features/fees/adhoc-charge-register';
import {
  OptionalFeeRoll,
  type OptionalFeeStudent,
  type RollCategory,
} from '@/features/fees/optional-fee-roll';
import { LedgerMeta, LedgerScreen } from '@/features/fees/ui';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { formatCurrency, formatNumber, fullName } from '@/lib/format';
import { applyStudentOrder } from '@/lib/students/order';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';
import type { FeeTypeRow } from '@/types/database';
import { inFeeYear } from '@/features/fees/year-scope';

export const metadata: Metadata = { title: 'Who is charged this fee' };

/**
 * Who is charged a head that no price list can charge.
 *
 * Two natures land here, because they share the same question — WHICH children
 * — asked a class at a time against the head's own class map. What differs is
 * the answer's shape: an optional head is taken up (a yes, with dates), and an
 * adhoc head is raised (a figure and a reason, as often as needed). The roll
 * and the register below are those two shapes; everything above them is common.
 *
 * ── The screen the module was missing ──────────────────────────────────────
 * `nature = 'optional'` has always meant "charged only to a family who took it
 * up", and the billing engine has always enforced it. What did not exist was
 * any way to SAY a family had taken one up, unless the head happened to be a
 * transport stop's. So a school that created "Music Club", mapped it to six
 * classes and priced it in every structure got a head that billed nobody at
 * all — no error, no warning, and a collection report identical to one for a
 * head that had been paid in full.
 *
 * ── Why it is a class at a time, and filtered by category ──────────────────
 * Same reasons as the fee-category roll next door. A class-sized page is the
 * unit a school decides in and the unit PostgREST can answer without silently
 * truncating at a thousand rows; and the fee category is what the school's own
 * exemptions are written against — "every General child, not the RTE ones" is
 * the sentence being typed here.
 *
 * ── Why only the head's own classes are offered ────────────────────────────
 * A head is charged inside its class map and nowhere else. Offering Grade 9
 * for a head mapped to Grades 1-5 would let somebody take up a child who can
 * never be billed for it, and the screen would then show a take-up the bill
 * does not reflect.
 */
export default async function OptionalFeeStudentsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ class?: string }>;
}) {
  const session = await requirePage('fees');
  const supabase = await createClient();
  const { id } = await params;
  const { class: classParam } = await searchParams;

  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? null;

  const { data: headRow } = await supabase
    .from('fee_types')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (!headRow) notFound();
  const head = headRow as FeeTypeRow;

  const [{ data: mappedClasses }, { data: mappedCategories }, { data: categoryRows }] =
    await Promise.all([
      sessionId
        ? supabase
            .from('fee_type_classes')
            .select('class_id, classes(id, name, sort_order)')
            .eq('fee_type_id', id)
            .eq('academic_session_id', sessionId)
        : Promise.resolve({ data: null }),
      // Not session scoped — a head's category narrowing outlives the year.
      supabase.from('fee_type_categories').select('category_id').eq('fee_type_id', id),
      inFeeYear(
        supabase.from('student_fee_categories').select('id, name').is('archived_at', null),
        sessionId,
      ).order('name'),
    ]);

  const classes = ((mappedClasses ?? []) as unknown as {
    class_id: string;
    classes: { id: string; name: string; sort_order: number | null } | null;
  }[])
    .map((row) => row.classes)
    .filter(Boolean)
    .sort(
      (a, b) =>
        (a!.sort_order ?? 0) - (b!.sort_order ?? 0) || a!.name.localeCompare(b!.name),
    ) as { id: string; name: string }[];

  const activeClass = classes.find((row) => row.id === classParam) ?? classes[0] ?? null;

  // No rows means the head reaches every category — the convention the rest of
  // the module uses, and the reason this is a Set rather than a nullable list.
  const narrowedTo = new Set((mappedCategories ?? []).map((row) => row.category_id));
  const categories = (categoryRows ?? []) as RollCategory[];
  const categoryName = new Map(categories.map((row) => [row.id, row.name]));

  const [{ data: studentData }, { data: headCount }] = await Promise.all([
    activeClass
      ? applyStudentOrder(
          supabase
            .from('students')
            .select('id, first_name, last_name, admission_no, fee_category_id')
            .eq('class_id', activeClass.id)
            .eq('status', 'active'),
        )
      : Promise.resolve({ data: null }),
    // Everyone taking it, across the school — the figure the header carries,
    // because "12 in this class" is not the question a bursar arrives with.
    sessionId && headRow.nature !== 'adhoc'
      ? supabase
          .from('student_optional_fees')
          .select('student_id')
          .eq('fee_type_id', id)
          .eq('academic_session_id', sessionId)
          .is('ends_on', null)
      : Promise.resolve({ data: null }),
  ]);

  const students = (studentData ?? []) as {
    id: string;
    first_name: string;
    last_name: string | null;
    admission_no: string | null;
    fee_category_id: string | null;
  }[];

  const { data: takeUpRows } =
    sessionId && students.length > 0
      ? await supabase
          .from('student_optional_fees')
          .select('student_id, starts_on')
          .eq('fee_type_id', id)
          .eq('academic_session_id', sessionId)
          .is('ends_on', null)
          .in(
            'student_id',
            students.map((row) => row.id),
          )
      : { data: null };

  const takingSince = new Map((takeUpRows ?? []).map((row) => [row.student_id, row.starts_on]));

  /* ---- What has been raised on this class, for an adhoc head (0271) ------- */

  const isAdhoc = head.nature === 'adhoc';

  const { data: chargeRows } =
    isAdhoc && sessionId && students.length > 0
      ? await supabase
          .from('fee_adhoc_charges')
          .select('id, student_id, amount, charged_on, due_on, reason')
          .eq('fee_type_id', id)
          .eq('academic_session_id', sessionId)
          .in(
            'student_id',
            students.map((row) => row.id),
          )
          .order('charged_on', { ascending: false })
      : { data: null };

  /**
   * And what each of those charges has been settled by.
   *
   * Read so the register can offer Withdraw only where it will actually work: a
   * charge with a receipt against it is refused by the database, and a button
   * that always fails is worse than no button. It is also the honest answer to
   * "can this be undone" — once money has moved, it is a refund, not a delete.
   */
  const chargeIds = (chargeRows ?? []).map((row) => row.id);
  const { data: settledRows } =
    chargeIds.length > 0
      ? await supabase
          .from('fee_receipt_allocations')
          // Live receipts only: a cancelled receipt settled nothing, so the
          // charge it named is owed again and can be withdrawn (0703).
          .select('adhoc_charge_id, amount, fee_receipts!inner(deleted_at)')
          .in('adhoc_charge_id', chargeIds)
          .is('fee_receipts.deleted_at', null)
      : { data: null };

  const paidByCharge = new Map<string, number>();
  for (const row of settledRows ?? []) {
    if (!row.adhoc_charge_id) continue;
    paidByCharge.set(
      row.adhoc_charge_id,
      (paidByCharge.get(row.adhoc_charge_id) ?? 0) + Number(row.amount),
    );
  }

  const chargesByStudent = new Map<string, RaisedCharge[]>();
  for (const row of chargeRows ?? []) {
    const list = chargesByStudent.get(row.student_id) ?? [];
    list.push({
      id: row.id,
      amount: Number(row.amount),
      chargedOn: row.charged_on,
      dueOn: row.due_on,
      reason: row.reason,
      paid: paidByCharge.get(row.id) ?? 0,
    });
    chargesByStudent.set(row.student_id, list);
  }

  const rows: OptionalFeeStudent[] = students.map((student) => ({
    id: student.id,
    name: fullName(student.first_name, student.last_name),
    admissionNo: student.admission_no,
    categoryId: student.fee_category_id,
    categoryName: student.fee_category_id
      ? (categoryName.get(student.fee_category_id) ?? 'Unknown')
      : null,
    taking: takingSince.has(student.id),
    since: takingSince.get(student.id) ?? null,
    // Only when the head names categories at all. A head that names none
    // reaches everybody, including a child with no category.
    outOfReach:
      narrowedTo.size > 0 &&
      (student.fee_category_id === null || !narrowedTo.has(student.fee_category_id)),
  }));

  const chargeRows2: AdhocChargeStudent[] = students.map((student) => ({
    id: student.id,
    name: fullName(student.first_name, student.last_name),
    admissionNo: student.admission_no,
    categoryId: student.fee_category_id,
    categoryName: student.fee_category_id
      ? (categoryName.get(student.fee_category_id) ?? 'Unknown')
      : null,
    charges: chargesByStudent.get(student.id) ?? [],
    outOfReach:
      narrowedTo.size > 0 &&
      (student.fee_category_id === null || !narrowedTo.has(student.fee_category_id)),
  }));

  const canEdit = await canEditNow(session, 'fees');
  const takingHere = rows.filter((row) => row.taking).length;
  const raisedHere = (chargeRows ?? []).length;
  const raisedTotal = (chargeRows ?? []).reduce((sum, row) => sum + Number(row.amount), 0);

  const crumbs = [
    { label: 'Fee Counter', href: '/fees' },
    { label: 'Fee types', href: '/fees/types' },
    { label: head.name, href: `/fees/types/${head.id}` },
    { label: isAdhoc ? 'What has been raised' : 'Who takes it' },
  ];

  /* ---- Only two natures have a per-child answer -------------------------- */
  if (!isAdhoc && head.nature !== 'optional') {
    return (
      <LedgerScreen
        eyebrow="Fees"
        title={`Who is charged ${head.name}`}
        description="Only an optional head is taken up by name, and only an adhoc head is raised on one."
        crumbs={crumbs}
      >
        <EmptyState
          icon={Layers}
          title="This head reaches children through its price list"
          description={`${head.name} is charged to everyone its price lists reach, so there is nobody to opt in and nothing to raise. Change its nature to Optional if families are meant to choose it, or to Adhoc if it is charged case by case.`}
          action={
            <Button asChild size="sm" variant="outline">
              <Link href={`/fees/types/${head.id}`}>Open the head</Link>
            </Button>
          }
        />
      </LedgerScreen>
    );
  }

  return (
    <LedgerScreen
      eyebrow="Fees"
      title={isAdhoc ? `What has been raised under ${head.name}` : `Who takes ${head.name}`}
      description={
        isAdhoc
          ? 'An adhoc head is never on a price list. It reaches a family only when somebody raises a charge on a named child, for a figure decided then — this is where that happens.'
          : 'An optional head is charged only to the families who took it up. This is where that is recorded — and until it is, the head bills nobody.'
      }
      crumbs={crumbs}
      meta={
        <LedgerMeta
          items={
            isAdhoc
              ? [
                  { label: 'Raised in this class', value: formatNumber(raisedHere) },
                  { label: 'Worth', value: formatCurrency(raisedTotal) },
                  {
                    label: 'Ceiling',
                    value:
                      head.max_amount === null
                        ? 'None set'
                        : formatCurrency(Number(head.max_amount)),
                  },
                ]
              : [
                  { label: 'Taking it', value: formatNumber((headCount ?? []).length) },
                  {
                    label: 'In this class',
                    value: `${formatNumber(takingHere)} of ${formatNumber(rows.length)}`,
                  },
                ]
          }
        />
      }
      actions={
        <Button asChild size="sm" variant="outline">
          <Link href={`/fees/types/${head.id}`}>Edit the head</Link>
        </Button>
      }
    >
      {!sessionId ? (
        <EmptyState
          icon={Layers}
          title="No academic session selected"
          description={
            isAdhoc
              ? 'A charge belongs to a session. Pick a session from the header first.'
              : 'Take-up is recorded for one session. Pick a session from the header first.'
          }
        />
      ) : classes.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="This head is mapped to no class"
          description={
            isAdhoc
              ? 'A head is only charged inside its class map, so there is nobody to raise a charge on yet. Map it to the classes it applies to, then come back.'
              : 'A head is only charged inside its class map, so nobody can take it up yet. Map it to the classes it is offered for, then come back.'
          }
          action={
            <Button asChild size="sm">
              <Link href={`/fees/types/${head.id}`}>Map its classes</Link>
            </Button>
          }
        />
      ) : (
        <>
          <nav aria-label="Class" className="flex flex-wrap gap-1.5">
            {classes.map((klass) => (
              <Link
                key={klass.id}
                href={`/fees/types/${head.id}/students?class=${klass.id}`}
                aria-current={klass.id === activeClass?.id ? 'true' : undefined}
                className={cn(
                  'rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors',
                  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  klass.id === activeClass?.id
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                {klass.name}
              </Link>
            ))}
          </nav>

          {/* The narrowing said once, at the top, rather than forty times down
              the category column: a head that charges two categories out of
              five is a fact about the head. */}
          {narrowedTo.size > 0 && (
            <p className="flex items-start gap-2 rounded-md border border-border bg-surface p-3 text-sm text-muted-foreground">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                This head is charged only to{' '}
                <strong className="text-foreground">
                  {[...narrowedTo]
                    .map((categoryId) => categoryName.get(categoryId) ?? 'a retired category')
                    .join(', ')}
                </strong>
                .{' '}
                {isAdhoc
                  ? 'A charge raised on a student in any other category will not appear on their bill.'
                  : 'A student in any other category can be recorded as taking it, but it will not appear on their bill.'}
              </span>
            </p>
          )}

          {rows.length === 0 ? (
            <EmptyState
              icon={Users}
              title={`No active students in ${activeClass?.name ?? 'this class'}`}
              description="Students appear here once they are enrolled in the selected session."
            />
          ) : isAdhoc ? (
            <AdhocChargeRegister
              headName={head.name}
              feeTypeId={head.id}
              sessionId={sessionId}
              maxAmount={head.max_amount === null ? null : Number(head.max_amount)}
              students={chargeRows2}
              categories={categories}
              canEdit={canEdit}
            />
          ) : (
            <OptionalFeeRoll
              headName={head.name}
              feeTypeId={head.id}
              sessionId={sessionId}
              students={rows}
              categories={categories}
              canEdit={canEdit}
            />
          )}
        </>
      )}
    </LedgerScreen>
  );
}
