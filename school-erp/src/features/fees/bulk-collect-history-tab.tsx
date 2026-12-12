'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronRight,
  Clock,
  Download,
  FileSpreadsheet,
  Loader2,
  Undo2,
} from '@/components/icons';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { notifyActionFailure } from '@/components/feedback/notice';
import { reverseCollectionRun, type ReverseRunOutcome } from '@/features/fees/actions';
import { loadCollectionRunReceipts } from '@/features/fees/bulk-collect-actions';
import type {
  CollectionRun,
  CollectionRunReceipt,
} from '@/features/fees/bulk-collect-history';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * Every upload this school has collected from, and the way back out of one.
 *
 * ── Why this is a tab when the rail beside the sheet already lists them ─────
 * Because they answer two different questions, and neither answer fits the
 * other's shape. The rail answers "has somebody already uploaded this?" — it is
 * read in two seconds, before Collect is pressed, and it belongs beside the work
 * for exactly the reason its own file argues. This tab answers "Tuesday's upload
 * was wrong — undo it", which is not a glance: it needs the child-by-child list
 * of what the upload did, the standing of each receipt now, a reason typed, and
 * a report of what a reversal actually managed. None of that goes in 24rem, and
 * putting a destructive control in a rail somebody skims past before taking
 * forty payments is the wrong place for it twice over.
 *
 * So the rail keeps the glance and this keeps the work. The counts are the same
 * counts, read from the same place.
 *
 * ── Why the run list is a table here ───────────────────────────────────────
 * The rail's stacked list is right at 24rem and wrong at full width: the whole
 * reason somebody is on this tab is to compare uploads — which of Tuesday's
 * three took the money, which one is already half reversed — and comparing is
 * what columns are for.
 */
export function CollectionHistoryTab({
  runs,
  onChanged,
  canReverse,
}: {
  runs: CollectionRun[] | null;
  /** Re-read the runs after a reversal, so every count on screen moves with it. */
  onChanged: () => void;
  /** False for somebody who may read the counter and not take money from it. */
  canReverse: boolean;
}) {
  const [openRun, setOpenRun] = useState<string | null>(null);

  if (!runs) {
    return (
      <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        Reading what has been uploaded before…
      </p>
    );
  }

  if (runs.length === 0) {
    return (
      <div className="rounded-card border border-dashed border-border bg-surface/40 px-6 py-12 text-center">
        <Clock className="mx-auto size-8 text-muted-foreground/60" aria-hidden />
        <p className="mt-3 text-sm font-medium">No file has been collected from yet</p>
        <p className="mx-auto mt-1 max-w-prose text-sm text-muted-foreground">
          The first upload appears here: who ran it, when, from which file, what it
          took, and whether any of it has since been taken back. From then on,
          this is also where a whole upload can be reversed in one go.
        </p>
      </div>
    );
  }

  const selected = runs.find((run) => run.id === openRun) ?? null;

  return (
    <div className="space-y-5">
      <div className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface px-4 py-2.5">
          <p className="flex items-center gap-2 text-sm font-medium">
            <Clock className="size-4 text-muted-foreground" aria-hidden />
            Previous uploads
          </p>
          <Badge variant="ghost">
            {runs.length === 1 ? '1 upload' : `${runs.length} uploads`}
          </Badge>
        </header>

        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>File</TableHead>
                <TableHead>Uploaded by</TableHead>
                <TableHead className="text-right">Collected</TableHead>
                <TableHead className="text-right">Receipts</TableHead>
                <TableHead>Where it stands now</TableHead>
                <TableHead className="w-0" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.map((run) => (
                <TableRow
                  key={run.id}
                  onClick={() => setOpenRun(run.id === openRun ? null : run.id)}
                  className={cn(
                    'cursor-pointer',
                    run.id === openRun && 'bg-primary-subtle/40',
                    run.linked > 0 && run.standing === 0 && 'text-muted-foreground',
                  )}
                >
                  <TableCell className="whitespace-nowrap text-muted-foreground">
                    {when(run.at)}
                  </TableCell>
                  <TableCell className="max-w-[18rem]">
                    {/* The download is a GET on the archived object, so it must
                        not also toggle the row open underneath the click. */}
                    {run.hasFile ? (
                      <a
                        className="flex items-center gap-1.5 text-primary-strong underline-offset-4 hover:underline"
                        href={`/api/fees/bulk-collect/file?run=${encodeURIComponent(run.id)}`}
                        title={`Download ${run.fileName}`}
                        onClick={(event) => event.stopPropagation()}
                      >
                        <Download className="size-3.5 shrink-0" aria-hidden />
                        <span className="truncate">{run.fileName}</span>
                      </a>
                    ) : (
                      <span className="flex items-center gap-1.5">
                        <FileSpreadsheet className="size-3.5 shrink-0" aria-hidden />
                        <span className="truncate">{run.fileName}</span>
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="max-w-[12rem] truncate text-muted-foreground">
                    {run.uploadedBy || '—'}
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">
                    {formatCurrency(run.amount)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">
                    {run.collected}
                  </TableCell>
                  <TableCell>
                    <Standing run={run} />
                  </TableCell>
                  <TableCell>
                    <ChevronRight
                      className={cn(
                        'size-4 text-muted-foreground transition-transform',
                        run.id === openRun && 'rotate-90',
                      )}
                      aria-hidden
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>

      {selected && (
        <RunDetail
          key={selected.id}
          run={selected}
          canReverse={canReverse}
          onChanged={onChanged}
        />
      )}
    </div>
  );
}

/**
 * What has become of one upload's receipts, in one cell.
 *
 * ── Why "not traceable" is said out loud ───────────────────────────────────
 * An upload from before the link existed wrote real receipts and cannot find
 * them. Left blank that reads as "this upload took nothing", which is the
 * opposite of true and would stop somebody looking for money that is there. So
 * it says what it is, and the detail panel says what to do instead.
 */
function Standing({ run }: { run: CollectionRun }) {
  if (run.collected === 0) return <Badge variant="ghost">Nothing was taken</Badge>;

  if (run.linked === 0) {
    return (
      <Badge variant="secondary" title="Uploads run before reversal existed did not record which receipts they wrote.">
        Receipts not traceable
      </Badge>
    );
  }

  return (
    <div className="flex flex-wrap gap-1">
      {run.standing > 0 && <Badge variant="success">{run.standing} standing</Badge>}
      {run.awaiting > 0 && <Badge variant="warning">{run.awaiting} awaiting approval</Badge>}
      {run.cancelled > 0 && <Badge variant="destructive">{run.cancelled} cancelled</Badge>}
    </div>
  );
}

/**
 * One upload, opened.
 *
 * The receipts are fetched when the row is opened rather than with the list —
 * fifteen runs is up to fifteen hundred children, and the list needs four
 * numbers from each. See `listCollectionRunReceipts`.
 */
function RunDetail({
  run,
  canReverse,
  onChanged,
}: {
  run: CollectionRun;
  canReverse: boolean;
  onChanged: () => void;
}) {
  const [receipts, setReceipts] = useState<CollectionRunReceipt[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [outcome, setOutcome] = useState<ReverseRunOutcome | null>(null);

  /**
   * Bumped after a reversal to re-run the read below.
   *
   * A second copy of the fetch would be the obvious way to refresh, and it is
   * the way the two copies drift: the one that gets the next fix is never the
   * one the refresh path runs. One effect, one dependency somebody can move.
   */
  const [round, setRound] = useState(0);

  useEffect(() => {
    let live = true;
    setReceipts(null);

    void loadCollectionRunReceipts(run.id).then((result) => {
      if (!live) return;
      if (result.ok) {
        setReceipts(result.data);
        setError(null);
      } else {
        setReceipts([]);
        setError(result.error);
      }
    });

    return () => {
      live = false;
    };
  }, [run.id, round]);

  return (
    <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border bg-surface px-4 py-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{run.fileName}</p>
          <p className="text-xs text-muted-foreground">
            {when(run.at)}
            {run.uploadedBy && ` · ${run.uploadedBy}`} · {run.collected} receipt
            {run.collected === 1 ? '' : 's'} · {formatCurrency(run.amount)}
          </p>
        </div>

        {run.reversible && canReverse && (
          <Button variant="outline" size="sm" onClick={() => setAsking(true)}>
            <Undo2 className="size-4" aria-hidden />
            Reverse this upload
          </Button>
        )}
      </header>

      {/* ---- Why the button is not there, when it is not there ------------- */}
      {run.linked === 0 && run.collected > 0 && (
        <p className="flex items-start gap-2 border-b border-border bg-warning-subtle px-4 py-2.5 text-sm text-warning-foreground">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            This upload wrote {run.collected} receipt{run.collected === 1 ? '' : 's'}, but it ran
            before the app recorded which ones — so there is nothing here to take back as a batch.
            Those receipts are still on the children’s fee pages and can be cancelled one at a
            time. Uploads from now on can be reversed from here.
          </span>
        </p>
      )}

      {/**
        * Nothing left to reverse — but that is NOT the same as nothing left to
        * collect.
        *
        * `standing` excludes receipts already awaiting a signature, because
        * those are not work this button can do. It would be a short step from
        * there to saying "nothing is still counting as received", and that
        * sentence is FALSE while a cancellation is queued: the receipt stands,
        * the family's dues stay down, and the money is still the school's until
        * somebody signs. Said in the same panel as the outcome — which correctly
        * reports the queued total as still received — it read as a flat
        * contradiction. So the two states get two different sentences.
        */}
      {run.linked > 0 && run.standing === 0 && (
        <p className="flex items-start gap-2 border-b border-border bg-surface/60 px-4 py-2.5 text-sm text-muted-foreground">
          <Ban className="mt-0.5 size-4 shrink-0" aria-hidden />
          {run.awaiting > 0 ? (
            <span>
              There is nothing left to take back here — {run.awaiting} cancellation
              {run.awaiting === 1 ? ' is' : 's are'} already waiting on a signature
              {run.cancelled > 0 &&
                `, and ${run.cancelled} ${run.cancelled === 1 ? 'is' : 'are'} struck`}
              . Until {run.awaiting === 1 ? 'it is' : 'they are'} signed that money still
              counts as received.
            </span>
          ) : (
            <span>
              Nothing from this upload is still counting as received. All {run.cancelled}{' '}
              receipt{run.cancelled === 1 ? ' has' : 's have'} been cancelled.
            </span>
          )}
        </p>
      )}

      {run.standing > 0 && !canReverse && (
        <p className="flex items-start gap-2 border-b border-border bg-surface/60 px-4 py-2.5 text-sm text-muted-foreground">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          You can read this history but not take payments back, so the reversal is not offered here.
        </p>
      )}

      {outcome && <ReversalOutcome outcome={outcome} />}

      {!receipts ? (
        <p className="flex items-center gap-2 px-4 py-6 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          Reading the receipts this upload wrote…
        </p>
      ) : error ? (
        <p className="px-4 py-6 text-sm text-destructive">{error}</p>
      ) : receipts.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">
          No receipt from this upload can be read back.
        </p>
      ) : (
        <div className="max-h-[22rem] overflow-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Receipt</TableHead>
                <TableHead>Student</TableHead>
                <TableHead>For</TableHead>
                <TableHead>Paid on</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Standing</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {receipts.map((receipt) => (
                <TableRow
                  key={receipt.id}
                  className={cn(receipt.state === 'cancelled' && 'text-muted-foreground')}
                >
                  <TableCell className="whitespace-nowrap tabular-nums">
                    {receipt.receiptNo ?? '—'}
                  </TableCell>
                  <TableCell className="max-w-[16rem]">
                    <span className="block truncate">{receipt.studentName}</span>
                    {receipt.admissionNo && (
                      <span className="block truncate text-xs text-muted-foreground">
                        {receipt.admissionNo}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="max-w-[14rem] truncate text-muted-foreground">
                    {receipt.feeFor || '—'}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">
                    {receipt.paidOn}
                  </TableCell>
                  <TableCell
                    className={cn(
                      'text-right tabular-nums',
                      // Struck through, not hidden: the figure is what the
                      // school once said it had received, and a reversal is
                      // read by somebody reconciling against that number.
                      receipt.state === 'cancelled' && 'line-through',
                    )}
                  >
                    {formatCurrency(receipt.amount)}
                  </TableCell>
                  <TableCell>
                    {receipt.state === 'standing' ? (
                      <Badge variant="success">Standing</Badge>
                    ) : receipt.state === 'awaiting' ? (
                      <Badge variant="warning">Awaiting approval</Badge>
                    ) : (
                      <Badge variant="destructive" title={receipt.note || undefined}>
                        Cancelled
                      </Badge>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {asking && (
        <ReverseDialog
          run={run}
          onClose={() => setAsking(false)}
          onDone={(result) => {
            setOutcome(result);
            setAsking(false);
            setRound((n) => n + 1);
            onChanged();
          }}
        />
      )}
    </section>
  );
}

/**
 * The reason, asked once for the whole upload.
 *
 * ── Why the count and the money are restated in here ───────────────────────
 * This is the last screen before forty receipts stop counting as received, and
 * the person reading it arrived by clicking a row in a table. Naming the figure
 * that is about to leave the day's takings is what makes "are we talking about
 * the right upload?" answerable without going back.
 */
function ReverseDialog({
  run,
  onClose,
  onDone,
}: {
  run: CollectionRun;
  onClose: () => void;
  onDone: (outcome: ReverseRunOutcome) => void;
}) {
  const router = useRouter();
  const [reason, setReason] = useState('');
  const [pending, startTransition] = useTransition();

  /** The schema's own floor, restated so the field can be marked rather than
      the submit failing with a sentence about the audit trail. */
  const tooShort = reason.trim().length < 10;

  const submit = () => {
    startTransition(async () => {
      const result = await reverseCollectionRun({ run: run.id, reason: reason.trim() });

      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }

      const { struck, queued, refused } = result.data;

      if (struck.length > 0) {
        toast.success(
          `${struck.length} receipt${struck.length === 1 ? '' : 's'} cancelled — ${formatCurrency(
            result.data.struckTotal,
          )} no longer counts as received` +
            (queued.length > 0 ? `, ${queued.length} sent for approval` : ''),
        );
      } else if (queued.length > 0) {
        toast.success(
          `${queued.length} cancellation${
            queued.length === 1 ? '' : 's'
          } sent for approval. Nothing has been taken back yet.`,
        );
      } else {
        toast.error('Nothing could be reversed. See the reasons below.');
      }

      if (refused.length > 0 && struck.length + queued.length > 0) {
        toast.warning(
          `${refused.length} receipt${refused.length === 1 ? ' was' : 's were'} refused.`,
        );
      }

      onDone(result.data);
      router.refresh();
    });
  };

  return (
    <Dialog open onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Reverse this upload</DialogTitle>
          <DialogDescription>
            {run.standing} receipt{run.standing === 1 ? '' : 's'} from{' '}
            <strong className="text-foreground">{run.fileName}</strong> will be cancelled. The
            receipt numbers stay used and every one of them stays printable, stamped CANCELLED —
            what changes is that this money stops counting as received and the families’ dues go
            back up.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {run.cancelled > 0 && (
            <p className="rounded-lg border border-border bg-surface/60 px-3 py-2 text-xs text-muted-foreground">
              {run.cancelled} receipt{run.cancelled === 1 ? '' : 's'} from this upload{' '}
              {run.cancelled === 1 ? 'has' : 'have'} already been cancelled and{' '}
              {run.cancelled === 1 ? 'is' : 'are'} left alone.
            </p>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="reverse-reason">
              Why is this upload being taken back?
            </Label>
            <Textarea
              id="reverse-reason"
              rows={3}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Uploaded against the wrong term, because the sheet was for Term 2."
              aria-invalid={reason.length > 0 && tooShort}
            />
            <p className="text-xs text-muted-foreground">
              Recorded permanently against every receipt this cancels, and shown on each one. At
              least 10 characters.
            </p>
          </div>

          {/* Said before the click, not after. A school that puts cancelling
              behind a queue will get requests rather than strikes, and a clerk
              who was told "reversed" and finds the dues unchanged has been
              misled by the button rather than by the policy. */}
          <p className="rounded-lg border border-warning/40 bg-warning-subtle px-3 py-2 text-xs text-warning-foreground">
            If this school requires approval to cancel a receipt, these go to whoever signs for
            them instead of being struck now — and the money keeps counting as received until they
            do. You will be told which happened.
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Keep it
          </Button>
          <Button variant="destructive" onClick={submit} disabled={pending || tooShort}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {pending ? 'Taking it back…' : `Reverse ${run.standing}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * What the reversal actually managed.
 *
 * All three lists, and none collapsed, on `ImportOutcome`'s reasoning turned
 * around: a strike is final the moment it lands, so a reversal where thirty-
 * seven receipts were struck and three refused is not something to retry
 * wholesale — it is thirty-seven payments the school has given back and three
 * rows to look at. Re-running it would only find the three.
 */
function ReversalOutcome({ outcome }: { outcome: ReverseRunOutcome }) {
  const { struck, queued, refused } = outcome;

  return (
    <div className="space-y-3 border-b border-border px-4 py-4">
      <div
        className={cn(
          'flex items-start gap-3 rounded-lg border px-4 py-3',
          struck.length + queued.length > 0
            ? 'border-success/30 bg-success-subtle'
            : 'border-destructive/30 bg-destructive-subtle',
        )}
      >
        {struck.length + queued.length > 0 ? (
          <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success-strong" aria-hidden />
        ) : (
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden />
        )}
        <div className="space-y-0.5 text-sm">
          {struck.length > 0 && (
            <p className="font-medium text-success-strong">
              {struck.length} receipt{struck.length === 1 ? '' : 's'} cancelled —{' '}
              {formatCurrency(outcome.struckTotal)} no longer counts as received.
            </p>
          )}
          {queued.length > 0 && (
            <p className="font-medium text-warning-foreground">
              {queued.length} cancellation{queued.length === 1 ? '' : 's'} sent for approval —{' '}
              {formatCurrency(outcome.queuedTotal)} still counts as received until{' '}
              {queued.length === 1 ? 'it is' : 'they are'} signed.
            </p>
          )}
          {struck.length === 0 && queued.length === 0 && (
            <p className="font-medium text-destructive">Nothing was taken back.</p>
          )}
          {refused.length > 0 && (
            <p className="text-muted-foreground">
              {refused.length} receipt{refused.length === 1 ? ' was' : 's were'} refused and still
              stand{refused.length === 1 ? 's' : ''} — see below.
            </p>
          )}
        </div>
      </div>

      {refused.length > 0 && (
        <ul className="space-y-1 rounded-lg border border-border bg-surface/50 px-4 py-3 text-sm">
          {refused.map((row, index) => (
            <li key={`${row.receiptNo ?? 'row'}-${index}`} className="text-muted-foreground">
              <span className="font-medium text-foreground">{row.receiptNo ?? '—'}</span>{' '}
              {row.name} — {row.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * A timestamp a person reads rather than parses.
 *
 * The school's timezone rather than the browser's, for the reason every date in
 * this module gives: a bursar in Chennai and a server in Sydney must not
 * disagree about which day an upload happened on.
 */
function when(iso: string): string {
  const at = new Date(iso);
  if (!Number.isFinite(at.getTime())) return '—';

  return at.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}
