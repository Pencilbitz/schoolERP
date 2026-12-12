import { TriangleAlert, Users } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { EmptyState } from '@/components/shared/states';
import { loadFineRegister } from '@/features/fees/fine-data';
import { FineNav } from '@/features/fees/fine-nav';
import { loadClassDues } from '@/features/fees/student-fee-data';
import { LedgerNote, LedgerScreen, LedgerSheet } from '@/features/fees/ui';
import { getAcademicYear } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import { formatCurrency } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Fine allocation' };

/**
 * What the rules are actually charging, right now.
 *
 * ── Why this is a reading and not a run ────────────────────────────────────
 * The reference product ALLOCATES fines: a batch job writes a penalty row per
 * student, and the school then has a stored figure that disagrees with the rule
 * the moment the rule is corrected. This product computes the fine from the due
 * date and today, every time it is asked — so there is nothing to run, and this
 * screen is the answer to "what would we collect if every family paid today".
 *
 * ── One class at a time ────────────────────────────────────────────────────
 * Same reason the dues register works that way: asking for every student at
 * once meets the row cap and shows a subset as though it were the school.
 */
export default async function FineAllocationPage({
  searchParams,
}: {
  searchParams: Promise<{ class?: string }>;
}) {
  await requirePage('fees');
  const supabase = await createClient();
  const year = await getAcademicYear();
  const { class: classParam } = await searchParams;
  const sessionId = year.selected?.id ?? null;

  const [{ data: classData }, { settings, liveCount }] = await Promise.all([
    sessionId
      ? supabase
          .from('classes')
          .select('id, name')
          .eq('academic_session_id', sessionId)
          .order('sort_order')
          .order('name')
      : Promise.resolve({ data: null }),
    loadFineRegister(),
  ]);

  const classes = (classData ?? []) as { id: string; name: string }[];
  const activeClass = classes.find((row) => row.id === classParam) ?? classes[0] ?? null;
  const dues = activeClass ? await loadClassDues(activeClass.id) : null;

  const charged = (dues?.rows ?? []).filter((row) => row.lateFee > 0);

  return (
    <LedgerScreen
      eyebrow="Fees"
      title="Fine allocation"
      description="See today’s late fees for each family. SchoolRadar works them out from due dates each time you open the page."
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Fines', href: '/fees/fines' },
        { label: 'Allocation' },
      ]}
    >
      <FineNav />

      {liveCount === 0 && (
        <LedgerNote tone="warning" icon={<TriangleAlert className="size-4" aria-hidden />}>
          No fine rule is in force, so nothing is being charged. Write one under Rules.
        </LedgerNote>
      )}

      {classes.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No classes in this academic year"
          description="Add classes under Academics, then price them under Fee structures."
        />
      ) : (
        <>
          <nav aria-label="Class" className="flex flex-wrap gap-1.5">
            {classes.map((klass) => (
              <Link
                key={klass.id}
                href={`/fees/fines/allocation?class=${klass.id}`}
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

          <LedgerSheet
            caption={`${activeClass?.name ?? 'Class'} · late fees standing today`}
            aside={
              <span className="text-xs font-medium text-muted-foreground tabular-nums">
                {formatCurrency(dues?.totals.lateFee ?? 0)} across {charged.length}{' '}
                {charged.length === 1 ? 'family' : 'families'}
              </span>
            }
          >
            {charged.length === 0 ? (
              <p className="px-5 py-6 text-center text-sm text-muted-foreground">
                No one in this class is carrying a late fee today.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-border bg-surface">
                    <tr className="text-left [&>th]:px-4 [&>th]:py-2.5 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-surface-foreground [&>th]:uppercase">
                      <th>Student</th>
                      <th className="w-40 text-right">Overdue</th>
                      <th className="w-40 text-right">Late fee</th>
                      <th className="w-32" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {charged.map((row) => (
                      <tr key={row.studentId}>
                        <td className="px-4 py-3">
                          <p className="font-medium">{row.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {[row.admissionNo, row.categoryName].filter(Boolean).join(' · ') || '—'}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {formatCurrency(row.overdue)}
                        </td>
                        <td
                          className={cn(
                            'px-4 py-3 text-right font-semibold tabular-nums',
                            settings.student_cap > 0 &&
                              row.lateFee >= settings.student_cap &&
                              'text-warning-strong',
                          )}
                        >
                          {formatCurrency(row.lateFee)}
                          {settings.student_cap > 0 && row.lateFee >= settings.student_cap && (
                            // The ceiling is doing work on this row, which is
                            // worth saying: the figure is not what the rules
                            // computed, it is what the school allows.
                            <span className="mt-0.5 block text-xs font-normal">at the ceiling</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Link
                            href={`/students/${row.studentId}/fees`}
                            className="text-xs font-medium text-primary-strong hover:underline"
                          >
                            Fee card
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <p className="px-5 py-3 text-xs leading-relaxed text-muted-foreground">
              Charged on what is still open on each overdue line, not on the whole instalment — a
              family who paid most of it late owes a fine on the remainder. It stops the moment the
              line is settled, and it is not part of Outstanding: a fine can be written off at the
              counter and is not what the school demanded.
              {settings.student_cap > 0 &&
                ` No student is charged more than ${formatCurrency(settings.student_cap)} in total, spent oldest debt first.`}
              {settings.skip_before_joining &&
                ' Dues that fell due before a child joined are spared.'}
              {settings.stop_when_partly_paid &&
                ' A line with anything paid against it stops accruing.'}
            </p>
          </LedgerSheet>
        </>
      )}
    </LedgerScreen>
  );
}
