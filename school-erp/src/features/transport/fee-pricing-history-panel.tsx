/*
 * From the icons barrel, not '@/components/icon-set' directly: this is a server
 * component and `EmptyState` is a client one, so a raw icon function cannot
 * cross that boundary (G2.3).
 */
import { Clock, Download, FileSpreadsheet } from '@/components/icons';

import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/shared/states';

import type { PricingRun } from './fee-pricing-history';
import { formatRupees } from './fee-pricing-sheet';

/**
 * Every bulk repricing this school has run, and the file it ran from.
 *
 * ── Why the file is a plain link ───────────────────────────────────────────
 * It is a download, so it is an anchor to a GET: it works from the browser's
 * download manager and survives a right-click "save as". The route reads the
 * run row first and takes the object path off it, so the path is never
 * something a request can name.
 *
 * ── Why every count is shown, not just the good one ────────────────────────
 * "412 prices saved" on its own invites the file being uploaded again to catch
 * the rest. Beside it, "9 refused, 897 unchanged" says what happened to the
 * other rows and whether anything is outstanding — which is the actual
 * question somebody opens this tab with.
 *
 * A server component: rows in, markup out, no state.
 */
export function PricingHistory({ runs }: { runs: PricingRun[] }) {
  if (runs.length === 0) {
    return (
      <EmptyState
        icon={Clock}
        title="No bulk pricing has been run yet"
        description="The first upload appears here, showing who ran it, when, from which file, how many prices it changed, and what they were changed to. The file itself is kept, so a fare can always be traced back to the sheet it came from."
      />
    );
  }

  return (
    <div className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface px-4 py-2.5">
        <p className="flex items-center gap-2 text-sm font-medium">
          <Clock className="size-4 text-muted-foreground" aria-hidden />
          Bulk pricing uploads
        </p>
        <Badge variant="ghost">
          {runs.length === 1 ? '1 upload' : `${runs.length} uploads`}
        </Badge>
      </header>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-border">
              <th className="px-4 py-2 text-left"><span className="eyebrow">When</span></th>
              <th className="px-4 py-2 text-left"><span className="eyebrow">Who</span></th>
              <th className="px-4 py-2 text-left"><span className="eyebrow">File</span></th>
              <th className="px-4 py-2 text-right"><span className="eyebrow">Year value</span></th>
              <th className="px-4 py-2 text-left"><span className="eyebrow">Rows</span></th>
            </tr>
          </thead>
          <tbody>
            {runs.map((run) => (
              <tr key={run.id} className="border-b border-border last:border-0">
                <td className="px-4 py-2.5 align-top text-sm whitespace-nowrap">{when(run.at)}</td>

                <td className="px-4 py-2.5 align-top text-sm">
                  {run.uploadedBy || <span className="text-muted-foreground">—</span>}
                </td>

                <td className="max-w-[18rem] px-4 py-2.5 align-top">
                  {run.hasFile ? (
                    <a
                      className="flex items-center gap-1.5 text-sm text-primary-strong underline-offset-4 hover:underline"
                      href={`/api/transport/fee-pricing/file?run=${encodeURIComponent(run.id)}`}
                      title={`Download ${run.fileName}`}
                    >
                      <Download className="size-3.5 shrink-0" aria-hidden />
                      <span className="truncate">{run.fileName}</span>
                    </a>
                  ) : (
                    <span
                      className="flex items-center gap-1.5 text-sm text-muted-foreground"
                      title="The upload ran, but the copy of the file was not kept."
                    >
                      <FileSpreadsheet className="size-3.5 shrink-0" aria-hidden />
                      <span className="truncate">{run.fileName}</span>
                    </span>
                  )}
                  {run.fileSize > 0 && (
                    <span className="block text-xs text-muted-foreground">{size(run.fileSize)}</span>
                  )}
                </td>

                <td className="px-4 py-2.5 text-right align-top text-sm font-semibold tabular-nums">
                  {formatRupees(run.amount)}
                </td>

                <td className="px-4 py-2.5 align-top">
                  <span className="flex flex-wrap gap-1">
                    <Badge variant="success">{run.applied} saved</Badge>
                    {run.refused > 0 && <Badge variant="destructive">{run.refused} refused</Badge>}
                    {run.invalid > 0 && <Badge variant="warning">{run.invalid} were invalid</Badge>}
                    {run.unchanged > 0 && (
                      <Badge variant="ghost">{run.unchanged} unchanged</Badge>
                    )}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * A timestamp a person reads rather than parses.
 *
 * Rendered in the school's own timezone rather than the server's, for the
 * reason every date in this product gives: a bursar in Chennai and a host in
 * Sydney must not disagree about which day an upload happened on.
 */
function when(iso: string): string {
  const at = new Date(iso);
  if (!Number.isFinite(at.getTime())) return '—';

  return at.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
