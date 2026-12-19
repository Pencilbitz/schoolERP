import { UserSearch } from '@/components/icons';
import type { Metadata } from 'next';

import { EmptyState } from '@/components/shared/states';
import { UrlPager } from '@/components/shared/url-pager';
import { Badge } from '@/components/ui/badge';
import { loadBandCandidates } from '@/features/fees/approval-bands';
import { CollectFilters, type ClassOption } from '@/features/fees/collect-filters';
import { asDuesView, keepsDues } from '@/features/fees/collect-views';
import { standingOf } from '@/features/fees/dues-standing';
import { loadClassDues, type DuesRow } from '@/features/fees/student-fee-data';
import { LedgerScreen, LedgerStatement } from '@/features/fees/ui';
import { WaiverRoll, type WaiverRollStudent } from '@/features/fees/waiver-roll';
import { WaiverTabs } from '@/features/fees/waiver-tabs';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { classChoices } from '@/lib/class-choices';
import { formatCurrency, fullName } from '@/lib/format';
import { getClassRanks } from '@/lib/students/class-ranks';
import { applyStudentOrder, sortStudents } from '@/lib/students/order';
import { signOn } from '@/lib/storage/signed';
import { likeOperand } from '@/lib/db/filter-text';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Write off a fee' };

/**
 * Writing off, from the roll instead of one card at a time.
 *
 * ── Why this page was added ────────────────────────────────────────────────
 * A write-off could only be raised from a child's fee card. The reasoning was
 * sound about the LINE — a waiver targets one instalment, and the card is the
 * only screen that knows what is open on it — and wrong about the WORK. An
 * office writing off a term's transport for eleven families had to search a
 * name, open a card, raise one, navigate back and search the next. The decision
 * was taken once; the software made them express it eleven times through six
 * screens each.
 *
 * So the line-picking has not moved. The same dialog, against the same freshly
 * read card, still lists that child's open lines and what stands on each — it
 * now takes as many of them as the decision covers, in one reason and one
 * click. What moved is FINDING the child: the roll is here, with the balance on
 * it, and the dialog opens over the list rather than replacing it.
 *
 * ── Why it is the counter's filter bar, verbatim ───────────────────────────
 * `CollectFilters` and `loadClassDues` are what `/fees/collect` uses to answer
 * the same question — which children, and what do they owe. A second filter bar
 * with its own idea of "with dues" would be one more place for this module's
 * two answers to the same question to appear, which is the thing nearly every
 * comment in it is guarding against.
 *
 * ── Why balances need a class ──────────────────────────────────────────────
 * `loadClassDues` is batched per class, for the reason given where it is
 * defined: a per-student card for the whole school is thousands of queries and
 * runs into the row cap, showing a subset as though it were the school. So the
 * money columns appear once a class is chosen. The "+" still works without one
 * — it reads that one student's card on the click — so a school that knows the
 * name can search and write off without picking a class at all.
 */

/**
 * Same sanitiser as the counter's, and the same reason: PostgREST's `or=` is a
 * comma-separated list, so punctuation typed into the box stops being text and
 * becomes more filter.
 */
const SIZES = [15, 25, 50, 100];

export default async function NewWaiverPage({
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
  const session = await requirePage('fees');
  const params = await searchParams;
  const supabase = await createClient();

  const term = (params.q ?? '').trim().slice(0, 60);
  const like = likeOperand(term);
  const status = params.status === 'inactive' ? 'inactive' : 'active';
  const size = SIZES.includes(Number(params.size)) ? Number(params.size) : 15;
  const page = Math.max(1, Number(params.page) || 1);
  const duesView = asDuesView(params.dues);

  const [
    { data: sessionRows },
    { data: classRows },
    { data: sectionRows },
    canEdit,
    approvers,
    year,
  ] = await Promise.all([
    supabase.from('academic_sessions').select('id, name').order('start_date', { ascending: false }),
    supabase
      .from('classes')
      .select('id, name, sort_order, academic_session_id')
      .order('sort_order'),
    supabase.from('sections').select('id, name, class_id, sort_order').order('sort_order'),
    canEditNow(session, 'fees'),
    // Names for the dialog's preview. The bands themselves come with the
    // student's lines (`writeOffTargets`), from the student's own year (0706).
    loadBandCandidates(session.schoolId),
    getAcademicYear(),
  ]);

  // The classes of the year picked in the bar, or the app's year when none is.
  const classes: ClassOption[] = classChoices(classRows ?? [], {
    yearId: params.session ?? year.selected?.id ?? null,
    years: sessionRows ?? [],
    keep: [params.class],
  }).map((row) => ({
    id: row.id,
    name: row.name,
    sections: (sectionRows ?? [])
      .filter((section) => section.class_id === row.id)
      .map((section) => ({ id: section.id, name: section.name })),
  }));

  const dues = params.class ? await loadClassDues(params.class) : null;
  const duesBy = new Map<string, DuesRow>((dues?.rows ?? []).map((row) => [row.studentId, row]));
  const showMoney = Boolean(dues?.klass);

  let query = supabase
    .from('students')
    .select('id, first_name, last_name, admission_no, class_name, section, photo_url', {
      count: 'exact',
    })
    .eq('status', status);

  if (params.session) query = query.eq('academic_session_id', params.session);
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

  /*
   * The balance filter is applied after the dues are joined, which the database
   * cannot do — so that page of the list is cut here. Safe only because it is
   * reached with a class chosen, which bounds the rows to a roll; paginating in
   * SQL and then dropping rows would report a total the pager cannot walk to.
   * Same shape, and same caveat, as the counter's list.
   */
  const cutHere = showMoney && duesView !== 'all';

  const { data: rows, count } = cutHere
    ? await applyStudentOrder(query)
    : await applyStudentOrder(query).range((page - 1) * size, page * size - 1);

  const ordered = sortStudents(rows ?? [], await getClassRanks());
  const kept = cutHere
    ? ordered.filter((student) => keepsDues(duesView, duesBy.get(student.id)))
    : ordered;

  const total = cutHere ? kept.length : (count ?? 0);
  const paged = cutHere ? kept.slice((page - 1) * size, page * size) : kept;

  // Signed after paging, not before: one page of the roll is fifty photographs,
  // the whole roll is every child in the school.
  const students: WaiverRollStudent[] = (
    await signOn('student-docs', paged, 'photo_url')
  ).map((student) => {
    const row = duesBy.get(student.id);
    return {
      id: student.id,
      name: fullName(student.first_name, student.last_name),
      admissionNo: student.admission_no,
      classSection: [student.class_name, student.section].filter(Boolean).join(' - ') || null,
      photoUrl: student.photo_url,
      standing: row ? standingOf(row) : null,
      outstanding: row?.outstanding ?? null,
      lateFee: row?.lateFee ?? null,
    };
  });

  const totals = dues?.totals;

  return (
    <LedgerScreen
      nav="work"
      eyebrow="Fees"
      title="Write off a fee"
      description="Find the family, then write off the line. Nothing is deducted from a bill until the write-off is approved. If the amount is below your school's threshold, it is applied as soon as it is saved."
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Waivers', href: '/fees/waivers' },
        { label: 'New' },
      ]}
      meta={
        <Badge variant="secondary" className="tabular-nums">
          {total} {total === 1 ? 'student' : 'students'}
        </Badge>
      }
    >
      <WaiverTabs active="new" />

      {showMoney && totals && (
        /* The class's standing, stated once and not following the balance
           filter — the reason the dues register gives: a total that moved when
           somebody switched the filter is a figure nobody could reconcile. */
        <LedgerStatement
          label={`Outstanding — ${dues!.klass!.name}`}
          value={formatCurrency(totals.outstanding)}
          tone={totals.outstanding > 0 ? 'warning' : 'success'}
          caption="The whole class, whatever this list is filtered to. A write-off reduces this, and never records money arriving."
          facts={[
            { label: 'Payable', value: formatCurrency(totals.payable) },
            { label: 'Received', value: formatCurrency(totals.received) },
            { label: 'Overdue', value: formatCurrency(totals.overdue) },
            { label: 'Late fee', value: formatCurrency(totals.lateFee) },
          ]}
        />
      )}

      <CollectFilters sessions={sessionRows ?? []} classes={classes} />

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
                : 'Widen the class, the section, or the session — or switch to inactive students.'
          }
        />
      ) : (
        <>
          <WaiverRoll
            students={students}
            approvers={approvers}
            canEdit={canEdit}
            showMoney={showMoney}
          />
          <UrlPager total={total} page={page} size={size} />
        </>
      )}
    </LedgerScreen>
  );
}
