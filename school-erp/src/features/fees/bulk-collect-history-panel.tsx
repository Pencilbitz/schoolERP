'use client';

import { Clock, Download, FileSpreadsheet, Loader2 } from '@/components/icons';

import { Badge } from '@/components/ui/badge';
import type { CollectionRun } from '@/features/fees/bulk-collect-history';
import { formatCurrency } from '@/lib/format';

/**
 * What has been uploaded into this school before, and what it did.
 *
 * ── Why it is a rail and not a tab, or a panel underneath ─────────────────
 * The moment somebody wants this is the moment BEFORE they press Collect —
 * "did the front desk already upload Saturday's camp?" A tab answers that for
 * the people who think to click it, which is nobody in a hurry. Underneath the
 * preview it was no better: at that moment the preview is what fills the
 * screen, so the answer was true and unread. Beside the work, it is answered
 * without anybody going to look.
 *
 * ── Why every count is shown, not just the good one ────────────────────────
 * "Eleven receipts" on its own invites the file being uploaded again to catch
 * the rest. Beside it, "two refused, one to fix, twenty-six collecting nothing"
 * says what happened to the other twenty-nine rows and whether anything is
 * outstanding — which is the actual question.
 *
 * ── Why the file is a plain link ───────────────────────────────────────────
 * It is a download, so it is an anchor to a GET: it works from the browser's
 * download manager and survives a right-click "save as". The route reads the
 * run row first and takes the object path off it, so the path is never
 * something a request can name.
 */
export function CollectionHistory({ runs }: { runs: CollectionRun[] | null }) {
  return (
    <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface px-4 py-2.5">
        <p className="flex items-center gap-2 text-sm font-medium">
          <Clock className="size-4 text-muted-foreground" aria-hidden />
          Previous uploads
        </p>
        {runs && runs.length > 0 && (
          <Badge variant="ghost">
            {runs.length === 1 ? '1 upload' : `${runs.length} uploads`}
          </Badge>
        )}
      </header>

      {!runs ? (
        <p className="flex items-center gap-2 px-4 py-6 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          Reading what has been uploaded before…
        </p>
      ) : runs.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">
          Nothing has been collected from a file yet. The first upload appears here — who ran it,
          when, from which file, and how many rows were taken, refused or left to fix.
        </p>
      ) : (
        /**
         * A list, not a table.
         *
         * It lives in a 24rem rail beside the work, and five columns in that
         * width is five columns of two words each. Stacked, every entry reads
         * top to bottom in the order somebody asks the questions: how much,
         * from which file, by whom, and what happened to the rest of the rows.
         */
        <ul className="divide-y divide-border">
          {runs.map((run) => (
            <li key={run.id} className="space-y-2 px-4 py-3">
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-sm font-semibold tabular-nums">
                  {formatCurrency(run.amount)}
                </p>
                <p className="shrink-0 text-xs text-muted-foreground">{when(run.at)}</p>
              </div>

              {/* The file on one line and who ran it on the next: at 24rem a
                  separator between them wraps, and a middot alone at the start
                  of a line reads as a bullet nobody meant. */}
              <div className="space-y-0.5 text-xs text-muted-foreground">
                {run.hasFile ? (
                  <a
                    className="flex max-w-full items-center gap-1.5 text-primary-strong underline-offset-4 hover:underline"
                    href={`/api/fees/bulk-collect/file?run=${encodeURIComponent(run.id)}`}
                    title={`Download ${run.fileName}`}
                  >
                    <Download className="size-3.5 shrink-0" aria-hidden />
                    <span className="truncate">{run.fileName}</span>
                  </a>
                ) : (
                  <p className="flex max-w-full items-center gap-1.5">
                    <FileSpreadsheet className="size-3.5 shrink-0" aria-hidden />
                    <span className="truncate">{run.fileName}</span>
                  </p>
                )}
                {run.uploadedBy && <p className="truncate pl-5">{run.uploadedBy}</p>}
              </div>

              <div className="flex flex-wrap gap-1">
                <Badge variant="success">{run.collected} receipted</Badge>
                {run.refused > 0 && <Badge variant="destructive">{run.refused} refused</Badge>}
                {run.invalid > 0 && <Badge variant="warning">{run.invalid} to fix</Badge>}
                {run.skipped > 0 && (
                  <Badge variant="ghost">{run.skipped} collecting nothing</Badge>
                )}
                {/**
                 * Anything taken back since (0381).
                 *
                 * Shown here and not only on the history tab because of what
                 * this rail is FOR. Somebody reads it to decide whether a file
                 * has already been collected from — and "11 receipted" beside a
                 * run whose eleven receipts were all struck this morning is the
                 * one answer that would stop them uploading it again when they
                 * should. Absent on a run nothing has happened to, which is
                 * nearly all of them, so the strip does not grow for no reason.
                 */}
                {run.cancelled > 0 && (
                  <Badge variant="destructive">
                    {run.cancelled === run.linked
                      ? 'all cancelled'
                      : `${run.cancelled} cancelled`}
                  </Badge>
                )}
                {run.awaiting > 0 && (
                  <Badge variant="warning">{run.awaiting} awaiting approval</Badge>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * A timestamp a person reads rather than parses.
 *
 * Rendered in the school's own timezone rather than the browser's, for the
 * reason every date in this module gives: a bursar in Chennai and a server in
 * Sydney must not disagree about which day an upload happened on.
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
