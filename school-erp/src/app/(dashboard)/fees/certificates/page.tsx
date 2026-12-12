import { TriangleAlert, Users } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { EmptyState } from '@/components/shared/states';
import { CERTIFICATES, CERTIFICATE_KINDS } from '@/features/fees/certificate-kinds';
import { CertificateRoll } from '@/features/fees/certificate-roll';
import { loadClassDues, type DuesRow } from '@/features/fees/student-fee-data';
import { LedgerFigures, LedgerNote, LedgerScreen, LedgerSheet } from '@/features/fees/ui';
import { getAcademicYear } from '@/lib/academic-year';
import { canPrint } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { formatDate, formatNumber, fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';
import type { IssuedDocumentKind } from '@/types/database';

export const metadata: Metadata = { title: 'Fee certificates' };

/**
 * Which of the two certificates a class is being worked for.
 *
 * `paid` leads because it is the errand that arrives at a counter: a family
 * needs proof of what they have paid, for a tax return, a scholarship or a
 * school they are moving to. A due certificate is the rarer one — it is asked
 * for by a bank or a court, and it is a statement of what is still owed.
 *
 * The third tab is not "all students". It is everyone on the roll INCLUDING
 * the children neither certificate can be issued for, and it exists so that a
 * clerk who cannot find a name knows the child is there and why both buttons
 * are dead, rather than concluding the roll is wrong.
 */
const VIEWS = [
  { key: 'paid', label: 'Can be certified paid', hint: 'has at least one receipt' },
  { key: 'due', label: 'Has dues to certify', hint: 'something is still outstanding' },
  { key: 'all', label: 'Everyone', hint: 'the whole class' },
] as const;

type ViewKey = (typeof VIEWS)[number]['key'];

function keeps(view: ViewKey, row: DuesRow): boolean {
  switch (view) {
    case 'paid':
      return row.received > 0;
    case 'due':
      return row.outstanding > 0;
    default:
      return true;
  }
}

/**
 * Paid fee and fee due certificates, a class at a time.
 *
 * ── Why this screen exists ─────────────────────────────────────────────────
 * Both certificates could already be issued, from one place: the individual
 * child's fee card, three navigations deep under Students. That is the right
 * place to issue one when you are already looking at a family — and the wrong
 * place to be sent when the errand is the certificate itself. A clerk handed
 * eleven scholarship forms on a Monday had to search a name, open a card, read
 * a page of instalments they did not come for, press one button, and go back.
 *
 * So this is the same two acts reached the way the work actually arrives: pick
 * the class, see who can be certified for what, press the button on the row.
 *
 * ── Why the roll also issues in bulk ───────────────────────────────────────
 * Those eleven forms were still eleven presses, and a scholarship deadline or a
 * board submission is a class's worth. Eleven presses is eleven pop-ups a
 * browser blocks from about the third, eleven print dialogs, and no way to tell
 * afterwards which child was actually done. So the roll ticks, and a run issues
 * every ticked child into ONE document — printed from the page or saved as a
 * file named for the class and the day. Every certificate in it goes through
 * exactly the rules the row button goes through; see `issueFeeCertificateBatch`.
 *
 * ── Why the money is on the roll ───────────────────────────────────────────
 * `issueFeeCertificate` refuses a paid certificate for a child with no
 * receipts, and a due certificate for a child who owes nothing — correctly, but
 * only after the press. Reading `received` and `outstanding` here means the
 * button is dead before it is pressed and says why, which is the difference
 * between a rule and a rejection.
 *
 * The figures are `loadClassDues`, batched per class, for the reason given
 * where it is defined: a per-student card for the whole roll is thousands of
 * queries, and asking for every student at once meets the 1000-row cap and
 * shows a subset as though it were the school. It is also the same arithmetic
 * the dues register and the counter quote, so a certificate cannot state a
 * figure this page disagrees with.
 *
 * ── Why the register is on the same page ───────────────────────────────────
 * Issuing consumes a number from the certificate series and writes a row
 * (0093). "Did we already give this family one" is asked immediately after
 * "give this family one", by the same person, and sending them to a different
 * screen to answer it is how a school ends up issuing three.
 */
export default async function FeeCertificatesPage({
  searchParams,
}: {
  searchParams: Promise<{ class?: string; view?: string }>;
}) {
  const session = await requirePage('fees');
  const supabase = await createClient();
  const year = await getAcademicYear();
  const { class: classParam, view: viewParam } = await searchParams;
  const sessionId = year.selected?.id ?? null;

  const view: ViewKey = VIEWS.find((entry) => entry.key === viewParam)?.key ?? 'paid';
  const mayPrint = canPrint({ role: session.role, permissions: session.permissions }, 'fees');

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

  const [dues, { data: designed }, { data: issuedData }, issuedEver] = await Promise.all([
    activeClass ? loadClassDues(activeClass.id) : Promise.resolve(null),
    /*
      Whether a certificate has been designed at all — not which design a given
      child resolves to. That second question is `loadCertificateTemplate`'s,
      it depends on the class AND the heads the certificate turns out to be
      about, and answering it per row would be the whole print path run for
      every student on the roll to decide the colour of a button.

      This is the coarse half: a school that has designed nothing is told so
      once, at the top, because every button on the page is about to fail with
      the same sentence.

      `html` is selected and checked rather than trusted from `is_active`,
      because the two disagree in exactly the case this banner exists for: a
      template row created by a migration or a starter and never opened carries
      an empty body, lists everywhere as a design, and is thrown out by
      `loadCertificateTemplate` — which filters on the same `html.trim()`. A
      banner that read `is_active` alone would say the school is ready and then
      let every button refuse.
    */
    supabase
      .from('document_templates')
      .select('kind, html')
      .in('kind', [...CERTIFICATE_KINDS])
      .eq('is_active', true),
    supabase
      .from('issued_documents')
      .select('id, kind, document_no, student_id, class_name, issued_at')
      .in('kind', [...CERTIFICATE_KINDS])
      .order('issued_at', { ascending: false })
      .limit(25),
    // The whole register's size, not the twenty-five rows shown. `head: true`
    // so the number costs no rows.
    supabase
      .from('issued_documents')
      .select('id', { count: 'exact', head: true })
      .in('kind', [...CERTIFICATE_KINDS]),
  ]);

  const designedKinds = new Set(
    ((designed ?? []) as { kind: string; html: string | null }[])
      .filter((row) => (row.html ?? '').trim().length > 0)
      .map((row) => row.kind),
  );

  const issued = (issuedData ?? []) as {
    id: string;
    kind: IssuedDocumentKind;
    document_no: string | null;
    student_id: string | null;
    class_name: string | null;
    issued_at: string;
  }[];

  // Names for the register, by the ids actually on it. The register is
  // twenty-five rows and the school is not.
  const issuedStudentIds = [...new Set(issued.map((row) => row.student_id).filter(Boolean))] as string[];
  const { data: issuedStudents } =
    issuedStudentIds.length > 0
      ? await supabase
          .from('students')
          .select('id, first_name, last_name')
          .in('id', issuedStudentIds)
      : { data: null };

  const nameById = new Map(
    ((issuedStudents ?? []) as { id: string; first_name: string; last_name: string | null }[]).map(
      (row) => [row.id, fullName(row.first_name, row.last_name)],
    ),
  );

  const rows = dues?.rows ?? [];
  const shown = rows.filter((row) => keeps(view, row));

  const counts: Record<ViewKey, number> = {
    paid: rows.filter((row) => row.received > 0).length,
    due: rows.filter((row) => row.outstanding > 0).length,
    all: rows.length,
  };

  /** Keeps the other half of the address when one half changes. */
  const hrefFor = (next: { classId?: string; view?: ViewKey }) =>
    `/fees/certificates?class=${next.classId ?? activeClass?.id ?? ''}&view=${next.view ?? view}`;

  return (
    <LedgerScreen
      title="Fee certificates"
      description="Paid fee and fee due certificates, issued off the same figures the counter quotes."
      crumbs={[{ label: 'Fee Counter', href: '/fees' }, { label: 'Certificates' }]}
      meta={
        activeClass && (
          <span className="text-xs font-medium text-muted-foreground tabular-nums">
            {formatNumber(rows.length)} on roll · {formatNumber(counts.due)} with dues
          </span>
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
          {/* Both certificates need a design before either button can do
              anything, and the refusal that says so today arrives one press at
              a time. Stated once, at the top, with the way out. */}
          {CERTIFICATE_KINDS.some((kind) => !designedKinds.has(kind)) && (
            <LedgerNote tone="warning" icon={<TriangleAlert className="size-4" aria-hidden />}>
              {designedKinds.size === 0 ? (
                <>
                  No fee certificate has been designed yet, so neither button will issue anything.
                  Design them under{' '}
                  <Link href="/settings/fee-printables" className="font-medium underline">
                    Settings → Fee printables
                  </Link>
                  .
                </>
              ) : (
                <>
                  {CERTIFICATE_KINDS.filter((kind) => !designedKinds.has(kind))
                    .map((kind) => CERTIFICATES[kind].title)
                    .join(' and ')}{' '}
                  has no design yet, so that button will refuse. Design it under{' '}
                  <Link href="/settings/fee-printables" className="font-medium underline">
                    Settings → Fee printables
                  </Link>
                  .
                </>
              )}
            </LedgerNote>
          )}

          {/* Class and tab in one frame, as on the dues register — they are two
              halves of one address ("Class 6, has dues"). */}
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
                        on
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
              description="Students appear here once they are enrolled in the selected session."
            />
          ) : (
            <>
              <LedgerFigures
                items={[
                  {
                    label: 'On roll',
                    value: formatNumber(counts.all),
                    hint: 'active students in this class',
                    href: hrefFor({ view: 'all' }),
                  },
                  {
                    label: 'Can be certified paid',
                    value: formatNumber(counts.paid),
                    hint: 'have paid something this year',
                    tone: 'success',
                    href: hrefFor({ view: 'paid' }),
                  },
                  {
                    label: 'Has dues to certify',
                    value: formatNumber(counts.due),
                    hint: 'something is still outstanding',
                    tone: counts.due > 0 ? 'warning' : 'success',
                    href: hrefFor({ view: 'due' }),
                  },
                  {
                    // The whole school's register, not this class's — the other
                    // three figures narrow with the class pills and this one
                    // deliberately does not. It answers "does this school issue
                    // these at all", which is the question somebody opening the
                    // screen for the first time has.
                    label: 'Issued so far',
                    value: formatNumber(issuedEver.count ?? 0),
                    hint: 'fee certificates on the register',
                  },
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
                {!mayPrint && (
                  <LedgerNote tone="warning" icon={<TriangleAlert className="size-4" aria-hidden />}>
                    You can read this list. Ask someone with Print access under Fees to issue the certificate. The certificate uses the next number in the school&apos;s list.
                  </LedgerNote>
                )}

                {shown.length === 0 ? (
                  <p className="px-5 py-10 text-center text-sm text-muted-foreground">
                    {view === 'paid'
                      ? 'This class has no payments yet. There is nothing to include in a paid fee certificate.'
                      : view === 'due'
                        ? /* A class where nobody is priced looks identical to a
                             class where nobody owes anything, and they are
                             opposite problems — the dues register says exactly
                             this for the same data. An unpriced student has no
                             payable, so no outstanding, so never reaches the
                             "due" tab at all. */
                          rows.length > 0 && rows.every((row) => row.unpriced)
                          ? 'There is no fee amount to put on the certificate. Check the fee plan for this class. Check that students have fee groups.'
                          : 'Every family in this class has cleared, so there is nothing to certify as due.'
                        : 'Nobody in this class matches that.'}
                  </p>
                ) : (
                  /* Keyed on the class and the tab so a selection cannot survive
                     the roll it was made on. The ids would be filtered out
                     anyway — `CertificateRoll` only ever issues for students it
                     is currently showing — but a tick count carried over from
                     Class 6 into Class 7 is a sentence that lies while it is
                     read. */
                  <CertificateRoll
                    key={`${activeClass?.id ?? ''}:${view}`}
                    rows={shown.map((row) => ({
                      studentId: row.studentId,
                      name: row.name,
                      admissionNo: row.admissionNo,
                      categoryName: row.categoryName,
                      received: row.received,
                      outstanding: row.outstanding,
                      unpriced: row.unpriced,
                    }))}
                    klass={activeClass?.name ?? null}
                    mayPrint={mayPrint}
                    designed={CERTIFICATE_KINDS.filter((kind) => designedKinds.has(kind))}
                    /* The "Everyone" tab is not about either certificate, so it
                       opens on the one a counter is asked for most. */
                    initialKind={view === 'due' ? 'fee_due_certificate' : 'fee_paid_certificate'}
                  />
                )}

                <p className="px-5 py-3 text-xs leading-relaxed text-muted-foreground">
                  A paid fee certificate lists the student&apos;s receipts. A fee due certificate lists the fees still to pay. Each certificate takes the next number in its list. You can see the number below. If you print the same certificate for a child again that day, it keeps the same number.
                </p>
              </LedgerSheet>

              <LedgerSheet
                caption="Recently issued"
                note="The last twenty-five fee certificates, newest first."
              >
                {issued.length === 0 ? (
                  <p className="px-5 py-10 text-center text-sm text-muted-foreground">
                    No fee certificate has been issued yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="border-b border-border bg-surface">
                        <tr className="text-left [&>th]:px-4 [&>th]:py-2.5 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-surface-foreground [&>th]:uppercase">
                          <th>Number</th>
                          <th>Certificate</th>
                          <th>Student</th>
                          <th>Class then</th>
                          <th className="text-right">Issued</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {issued.map((row) => (
                          <tr key={row.id} className="transition-colors hover:bg-accent/40">
                            <td className="px-4 py-3 font-medium tabular-nums">
                              {row.document_no ?? '—'}
                            </td>
                            <td className="px-4 py-3 text-muted-foreground">
                              {CERTIFICATES[row.kind as keyof typeof CERTIFICATES]?.title ?? row.kind}
                            </td>
                            <td className="px-4 py-3">
                              {row.student_id ? (
                                <Link
                                  href={`/students/${row.student_id}/fees`}
                                  className="hover:underline"
                                >
                                  {nameById.get(row.student_id) ?? 'Unknown student'}
                                </Link>
                              ) : (
                                'Unknown student'
                              )}
                            </td>
                            {/* Where the child was when it was issued, not where
                                they are now — the certificate says so on paper. */}
                            <td className="px-4 py-3 text-muted-foreground">
                              {row.class_name ?? '—'}
                            </td>
                            <td className="px-4 py-3 text-right text-muted-foreground tabular-nums">
                              {formatDate(row.issued_at)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </LedgerSheet>
            </>
          )}
        </>
      )}
    </LedgerScreen>
  );
}
