import { Layers, TriangleAlert, Users } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/shared/states';
import {
  CategoryAssign,
  type AssignableStudent,
  type CategoryOption,
} from '@/features/fees/category-assign';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';
import { LedgerScreen } from '@/features/fees/ui';

import { applyStudentOrder } from '@/lib/students/order';
import { inFeeYear } from '@/features/fees/year-scope';
export const metadata: Metadata = { title: 'Allocate fee categories' };

/**
 * Which price list each student is charged from.
 *
 * ── Why this is the screen the module was missing ───────────────────────────
 * `fee_structures` prices one class and one category. A student with no
 * category falls through to the class-wide structure if the school made one,
 * and is charged nothing at all if it did not — and nothing charged is
 * indistinguishable, on every other screen in Fees, from everything collected.
 * The field existed and was editable one student at a time from the middle of
 * the student form, which is why in practice it stayed empty.
 *
 * ── One class at a time, like its neighbours ────────────────────────────────
 * Same reason as the concession assignment and the dues list: asking for every
 * student in the school runs into PostgREST's 1000-row cap and shows part of
 * the roll as though it were all of it. A school allocates class by class
 * anyway, because the structures are class by class.
 *
 * ── Why the priced/unpriced column is here at all ───────────────────────────
 * The two halves of this decision live on different screens — the category is
 * set here, the price is set under Fee structures — and getting one without the
 * other produces a school that believes it has billed everybody. So the roll
 * says, per student, whether any structure actually reaches them.
 */
export default async function AssignFeeCategoryPage({
  searchParams,
}: {
  searchParams: Promise<{ class?: string }>;
}) {
  const session = await requirePage('fees');
  const supabase = await createClient();
  const year = await getAcademicYear();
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

  const [{ data: categoryData }, { data: studentData }, { data: structureData }] =
    await Promise.all([
      inFeeYear(
        supabase.from('student_fee_categories').select('id, name, is_rte').is('archived_at', null),
        sessionId,
      ).order('name'),
      activeClass
        ? applyStudentOrder(
            supabase
              .from('students')
              .select('id, first_name, last_name, admission_no, fee_category_id')
              .eq('class_id', activeClass.id)
              .eq('status', 'active'),
          )
        : Promise.resolve({ data: null }),
      activeClass && sessionId
        ? supabase
            .from('fee_structures')
            .select('id, category_id, is_active')
            .eq('academic_session_id', sessionId)
            .eq('class_id', activeClass.id)
        : Promise.resolve({ data: null }),
    ]);

  // Every category a school has defined is offered. There is no retired flag
  // on `student_fee_categories` — a school that stops using one deletes it, and
  // the foreign key from `students` is `on delete set null`.
  const allCategories = (categoryData ?? []) as {
    id: string;
    name: string;
    is_rte: boolean;
  }[];

  const students = (studentData ?? []) as {
    id: string;
    first_name: string;
    last_name: string | null;
    admission_no: string | null;
    fee_category_id: string | null;
  }[];

  // Which categories this class actually has prices for, and whether there is a
  // class-wide structure (`category_id is null`) that catches everybody else.
  // Same preference the fee card and the dues list use, so the three screens
  // cannot disagree about who is priced.
  const structures = ((structureData ?? []) as {
    id: string;
    category_id: string | null;
    is_active: boolean;
  }[]).filter((row) => row.is_active);

  const pricedCategories = new Set(
    structures.map((row) => row.category_id).filter(Boolean) as string[],
  );
  const hasClassWide = structures.some((row) => row.category_id === null);

  const categoryName = new Map(allCategories.map((row) => [row.id, row.name]));

  const options: CategoryOption[] = allCategories.map((row) => ({
    id: row.id,
    name: row.name,
    isRte: row.is_rte,
    priced: pricedCategories.has(row.id),
  }));

  /**
   * What each of these students has actually paid.
   *
   * The column this screen was missing, and the reason it now has two paths: a
   * child nobody has paid for can be moved between categories with a column
   * write, and a child with money against them cannot — their receipts are
   * attached to lines of the price list they were billed from, and re-pricing
   * the year without re-attaching them shows a family owing a year they have
   * already paid (0274).
   *
   * Read for the class on screen rather than per row: one query for forty
   * students, on the same reasoning that keeps this screen class by class.
   *
   * Refunds already approved come off, because they are money the school no
   * longer holds — the same net figure `loadStudentFeeCard` calls `received`,
   * so the roll and the preview cannot disagree about whether a child has paid.
   */
  const studentIds = students.map((row) => row.id);

  const [{ data: receiptRows }, { data: refundRows }] =
    studentIds.length > 0
      ? await Promise.all([
          supabase
            .from('fee_receipts')
            .select('student_id, amount')
            .in('student_id', studentIds)
            .is('deleted_at', null),
          supabase
            .from('fee_refunds')
            .select('student_id, amount')
            .in('student_id', studentIds)
            .eq('status', 'approved'),
        ])
      : [{ data: null }, { data: null }];

  const collected = new Map<string, number>();
  for (const row of receiptRows ?? []) {
    if (!row.student_id) continue;
    collected.set(row.student_id, (collected.get(row.student_id) ?? 0) + Number(row.amount));
  }
  for (const row of refundRows ?? []) {
    if (!row.student_id) continue;
    collected.set(row.student_id, (collected.get(row.student_id) ?? 0) - Number(row.amount));
  }

  const rows: AssignableStudent[] = students.map((student) => ({
    id: student.id,
    name: fullName(student.first_name, student.last_name),
    admissionNo: student.admission_no,
    categoryId: student.fee_category_id,
    categoryName: student.fee_category_id
      ? (categoryName.get(student.fee_category_id) ?? 'Unknown')
      : null,
    unpriced: student.fee_category_id
      ? !pricedCategories.has(student.fee_category_id) && !hasClassWide
      : !hasClassWide,
    collected: Math.max(0, Math.round((collected.get(student.id) ?? 0) * 100) / 100),
  }));

  const canEdit = await canEditNow(session, 'fees');
  const unallocated = rows.filter((row) => row.categoryId === null).length;

  return (
    <LedgerScreen
      eyebrow="Fees"
      title="Allocate fee categories"
      description="Which price list each student is charged from. A structure prices one class and one category, so this is what links a bill to a child."
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Categories', href: '/fees/categories' },
        { label: 'Allocate' },
      ]}
      actions={
        <Button asChild size="sm" variant="outline">
          <Link href="/fees/categories">Manage categories</Link>
        </Button>
      }
    >
      {allCategories.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="No fee categories yet"
          description="Set up fee groups such as General, RTE and Staff Ward. Then put students in the right group."
          action={
            <Button asChild size="sm">
              <Link href="/fees/categories/new">New category</Link>
            </Button>
          }
        />
      ) : classes.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No classes in this academic year"
          description="Add classes under Academics before allocating students."
        />
      ) : (
        <>
          <nav aria-label="Class" className="flex flex-wrap gap-1.5">
            {classes.map((klass) => (
              <Link
                key={klass.id}
                href={`/fees/categories/assign?class=${klass.id}`}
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

          {rows.length === 0 ? (
            <EmptyState
              icon={Users}
              title={`No active students in ${activeClass?.name ?? 'this class'}`}
              description="Students appear here once they are enrolled in the selected session."
            />
          ) : (
            <>
              {/* Two different problems, and they need different sentences:
                  nobody allocated, versus allocated to something this class has
                  never been priced for. */}
              {unallocated > 0 && (
                <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
                  <span>
                    {unallocated} of {rows.length} students in {activeClass?.name} have no fee
                    category
                    {hasClassWide
                      ? ' — they fall back to this class’s class-wide structure.'
                      : ', and this class has no class-wide structure, so they are charged nothing at all.'}
                  </span>
                </p>
              )}

              {structures.length === 0 && (
                <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
                  <span>
                    {activeClass?.name} has no fee structure at all. Allocating categories here
                    is still worth doing, but nobody in this class is charged anything until one
                    is priced.{' '}
                    <Link href="/fees/structures" className="underline">
                      Fee structures
                    </Link>
                  </span>
                </p>
              )}

              <CategoryAssign students={rows} categories={options} canEdit={canEdit} />

              <p className="text-xs text-muted-foreground">
                Each change records who moved the student and when. A new fee group changes future charges. Earlier receipts stay as issued.
              </p>
            </>
          )}
        </>
      )}
    </LedgerScreen>
  );
}
