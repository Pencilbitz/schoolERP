import { TriangleAlert, Users } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { EmptyState } from '@/components/shared/states';
import { loadDuesFamilies, reachMapOf, type ReachMap } from '@/features/fees/dues-recipients';
import { standingOf } from '@/features/fees/dues-standing';
import { DuesTable } from '@/features/fees/dues-table';
import { ExportCsvButton } from '@/features/fees/export-csv-button';
import { loadClassDues, type DuesRow } from '@/features/fees/student-fee-data';
import { LedgerNote, LedgerScreen, LedgerSheet, LedgerStatement } from '@/features/fees/ui';
import { getAcademicYear } from '@/lib/academic-year';
import { canExport, canView } from '@/lib/auth/permissions';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { formatCurrency, formatNumber } from '@/lib/format';
import { configuredChannels } from '@/lib/messaging/send';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Unpaid fees' };

/**
 * The four questions this screen is opened to answer.
 *
 * Routes rather than client state, like the concession strip: each is a URL, so
 * "send me the defaulter list for Class 6" is a link somebody can paste into a
 * message rather than a set of instructions for reproducing a filter.
 *
 * `due` is the default because it is the job. A register showing every child in
 * the class, most of whom have paid, is the right answer to "what does this
 * class owe" and the wrong one to "who do I ring this morning" — and the second
 * is why anybody opens a dues screen. Everyone is one click away and keeps the
 * totals honest, which is the other half of what this page is for.
 */
const VIEWS = [
  { key: 'due', label: 'With dues', hint: 'anything outstanding' },
  { key: 'defaulters', label: 'Defaulters', hint: 'past a due date' },
  { key: 'cleared', label: 'Cleared', hint: 'nothing left to pay' },
  { key: 'all', label: 'Everyone', hint: 'the whole class' },
] as const;

type ViewKey = (typeof VIEWS)[number]['key'];

function keeps(view: ViewKey, row: DuesRow): boolean {
  switch (view) {
    case 'due':
      return row.outstanding > 0;
    case 'defaulters':
      return row.overdue > 0;
    case 'cleared':
      return row.outstanding <= 0;
    default:
      return true;
  }
}

/**
 * Who owes what, a class at a time — and telling them.
 *
 * ── Why one class rather than the whole school ─────────────────────────────
 * The same reason the concession assignment screen works that way: asking for
 * every student at once runs into the 1000-row cap and shows a subset as though
 * it were the roll. A school chases fees class by class anyway, and a figure
 * that is quietly wrong about a school's total dues is worse than four clicks.
 *
 * ── Why the totals do not follow the tab ───────────────────────────────────
 * The statement at the top is the CLASS: what it was charged, what came in,
 * what is left. Recomputing it for whichever tab is open would mean the
 * "Outstanding" figure changed when a clerk switched from Defaulters to
 * Everyone, and a bursar reconciling against a bank statement would have no way
 * to know which of the two numbers they had written down. The tabs narrow the
 * list; the money is stated once.
 */
export default async function FeeDuesPage({
  searchParams,
}: {
  searchParams: Promise<{ class?: string; view?: string }>;
}) {
  const session = await requirePage('fees');
  const supabase = await createClient();
  const year = await getAcademicYear();
  const { class: classParam, view: viewParam } = await searchParams;
  const sessionId = year.selected?.id ?? null;

  const view: ViewKey =
    VIEWS.find((entry) => entry.key === viewParam)?.key ?? 'due';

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

  const [dues, live] = await Promise.all([
    activeClass ? loadClassDues(activeClass.id) : Promise.resolve(null),
    // Which channels the school can actually send on. Read here rather than in
    // the dialog because it is an admin-only table — see `lib/messaging/send`.
    configuredChannels(session.schoolId),
  ]);

  const canRemind = await canEditNow(session, 'fees');
  const rows = dues?.rows ?? [];
  const shown = rows.filter((row) => keeps(view, row));
  const inCredit = (dues?.totals.outstanding ?? 0) < 0;

  /**
   * Who could be reached, counted before anything is sent.
   *
   * Only the families with money outstanding, because they are the only rows
   * the table lets a clerk tick — loading contacts for a class that has paid
   * would be three queries to answer a question nobody asked.
   *
   * Not loaded at all for somebody who cannot send. A read-only user opening
   * this screen to look at the totals should not cause a lookup of every
   * parent's phone number in the class.
   */
  const chaseable = rows.filter((row) => row.outstanding > 0).map((row) => row.studentId);

  const reach: ReachMap =
    canRemind && chaseable.length > 0
      ? reachMapOf((await loadDuesFamilies(session.schoolId, chaseable)).values())
      : {};

  /**
   * Chat is offered only to somebody who has chat.
   *
   * A fee reminder posted to a thread is a message FROM this clerk, in their
   * own inbox, which the parent will reply to — so a school that has switched
   * chat off for the accounts role has already answered the question of whether
   * accounts should be having that conversation. Greyed rather than hidden, for
   * the same reason an unconfigured gateway is: it names the thing to change.
   */
  const canChat = canView({ role: session.role, permissions: session.permissions }, 'communication_chat');

  const counts: Record<ViewKey, number> = {
    due: rows.filter((row) => row.outstanding > 0).length,
    defaulters: rows.filter((row) => row.overdue > 0).length,
    cleared: rows.filter((row) => row.outstanding <= 0).length,
    all: rows.length,
  };

  /** Keeps the other half of the address when one half changes. */
  const hrefFor = (next: { classId?: string; view?: ViewKey }) =>
    `/fees/dues?class=${next.classId ?? activeClass?.id ?? ''}&view=${next.view ?? view}`;

  return (
    <LedgerScreen
      title="Unpaid fees"
      description="Choose a class. See who still needs to pay and how much they owe."
      crumbs={[{ label: 'Fee Counter', href: '/fees' }, { label: 'Unpaid fees' }]}
      meta={
        activeClass && (
          <span className="text-xs font-medium text-muted-foreground tabular-nums">
            {formatNumber(rows.length)} on roll · {formatNumber(counts.defaulters)} past due
          </span>
        )
      }
      actions={
        shown.length > 0 &&
        canExport({ role: session.role, permissions: session.permissions }, 'fees') && (
          <ExportCsvButton
            filename={`fee-${view}-${(activeClass?.name ?? 'class').replace(/\s+/g, '-').toLowerCase()}`}
            headers={[
              'Admission no',
              'Student',
              'Class',
              'Fee category',
              'Standing',
              'Charged',
              'Received',
              'Outstanding',
              'Overdue',
              'Late fee',
              'Priced',
            ]}
            // The tab that is open, not the whole class: a clerk who filtered to
            // defaulters and pressed Export meant the defaulters.
            rows={shown.map((row) => [
              row.admissionNo,
              row.name,
              activeClass?.name ?? null,
              row.categoryName,
              standingOf(row).label,
              // Numbers rather than formatted currency: the first thing done
              // with a dues export is to sum the outstanding column.
              row.payable,
              row.received,
              row.outstanding,
              row.overdue,
              row.lateFee,
              // A row of zeros because nobody priced the class and a row of
              // zeros because the family has paid are opposite facts, and the
              // spreadsheet has no other way to tell them apart.
              row.unpriced ? 'No structure reaches them' : 'Yes',
            ])}
          />
        )
      }
    >
      {classes.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No classes in this academic year"
          description="Add classes under Academics, then price them under Fee structures."
        />
      ) : (
        <>
          {/* Class and tab in one frame. They are two halves of one address —
              "Class 6, defaulters" — and splitting them across two loose rails
              made the page read as though the pills belonged to the table and
              the tabs to the totals. */}
          <div className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-2 border-b border-border px-4 py-3">
              <span className="text-[0.65rem] font-semibold tracking-[0.11em] text-muted-foreground uppercase">
                Class
              </span>
              <nav aria-label="Class" className="flex flex-wrap gap-1.5">
                {classes.map((klass) => (
                  <Link
                    key={klass.id}
                    href={hrefFor({ classId: klass.id })}
                    aria-current={klass.id === activeClass?.id ? 'true' : undefined}
                    className={cn(
                      'rounded-full border px-3 py-1 text-sm font-medium transition-colors',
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
            </div>

            <nav aria-label="Show" className="flex flex-wrap gap-1 bg-surface p-1">
              {VIEWS.map((entry) => {
                const on = entry.key === view;
                const count = counts[entry.key];
                // Only the defaulter count is coloured by its own value. "Nine
                // cleared" is a fact; "nine past a due date" is a job nobody has
                // done, and the two should not look alike.
                const urgent = entry.key === 'defaulters' && count > 0;

                return (
                  <Link
                    key={entry.key}
                    href={hrefFor({ view: entry.key })}
                    aria-current={on ? 'page' : undefined}
                    title={`${formatNumber(count)} ${entry.hint}`}
                    className={cn(
                      'flex flex-1 items-center justify-center gap-2 rounded-md px-3.5 py-2 text-sm font-medium transition-colors sm:flex-none',
                      'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      on
                        ? 'bg-card text-foreground shadow-xs'
                        : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                    )}
                  >
                    <span className="truncate">{entry.label}</span>
                    <span
                      className={cn(
                        'min-w-5 rounded-full px-1.5 py-0.5 text-center text-[0.6875rem] leading-none font-semibold tabular-nums',
                        urgent
                          ? 'bg-destructive-subtle text-destructive'
                          : on
                            ? 'bg-primary-subtle text-primary-subtle-foreground'
                            : 'bg-muted text-muted-foreground',
                      )}
                    >
                      {formatNumber(count)}
                    </span>
                  </Link>
                );
              })}
            </nav>
          </div>

          {!dues || rows.length === 0 ? (
            <EmptyState
              icon={Users}
              title={`No active students in ${activeClass?.name ?? 'this class'}`}
              description="Choose a school year and class with students."
            />
          ) : (
            <>
              <LedgerStatement
                /* A class whose families have paid more than it has charged is
                   IN CREDIT, and saying so is not a nicety. Rendered as
                   "outstanding: -₹54,100" the headline reads as a debt with a
                   typo, and it was drawn in the same green as a cleared class,
                   so the one figure on the page a bursar copies down said two
                   opposite things at once. `cr` is how the rows below have
                   always written it; the total now agrees with them. */
                label={`${activeClass?.name ?? 'Class'} · ${inCredit ? 'in credit' : 'outstanding'}`}
                value={
                  inCredit
                    ? `${formatCurrency(Math.abs(dues.totals.outstanding))} cr`
                    : formatCurrency(dues.totals.outstanding)
                }
                tone={dues.totals.outstanding > 0 ? 'warning' : 'success'}
                caption={
                  inCredit ? (
                    <>
                      This class has paid more than it was charged. The school still holds advances, deposits and payments it has yet to match to a fee. Some families may still owe fees.
                    </>
                  ) : (
                    <>
                      Charged for the year minus every live receipt on the child. Stated for the
                      whole class whichever tab is open, so the figure a bursar writes down does
                      not change under them.
                    </>
                  )
                }
                facts={[
                  { label: 'Charged', value: formatCurrency(dues.totals.payable) },
                  /* Named only where there is tax. "Charged" already contains
                     it — this says how much of it a school owes on rather than
                     keeps, which is the figure a return is reconciled against. */
                  ...(dues.totals.tax > 0
                    ? [
                        {
                          label: `of which ${dues.tax.label}`,
                          value: formatCurrency(dues.totals.tax),
                        },
                      ]
                    : []),
                  { label: 'Received', value: formatCurrency(dues.totals.received) },
                  { label: 'Overdue', value: formatCurrency(dues.totals.overdue) },
                  { label: 'Late fee', value: formatCurrency(dues.totals.lateFee) },
                ]}
              />

              <LedgerSheet
                caption={`${activeClass?.name ?? 'Class'} · ${VIEWS.find((entry) => entry.key === view)?.label.toLowerCase()}`}
                aside={
                  <span className="text-xs font-medium text-muted-foreground tabular-nums">
                    {shown.length} {shown.length === 1 ? 'student' : 'students'}
                  </span>
                }
              >
                {/* A class where nobody is priced looks identical to a class
                    where nobody owes anything, and they are opposite problems.
                    Inside the sheet rather than above it, so it reads as a note
                    on this table and not as a page-level alarm. */}
                {dues.unpricedCount > 0 && (
                  <LedgerNote
                    tone="warning"
                    icon={<TriangleAlert className="size-4" aria-hidden />}
                  >
                    {dues.unpricedCount === rows.length
                      ? 'No fees have been set for students in this class. Set up a fee plan and give each student a fee category.'
                      : `${dues.unpricedCount} of ${rows.length} students are not priced. Their rows show zero charged, which is not the same as owing nothing.`}
                  </LedgerNote>
                )}

                {shown.length === 0 ? (
                  <p className="px-5 py-10 text-center text-sm text-muted-foreground">
                    {view === 'defaulters'
                      ? 'Nobody in this class is past a due date.'
                      : view === 'due'
                        ? 'Every family in this class has paid up.'
                        : 'Nobody in this class matches that.'}
                  </p>
                ) : (
                  <DuesTable
                    classId={activeClass.id}
                    rows={shown}
                    canRemind={canRemind}
                    live={{ email: live.email, chat: canChat }}
                    reach={reach}
                    schoolName={session.school?.name ?? 'your school'}
                  />
                )}

                <p className="px-5 py-3 text-xs leading-relaxed text-muted-foreground">
                  Outstanding is what was charged for the year, minus every live receipt on the
                  student. Overdue counts only instalments whose date has
                  passed and which allocated receipts have not closed. So a
                  payment taken as a round figure reduces Outstanding without
                  clearing Overdue. That is correct: the school has the money,
                  and nobody has said what it was for. Late fee is what the
                  school’s fine rules add on overdue lines as of today. It is
                  not included in Outstanding, because a fine can be waived at
                  the counter and is not part of what was demanded.
                </p>
              </LedgerSheet>
            </>
          )}
        </>
      )}
    </LedgerScreen>
  );
}
