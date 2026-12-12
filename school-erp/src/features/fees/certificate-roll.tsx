'use client';

import { CircleCheckBig, Download, Loader2, Printer, TriangleAlert } from '@/components/icons';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { notifyActionFailure } from '@/components/feedback/notice';
import { issueFeeCertificateBatch, type CertificateBatch } from '@/features/fees/actions';
import {
  CERTIFICATES,
  CERTIFICATE_KINDS,
  type CertificateKind,
} from '@/features/fees/certificate-kinds';
import { PrintCertificateButton } from '@/features/fees/print-certificate-button';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency, formatNumber } from '@/lib/format';
import { downloadPdf, printHtml, warmPdfRenderer } from '@/lib/print-frame';
import { cn } from '@/lib/utils';

/**
 * One line of the certificates roll — the figures the buttons are decided by,
 * and nothing else. A `DuesRow` carries a dozen more fields the screen does not
 * print, and sending them through the client boundary would be a class's fee
 * card serialized into the page for no reader.
 */
export interface CertificateRollRow {
  studentId: string;
  name: string;
  admissionNo: string | null;
  categoryName: string | null;
  received: number;
  outstanding: number;
  unpriced: boolean;
}

/** Whether this child can be certified for that kind at all. */
function eligible(row: CertificateRollRow, kind: CertificateKind): boolean {
  return kind === 'fee_paid_certificate' ? row.received > 0 : row.outstanding > 0;
}

function refusalFor(kind: CertificateKind): string {
  return kind === 'fee_paid_certificate'
    ? 'No receipts on this student, so there is nothing to certify as paid.'
    : 'This student owes nothing, so there is nothing to certify as due.';
}

/**
 * The certificates roll, with a class's worth issued in one press.
 *
 * ── Why the roll became a client component ─────────────────────────────────
 * It was a table of two buttons per row, which a server component renders
 * perfectly well. What it could not do is answer the errand the screen exists
 * for: a clerk handed eleven scholarship forms, or a class's worth of paid
 * certificates for a board submission. Eleven presses is eleven pop-ups a
 * browser blocks from about the third, eleven print dialogs, and eleven chances
 * to lose track of which child was done — which is how numbers end up in the
 * register for certificates nobody was handed.
 *
 * A tick box needs state, so this is where the state lives. The per-row buttons
 * are unchanged and deliberately kept: one certificate for one family at the
 * counter is still the commonest act, and making that person tick a box and
 * find a toolbar would be the bulk path charging rent on the single one.
 *
 * ── Why the kind is a control and not the tab ──────────────────────────────
 * The tabs above filter WHO is listed; this says WHAT the stack is. They agree
 * by default — the paid tab starts on the paid certificate — but they are not
 * the same question, and the "Everyone" tab has no answer to the second one at
 * all. Naming the kind on the bar that issues means the button never has to be
 * read as "whatever the tab above probably meant".
 *
 * A kind nobody has designed is off, with the reason on it. The server refuses
 * it per student anyway, but a run of forty refusals is a spinner and a
 * sentence rather than an answer.
 *
 * ── Why print and download are one action delivered two ways ───────────────
 * Both issue. What differs is where the paper goes: `printHtml` puts the stack
 * in the print sheet from the page the clerk is already on — no window to be
 * blocked, and the roll stays behind it — while `downloadPdf` hands over a PDF
 * named for the class and the day, which is what a school emailing forty
 * certificates to a board actually needs. The same document either way, and
 * neither prints itself on open, which is what makes the file keepable.
 *
 * ── Why the outcome stays on screen ────────────────────────────────────────
 * A toast that says "37 of 40" scrolls away with the answer to "which three".
 * The three are named, each with its own sentence, because a child with no
 * receipts and a child whose class has no design are fixed in different places.
 */
export function CertificateRoll({
  rows,
  klass,
  mayPrint,
  designed,
  initialKind,
}: {
  rows: CertificateRollRow[];
  /** The class the roll is showing — it names the file that comes out. */
  klass: string | null;
  mayPrint: boolean;
  /** Kinds with a usable design behind them. The rest cannot be run. */
  designed: CertificateKind[];
  /** Which certificate the bar starts on — the tab's own answer. */
  initialKind: CertificateKind;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [kind, setKind] = useState<CertificateKind>(initialKind);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [outcome, setOutcome] = useState<(CertificateBatch & { kind: CertificateKind }) | null>(
    null,
  );

  const issuable = useMemo(() => rows.filter((row) => eligible(row, kind)), [rows, kind]);

  /*
   * The ticked that are still issuable, rather than the ticked.
   *
   * The two come apart the moment the kind is switched — a child ticked on the
   * paid bar owes nothing and cannot have a due certificate — and sending the
   * raw selection would ask the server for forty certificates to be told about
   * eleven refusals it could have avoided.
   */
  const chosen = issuable.filter((row) => picked.has(row.studentId));
  const nameOf = useMemo(
    () => new Map(rows.map((row) => [row.studentId, row.name])),
    [rows],
  );

  const canRun = designed.includes(kind);

  /*
   * The renderer is opened when the first student is ticked, not when the
   * pointer reaches Download.
   *
   * A register warms on hover because there the hover is all the warning there
   * is. A batch bar gets a much better signal: nobody ticks a child on this
   * roll for any reason other than running the stack, and between the tick and
   * the press there is a selection to finish and a kind to choose. Hover is
   * kept as well, below, for the clerk who ticks the header box and goes
   * straight for the button — the set inside `warmPdfRenderer` means the second
   * signal costs nothing.
   *
   * It matters more here than on a single document: a batch Download runs
   * `issueFeeCertificateBatch` first, which numbers every certificate in the
   * stack and writes a register row for each, and the launch would otherwise
   * queue up behind all of it.
   */
  const reaching = chosen.length > 0 && canRun && mayPrint;
  useEffect(() => {
    if (reaching) warmPdfRenderer();
  }, [reaching]);

  function toggle(studentId: string, on: boolean) {
    setPicked((current) => {
      const next = new Set(current);
      if (on) next.add(studentId);
      else next.delete(studentId);
      return next;
    });
  }

  function run(mode: 'print' | 'download') {
    if (chosen.length === 0 || !canRun) return;

    startTransition(async () => {
      const result = await issueFeeCertificateBatch({
        student_ids: chosen.map((row) => row.studentId),
        kind,
        label: klass ?? undefined,
      });

      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }

      setOutcome({ ...result.data, kind });

      if (mode === 'print') printHtml(result.data.html);
      else void downloadPdf(result.data.html, `${result.data.filename}.pdf`);

      const { count, issued, reissued, skipped } = result.data;
      const carried = `${formatNumber(count)} certificate${count === 1 ? '' : 's'} — ${
        issued.length
      } newly numbered${reissued.length > 0 ? `, ${reissued.length} issued again today` : ''}.`;

      if (skipped.length > 0) toast.warning(`${carried} ${skipped.length} left out.`);
      else toast.success(carried);

      // The register below, and the "issued so far" figure above it, both just
      // moved.
      router.refresh();
    });
  }

  return (
    <>
      {/* ── The bar ────────────────────────────────────────────────────────
          Above the roll rather than below it: what a run will produce is
          decided before forty rows are read, and on a full class the bottom of
          the table is well past the fold. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-surface/60 px-4 py-3">
        <Checkbox
          checked={
            issuable.length > 0 && chosen.length === issuable.length
              ? true
              : chosen.length > 0
                ? 'indeterminate'
                : false
          }
          onCheckedChange={(next) =>
            setPicked(next === true ? new Set(issuable.map((row) => row.studentId)) : new Set())
          }
          disabled={!mayPrint || issuable.length === 0}
          aria-label="Select everyone this certificate can be issued for"
        />

        <span className="text-sm font-medium tabular-nums">
          {chosen.length === 0
            ? `${formatNumber(issuable.length)} can be issued`
            : `${formatNumber(chosen.length)} selected`}
        </span>

        {/* The kind, said out loud. See the note above: the tabs choose who is
            listed, this chooses what the stack is. */}
        <div className="flex items-center gap-1 rounded-md bg-muted p-0.5">
          {CERTIFICATE_KINDS.map((entry) => {
            const on = entry === kind;
            const has = designed.includes(entry);

            return (
              <button
                key={entry}
                type="button"
                onClick={() => setKind(entry)}
                aria-pressed={on}
                title={
                  has
                    ? undefined
                    : `No ${CERTIFICATES[entry].noun} has been designed yet, so a run would refuse every student.`
                }
                className={cn(
                  'rounded px-2.5 py-1 text-xs font-medium transition-colors',
                  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  on
                    ? 'bg-card text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground',
                  !has && 'opacity-60',
                )}
              >
                {entry === 'fee_paid_certificate' ? 'Paid' : 'Due'}
              </button>
            );
          })}
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            onClick={() => run('print')}
            disabled={pending || !mayPrint || !canRun || chosen.length === 0}
            title={canRun ? undefined : `No ${CERTIFICATES[kind].noun} has been designed yet.`}
          >
            {pending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Printer className="size-4" aria-hidden />
            )}
            Issue &amp; print{chosen.length > 0 ? ` ${formatNumber(chosen.length)}` : ''}
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => run('download')}
            onPointerEnter={warmPdfRenderer}
            onFocus={warmPdfRenderer}
            disabled={pending || !mayPrint || !canRun || chosen.length === 0}
            title={canRun ? undefined : `No ${CERTIFICATES[kind].noun} has been designed yet.`}
          >
            <Download className="size-4" aria-hidden />
            Download
          </Button>
        </div>
      </div>

      {/* ── What the run did ───────────────────────────────────────────────── */}
      {outcome && (
        <div className="space-y-2 border-b border-border bg-card px-4 py-3 text-sm">
          <p className="flex items-center gap-2 font-medium">
            <CircleCheckBig className="size-4 text-success-strong" aria-hidden />
            {formatNumber(outcome.count)} {CERTIFICATES[outcome.kind].noun}
            {outcome.count === 1 ? '' : 's'} in the stack
            {outcome.reissued.length > 0 &&
              ` — ${formatNumber(outcome.reissued.length)} of them today’s certificate handed over again, under the number it already had`}
            .
          </p>

          {/* The numbers themselves. A clerk asked in March which certificate a
              family holds reads the register below, but the person who just
              pressed the button is holding the stack and needs to know what is
              on it. */}
          {[...outcome.issued, ...outcome.reissued].length > 0 && (
            <p className="text-xs text-muted-foreground">
              {[...outcome.issued, ...outcome.reissued]
                .map((row) => `${row.certificateNo} ${nameOf.get(row.studentId) ?? ''}`.trim())
                .join(' · ')}
            </p>
          )}

          {outcome.skipped.length > 0 && (
            <div className="rounded-md border border-warning/40 bg-warning/5 p-3">
              <p className="flex items-center gap-2 text-sm font-medium text-warning-strong">
                <TriangleAlert className="size-4" aria-hidden />
                {formatNumber(outcome.skipped.length)} left out
              </p>
              <ul className="mt-1.5 space-y-1 text-xs text-muted-foreground">
                {outcome.skipped.map((row) => (
                  <li key={row.studentId}>
                    <span className="font-medium text-foreground">
                      {nameOf.get(row.studentId) ?? 'Unknown student'}
                    </span>{' '}
                    — {row.why}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-surface">
            <tr className="text-left [&>th]:px-4 [&>th]:py-2.5 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-surface-foreground [&>th]:uppercase">
              <th className="w-10">
                <span className="sr-only">Select</span>
              </th>
              <th>Student</th>
              <th>Category</th>
              <th className="text-right">Received</th>
              <th className="text-right">Outstanding</th>
              <th className="w-72 text-right">
                <span className="sr-only">Issue</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row) => {
              const can = eligible(row, kind);

              return (
                <tr
                  key={row.studentId}
                  className={cn('transition-colors hover:bg-accent/40', row.unpriced && 'opacity-70')}
                >
                  <td className="px-4 py-3">
                    <Checkbox
                      checked={can && picked.has(row.studentId)}
                      onCheckedChange={(next) => toggle(row.studentId, next === true)}
                      disabled={!mayPrint || !can}
                      title={can ? undefined : refusalFor(kind)}
                      aria-label={`Select ${row.name}`}
                    />
                  </td>
                  <td className="px-4 py-3">
                    <Link
                      href={`/students/${row.studentId}/fees`}
                      className="font-medium hover:underline"
                    >
                      {row.name}
                    </Link>
                    {row.admissionNo && (
                      <span className="block text-xs text-muted-foreground tabular-nums">
                        {row.admissionNo}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">{row.categoryName ?? '—'}</td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {formatCurrency(row.received)}
                  </td>
                  <td
                    className={cn(
                      'px-4 py-3 text-right tabular-nums',
                      row.outstanding > 0 && 'font-medium text-warning-strong',
                    )}
                  >
                    {formatCurrency(row.outstanding)}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap justify-end gap-2">
                      {mayPrint ? (
                        <>
                          {/* Dead where the action would refuse, with the
                              refusal on the button rather than after the
                              press. */}
                          <PrintCertificateButton
                            studentId={row.studentId}
                            kind="fee_paid_certificate"
                            label="Paid"
                            disabled={row.received <= 0}
                            disabledReason={refusalFor('fee_paid_certificate')}
                          />
                          <PrintCertificateButton
                            studentId={row.studentId}
                            kind="fee_due_certificate"
                            label="Due"
                            disabled={row.outstanding <= 0}
                            disabledReason={refusalFor('fee_due_certificate')}
                          />
                        </>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
