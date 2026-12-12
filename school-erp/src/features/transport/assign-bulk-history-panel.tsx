/*
 * From the icons barrel, not '@/components/icon-set' directly: this is a server
 * component and `EmptyState` is a client one, so a raw icon function cannot
 * cross that boundary (G2.3).
 */
import { ArrowRight, Clock, Download, FileSpreadsheet } from '@/components/icons';

import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/shared/states';

import type { AssignRun } from './assign-bulk-history';
import { formatRupees } from './assign-sheet';

/**
 * Every bulk assignment this school has run, the file it ran from, and what
 * happened to each child in it.
 *
 * ── Why the rows are here and not only in the file ─────────────────────────
 * The archived workbook says what was ASKED for. This says what was DONE —
 * which child moved from where to where, on what date, and which rows were
 * refused and why. Those two are the same only when nothing went wrong, and
 * the upload where something did is the one somebody comes here about.
 *
 * ── Why a `<details>` and not a dialog ─────────────────────────────────────
 * This is a server component: rows in, markup out, no state. `<details>` opens
 * without a line of JavaScript, prints open, and survives with the page — and
 * the alternative was making the whole history a client island to hold one
 * boolean per row.
 *
 * ── Why every count is shown, not just the good one ────────────────────────
 * "412 seated" on its own invites the file being uploaded again to catch the
 * rest. Beside it, "9 refused, 180 unchanged" says what happened to the other
 * rows and whether anything is outstanding — the actual question somebody
 * opens this tab with.
 */
export function AssignBulkHistory({ runs }: { runs: AssignRun[] }) {
  if (runs.length === 0) {
    return (
      <EmptyState
        icon={Clock}
        title="No bulk assignment has been run yet"
        description="The first upload appears here: who ran it, when, from which file, which children were seated or moved, and what happened to their fare. The file itself is kept, so a bus seat can always be traced back to the sheet it came from."
      />
    );
  }

  return (
    <div className="space-y-3">
      <header className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-4 py-2.5">
        <p className="flex items-center gap-2 text-sm font-medium">
          <Clock className="size-4 text-muted-foreground" aria-hidden />
          Bulk assignment uploads
        </p>
        <Badge variant="ghost">{runs.length === 1 ? '1 upload' : `${runs.length} uploads`}</Badge>
      </header>

      {runs.map((run) => (
        <details
          key={run.id}
          className="group overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]"
        >
          <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-surface">
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-medium text-foreground">
                {when(run.at)}
                {run.uploadedBy && (
                  <span className="font-normal text-muted-foreground"> · {run.uploadedBy}</span>
                )}
              </p>
              <p className="flex flex-wrap items-center gap-1.5">
                {run.created > 0 && <Badge variant="success">{run.created} seated</Badge>}
                {run.changed > 0 && <Badge variant="warning">{run.changed} moved</Badge>}
                {run.refused > 0 && <Badge variant="destructive">{run.refused} refused</Badge>}
                {run.invalid > 0 && <Badge variant="ghost">{run.invalid} were invalid</Badge>}
                {run.unchanged > 0 && <Badge variant="ghost">{run.unchanged} unchanged</Badge>}
              </p>
            </div>

            <div className="flex items-center gap-4">
              <span className="text-right text-sm">
                <span className="block font-semibold tabular-nums">{formatRupees(run.fare)}</span>
                <span className="block text-xs text-muted-foreground">
                  a year
                  {run.wasFare !== run.fare && ` · was ${formatRupees(run.wasFare)}`}
                </span>
              </span>

              {run.hasFile ? (
                <a
                  className="flex max-w-[14rem] items-center gap-1.5 text-sm text-primary-strong underline-offset-4 hover:underline"
                  href={`/api/transport/assign-bulk/file?run=${encodeURIComponent(run.id)}`}
                  title={`Download ${run.fileName}`}
                >
                  <Download className="size-3.5 shrink-0" aria-hidden />
                  <span className="truncate">{run.fileName}</span>
                </a>
              ) : (
                <span
                  className="flex max-w-[14rem] items-center gap-1.5 text-sm text-muted-foreground"
                  title="The upload ran, but the copy of the file was not kept."
                >
                  <FileSpreadsheet className="size-3.5 shrink-0" aria-hidden />
                  <span className="truncate">{run.fileName}</span>
                </span>
              )}
            </div>
          </summary>

          <div className="border-t border-border">
            {run.detail.length === 0 ? (
              <p className="px-4 py-3 text-xs text-muted-foreground">
                This upload was recorded before the per-child log existed. The file above is the
                record of what it carried.
              </p>
            ) : (
              <>
                <div className="max-h-[24rem] overflow-auto">
                  <table className="w-full border-collapse text-sm">
                    <thead className="sticky top-0 z-10">
                      <tr className="border-b border-border bg-surface">
                        <th className="px-3 py-2 text-left"><span className="eyebrow">Row</span></th>
                        <th className="px-3 py-2 text-left"><span className="eyebrow">Child</span></th>
                        <th className="px-3 py-2 text-left"><span className="eyebrow">From</span></th>
                        <th className="px-3 py-2 text-left"><span className="eyebrow">To</span></th>
                        <th className="px-3 py-2 text-left"><span className="eyebrow">Charged from</span></th>
                        <th className="px-3 py-2 text-right"><span className="eyebrow">Fare a year</span></th>
                        <th className="px-3 py-2 text-left"><span className="eyebrow">Outcome</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {run.detail.map((row) => (
                        <tr
                          key={`${run.id}-${row.line}`}
                          className="border-b border-border align-top last:border-0"
                        >
                          <td className="px-3 py-2 text-xs tabular-nums text-muted-foreground">
                            {row.line}
                          </td>
                          <td className="px-3 py-2 text-xs">
                            <span className="block font-medium text-foreground">
                              {row.name || '—'}
                            </span>
                            <span className="block text-muted-foreground">
                              {[row.admissionNo, row.className, row.section]
                                .filter(Boolean)
                                .join(' · ') || '—'}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-xs text-muted-foreground">
                            {row.wasService || '—'}
                          </td>
                          <td className="px-3 py-2 text-xs">
                            <span className="block">{row.service || '—'}</span>
                            {row.effectiveFrom && (
                              <span className="block text-muted-foreground">
                                from {row.effectiveFrom}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-xs">
                            {row.instalmentName || row.scheduleName || '—'}
                          </td>
                          <td className="px-3 py-2 text-right text-xs tabular-nums">
                            {row.outcome === 'refused' ? '—' : formatRupees(row.fare)}
                          </td>
                          <td className="px-3 py-2">
                            <span className="flex flex-col gap-1">
                              <Badge
                                variant={
                                  row.outcome === 'new'
                                    ? 'success'
                                    : row.outcome === 'change'
                                      ? 'warning'
                                      : 'destructive'
                                }
                                className="w-fit"
                              >
                                {row.outcome === 'change' && (
                                  <ArrowRight className="size-3" aria-hidden />
                                )}
                                {row.outcome === 'new'
                                  ? 'Seated'
                                  : row.outcome === 'change'
                                    ? 'Moved'
                                    : 'Refused'}
                              </Badge>
                              {row.message && (
                                <span className="text-xs text-destructive">{row.message}</span>
                              )}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {run.detailTruncated > 0 && (
                  <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
                    {run.detailTruncated.toLocaleString('en-IN')} further rows are not listed here.
                    The file above carries every one of them.
                  </p>
                )}
              </>
            )}
          </div>
        </details>
      ))}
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
