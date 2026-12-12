'use client';

import {
  ArrowLeft,
  CircleCheck,
  Download,
  Loader2,
  Minus,
  Plus,
  Save,
  Stamp,
  TriangleAlert,
} from '@/components/icons';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';

import { DocumentCanvas } from '@/components/shared/document-canvas';
import { TypedFields } from '@/components/shared/typed-fields';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import {
  issueTransferCertificate,
  reprintTransferCertificate,
  updateTcFields,
} from '@/features/students/actions';
import { IssueWithDuesDialog } from '@/features/students/tc-dues-dialog';
import type { FeeDues } from '@/features/students/tc-dues';
import { offPageQuestions, type PreviewDocument } from '@/features/templates/fill-preview';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency, formatDate } from '@/lib/format';
import {
  documentFileName,
  downloadPdf,
  printHtml,
  warmPdfRenderer,
} from '@/lib/print-frame';
import { cn } from '@/lib/utils';
import type { ExitStatus, PageSize } from '@/types/database';
import { PreviousPageLink } from '@/components/layout/previous-page-link';
import { PreviousPageLabel } from '@/components/layout/nav-trail';
import { notifyActionFailure } from '@/components/feedback/notice';

/** The answers a document arrives carrying, keyed by the token each one fills. */
function seedOf(document: PreviewDocument): Record<string, string> {
  return Object.fromEntries(document.questions.map((question) => [question.token, question.value]));
}

/**
 * The certificate, and everything the decision to issue it needs, side by side.
 *
 * ── Why the paper is the biggest thing on the screen ───────────────────────
 * Because the paper is the work. The questions this design asks that no table
 * answers — conduct, most often — are boxes sitting on the lines they fill, so
 * typing "Good" happens where "Good" will print rather than in a labelled field
 * whose relationship to the document is a guess. Everything else on this screen
 * is a margin note: what is owed, who approved it, what pressing the button
 * does.
 *
 * ── Why printing and saving happen from here ───────────────────────────────
 * A pop-up that prints itself is how this used to end, and it ended two ways:
 * a certificate the clerk never saw again, or a blocked window and a clerk who
 * believes the button is broken. `printHtml` prints the same markup from a
 * hidden frame on this page, so the certificate stays on screen behind the
 * print sheet — and `downloadPdf` sends that exact string to the renderer and
 * saves the PDF the school can email.
 */
export function TcWorkspace({
  exitId,
  studentId,
  studentName,
  admissionNo,
  classSection,
  status,
  tcNo,
  issuedOn,
  leavingDate,
  reason,
  destination,
  outstanding,
  dues,
  booksOut,
  duesWaivedReason,
  requestedByName,
  decidedByName,
  decisionNote,
  templateName,
  pageSize,
  document: source,
  mayIssue,
  mayPrint,
}: {
  exitId: string;
  studentId: string;
  studentName: string;
  admissionNo: string | null;
  classSection: string | null;
  status: ExitStatus;
  tcNo: string | null;
  issuedOn: string | null;
  leavingDate: string;
  reason: string;
  destination: string | null;
  /** Owed now before issue; owed at issue afterwards. The page says which. */
  outstanding: number;
  /** Fee by fee, behind `outstanding`. Null once issued: the breakdown is not kept. */
  dues: FeeDues | null;
  /** Library books still out. Read before issue only; 0 afterwards. */
  booksOut: number;
  duesWaivedReason: string | null;
  requestedByName: string | null;
  decidedByName: string | null;
  decisionNote: string | null;
  templateName: string;
  pageSize: PageSize;
  document: PreviewDocument;
  mayIssue: boolean;
  mayPrint: boolean;
}) {
  const router = useRouter();
  const [working, startTransition] = useTransition();
  const [issuing, setIssuing] = useState(false);
  // One flag for "the server is doing something", whichever button asked.
  const pending = working || issuing;
  const [scale, setScale] = useState(1);

  const issued = status === 'issued';
  const editable = mayIssue && status !== 'rejected';

  /*
   * Open the PDF engine as soon as there is a certificate to save.
   *
   * Warming on mount would be wrong — this screen is also where a clerk fills
   * the conduct line on an exit that has not been issued yet, and that visit
   * downloads nothing. An ISSUED certificate in front of somebody allowed to
   * print it is a different matter: the single button below is the only thing
   * this page is for at that point.
   *
   * The head start is worth more here than the hover it replaces, because
   * Download first calls `reprintTransferCertificate` — or `updateTcFields`,
   * when the conduct line has been edited — before any markup exists to lay
   * out. Hover is kept on the button too, for the clerk who issues and goes
   * straight for it in the same breath.
   */
  useEffect(() => {
    if (issued && mayPrint) warmPdfRenderer();
  }, [issued, mayPrint]);

  /*
   * What the certificate arrived carrying, and what has been typed since.
   *
   * `saved` is the yardstick for "has anything changed" — an issued certificate
   * whose conduct line has been edited must be written back before it prints,
   * or the school hands over a document that disagrees with its own register.
   *
   * ── Why a new document is merged rather than adopted ──────────────────────
   * Saving re-reads this page from the server, so a fresh `source` arrives while
   * somebody may already be typing the next line. Taking it wholesale threw that
   * line away; ignoring it left the boxes showing what they held before the
   * save. So the two are compared: a token whose SERVER value moved is taken
   * from the server — that is the correction being confirmed — and every other
   * token keeps what is on screen. What was typed and not yet saved survives a
   * refresh, and what was saved is never shown as unsaved.
   */
  const [held, setHeld] = useState(() => ({ source, answers: seedOf(source) }));

  if (held.source !== source) {
    const before = seedOf(held.source);
    const after = seedOf(source);
    const merged = { ...held.answers };

    for (const [token, value] of Object.entries(after)) {
      if (value !== (before[token] ?? '')) merged[token] = value;
    }
    setHeld({ source, answers: merged });
  }

  const answers = held.answers;
  const saved = seedOf(source);

  const change = useCallback(
    (token: string, value: string) =>
      setHeld((was) => ({ ...was, answers: { ...was.answers, [token]: value } })),
    [],
  );

  const dirty = source.questions.some(
    (question) => (answers[question.token] ?? '') !== (saved[question.token] ?? ''),
  );
  const blanks = source.questions.filter((question) => !(answers[question.token] ?? '').trim());
  const offPage = offPageQuestions(source);

  const owes = outstanding > 0;
  // Either half of "no dues" being open is what makes the server demand a
  // reason, so either one routes Issue through the dues confirmation.
  const holdsBooks = !issued && booksOut > 0;
  const fileName = documentFileName(
    `Transfer Certificate ${tcNo ?? 'draft'} ${studentName}`,
  );

  /**
   * The certificate as the server renders it, ready to print or to save.
   *
   * Unsaved edits are written back first rather than merged into the print on
   * the way past: the file a school keeps and the row the register shows have
   * to say the same thing, and the only way to guarantee that is for the print
   * to come from what was stored.
   */
  async function currentDocument(): Promise<{ html: string; title: string } | null> {
    const result =
      dirty && mayIssue
        ? await updateTcFields(exitId, answers)
        : await reprintTransferCertificate(exitId);

    if (!result.ok) {
      notifyActionFailure(result);
      return null;
    }
    if (dirty && mayIssue) router.refresh();
    return result.data;
  }

  function handle(action: 'print' | 'download' | 'save') {
    startTransition(async () => {
      const printable = await currentDocument();
      if (!printable) return;

      if (action === 'print') printHtml(printable.html);
      if (action === 'download') {
        const saved = await downloadPdf(printable.html, fileName);
        if (saved) toast.success('Saved to your downloads as a PDF.');
      }
      if (action === 'save') toast.success('The certificate has been updated.');
    });
  }

  /*
   * Awaited rather than pushed into a transition, so the confirmation stays
   * open with its spinner until the number has actually been minted. A dialog
   * that closes on the click leaves the clerk looking at an unchanged page
   * wondering whether they pressed it.
   *
   * Resolves whether it issued, so the dues confirmation can stay open on a
   * refusal with the reason the clerk typed still in it.
   */
  async function issue(waiveReason = ''): Promise<boolean> {
    setIssuing(true);
    try {
      const result = await issueTransferCertificate({
        id: exitId,
        dues_waived_reason: waiveReason,
        certificate_fields: answers,
      });

      if (!result.ok) {
        notifyActionFailure(result);
        return false;
      }

      toast.success(
        `Transfer certificate ${result.data.tcNo ?? ''} issued. Print or download it from here.`,
      );
      // The page re-reads the exit: the number and the issue date the paper was
      // drawn without now exist, and the canvas redraws with them on it.
      router.refresh();
      printHtml(result.data.html);
      return true;
    } finally {
      setIssuing(false);
    }
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_21rem]">
      <section className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface/60 px-3 py-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{templateName}</p>
            <p className="text-xs text-muted-foreground">
              {pageSize} ·{' '}
              {blanks.length === 0
                ? 'every line the design asks for is filled'
                : `${blanks.length} ${blanks.length === 1 ? 'line is' : 'lines are'} still blank`}
            </p>
          </div>

          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="Smaller"
              disabled={scale <= 0.5}
              onClick={() => setScale((at) => Math.max(0.5, Number((at - 0.1).toFixed(2))))}
            >
              <Minus className="size-4" aria-hidden />
            </Button>
            <span className="w-12 text-center text-xs tabular-nums text-muted-foreground">
              {Math.round(scale * 100)}%
            </span>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="Larger"
              disabled={scale >= 1.5}
              onClick={() => setScale((at) => Math.min(1.5, Number((at + 0.1).toFixed(2))))}
            >
              <Plus className="size-4" aria-hidden />
            </Button>
          </div>
        </div>

        <div className="overflow-auto rounded-lg border border-border bg-muted/40 p-4">
          <DocumentCanvas
            document={source}
            values={answers}
            onChange={change}
            pageSize={pageSize}
            readOnly={!editable}
            scale={scale}
          />
        </div>

        {editable && (
          <p className="text-xs text-muted-foreground">
            The blue boxes are lines this design asks for that no record answers. Type into them
            here and they print exactly where they sit.
            {!issued && ' Nothing is saved until the certificate is issued.'}
          </p>
        )}
      </section>

      <aside className="space-y-4 lg:sticky lg:top-4">
        <StatusPanel
          status={status}
          tcNo={tcNo}
          issuedOn={issuedOn}
          studentName={studentName}
          admissionNo={admissionNo}
          classSection={classSection}
          leavingDate={leavingDate}
          reason={reason}
          destination={destination}
          requestedByName={requestedByName}
          decidedByName={decidedByName}
          decisionNote={decisionNote}
        />

        {(owes || holdsBooks) && (
          <div className="space-y-2 rounded-lg border border-warning/40 bg-warning/5 p-3">
            {owes && (
              <p className="flex items-start gap-2 text-sm">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
                <span>
                  <strong className="text-base">{formatCurrency(outstanding)}</strong>{' '}
                  {issued ? 'was outstanding when this was issued.' : 'is still pending in fees.'}
                </span>
              </p>
            )}

            {holdsBooks && (
              <p className="flex items-start gap-2 text-sm">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
                <span>
                  {booksOut === 1
                    ? 'One library book is still out.'
                    : `${booksOut} library books are still out.`}
                </span>
              </p>
            )}

            {issued ? (
              duesWaivedReason && (
                <p className="text-xs text-muted-foreground">{duesWaivedReason}</p>
              )
            ) : (
              <p className="text-xs text-muted-foreground">
                {owes && 'The certificate will say so. '}
                It can still be issued: issuing lists
                {owes ? ' every pending fee' : ' what is outstanding'} and asks why it is going out
                anyway.
              </p>
            )}
          </div>
        )}

        {offPage.length > 0 && editable && (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">
              {offPage.length === 1 ? 'One line the design uses' : `${offPage.length} lines the design uses`}{' '}
              somewhere a box cannot be drawn — inside an image or a link, or nowhere on the page any
              more. Fill them here.
            </p>
            <TypedFields
              questions={offPage.map((question) => ({
                ...question,
                value: answers[question.token] ?? question.value,
              }))}
              disabled={pending}
              onChange={change}
            />
          </div>
        )}

        <div className="space-y-2 rounded-lg border border-border p-3">
          {status === 'requested' && (
            <p className="text-sm text-muted-foreground">
              This exit is still waiting for a decision. Nothing can be issued until it is approved,
              but what you type here is a draft you can come back to.
            </p>
          )}

          {status === 'rejected' && (
            <p className="text-sm text-muted-foreground">
              This exit was refused, so no certificate belongs to it. A fresh exit can be started
              from the student’s record.
            </p>
          )}

          {status === 'approved' && !mayIssue && (
            <p className="text-sm text-muted-foreground">
              Approved and waiting for a certificate. Issuing it is not yours to do — the register
              says whose it is.
            </p>
          )}

          {status === 'approved' && mayIssue && (
            <>
              {/* Anything outstanding — a fee or a book — and Issue opens the
                  list of it with the reason under it. Nothing outstanding, and
                  it is the plain "this cannot be undone" it always was. */}
              {dues && (owes || holdsBooks) ? (
                <IssueWithDuesDialog
                  trigger={issueButton(pending)}
                  studentId={studentId}
                  studentName={studentName}
                  dues={dues}
                  booksOut={booksOut}
                  blanks={blanks.length}
                  onConfirm={issue}
                />
              ) : (
                <ConfirmDialog
                  trigger={issueButton(pending)}
                  title="Issue this transfer certificate?"
                  description={
                    <>
                      A TC number is minted, the certificate is printed and {studentName} comes off
                      the roll. The number cannot be reused and the issue cannot be undone.
                      {blanks.length > 0 && (
                        <>
                          {' '}
                          <strong>
                            {blanks.length === 1
                              ? 'One line is still blank'
                              : `${blanks.length} lines are still blank`}
                          </strong>{' '}
                          and will print empty.
                        </>
                      )}
                    </>
                  }
                  confirmLabel="Issue it"
                  onConfirm={async () => {
                    await issue();
                  }}
                />
              )}
              <p className="text-xs text-muted-foreground">
                The print sheet opens here, over this page. It is also where “Save as PDF” lives.
              </p>
            </>
          )}

          {issued && (
            <div className="space-y-2">
              <p className="flex items-center gap-2 text-sm">
                <CircleCheck className="size-4 shrink-0 text-success" aria-hidden />
                <span>
                  Issued{issuedOn ? ` on ${formatDate(issuedOn)}` : ''}
                  {tcNo ? ' as ' : ''}
                  {tcNo && <strong className="font-mono">{tcNo}</strong>}
                </span>
              </p>

              {/* One button, and it saves a file.

                  Print is gone rather than disabled: a certificate is a
                  document a family keeps, forwards and produces at the next
                  school's counter, and a PDF does all three. The office can
                  print the file it downloaded — what has gone is the button
                  that went straight to a printer and left nothing behind, so
                  a reprint meant re-rendering rather than reopening. */}
              {mayPrint && (
                <Button
                  className="w-full"
                  disabled={pending}
                  onPointerEnter={warmPdfRenderer}
                  onFocus={warmPdfRenderer}
                  onClick={() => handle('download')}
                >
                  {pending ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  ) : (
                    <Download className="size-4" aria-hidden />
                  )}
                  Download as PDF
                </Button>
              )}

              {mayIssue && (
                <Button
                  variant="ghost"
                  className="w-full"
                  disabled={pending || !dirty}
                  onClick={() => handle('save')}
                >
                  <Save className="size-4" aria-hidden />
                  {dirty ? 'Save the changes' : 'No changes to save'}
                </Button>
              )}

              {mayIssue && (
                <p className="text-xs text-muted-foreground">
                  Editing changes only what was typed by hand — the number and the dues line stay as
                  they were. A name or a class is corrected on the child’s record, where the
                  correction also reaches the register.
                </p>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <PreviousPageLink fallbackHref="/students/exits">
              <ArrowLeft className="size-4" aria-hidden />
              <PreviousPageLabel fallback="Back to exits" />
            </PreviousPageLink>
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link href={`/students/${studentId}`}>Open the student</Link>
          </Button>
        </div>
      </aside>
    </div>
  );
}

/** The one Issue button, whichever confirmation it opens. */
function issueButton(busy: boolean) {
  return (
    <Button className="w-full" disabled={busy}>
      {busy ? (
        <Loader2 className="size-4 animate-spin" aria-hidden />
      ) : (
        <Stamp className="size-4" aria-hidden />
      )}
      Issue the certificate
    </Button>
  );
}

const STATUS: Record<ExitStatus, { label: string; tone: string }> = {
  requested: { label: 'Waiting for a decision', tone: 'bg-warning/15 text-warning-strong' },
  approved: { label: 'Approved — not yet issued', tone: 'bg-primary/10 text-primary-strong' },
  rejected: { label: 'Refused', tone: 'bg-destructive-subtle text-destructive' },
  issued: { label: 'Issued', tone: 'bg-success-subtle text-success-strong' },
};

/** The facts around the certificate, in the order somebody about to sign asks for them. */
function StatusPanel({
  status,
  tcNo,
  issuedOn,
  studentName,
  admissionNo,
  classSection,
  leavingDate,
  reason,
  destination,
  requestedByName,
  decidedByName,
  decisionNote,
}: {
  status: ExitStatus;
  tcNo: string | null;
  issuedOn: string | null;
  studentName: string;
  admissionNo: string | null;
  classSection: string | null;
  leavingDate: string;
  reason: string;
  destination: string | null;
  requestedByName: string | null;
  decidedByName: string | null;
  decisionNote: string | null;
}) {
  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          className={cn(
            'inline-block rounded-full px-2 py-0.5 text-xs font-medium',
            STATUS[status].tone,
          )}
        >
          {STATUS[status].label}
        </span>
        {tcNo && <span className="font-mono text-sm font-medium">{tcNo}</span>}
      </div>

      <dl className="grid gap-1.5 text-sm">
        <Fact label="Student" value={studentName} />
        {admissionNo && <Fact label="Admission no." value={admissionNo} />}
        {classSection && <Fact label="Class" value={classSection} />}
        <Fact label="Leaving" value={formatDate(leavingDate)} />
        <Fact label="Reason" value={reason} />
        {destination && <Fact label="Moving to" value={destination} />}
        {issuedOn && <Fact label="Issued on" value={formatDate(issuedOn)} />}
      </dl>

      <p className="border-t border-border pt-2 text-xs text-muted-foreground">
        Raised by {requestedByName ?? 'somebody since removed'}
        {decidedByName && ` · decided by ${decidedByName}`}
        {decisionNote && ` — ${decisionNote}`}
      </p>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="shrink-0 text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-right font-medium">{value}</dd>
    </div>
  );
}
