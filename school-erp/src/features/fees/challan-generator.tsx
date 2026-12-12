'use client';

import {
  CircleCheckBig,
  Download,
  Loader2,
  Printer,
  TriangleAlert,
  X,
} from '@/components/icons';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { notifyActionFailure } from '@/components/feedback/notice';
import { feePrintableHref } from '@/features/fees/printables';
import {
  downloadChallanBatch,
  generateClassChallans,
  printChallanBatch,
} from '@/features/fees/actions';
import { LedgerFigures } from '@/features/fees/ui';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency, formatDate } from '@/lib/format';
import { downloadPdf, warmPdfRenderer } from '@/lib/print-frame';
import { cn } from '@/lib/utils';

/**
 * Generate Fee Challan — one class or several.
 *
 * ── Why the list is priced before anything is ticked ────────────────────────
 * A challan is a numbered document. Issuing forty and then finding out that
 * eleven of them demand ₹0 would be eleven numbers burnt on slips nobody can
 * hand over. So every student's outstanding figure is computed and shown BEFORE
 * the clerk chooses, and the ones with nothing owed are listed but cannot be
 * ticked.
 *
 * ── Why "already open" is shown rather than hidden ──────────────────────────
 * A student who already holds a challan for exactly this amount gets that one
 * REPRINTED rather than a second demand minted — the same rule as the single
 * button. Hiding them would leave a clerk wondering why the stack is short.
 *
 * ── Why the roll is grouped by class rather than merged ─────────────────────
 * The stack that comes off the printer is handed out class by class. A single
 * alphabetical list spanning three classes reads fine on screen and produces a
 * pile somebody has to sort by hand.
 */

export interface GeneratableClass {
  id: string;
  name: string;
  /** False when nothing has been designed — the class can be listed, not issued. */
  hasTemplate: boolean;
  students: number;
}

export interface GeneratableStudent {
  id: string;
  name: string;
  admissionNo: string | null;
  section: string | null;
  classId: string;
  className: string;
  outstanding: number;
  /** The soonest due date among what is owed — what the slip is valid till. */
  validTill: string | null;
  /** An open challan already demanding exactly this. Reprinted, not reissued. */
  openChallanId: string | null;
  openChallanNo: string | null;
  openChallanSame: boolean;
}

interface Outcome {
  issued: { studentId: string; challanId: string; challanNo: string | null; amount: number }[];
  reprinted: { studentId: string; challanId: string; challanNo: string | null }[];
  skipped: { studentId: string; why: string }[];
}

export function ChallanGenerator({
  allClasses,
  classes,
  students,
  overflow,
  priceCap,
  canEdit,
  canPrint,
}: {
  allClasses: { id: string; name: string }[];
  classes: GeneratableClass[];
  students: GeneratableStudent[];
  /** Students beyond the pricing cap, named as a number rather than dropped silently. */
  overflow: number;
  priceCap: number;
  canEdit: boolean;
  canPrint: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();

  const designed = useMemo(
    () => new Set(classes.filter((row) => row.hasTemplate).map((row) => row.id)),
    [classes],
  );

  /*
   * Issuable, not merely owing: a student in a class with no design cannot be
   * ticked either, because the server would skip them and the tick would have
   * promised something that never happened.
   */
  const payable = useMemo(
    () => students.filter((row) => row.outstanding > 0 && designed.has(row.classId)),
    [students, designed],
  );

  const [picked, setPicked] = useState<Set<string>>(() => new Set(payable.map((s) => s.id)));
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const chosen = payable.filter((student) => picked.has(student.id));
  const total = chosen.reduce((sum, student) => sum + student.outstanding, 0);

  /** Open challans among the chosen — downloadable without issuing anything. */
  const openAmong = chosen
    .map((student) => student.openChallanId)
    .filter((id): id is string => Boolean(id));

  /** What a downloaded file is called: the classes it covers. */
  const label = classes.map((row) => row.name).join('-');

  /*
   * Open the PDF engine once a run exists, before anybody reaches for a button.
   *
   * A stack of challans has just been numbered — `outcome` is the proof — and
   * the two buttons under it are the only reason the stack was produced. So the
   * second and a half Chromium takes to launch is spent while the clerk reads
   * how many were issued and which were skipped, rather than after they decide.
   *
   * Hover is kept on the buttons as well, including on "PDF of N open", which
   * reprints without issuing anything and so never sets `outcome`.
   */
  useEffect(() => {
    if (outcome && canPrint) warmPdfRenderer();
  }, [outcome, canPrint]);

  function setClasses(next: string[]) {
    const query = new URLSearchParams(params.toString());
    query.delete('class');
    for (const id of next) query.append('class', id);
    setOutcome(null);
    router.push(next.length > 0 ? `?${query.toString()}` : '?');
  }

  function toggleClass(id: string, on: boolean) {
    const current = classes.map((row) => row.id);
    setClasses(on ? [...current, id] : current.filter((row) => row !== id));
  }

  function toggle(id: string, on: boolean) {
    setPicked((current) => {
      const copy = new Set(current);
      if (on) copy.add(id);
      else copy.delete(id);
      return copy;
    });
  }

  /** Every issuable student in one class, ticked or cleared together. */
  function toggleWholeClass(classId: string, on: boolean) {
    const ids = payable.filter((row) => row.classId === classId).map((row) => row.id);
    setPicked((current) => {
      const copy = new Set(current);
      for (const id of ids) {
        if (on) copy.add(id);
        else copy.delete(id);
      }
      return copy;
    });
  }

  function generate() {
    if (chosen.length === 0) return;
    startTransition(async () => {
      const result = await generateClassChallans({
        class_ids: [...new Set(chosen.map((student) => student.classId))],
        student_ids: chosen.map((student) => student.id),
      });
      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }
      setOutcome(result.data);
      toast.success(
        `${result.data.issued.length} issued, ${result.data.reprinted.length} reprinted.`,
      );
      router.refresh();
    });
  }

  /**
   * Hand a stack over.
   *
   * The window is opened SYNCHRONOUSLY in the click handler, before the action
   * is awaited — `window.open` after an `await` has crossed a task boundary and
   * is blocked as a popup. Four buttons in this codebase now know that.
   *
   * The two buttons end in two different places and the SERVER says which:
   * `delivery: 'print'` is markup for a window that prints itself, `'file'` is
   * markup on its way to the PDF renderer. The switch is where that is read,
   * and it is the only part of this client that knows the difference.
   *
   * Only the print path opens a window, and it opens it synchronously — after
   * an `await` every browser treats `window.open` as a pop-up. A download needs
   * no window at all, which is the second reason it is better: there is nothing
   * left for a blocker to swallow.
   */
  function deliver(ids: string[], mode: 'print' | 'download') {
    if (ids.length === 0) return;

    const win =
      mode === 'print' ? window.open('', '_blank', 'width=900,height=1000') : null;
    if (mode === 'print') {
      if (!win) {
        toast.error('Your browser blocked the print window. Allow pop-ups for this site.');
        return;
      }
      win.document.write(
        `<p style="font:14px sans-serif;padding:24px">Preparing ${ids.length} challan${ids.length === 1 ? '' : 's'}…</p>`,
      );
    }

    startTransition(async () => {
      const result =
        mode === 'download' ? await downloadChallanBatch(ids, label) : await printChallanBatch(ids);

      if (!result.ok) {
        win?.close();
        notifyActionFailure(result);
        return;
      }

      switch (result.data.delivery) {
        case 'print':
          win?.document.open();
          win?.document.write(result.data.html);
          win?.document.close();
          break;
        case 'file': {
          const saved = await downloadPdf(result.data.html, `${result.data.filename}.pdf`);
          if (!saved) return;
          break;
        }
      }

      if (result.data.missing.length > 0) {
        toast.warning(
          `${result.data.count} in the stack. Left out: ${result.data.missing.join(', ')}.`,
        );
      } else if (mode === 'download') {
        toast.success(`${result.data.count} challans saved as ${result.data.filename}.pdf.`);
      }
    });
  }

  const undesigned = classes.filter((row) => !row.hasTemplate);

  return (
    <>
      {/* ── The picker ─────────────────────────────────────────────────────
          Classes first, because pricing is what this screen spends and the
          selection is what bounds it. */}
      <section className="rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center gap-3 px-4 py-3.5">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm">
                {classes.length === 0
                  ? 'Pick classes'
                  : `${classes.length} class${classes.length === 1 ? '' : 'es'}`}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-80 w-56 overflow-y-auto">
              <DropdownMenuLabel>Issue for</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {allClasses.map((row) => (
                <DropdownMenuCheckboxItem
                  key={row.id}
                  checked={classes.some((chosenClass) => chosenClass.id === row.id)}
                  onCheckedChange={(next) => toggleClass(row.id, next === true)}
                  onSelect={(event) => event.preventDefault()}
                >
                  {row.name}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Chips rather than a summary line: a class you can see is a class
              you can take back off without reopening the menu. */}
          <div className="flex flex-wrap items-center gap-1.5">
            {classes.map((row) => (
              <Badge
                key={row.id}
                variant={row.hasTemplate ? 'secondary' : 'warning'}
                className="gap-1 pr-1"
              >
                {row.name}
                <span className="tabular-nums opacity-70">{row.students}</span>
                <button
                  type="button"
                  onClick={() => toggleClass(row.id, false)}
                  className="rounded-sm p-0.5 hover:bg-background/60"
                  aria-label={`Remove ${row.name}`}
                >
                  <X className="size-3" aria-hidden />
                </button>
              </Badge>
            ))}
          </div>

          {classes.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto text-muted-foreground"
              onClick={() => setClasses([])}
            >
              Clear
            </Button>
          )}
        </div>

        <p className="border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
          Every student’s outstanding amount is worked out before anything is issued. So
          no number is wasted on a slip demanding nothing.
        </p>
      </section>

      {classes.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-4 py-12 text-center text-sm text-muted-foreground">
          Pick one class or several to see who owes what.
        </p>
      ) : students.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-4 py-12 text-center text-sm text-muted-foreground">
          No active student in {classes.length === 1 ? 'this class' : 'these classes'}.
        </p>
      ) : (
        <>
          {/* ── The figures ────────────────────────────────────────────────
              What is about to be demanded, before the roll rather than after
              it. On a class of forty the total is otherwise below the fold. */}
          <LedgerFigures
            items={[
              { label: 'On the roll', value: String(students.length) },
              {
                label: 'Owing',
                value: String(payable.length),
                hint: payable.length === students.length ? undefined : 'the rest owe nothing',
              },
              { label: 'Ticked', value: String(chosen.length) },
              {
                label: 'To be demanded',
                value: formatCurrency(total),
                tone: total > 0 ? 'warning' : 'default',
              },
            ]}
          />

          {undesigned.length > 0 && (
            <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
              <span>
                No challan has been designed for{' '}
                <strong>{undesigned.map((row) => row.name).join(', ')}</strong>, so nothing can be
                issued there. The {undesigned.length === 1 ? 'class is' : 'classes are'} listed
                below but cannot be ticked. Design one under{' '}
                <Link href={feePrintableHref('challan')} className="underline">
                  Settings → Fee Challan Template
                </Link>
                .
              </span>
            </p>
          )}

          {overflow > 0 && (
            <p className="flex items-start gap-2 rounded-lg border border-border bg-surface/60 p-3 text-sm text-muted-foreground">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                Showing the first {priceCap} students. {overflow} more are in this selection and
                are not listed — issue these, then narrow the classes and come back.
              </span>
            </p>
          )}

          {/* ── The roll, class by class ───────────────────────────────────── */}
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full min-w-[48rem] text-sm">
              <thead className="border-b border-border bg-surface">
                <tr className="text-left [&>th]:px-3 [&>th]:py-3 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-surface-foreground [&>th]:uppercase">
                  <th className="w-10">
                    <Checkbox
                      checked={payable.length > 0 && picked.size === payable.length}
                      onCheckedChange={(next) =>
                        setPicked(next === true ? new Set(payable.map((s) => s.id)) : new Set())
                      }
                      aria-label="Select every student who owes something"
                      disabled={!canEdit || payable.length === 0}
                    />
                  </th>
                  <th>Student</th>
                  <th>Section</th>
                  <th className="text-right">Outstanding</th>
                  <th>Valid till</th>
                  <th>Note</th>
                </tr>
              </thead>

              {classes.map((row) => {
                const roll = students.filter((student) => student.classId === row.id);
                if (roll.length === 0) return null;

                const issuable = roll.filter(
                  (student) => student.outstanding > 0 && row.hasTemplate,
                );
                const ticked = issuable.filter((student) => picked.has(student.id)).length;

                return (
                  <tbody key={row.id} className="divide-y divide-border border-b border-border">
                    {/* The class band: its own select-all, because "tick LKG"
                        is the action a clerk actually wants when two classes
                        are on screen. */}
                    <tr className="bg-muted/40">
                      <td className="px-3 py-2">
                        <Checkbox
                          checked={issuable.length > 0 && ticked === issuable.length}
                          onCheckedChange={(next) => toggleWholeClass(row.id, next === true)}
                          aria-label={`Select every student in ${row.name}`}
                          disabled={!canEdit || issuable.length === 0}
                        />
                      </td>
                      <td colSpan={5} className="px-3 py-2">
                        <span className="text-xs font-semibold tracking-[0.08em] uppercase">
                          {row.name}
                        </span>
                        <span className="ml-2 text-xs text-muted-foreground tabular-nums">
                          {issuable.length} of {roll.length} owing
                          {row.hasTemplate ? '' : ' · no design'}
                        </span>
                      </td>
                    </tr>

                    {roll.map((student) => {
                      const blocked = student.outstanding <= 0 || !row.hasTemplate;
                      return (
                        <tr
                          key={student.id}
                          className={cn(
                            'transition-colors',
                            blocked ? 'opacity-50' : 'hover:bg-muted/30',
                          )}
                        >
                          <td className="px-3 py-2.5">
                            <Checkbox
                              checked={picked.has(student.id)}
                              onCheckedChange={(next) => toggle(student.id, next === true)}
                              disabled={blocked || !canEdit}
                              aria-label={`Issue a challan to ${student.name}`}
                            />
                          </td>
                          <td className="px-3 py-2.5">
                            <p className="font-medium">{student.name}</p>
                            <p className="text-xs text-muted-foreground">
                              {student.admissionNo ?? '—'}
                            </p>
                          </td>
                          <td className="px-3 py-2.5 text-muted-foreground">
                            {student.section ?? '—'}
                          </td>
                          <td className="px-3 py-2.5 text-right font-medium tabular-nums">
                            {student.outstanding > 0 ? formatCurrency(student.outstanding) : '—'}
                          </td>
                          <td className="px-3 py-2.5 text-muted-foreground">
                            {student.validTill ? formatDate(student.validTill) : '—'}
                          </td>
                          <td className="px-3 py-2.5 text-xs text-muted-foreground">
                            {student.outstanding <= 0
                              ? 'Nothing owed'
                              : !row.hasTemplate
                                ? 'Nothing to print it on'
                                : student.openChallanSame
                                  ? `${student.openChallanNo} already demands this — it will be reprinted`
                                  : student.openChallanNo
                                    ? `${student.openChallanNo} will be superseded`
                                    : ''}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                );
              })}
            </table>
          </div>

          {/* ── The action bar ─────────────────────────────────────────────
              Sticky, because the decision is made while reading the roll and a
              class of forty puts the button off the bottom of the screen. */}
          <div className="sticky bottom-4 z-10 flex flex-wrap items-center gap-3 rounded-card border border-card-border bg-card/95 p-3.5 shadow-lg backdrop-blur">
            <span className="mr-auto text-sm">
              <span className="font-medium tabular-nums">{chosen.length}</span>
              <span className="text-muted-foreground"> of {payable.length} ticked · </span>
              <span className="font-medium tabular-nums">{formatCurrency(total)}</span>
              <span className="text-muted-foreground"> to be demanded</span>
            </span>

            {/* Downloadable without issuing anything: these students already
                hold an open demand, and a lost slip should not cost a new
                number. */}
            {canPrint && openAmong.length > 0 && (
              <Button
                variant="outline"
                disabled={pending}
                onPointerEnter={warmPdfRenderer}
                onFocus={warmPdfRenderer}
                onClick={() => deliver(openAmong, 'download')}
              >
                <Download className="size-4" aria-hidden />
                PDF of {openAmong.length} open
              </Button>
            )}

            <Button onClick={generate} disabled={!canEdit || pending || chosen.length === 0}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Issue {chosen.length} challan{chosen.length === 1 ? '' : 's'}
            </Button>
          </div>
        </>
      )}

      {outcome && (
        <section className="space-y-3 rounded-lg border border-success/40 bg-success-subtle/30 p-4">
          <h2 className="flex items-center gap-2 font-semibold text-success-strong">
            <CircleCheckBig className="size-4" aria-hidden />
            {outcome.issued.length} issued, {outcome.reprinted.length} reprinted
            {outcome.skipped.length > 0 && `, ${outcome.skipped.length} skipped`}
          </h2>

          {outcome.skipped.length > 0 && (
            /* Named, not counted. "38 issued" is not a useful answer when a
               class has 40 children — the two that did not are the point. */
            <ul className="space-y-1 text-sm">
              {outcome.skipped.map((row) => (
                <li key={row.studentId} className="text-muted-foreground">
                  {students.find((student) => student.id === row.studentId)?.name ??
                    row.studentId}{' '}
                  — {row.why}
                </li>
              ))}
            </ul>
          )}

          {canPrint && (
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={pending}
                onPointerEnter={warmPdfRenderer}
                onFocus={warmPdfRenderer}
                onClick={() =>
                  deliver(
                    [...outcome.issued, ...outcome.reprinted].map((row) => row.challanId),
                    'download',
                  )
                }
              >
                <Download className="size-4" aria-hidden />
                Download PDF
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() =>
                  deliver(
                    [...outcome.issued, ...outcome.reprinted].map((row) => row.challanId),
                    'print',
                  )
                }
              >
                <Printer className="size-4" aria-hidden />
                Print the stack
              </Button>
            </div>
          )}

          <p className="text-xs text-muted-foreground">
            One document with a page break between each slip — press print once and take the stack
            off the printer, or choose “Save as PDF” to keep the file.{' '}
            <Link href="/fees/challans" className="underline">
              The register
            </Link>{' '}
            has every one of them.
          </p>
        </section>
      )}
    </>
  );
}
