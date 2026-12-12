'use client';

import { Download, Loader2, RefreshCw } from '@/components/icon-set';
import { useRouter } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { YearSwitcher } from '@/components/layout/year-switcher';
import { TREND_WINDOWS, WINDOW_LABELS, type TrendWindow } from '@/features/dashboard/analysis';
import { useTransition } from '@/hooks/use-transition';
import type { AcademicYearOption } from '@/lib/academic-year';
import { downloadCsv, toCsv } from '@/lib/csv';
import { cn } from '@/lib/utils';

/**
 * The dashboard's own controls: what it is showing, and what to do with it.
 *
 * ── The year picker is the SAME control as the header's ─────────────────────
 * Not a copy of it. `YearSwitcher` owns one cookie that every page in the app
 * reads, and a second year picker with its own state is how two parts of a
 * screen end up describing two different years. Rendering the real component
 * here costs nothing and cannot drift.
 *
 * ── Why the period control is months, and only three of them ────────────────
 * Every monthly series on this page comes from `*_dashboard()`, which buckets
 * the last twelve calendar months and accepts no date range. A day-level range
 * picker would therefore be a control that changes nothing on screen, which is
 * a worse failure than not offering one. Three windows is what the data can
 * honestly support, and each of them genuinely re-cuts the comparison and every
 * sentence derived from it.
 *
 * A segmented control rather than a dropdown: three options one click away
 * beats three options two clicks away, and it shows the reader what the other
 * two are without opening anything.
 *
 * ── Export is CSV, and says so ──────────────────────────────────────────────
 * "Download" elsewhere in this app means a rendered PDF. This produces a
 * spreadsheet of the figures on screen, so it is labelled for what it is. The
 * rows are built on the server from the same values the tiles drew, and handed
 * over already assembled — asking the server for them again would produce a
 * file that can disagree with the page it came from.
 */

interface CommandBarProps {
  years: AcademicYearOption[];
  selected: AcademicYearOption | null;
  active: AcademicYearOption | null;
  isHistorical: boolean;
  period: TrendWindow;
  /** Pre-formatted on the server — a clock formatted on the client hydrates wrong. */
  generatedAt: string;
  exportName: string;
  exportHeaders: string[];
  exportRows: (string | number)[][];
  canExport: boolean;
}

export function CommandBar({
  years,
  selected,
  active,
  isHistorical,
  period,
  generatedAt,
  exportName,
  exportHeaders,
  exportRows,
  canExport,
}: CommandBarProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function choose(next: TrendWindow) {
    if (next === period) return;
    // No optimistic local state on purpose. Recording the clicked window as the
    // current one and then re-deriving it from the URL when the RSC payload
    // lands makes the button flick back to the old value mid-transition; the
    // pending spinner covers the gap honestly instead.
    startTransition(() => router.push(`/dashboard?period=${next}`, { scroll: false }));
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <YearSwitcher
        years={years}
        selected={selected}
        active={active}
        isHistorical={isHistorical}
      />

      <div
        role="group"
        aria-label="Comparison period"
        className="flex items-center rounded-full border border-border/70 bg-card/60 p-0.5"
      >
        {TREND_WINDOWS.map((window) => (
          <button
            key={window}
            type="button"
            onClick={() => choose(window)}
            aria-pressed={window === period}
            title={WINDOW_LABELS[window]}
            className={cn(
              'rounded-full px-2.5 py-1 text-xs font-medium transition-colors',
              'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              window === period
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {window}M
          </button>
        ))}
      </div>

      <span className="hidden text-xs text-muted-foreground sm:inline" suppressHydrationWarning>
        {pending ? 'Updating…' : `Updated ${generatedAt}`}
      </span>

      <div className="ml-auto flex items-center gap-2">
        {canExport && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => downloadCsv(exportName, toCsv(exportHeaders, exportRows))}
          >
            <Download className="size-4" aria-hidden />
            Export CSV
          </Button>
        )}

        <Button
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={() => startTransition(() => router.refresh())}
        >
          {pending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <RefreshCw className="size-4" aria-hidden />
          )}
          Refresh
        </Button>
      </div>
    </div>
  );
}
