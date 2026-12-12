'use client';

import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CircleCheck,
  Download,
  FileSpreadsheet,
  Loader2,
  Minus,
  RotateCcw,
  TriangleAlert,
  Upload,
  X,
} from '@/components/icon-set';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/shared/states';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

import { importTransportFeePricing } from './fee-pricing-actions';
import {
  formatRupees,
  readPricingGrid,
  type PricingWorkspace,
  type ReadPricingResult,
  type ReadPricingRow,
} from './fee-pricing-sheet';

/**
 * Price every route in one spreadsheet: download, fill, upload, check, apply.
 *
 * ── Why the preview is not optional ────────────────────────────────────────
 * A transport price is charged to every child who boards at that stop for a
 * year. An upload that silently applied nine hundred of them would be the most
 * expensive button in the product. So nothing is written until the person who
 * uploaded the file has seen, row by row, what it will do — and the same reader
 * that produces that list runs again on the server before a rupee moves, so the
 * screen is a preview of the truth rather than a second opinion.
 *
 * ── Why `unchanged` is its own verdict ─────────────────────────────────────
 * The template arrives full of today's prices, so a school correcting three
 * figures uploads a file where 897 rows match. Calling those "skipped" reads
 * like the file failed. They are counted, greyed, and left alone — the summary
 * leads with what actually moves.
 */

type Stage = 'idle' | 'reading' | 'preview' | 'applying';

interface Parsed {
  result: ReadPricingResult;
  grid: string[][];
  fileName: string;
  fileSize: number;
  stash: string | null;
}

const STATUS: Record<
  ReadPricingRow['status'],
  { label: string; badge: 'success' | 'destructive' | 'secondary' | 'ghost'; row: string }
> = {
  ready: { label: 'Will change', badge: 'success', row: '' },
  error: { label: 'Fix this', badge: 'destructive', row: 'bg-destructive-subtle/40' },
  unchanged: { label: 'Unchanged', badge: 'ghost', row: 'text-muted-foreground' },
  skip: { label: 'Blank', badge: 'ghost', row: 'text-muted-foreground' },
};

export function FeePricingPanel({
  workspace,
  canEdit,
}: {
  workspace: PricingWorkspace;
  canEdit: boolean;
}) {
  const [stage, setStage] = useState<Stage>('idle');
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [isPending, startTransition] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);

  const ready = !!workspace.installments.length && !!workspace.stops.length;

  /*
   * What the sheet will actually hold — not `stops × classes`. A stop whose
   * route is inactive is skipped by `pricingRows`, so the naive product
   * overstates the file and the number on screen stops matching the download.
   */
  const rowCount = useMemo(() => {
    const routeIds = new Set(workspace.routes.map((route) => route.id));
    const stops = workspace.stops.filter((stop) => routeIds.has(stop.routeId));
    return stops.length * workspace.classes.length;
  }, [workspace.routes, workspace.stops, workspace.classes]);

  const visibleRows = useMemo(() => {
    if (!parsed) return [];
    const rows = onlyProblems
      ? parsed.result.rows.filter((row) => row.status === 'error' || row.status === 'ready')
      : parsed.result.rows;
    // A two-thousand-row table in the DOM is a slow tab. The summary carries
    // the totals; the table is for reading the rows that need a decision, and
    // the filter above is how somebody reaches the rest.
    return rows.slice(0, 400);
  }, [parsed, onlyProblems]);

  /* ---------------------------------------------------------------------- */

  const download = () => {
    // A plain navigation, not fetch: it arrives through the browser's own
    // download manager with the filename the header names, and survives a
    // right-click "save as".
    window.location.href = '/api/transport/fee-pricing/template';
  };

  const onFile = async (file: File) => {
    setStage('reading');
    setFatal(null);
    setParsed(null);

    try {
      const body = new FormData();
      body.append('file', file);

      const response = await fetch('/api/transport/fee-pricing/parse', {
        method: 'POST',
        body,
      });
      const payload = (await response.json()) as {
        grid?: string[][];
        stash?: string | null;
        fileName?: string;
        fileSize?: number;
        error?: string;
      };

      if (!response.ok || !payload.grid) {
        setFatal(payload.error || 'That file could not be read.');
        setStage('idle');
        return;
      }

      const result = readPricingGrid(payload.grid, workspace);
      if (result.fatal) {
        setFatal(result.fatal);
        setStage('idle');
        return;
      }

      setParsed({
        result,
        grid: payload.grid,
        fileName: payload.fileName || file.name,
        fileSize: payload.fileSize ?? file.size,
        stash: payload.stash ?? null,
      });
      setStage('preview');
    } catch {
      setFatal('The file could not be sent. Check the connection and try again.');
      setStage('idle');
    }
  };

  const apply = () => {
    if (!parsed) return;
    setStage('applying');

    startTransition(async () => {
      const res = await importTransportFeePricing({
        file_name: parsed.fileName,
        file_size: parsed.fileSize,
        stash: parsed.stash,
        grid: parsed.grid,
      });

      if (!res.ok || !res.data) {
        toast.error(res.ok ? 'Nothing was saved.' : res.error);
        setStage('preview');
        return;
      }

      const { applied, refused, total, wasTotal } = res.data;
      const move = total - wasTotal;

      toast.success(
        `${applied} price${applied === 1 ? '' : 's'} saved` +
          (move === 0
            ? ''
            : ` — ${move > 0 ? 'up' : 'down'} ${formatRupees(Math.abs(move))} a year`) +
          (refused > 0 ? `, ${refused} refused` : ''),
      );

      if (refused > 0) {
        for (const failure of res.data.failures.slice(0, 3)) {
          toast.error(`Row ${failure.line}: ${failure.message}`);
        }
      }

      reset();
    });
  };

  const reset = () => {
    setParsed(null);
    setFatal(null);
    setOnlyProblems(false);
    setStage('idle');
    if (fileInput.current) fileInput.current.value = '';
  };

  /* ---------------------------------------------------------------------- */

  if (!ready) {
    return (
      <EmptyState
        icon={FileSpreadsheet}
        title="There is nothing to price yet"
        description={
          workspace.installments.length === 0
            ? 'A bulk sheet has one column per instalment, and no class has any mapped. Do that in Fee Settings and the sheet builds itself.'
            : 'A bulk sheet has one row per stop, and no route has any. Add stops under Route Management first.'
        }
        action={
          <Button variant="outline" size="sm" asChild>
            <a
              href={
                workspace.installments.length === 0 ? '/transport/fees/settings' : '/transport'
              }
            >
              {workspace.installments.length === 0 ? 'Open Fee Settings' : 'Go to Route Management'}
              <ArrowRight className="size-3.5" />
            </a>
          </Button>
        }
      />
    );
  }

  return (
    <div className="space-y-4">
      {/* Step 1 — the file ------------------------------------------------ */}
      <div className="grid gap-4 md:grid-cols-2">
        <section className="flex flex-col justify-between gap-3 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4">
          <div className="space-y-1.5">
            <p className="flex items-center gap-2 text-sm font-medium text-foreground">
              <span className="flex size-5 items-center justify-center rounded-full bg-primary text-[0.65rem] font-semibold text-primary-foreground">
                1
              </span>
              Download the sheet
            </p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Every route, every stop, every class — {rowCount.toLocaleString('en-IN')} rows in one
              file, already holding today’s prices. The amber columns are the only ones you type
              in; grey is a printout and <span className="font-medium text-foreground">NA</span> is
              a class that is not billed in that instalment.
            </p>
          </div>
          <div>
            <Button variant="outline" size="sm" onClick={download}>
              <Download className="size-3.5" /> Download Excel template
            </Button>
          </div>
        </section>

        <section className="flex flex-col justify-between gap-3 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4">
          <div className="space-y-1.5">
            <p className="flex items-center gap-2 text-sm font-medium text-foreground">
              <span
                className={cn(
                  'flex size-5 items-center justify-center rounded-full text-[0.65rem] font-semibold',
                  parsed
                    ? 'bg-success text-white'
                    : 'bg-primary text-primary-foreground',
                )}
              >
                {parsed ? <Check className="size-3" /> : 2}
              </span>
              Upload it back
            </p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Every row is checked and shown to you before anything is saved. Rows you left exactly
              as they were are reported as unchanged and not rewritten.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInput}
              type="file"
              accept=".xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void onFile(file);
              }}
            />
            <Button
              size="sm"
              disabled={!canEdit || stage === 'reading' || stage === 'applying'}
              onClick={() => fileInput.current?.click()}
            >
              {stage === 'reading' ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Upload className="size-3.5" />
              )}
              {parsed ? 'Choose another file' : 'Choose Excel file'}
            </Button>
            {parsed && (
              <span className="truncate text-xs text-muted-foreground" title={parsed.fileName}>
                {parsed.fileName}
              </span>
            )}
          </div>
        </section>
      </div>

      {fatal && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border border-destructive/25 bg-destructive-subtle px-4 py-3"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          <div className="min-w-0 space-y-1">
            <p className="text-sm font-medium text-foreground">That file could not be used</p>
            <p className="text-sm text-muted-foreground">{fatal}</p>
          </div>
        </div>
      )}

      {/* Step 3 — what it will do ------------------------------------------ */}
      {parsed && (
        <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
          <header className="space-y-3 border-b border-border bg-surface px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="flex items-center gap-2 text-sm font-medium text-foreground">
                <span className="flex size-5 items-center justify-center rounded-full bg-primary text-[0.65rem] font-semibold text-primary-foreground">
                  3
                </span>
                Check, then apply
              </p>
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={reset} disabled={isPending}>
                  <RotateCcw className="size-3.5" /> Discard
                </Button>
                <Button
                  size="sm"
                  onClick={apply}
                  disabled={
                    !canEdit ||
                    isPending ||
                    parsed.result.ready === 0 ||
                    parsed.result.errors > 0
                  }
                  title={
                    parsed.result.errors > 0
                      ? 'Fix the refused rows in the file and upload it again.'
                      : undefined
                  }
                >
                  {isPending ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Check className="size-4" />
                  )}
                  Apply {parsed.result.ready} price{parsed.result.ready === 1 ? '' : 's'}
                </Button>
              </div>
            </div>

            {/*
              The four verdicts, always all four. "412 will change" alone
              invites the file being uploaded again to catch the rest; beside
              the other three it says what happened to every row in the file.
            */}
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="success">{parsed.result.ready} will change</Badge>
              {parsed.result.errors > 0 && (
                <Badge variant="destructive">{parsed.result.errors} to fix</Badge>
              )}
              <Badge variant="secondary">{parsed.result.unchanged} unchanged</Badge>
              {parsed.result.skipped > 0 && (
                <Badge variant="ghost">{parsed.result.skipped} blank</Badge>
              )}
              {parsed.result.ready > 0 && (
                <span className="ml-1 text-xs text-muted-foreground">
                  {formatRupees(parsed.result.wasTotal)} → {formatRupees(parsed.result.total)} a
                  year on the rows that move
                  {parsed.result.total !== parsed.result.wasTotal && (
                    <>
                      {' '}
                      (
                      <span
                        className={cn(
                          'font-medium',
                          parsed.result.total > parsed.result.wasTotal
                            ? 'text-warning-strong'
                            : 'text-success-strong',
                        )}
                      >
                        {parsed.result.total > parsed.result.wasTotal ? '+' : '−'}
                        {formatRupees(Math.abs(parsed.result.total - parsed.result.wasTotal))}
                      </span>
                      )
                    </>
                  )}
                </span>
              )}
            </div>

            {parsed.result.errors > 0 && (
              <p className="flex items-start gap-2 text-xs text-muted-foreground">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning-strong" />
                Nothing is applied while any row is refused — a half-applied price list is worse
                than none. Fix those rows in the file and upload it again.
              </p>
            )}

            {parsed.result.ignored.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Columns ignored: {parsed.result.ignored.join(', ')}.
              </p>
            )}
          </header>

          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
            <p className="text-xs text-muted-foreground">
              Showing {visibleRows.length.toLocaleString('en-IN')} of{' '}
              {parsed.result.rows.length.toLocaleString('en-IN')} rows
            </p>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setOnlyProblems((value) => !value)}
            >
              {onlyProblems ? 'Show every row' : 'Only rows that change or fail'}
            </Button>
          </div>

          <div className="max-h-[28rem] overflow-auto">
            <table className="w-full border-collapse text-sm">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-border bg-surface">
                  <th className="px-3 py-2 text-left"><span className="eyebrow">Row</span></th>
                  <th className="px-3 py-2 text-left"><span className="eyebrow">Route</span></th>
                  <th className="px-3 py-2 text-left"><span className="eyebrow">Stop</span></th>
                  <th className="px-3 py-2 text-left"><span className="eyebrow">Class</span></th>
                  <th className="px-3 py-2 text-right"><span className="eyebrow">Was</span></th>
                  <th className="px-3 py-2 text-right"><span className="eyebrow">Becomes</span></th>
                  <th className="px-3 py-2 text-left"><span className="eyebrow">Verdict</span></th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => {
                  const tone = STATUS[row.status];
                  return (
                    <tr
                      key={`${row.line}-${row.stop}-${row.className}`}
                      className={cn('border-b border-border last:border-0', tone.row)}
                    >
                      <td className="px-3 py-1.5 text-xs tabular-nums text-muted-foreground">
                        {row.line}
                      </td>
                      <td className="px-3 py-1.5 text-xs">{row.route || '—'}</td>
                      <td className="px-3 py-1.5 text-xs font-medium">{row.stop || '—'}</td>
                      <td className="px-3 py-1.5 text-xs">{row.className || '—'}</td>
                      <td className="px-3 py-1.5 text-right text-xs tabular-nums">
                        {row.status === 'error' ? '—' : formatRupees(row.wasTotal)}
                      </td>
                      <td
                        className={cn(
                          'px-3 py-1.5 text-right text-xs tabular-nums',
                          row.status === 'ready' && 'font-semibold text-foreground',
                        )}
                      >
                        {row.status === 'error' ? '—' : formatRupees(row.total)}
                      </td>
                      <td className="px-3 py-1.5">
                        <span className="flex items-center gap-1.5">
                          <Badge variant={tone.badge}>
                            {row.status === 'ready' && <CircleCheck className="size-3" />}
                            {row.status === 'error' && <X className="size-3" />}
                            {(row.status === 'unchanged' || row.status === 'skip') && (
                              <Minus className="size-3" />
                            )}
                            {tone.label}
                          </Badge>
                          {row.message && row.status === 'error' && (
                            <span className="text-xs text-destructive">{row.message}</span>
                          )}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
