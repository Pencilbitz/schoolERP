import { ChevronRight, ReceiptText, TriangleAlert, UserSearch, Users } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { EmptyState } from '@/components/shared/states';
import { UrlPager } from '@/components/shared/url-pager';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CollectFilters, type ClassOption } from '@/features/fees/collect-filters';
import { CollectRowActions } from '@/features/fees/collect-row-actions';
import { CollectCardNav, CollectRowNav } from '@/features/fees/collect-row-nav';
import { loadRollArrears } from '@/features/fees/arrears-roll';
import { BulkCollectButton } from '@/features/fees/bulk-collect-button';
import { counterHref, packRoll } from '@/features/fees/collect-return';
import { asDuesView, keepsDues, type DuesView } from '@/features/fees/collect-views';
import { CollectListYear } from '@/features/fees/collect-year';
import { standingOf, type Standing } from '@/features/fees/dues-standing';
import { loadClassDues, type DuesRow } from '@/features/fees/student-fee-data';
import { LedgerScreen, LedgerStatement } from '@/features/fees/ui';
import { getAcademicYear } from '@/lib/academic-year';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { classChoices } from '@/lib/class-choices';
import { formatCurrency, fullName } from '@/lib/format';
import { getClassRanks } from '@/lib/students/class-ranks';
import { applyStudentOrder, sortStudents } from '@/lib/students/order';
import { signOn } from '@/lib/storage/signed';
import { likeOperand } from '@/lib/db/filter-text';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Collect fee' };

/**
 * The counter, screen one: who is paying.
 *
 * ── Why this is a list and not just a search box ────────────────────────────
 * It used to be a search box alone, which assumed the clerk always knows a
 * name. They often do not: a class teacher sends "II-A, collect from everyone
 * who hasn't paid", and a parent at the window gives a class and a first name
 * that is shared by three children. Filtering by class and section and reading
 * down the roll is how the work is actually done, so that is what this is —
 * with search still there for when a name IS the fastest way in.
 *
 * ── Why every filter is a URL parameter ─────────────────────────────────────
 * Taking a payment navigates away from this screen and back. Anything held in
 * component state would be gone by then, and the clerk would re-pick the class
 * for every child in it.
 *
 * ── Why the money is on this screen at all ──────────────────────────────────
 * The list used to show a name, a class, a parent and a phone number, and not
 * one figure — on a screen whose entire purpose is money. So "collect from
 * everyone in II-A who hasn't paid" meant opening all twenty-two children to
 * find the six, and a clerk asked "how much does this family owe" had to leave
 * the counter to answer. The balance and its standing are read here now, in the
 * dues register's own words and off its own arithmetic, so the figure quoted at
 * the window cannot disagree with the figure on the child's card.
 *
 * ── Why balances need a class ───────────────────────────────────────────────
 * `loadClassDues` is batched per class for the reason given where it is
 * defined: a per-student card for the whole roll is thousands of queries, and
 * asking for every student at once runs into the 1000-row cap and shows a
 * subset as though it were the school. So the money columns appear once a class
 * is chosen, and the balance filter is disabled until then rather than offering
 * a narrowing this page cannot honestly perform.
 *
 * ── Which year the roll is ──────────────────────────────────────────────────
 * The list opens on the year the app is in, not on every enrolment the school
 * has ever recorded. A counter is worked in the current year almost always, and
 * a roll that mixed this year's II-A with last year's — same children, two rows
 * each, one of them un-billable — is a list a clerk has to weed before they can
 * use it. The year sits on the list's own header so it can be widened to "All
 * years" or moved to a past one for an arrear, which is the rarer job and is
 * one click away rather than the default.
 *
 * ── Why a row is a way in ───────────────────────────────────────────────────
 * Clicking a row opens that child's counter. The row menu is still there and
 * still takes a straightforward payment without leaving the list — that is the
 * fast path for a class being worked through one after another — but "click the
 * person you want" should not have been a thing you had to learn from a menu at
 * the right edge. `CollectRowNav` explains how the click stays out of the way
 * of copying a phone number.
 *
 * ── Why the rows are coloured ───────────────────────────────────────────────
 * The standing badge was doing this work in a column, one word at a time, which
 * is a thing you read rather than see. The same five states now also set a rule
 * down the left edge of the row and the colour of the figure, so the two rows
 * in a class that need a phone call are found by looking rather than by
 * reading forty lines. Only Defaulter carries a tint across the whole row: it
 * is the one state that is about to cost the school money, and a list where
 * every row is coloured is a list where none of them are.
 */

/**
 * PostgREST's `or=` is a comma-separated list inside brackets, so a comma, a
 * full stop or a bracket typed into the box stops being text and becomes more
 * filter. `%` is worse: it is the wildcard itself. There is no escape syntax to
 * lean on here, so anything outside letters, digits, space, hyphen and slash is
 * dropped rather than escaped — an admission number is `2024/117`, and a search
 * term is not worth a query somebody else composed.
 */
const SIZES = [15, 25, 50, 100];

function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
}

/**
 * A standing, in colour.
 *
 * Keyed off the badge's own variant so the rule at the edge of a row can never
 * disagree with the word in it — `standingOf` decides once, and this only says
 * what that decision looks like. Amber and green are fill colours and are
 * unreadable as text at the lightness that makes them good fills, which is why
 * the figure takes `-strong` and the edge takes the plain token.
 */
const TONES: Record<
  Standing['variant'],
  { edge: string; figure: string; row: string; ring: string }
> = {
  destructive: {
    edge: 'border-l-destructive',
    figure: 'text-destructive',
    row: 'bg-destructive-subtle/40 hover:bg-destructive-subtle/70',
    ring: 'ring-2 ring-destructive/50',
  },
  warning: {
    edge: 'border-l-warning',
    figure: 'text-warning-strong',
    row: 'hover:bg-warning-subtle/60',
    ring: 'ring-2 ring-warning/50',
  },
  info: {
    edge: 'border-l-info',
    figure: 'text-info-strong',
    row: 'hover:bg-info-subtle/50',
    ring: 'ring-2 ring-info/40',
  },
  success: {
    edge: 'border-l-success',
    figure: 'text-success-strong',
    row: 'hover:bg-success-subtle/50',
    // No ring. Cleared is the ordinary case and ringing three-quarters of a
    // class marks nothing — the colour has to be spent on the exceptions or it
    // stops meaning "look here".
    ring: '',
  },
  secondary: {
    edge: 'border-l-border',
    figure: 'text-muted-foreground',
    row: 'hover:bg-accent/40',
    ring: 'ring-2 ring-border',
  },
};

/** No class chosen means no balance known, so the edge claims nothing. */
const NO_TONE = {
  edge: 'border-l-transparent',
  figure: 'text-muted-foreground',
  row: 'hover:bg-accent/40',
  ring: '',
};

/**
 * The balance filter, as a coloured strip over the roll it filters.
 *
 * ── Why this is not left in the filter bar ──────────────────────────────────
 * It was a fifth dropdown up there, reading "Any balance" — a control whose
 * current state was a word in a closed select and whose options carried no
 * indication of how many rows each one held. A clerk asked "who in II-A hasn't
 * paid" had to open it, choose, and read the table to find out the answer was
 * six.
 *
 * Here the answer is the control: four counts in the colours the rows and the
 * badges already use, so the shape of a class is legible before anything is
 * clicked, and choosing is one press on the number you were already reading.
 *
 * ── Why they are links and not buttons ──────────────────────────────────────
 * Every filter on this screen is URL state, because taking a payment navigates
 * away and back (see the note at the top of the file). Links keep that, and
 * they keep middle-click and "open in a new tab" working, which a clerk
 * comparing two classes actually uses.
 *
 * A count of zero is shown, not hidden. "Defaulters 0" is the answer to the
 * question; a chip that vanished would leave a clerk unsure whether it had been
 * asked.
 */
const STRIP: {
  key: DuesView;
  label: string;
  of: (rows: DuesRow[]) => number;
  on: string;
  off: string;
}[] = [
  {
    key: 'defaulters',
    label: 'Defaulters',
    of: (rows) => rows.filter((row) => row.overdue > 0).length,
    on: 'bg-destructive text-destructive-foreground ring-destructive',
    off: 'bg-destructive-subtle/60 text-destructive ring-destructive/30 hover:bg-destructive-subtle',
  },
  {
    key: 'due',
    label: 'With dues',
    of: (rows) => rows.filter((row) => row.outstanding > 0).length,
    on: 'bg-warning text-warning-foreground ring-warning',
    off: 'bg-warning-subtle/60 text-warning-strong ring-warning/30 hover:bg-warning-subtle',
  },
  {
    key: 'cleared',
    label: 'Cleared',
    // The same predicate `keepsDues` applies, unpriced excluded — a count that
    // disagreed with the list the chip opens is worse than no count.
    of: (rows) => rows.filter((row) => !row.unpriced && row.outstanding <= 0).length,
    on: 'bg-success text-success-foreground ring-success',
    off: 'bg-success-subtle/60 text-success-strong ring-success/30 hover:bg-success-subtle',
  },
  {
    key: 'all',
    label: 'Everyone',
    of: (rows) => rows.length,
    on: 'bg-foreground text-background ring-foreground',
    off: 'bg-muted text-muted-foreground ring-border hover:bg-accent',
  },
];

export default async function CollectFeePage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    session?: string;
    class?: string;
    section?: string;
    status?: string;
    dues?: string;
    page?: string;
    size?: string;
  }>;
}) {
  // The grant is still required — it is what keeps a reader who may not see
  // fees off this list. The session is bound again since 0381: the bulk dialog's
  // history tab offers to reverse a whole upload, and whether to offer that is
  // the `edit` grant, which has nothing to do with any one class.
  const session = await requirePage('fees');
  const canCollect = canEdit(
    { role: session.role, permissions: session.permissions },
    'fees',
  );
  const params = await searchParams;
  const supabase = await createClient();

  const term = (params.q ?? '').trim().slice(0, 60);
  const like = likeOperand(term);
  const status = params.status === 'inactive' ? 'inactive' : 'active';

  /**
   * The roll's year. Absent means the app's year — `getAcademicYear` resolves
   * that to the cookie's choice and falls back to the one flagged active — and
   * the literal `all` is how somebody says they want every enrolment. Reading
   * the app's year rather than hard-coding `is_active` keeps this list with the
   * rest of the ERP when a clerk moves the year in the shell.
   */
  const year = await getAcademicYear();
  const listYearId = params.session ?? year.selected?.id ?? 'all';
  const size = SIZES.includes(Number(params.size)) ? Number(params.size) : 15;
  const page = Math.max(1, Number(params.page) || 1);
  const duesView = asDuesView(params.dues);

  /**
   * The filters, packed for the trip to the counter and back (see
   * `collect-return.ts`). Every way into a student carries it, so the class the
   * clerk is working survives the payment they are about to take.
   */
  const roll = packRoll(params);

  /*
   * What the list itself needs, and nothing more.
   *
   * The school's collection rules and its bank accounts used to be read here
   * too, for a Collect dialog that opened on a row. That dialog has gone — a
   * payment is taken at the counter — and with it three reads and a permission
   * check that this screen made on every load whether or not anybody collected
   * anything. A list that finds a student should query for finding students.
   */
  /*
   * Read together, not in turn: the filter bar's lists, the chosen class's
   * balances and the class ranks the list is sorted by are independent of each
   * other. They were three waves; this is one. The student query below still
   * waits, because whether it pages in SQL depends on the balances.
   */
  const [
    [{ data: sessionRows }, { data: classRows }, { data: sectionRows }],
    // Balances, for the chosen class only — see the note at the top of the file.
    dues,
    classRanks,
  ] = await Promise.all([
    Promise.all([
      supabase.from('academic_sessions').select('id, name').order('start_date', { ascending: false }),
      supabase
        .from('classes')
        .select('id, name, sort_order, academic_session_id')
        .order('sort_order'),
      supabase.from('sections').select('id, name, class_id, sort_order').order('sort_order'),
    ]),
    params.class ? loadClassDues(params.class) : null,
    getClassRanks(),
  ]);

  /**
   * The classes the bulk uploader offers.
   *
   * Narrowed to the list's own year. A promotion leaves a child in two classes
   * at once, so a picker showing every year lists "UKG" twice and the
   * whole-school template would carry the same admission number under both —
   * see `loadBulkCollectWorkspace`.
   */
  const bulkClasses = (classRows ?? [])
    .filter((row) => listYearId === 'all' || row.academic_session_id === listYearId)
    .map((row) => ({ id: row.id, name: row.name }));

  // The filter bar follows the roll's year too. Across every year, each class
  // is named with its own.
  const classes: ClassOption[] = classChoices(classRows ?? [], {
    yearId: listYearId === 'all' ? null : listYearId,
    years: sessionRows ?? [],
    keep: [params.class],
  }).map((row) => ({
    id: row.id,
    name: row.name,
    sections: (sectionRows ?? [])
      .filter((section) => section.class_id === row.id)
      .map((section) => ({ id: section.id, name: section.name })),
  }));

  const duesBy = new Map<string, DuesRow>((dues?.rows ?? []).map((row) => [row.studentId, row]));
  const showMoney = Boolean(dues?.klass);

  /**
   * `status` is a real filter rather than a sort, and it defaults to active.
   * A struck-off child appearing in a counter list is how money gets taken
   * against a record nobody meant to bill; the school can still see them by
   * asking, which is what the switch is for.
   */
  let query = supabase
    .from('students')
    .select(
      'id, first_name, last_name, admission_no, class_name, section, photo_url, guardian_name, father_name, guardian_phone, phone',
      { count: 'exact' },
    )
    .eq('status', status);

  if (listYearId !== 'all') query = query.eq('academic_session_id', listYearId);
  if (params.class) query = query.eq('class_id', params.class);
  if (params.section) query = query.eq('section_id', params.section);

  if (term.length >= 2) {
    query = query.or(
      [
        `first_name.ilike.${like}`,
        `last_name.ilike.${like}`,
        `admission_no.ilike.${like}`,
        `guardian_name.ilike.${like}`,
        `father_name.ilike.${like}`,
      ].join(','),
    );
  }

  /**
   * Filtering by balance has to happen after the dues are joined, which the
   * database cannot do — so that page of the list is cut here instead. Safe
   * only because it is reached with a class chosen, which bounds the rows to a
   * roll; paginating in SQL and then dropping rows would report a total the
   * pager could not walk to.
   */
  const cutHere = showMoney && duesView !== 'all';

  const { data: rows, count } = cutHere
    ? await applyStudentOrder(query)
    : await applyStudentOrder(query).range((page - 1) * size, page * size - 1);

  // The one order the whole ERP lists students in — see `lib/students/order.ts`.
  const ordered = sortStudents(rows ?? [], classRanks);
  const kept = cutHere
    ? ordered.filter((student) => keepsDues(duesView, duesBy.get(student.id)))
    : ordered;

  const total = cutHere ? kept.length : (count ?? 0);
  const pageRows = cutHere ? kept.slice((page - 1) * size, page * size) : kept;

  /**
   * The photos and the arrears, together: both need only this page's rows, and
   * neither needs the other. Signing is a storage round trip and the arrears a
   * walk through the promotion chain, so running them in turn put one whole
   * wait after the other on every load of the counter list.
   *
   * Signed after paging, not before: `photo_url` is a storage path since 0394,
   * and one page of the counter roll is fifty faces where the whole roll is
   * every child in the school.
   *
   * What this page's students still owe from the years before this one (0275).
   *
   * ── Why it is read for the PAGE and not the class ──────────────────────────
   * Every other money figure here is the class's, because the class is what
   * `loadClassDues` batches. Arrears are read for the fifteen rows actually
   * being shown: they cost a walk back through the promotion chain and a read
   * of each prior class, and doing that for a roll of four hundred to paint
   * fifteen cells is work nobody asked for. The consequence is honest — the
   * column describes the rows under it, and the class banner above says nothing
   * about arrears rather than a figure that only covered one page of them.
   *
   * ── Why it is not behind the class filter ─────────────────────────────────
   * `dues` is, because a balance needs a price list and that is per class. An
   * arrear does not: it is what a previous year already decided, and a clerk
   * who searched a name and found the child should be told about it whether or
   * not they narrowed to a class first. This is the screen where somebody is
   * about to take money from that family.
   */
  const [students, arrears] = await Promise.all([
    signOn('student-docs', pageRows, 'photo_url'),
    loadRollArrears(pageRows.map((student) => student.id)),
  ]);
  const showArrears = arrears.size > 0;
  const arrearsTotal = [...arrears.values()].reduce((sum, held) => sum + held.total, 0);

  const totals = dues?.totals;
  const defaulters = (dues?.rows ?? []).filter((row) => row.overdue > 0).length;
  const listYear = (sessionRows ?? []).find((row) => row.id === listYearId);

  return (
    <LedgerScreen
      nav="work"
      eyebrow="Fees"
      title="Collect fees"
      description="Find a student. Open their fee card to take a payment."
      helpIconOnly
      help={[
        'Type the student\'s name, admission number or parent\'s name. Choose a class or section to see a shorter list.',
        'Open a student’s fee card to check what is due and record a payment.',
        'Open Unpaid fees to see who still needs to pay.',
      ]}
      crumbs={[{ label: 'Fee Counter', href: '/fees' }, { label: 'Collect' }]}
      actions={
        <>
          {/* One class's takings as a spreadsheet, in and out. It sits beside
              the dues register deliberately: both are the answer to "the whole
              class at once" rather than "this child at the window". */}
          <BulkCollectButton
            classId={params.class ?? null}
            classes={bulkClasses}
            canCollect={canCollect}
          />
          <Button asChild variant="outline" size="sm">
            <Link href={params.class ? `/fees/dues?class=${params.class}` : '/fees/dues'}>
              <ReceiptText className="size-4" aria-hidden />
              Unpaid fees
            </Link>
          </Button>
        </>
      }
    >
      <CollectFilters classes={classes} />

      {showMoney && totals && (
        /* The class's standing, stated once. It does not follow the balance
           filter, for the reason the dues register gives: a total that changed
           when the clerk switched from Defaulters to Everyone is a figure
           nobody could reconcile against a cash box. */
        <LedgerStatement
          label={`Outstanding — ${dues!.klass!.name}`}
          value={formatCurrency(totals.outstanding)}
          tone={totals.outstanding > 0 ? 'warning' : 'success'}
          caption={
            <>
              This amount is for the whole class.{' '}
              {defaulters > 0
                ? `${defaulters} ${defaulters === 1 ? 'family is' : 'families are'} past a due date.`
                : 'Nobody is past a due date.'}
              {dues!.unpricedCount > 0 &&
                ` ${dues!.unpricedCount} ${dues!.unpricedCount === 1 ? 'student has' : 'students have'} no fee priced.`}
            </>
          }
          facts={[
            { label: 'Fees charged', value: formatCurrency(totals.payable) },
            { label: 'Fees paid', value: formatCurrency(totals.received) },
            { label: 'Overdue', value: formatCurrency(totals.overdue) },
            { label: 'Late fee', value: formatCurrency(totals.lateFee) },
          ]}
        />
      )}

      {/* ── The roll ───────────────────────────────────────────────────────
          One card, header included, whether or not it has rows in it. An
          empty state that replaced the whole card took the year control away
          with it — so a clerk who picked a year with nobody enrolled in it
          lost the control that would put them back. */}
      {/* No `overflow-hidden` on this frame, deliberately. It is what rounded
          the corners, and it is also what silently kills `position: sticky` on
          the column headings inside it — an `overflow` ancestor becomes the
          scroll container the header sticks to, so it sticks to a box that
          never scrolls and appears to do nothing. The corners are rounded on
          the first and last children instead, which is the same picture and
          leaves the page's own scroll as the one the heading follows. */}
      <section className="rounded-lg border border-border">
        <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-t-lg border-b border-border bg-linear-to-br from-sky-100 to-card px-4 py-3 dark:from-sky-500/20">
          <div className="flex items-center gap-2.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-sky-400 text-sky-950">
                <Users className="size-4" aria-hidden />
              </span>
            <div className="leading-tight">
              <p className="text-sm font-semibold text-surface-foreground">
                {dues?.klass ? `${dues.klass.name} — roll` : 'Students'}
              </p>
              <p className="text-xs text-muted-foreground">
                {total} {total === 1 ? 'student' : 'students'}
                {` · ${listYear?.name ?? 'all years'}`}
              </p>
            </div>
          </div>

          <CollectListYear sessions={sessionRows ?? []} selected={listYearId} />
        </header>

        {/* ── The class's shape, in colour, over the roll it filters ──────
            Only where balances are known. Without a class chosen this list is
            a directory, and four counts of nothing is furniture. */}
        {showMoney && (
          <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface/40 px-4 py-2.5">
            {STRIP.map((chip) => {
              const count = chip.of(dues?.rows ?? []);
              const active = duesView === chip.key;
              const next = new URLSearchParams();
              for (const [key, value] of Object.entries(params)) {
                if (value && key !== 'dues' && key !== 'page') next.set(key, String(value));
              }
              if (chip.key !== 'all') next.set('dues', chip.key);
              const query = next.toString();

              return (
                <Link
                  key={chip.key}
                  href={query ? `/fees/collect?${query}` : '/fees/collect'}
                  aria-current={active ? 'true' : undefined}
                  className={cn(
                    'flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset transition-colors',
                    active ? chip.on : chip.off,
                  )}
                >
                  {chip.label}
                  <span className="tabular-nums opacity-90">{count}</span>
                </Link>
              );
            })}

            {/* Not a filter — `keepsDues` drops an unpriced child from every
                narrowing view, so a chip for them would select nothing. It is
                said here because it is the reason a class's counts do not add
                up to its roll. */}
            {dues!.unpricedCount > 0 && (
              <span className="ml-auto text-xs text-muted-foreground">
                {dues!.unpricedCount} not priced
              </span>
            )}
          </div>
        )}

        {/* ── Money from a year nobody on this screen is looking at ────────
            Stated once, above the roll, because it is the fact most easily
            missed: the class banner, the balance column and the standing badge
            are all about the CURRENT year, and a clerk reading them has every
            reason to think they have the whole picture. Scoped to this page's
            rows and it says so — see `loadRollArrears`. */}
        {showArrears && (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-warning/40 bg-warning-subtle/40 px-4 py-2 text-xs">
            <TriangleAlert className="size-3.5 shrink-0 text-warning-strong" aria-hidden />
            <span className="font-semibold tabular-nums text-warning-strong">
              {formatCurrency(arrearsTotal)}
            </span>
            <span className="text-muted-foreground">
              brought forward from earlier years, across{' '}
              {arrears.size === 1 ? 'one student' : `${arrears.size} students`} on this page. It is
              collected at the counter, alongside this year.
            </span>
          </p>
        )}

        {students.length === 0 ? (
          <EmptyState
            icon={UserSearch}
            title={
              term
                ? `Nobody matches “${term}”`
                : cutHere
                  ? 'No student in this class is in that state'
                  : 'No students match these filters'
            }
            description={
              term
                ? 'Try part of the first name, the surname, the admission number, or the parent’s name.'
                : cutHere
                  ? 'Switch the balance filter back to “Any balance” to see the whole class.'
                  : 'Widen the class, the section, or the academic year — or switch to inactive students.'
            }
          />
        ) : (
          <>
            {/* ── The roll, on a desk ──────────────────────────────────── */}
            <table className="hidden w-full text-sm md:table">
              {/* Stuck under the app bar, which is `sticky top-0 h-14`.
                  A page of a hundred is one of four sizes this list offers, and
                  the two columns a clerk is reading it FOR — the balance and the
                  standing — are the two furthest right. Losing the headings at
                  row twelve turns the rest of the page into unlabelled money.
                  The fill is solid rather than the 60% it was: a translucent
                  heading with rows sliding under it is unreadable. */}
              <thead className="sticky top-14 z-20 border-b border-border bg-surface shadow-[0_1px_0_0_var(--color-border)] lg:top-[4.75rem]">
                <tr className="text-left [&>th]:px-4 [&>th]:py-2.5 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-surface-foreground [&>th]:uppercase">
                  <th className="border-l-4 border-l-transparent">Student</th>
                  <th>Class</th>
                  <th>Primary contact</th>
                  {showMoney && <th className="text-right">Balance</th>}
                  {/* Not behind `showMoney`. An arrear is a figure a previous
                      year already settled on; it does not need this year's
                      price list to be true, and a clerk who reached this row by
                      searching a name has to see it. */}
                  {showArrears && <th className="text-right">Brought forward</th>}
                  {showMoney && <th>Standing</th>}
                  <th className="text-right">
                    {/* The column holds the fee-card link and the chevron; the
                        payment is the row itself. Naming it "Collect" told a
                        screen reader the last cell was the thing to press. */}
                    <span className="sr-only">Links</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {students.map((student) => {
                  const name = fullName(student.first_name, student.last_name);
                  const contact = student.guardian_name ?? student.father_name;
                  const contactNo = student.guardian_phone ?? student.phone;
                  const classSection = [student.class_name, student.section]
                    .filter(Boolean)
                    .join(' - ');
                  const row = duesBy.get(student.id);
                  const standing = row ? standingOf(row) : null;
                  const tone = standing ? TONES[standing.variant] : NO_TONE;
                  const arrear = arrears.get(student.id);

                  return (
                    <CollectRowNav
                      key={student.id}
                      href={counterHref(student.id, roll)}
                      className={cn('group transition-colors', tone.row)}
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          {/* Ringed by standing. The eye lands on the face
                              first in a list of faces, and a clerk scanning for
                              the two families to ring should not have to travel
                              to the far edge of the row to find them. */}
                          <Avatar className={cn('size-9', tone.ring)}>
                            {student.photo_url && <AvatarImage src={student.photo_url} alt="" />}
                            <AvatarFallback className="text-xs">{initials(name)}</AvatarFallback>
                          </Avatar>
                          <div className="min-w-0">
                            {/* A real link, for the keyboard and for ⌘-click.
                                The row's own click handler stands down when a
                                click lands on it. */}
                            <Link
                              href={counterHref(student.id, roll)}
                              className="truncate font-medium underline-offset-4 group-hover:underline focus-visible:underline focus-visible:outline-none"
                            >
                              {name}
                            </Link>
                            <p className="text-xs text-muted-foreground">
                              Adm. No: {student.admission_no ?? '—'}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {classSection ? (
                          <span className="rounded-md bg-muted px-2 py-1 text-xs font-medium">
                            {classSection}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      {/* The parent and their number were a column each, which
                          spent a third of the table on two facts that are read
                          together and copied together. */}
                      <td className="px-4 py-3">
                        <p className="truncate text-foreground">{contact ?? '—'}</p>
                        {/* The number is a `tel:` link, and that is the whole
                            point of the column: "ring the two families in
                            amber" is the job this list is opened for after the
                            morning's collection, and a number that is only text
                            has to be read off the screen and typed into a
                            handset. It is an `<a>`, so `CollectRowNav` stands
                            down and clicking it does not open the counter. */}
                        {contactNo ? (
                          <a
                            href={`tel:${contactNo.replace(/[^\d+]/g, '')}`}
                            className="text-xs tabular-nums text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:text-foreground focus-visible:underline focus-visible:outline-none"
                          >
                            {contactNo}
                          </a>
                        ) : (
                          <p className="text-xs text-muted-foreground">No number on file</p>
                        )}
                      </td>
                      {showMoney && (
                        <td className="px-4 py-3 text-right">
                          {row ? (
                            <>
                              <p
                                className={cn(
                                  'font-semibold tabular-nums',
                                  row.outstanding > 0 ? tone.figure : 'text-muted-foreground',
                                )}
                              >
                                {formatCurrency(row.outstanding)}
                              </p>
                              {row.lateFee > 0 && (
                                <p className="text-xs tabular-nums text-destructive">
                                  + {formatCurrency(row.lateFee)} late fee
                                </p>
                              )}
                            </>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                      )}
                      {showArrears && (
                        <td className="px-4 py-3 text-right">
                          {arrear ? (
                            <>
                              <p className="font-semibold tabular-nums text-warning-strong">
                                {formatCurrency(arrear.total)}
                              </p>
                              {/* The year, not just the money. "₹4,300" on a
                                  counter list is a figure a clerk has to go and
                                  ask about; "₹4,300 · 2026-27" is a sentence
                                  they can say to the parent in front of them. */}
                              <p className="text-xs text-muted-foreground">
                                {arrear.years.length === 1
                                  ? arrear.years[0].name
                                  : `${arrear.years.length} earlier years`}
                              </p>
                            </>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                      )}
                      {showMoney && (
                        <td className="px-4 py-3">
                          {standing ? (
                            <Badge variant={standing.variant}>{standing.label}</Badge>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                      )}
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          <CollectRowActions studentId={student.id} studentName={name} />
                          {/* Says the row goes somewhere. Not a control: the
                              row and the name are both already the click. */}
                          <ChevronRight
                            className="size-4 text-muted-foreground/60 transition-colors group-hover:text-foreground"
                            aria-hidden
                          />
                        </div>
                      </td>
                    </CollectRowNav>
                  );
                })}
              </tbody>
            </table>

            {/* ── The same roll on a counter tablet ────────────────────── */}
            <ul className="divide-y divide-border md:hidden">
              {students.map((student) => {
                const name = fullName(student.first_name, student.last_name);
                const contact = student.guardian_name ?? student.father_name;
                const contactNo = student.guardian_phone ?? student.phone;
                const classSection = [student.class_name, student.section]
                  .filter(Boolean)
                  .join(' - ');
                const row = duesBy.get(student.id);
                const standing = row ? standingOf(row) : null;
                const tone = standing ? TONES[standing.variant] : NO_TONE;
                const arrear = arrears.get(student.id);

                return (
                  <CollectCardNav
                    key={student.id}
                    href={counterHref(student.id, roll)}
                    className={cn('space-y-3 p-4 transition-colors', tone.row)}
                  >
                    <div className="flex items-start gap-3">
                      <Avatar className={cn('size-9', tone.ring)}>
                        {student.photo_url && <AvatarImage src={student.photo_url} alt="" />}
                        <AvatarFallback className="text-xs">{initials(name)}</AvatarFallback>
                      </Avatar>
                      <div className="min-w-0 flex-1">
                        <Link
                          href={counterHref(student.id, roll)}
                          className="truncate font-medium underline-offset-4 focus-visible:underline focus-visible:outline-none"
                        >
                          {name}
                        </Link>
                        <p className="text-xs text-muted-foreground">
                          Adm. No: {student.admission_no ?? '—'}
                          {classSection && ` · ${classSection}`}
                        </p>
                        {/* Same `tel:` link as the desk table, and it earns
                            more here: this is the layout on a counter tablet,
                            where tapping the number IS the phone. */}
                        <p className="mt-1 truncate text-xs text-muted-foreground">
                          {contact ?? '—'}
                          {contactNo && ' · '}
                          {contactNo && (
                            <a
                              href={`tel:${contactNo.replace(/[^\d+]/g, '')}`}
                              className="tabular-nums underline-offset-4 hover:text-foreground hover:underline"
                            >
                              {contactNo}
                            </a>
                          )}
                        </p>
                      </div>
                      {standing && <Badge variant={standing.variant}>{standing.label}</Badge>}
                    </div>

                    {/* Above the balance, not beside it. On a phone the two
                        figures wrap onto one another, and the one that must not
                        be missed is the one from a year the clerk is not
                        looking at. */}
                    {arrear && (
                      <p className="rounded-md border border-warning/40 bg-warning-subtle/40 px-2.5 py-1.5 text-xs">
                        <span className="font-semibold tabular-nums text-warning-strong">
                          {formatCurrency(arrear.total)}
                        </span>{' '}
                        brought forward from{' '}
                        {arrear.years.length === 1
                          ? arrear.years[0].name
                          : `${arrear.years.length} earlier years`}
                      </p>
                    )}

                    <div className="flex items-center justify-between gap-3">
                      {row ? (
                        <p className="text-sm">
                          <span
                            className={cn(
                              'font-semibold tabular-nums',
                              row.outstanding > 0 ? tone.figure : 'text-muted-foreground',
                            )}
                          >
                            {formatCurrency(row.outstanding)}
                          </span>
                          <span className="text-xs text-muted-foreground"> outstanding</span>
                        </p>
                      ) : (
                        <span className="text-xs text-muted-foreground">Balance on the fee card</span>
                      )}
                      <CollectRowActions studentId={student.id} studentName={name} />
                    </div>
                  </CollectCardNav>
                );
              })}
            </ul>

            {/* Rounds the frame's bottom now that the section no longer clips
                — see the note on the section. */}
            <div className="rounded-b-lg border-t border-border bg-muted/30">
              <UrlPager page={page} size={size} total={total} />
            </div>
          </>
        )}
      </section>
    </LedgerScreen>
  );
}
