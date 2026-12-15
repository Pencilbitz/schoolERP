/*
 * From '@/components/icon-set' directly, as the student upload history does:
 * everything this server component renders is server-rendered too (the upload
 * kit holds no state), so no icon crosses a client boundary (G2.3).
 */
import type { ReactNode } from 'react';

import { ArrowRight, ChevronDown, Clock, Download, FileSpreadsheet, Info } from '@/components/icon-set';

import {
  UPLOAD_HEAD,
  UPLOAD_ROW,
  UploadEmpty,
  UploadNotice,
  UploadPanel,
} from '@/components/shared/upload-kit';
import { cn } from '@/lib/utils';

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
 *
 * ── The look (2026-12-15) ──────────────────────────────────────────────────
 * One paper panel, like the student upload history: a ledger heading over the
 * runs, one disclosure row per run, and each run's children in a ledger table
 * that opens beneath it.
 */

/* One template for the heading band and every run under it, so they align. */
const RUN_COLUMNS =
  'lg:grid-cols-[minmax(9rem,1fr)_minmax(0,1.3fr)_7rem_minmax(0,1fr)_1rem]';

export function AssignBulkHistory({ runs }: { runs: AssignRun[] }) {
  if (runs.length === 0) {
    return (
      <UploadPanel title="Bulk assignment uploads">
        <UploadEmpty icon={Clock} title="No bulk assignment has been run yet">
          The first upload appears here: who ran it, when, from which file, which children were
          seated or moved, and what happened to their fare. The file itself is kept, so a bus seat
          can always be traced back to the sheet it came from.
        </UploadEmpty>
      </UploadPanel>
    );
  }

  return (
    <UploadPanel
      title="Bulk assignment uploads"
      description="Who ran each upload, from which file, and what it did. Open one to see every child in it."
      badge={runs.length === 1 ? '1 upload' : `${runs.length} uploads`}
    >
      <div className={cn(UPLOAD_HEAD, 'hidden gap-3 px-4 py-2.5 sm:px-5 lg:grid', RUN_COLUMNS)}>
        <span>When</span>
        <span>What happened</span>
        <span className="text-right">Fare a year</span>
        <span>File</span>
        <span aria-hidden />
      </div>

      <div>
        {runs.map((run) => (
          <details key={run.id} className="group border-b border-border/70 last:border-b-0">
            <summary
              className={cn(
                'relative flex cursor-pointer list-none flex-col gap-2 px-4 py-3 transition-colors hover:bg-surface focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset group-open:bg-surface/60 sm:px-5 lg:grid lg:items-center lg:gap-3 [&::-webkit-details-marker]:hidden',
                RUN_COLUMNS,
              )}
            >
              <div className="min-w-0 pr-8 lg:pr-0">
                <p className="text-sm font-medium text-foreground">{when(run.at)}</p>
                {run.uploadedBy && (
                  <p className="truncate text-xs text-muted-foreground">{run.uploadedBy}</p>
                )}
              </div>

              <p className="flex flex-wrap items-center gap-1.5">
                {run.created > 0 && <Tag tone="success">{run.created} seated</Tag>}
                {run.changed > 0 && <Tag tone="warning">{run.changed} moved</Tag>}
                {run.refused > 0 && <Tag tone="danger">{run.refused} refused</Tag>}
                {run.invalid > 0 && <Tag tone="muted">{run.invalid} were invalid</Tag>}
                {run.unchanged > 0 && <Tag tone="muted">{run.unchanged} unchanged</Tag>}
              </p>

              <span className="text-sm lg:text-right">
                <span className="block font-semibold tabular-nums text-foreground">
                  {formatRupees(run.fare)}
                </span>
                <span className="block text-xs text-muted-foreground">
                  a year
                  {run.wasFare !== run.fare && ` · was ${formatRupees(run.wasFare)}`}
                </span>
              </span>

              <div className="min-w-0">
                {run.hasFile ? (
                  <a
                    className="inline-flex min-h-8 max-w-full items-center gap-1.5 border border-border bg-paper px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:border-primary hover:bg-primary hover:text-primary-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    href={`/api/transport/assign-bulk/file?run=${encodeURIComponent(run.id)}`}
                    title={`Download ${run.fileName}`}
                  >
                    <Download className="size-3.5 shrink-0" aria-hidden />
                    <span className="truncate">{run.fileName}</span>
                  </a>
                ) : (
                  <span
                    className="inline-flex max-w-full items-center gap-1.5 text-xs text-muted-foreground"
                    title="The upload ran, but the copy of the file was not kept."
                  >
                    <FileSpreadsheet className="size-3.5 shrink-0" aria-hidden />
                    <span className="truncate">{run.fileName}</span>
                  </span>
                )}
              </div>

              <ChevronDown
                className="absolute top-3.5 right-4 size-4 text-muted-foreground transition-transform group-open:rotate-180 sm:right-5 lg:static"
                aria-hidden
              />
            </summary>

            <div className="border-t border-border/70 bg-surface/50 p-3 sm:p-4">
              {run.detail.length === 0 ? (
                <UploadNotice tone="info" icon={Info}>
                  This upload was recorded before the per-child log existed. The file above is the
                  record of what it carried.
                </UploadNotice>
              ) : (
                <div className="border border-border bg-paper">
                  <div className="max-h-[24rem] overflow-auto scrollbar-thin">
                    <table className="w-full min-w-[50rem] text-sm">
                      <thead className="sticky top-0 z-10 bg-gold-wash">
                        <tr className="text-left text-[0.78125rem]">
                          <th className="h-10 px-4 font-semibold">Row</th>
                          <th className="h-10 px-4 font-semibold">Child</th>
                          <th className="h-10 px-4 font-semibold">From</th>
                          <th className="h-10 px-4 font-semibold">To</th>
                          <th className="h-10 px-4 font-semibold">Charged from</th>
                          <th className="h-10 px-4 text-right font-semibold">Fare a year</th>
                          <th className="h-10 px-4 font-semibold">Outcome</th>
                        </tr>
                      </thead>
                      <tbody>
                        {run.detail.map((row) => (
                          <tr key={`${run.id}-${row.line}`} className={cn(UPLOAD_ROW, 'align-top')}>
                            <td className="px-4 py-2.5 text-xs tabular-nums text-muted-foreground">
                              {row.line}
                            </td>
                            <td className="px-4 py-2.5 text-xs">
                              <span className="block text-sm font-medium text-foreground">
                                {row.name || '—'}
                              </span>
                              <span className="block text-muted-foreground">
                                {[row.admissionNo, row.className, row.section]
                                  .filter(Boolean)
                                  .join(' · ') || '—'}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-xs text-muted-foreground">
                              {row.wasService || '—'}
                            </td>
                            <td className="px-4 py-2.5 text-xs">
                              <span className="block">{row.service || '—'}</span>
                              {row.effectiveFrom && (
                                <span className="block text-muted-foreground">
                                  from {row.effectiveFrom}
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-xs">
                              {row.instalmentName || row.scheduleName || '—'}
                            </td>
                            <td className="px-4 py-2.5 text-right text-xs tabular-nums">
                              {row.outcome === 'refused' ? '—' : formatRupees(row.fare)}
                            </td>
                            <td className="px-4 py-2.5">
                              <span className="flex flex-col gap-1">
                                <Tag
                                  tone={
                                    row.outcome === 'new'
                                      ? 'success'
                                      : row.outcome === 'change'
                                        ? 'warning'
                                        : 'danger'
                                  }
                                >
                                  {row.outcome === 'change' && (
                                    <ArrowRight className="size-3" aria-hidden />
                                  )}
                                  {row.outcome === 'new'
                                    ? 'Seated'
                                    : row.outcome === 'change'
                                      ? 'Moved'
                                      : 'Refused'}
                                </Tag>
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
                    <p className="border-t border-border/70 bg-surface/70 px-4 py-2.5 text-xs text-muted-foreground">
                      {run.detailTruncated.toLocaleString('en-IN')} further rows are not listed
                      here. The file above carries every one of them.
                    </p>
                  )}
                </div>
              )}
            </div>
          </details>
        ))}
      </div>
    </UploadPanel>
  );
}

/** A verdict pill. Spelled out per tone: Tailwind only generates what it can read. */
function Tag({
  tone,
  children,
}: {
  tone: 'success' | 'warning' | 'danger' | 'muted';
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-flex w-fit items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        tone === 'success' && 'bg-success-subtle text-success-strong',
        tone === 'warning' && 'bg-warning-subtle text-warning-strong',
        tone === 'danger' && 'bg-destructive-subtle text-destructive',
        tone === 'muted' && 'bg-muted text-muted-foreground',
      )}
    >
      {children}
    </span>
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
