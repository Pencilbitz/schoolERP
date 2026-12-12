'use client';

import { CameraOff, Check, IdCard, Layers, Loader2, Users, X } from '@/components/icons';
import { useState } from 'react';
import { toast } from 'sonner';

import { CardSheetPreviewDialog, type CardSheet } from '@/components/shared/card-sheet-preview-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { notifyActionFailure } from '@/components/feedback/notice';
import { printStaffIdCardBundle } from '@/features/staff/letter-actions';
import { cardPhrase, sheetPhrase, sheetsFor } from '@/features/templates/card-capacity';
import { cn } from '@/lib/utils';

/** One department of the staffroom, as it stands today. */
export interface BulkDepartmentRow {
  department: string;
  total: number;
  withPhoto: number;
}

/** The server refuses more than this in one run; the bar says so before the click. */
const RUN_LIMIT = 400;

/**
 * The whole staffroom's cards in one run.
 *
 * A department per sheet, because that is the bundle a head of department is
 * handed. Nothing is ticked to begin with — the picker starts with everyone
 * ticked because the run IS that department, but a bulk run has to be asked
 * for: a stray tick here is a tray of paper.
 *
 * The run is drawn before it is printed, same as the picker's. A bundle is the
 * half where that matters most: it is the run nobody proofreads, because
 * nobody reads four hundred cards, and one look at the first sheet catches the
 * design fault that would otherwise be found on all forty pages.
 */
export function StaffCardBulk({
  rows,
  pageSize,
}: {
  rows: BulkDepartmentRow[];
  /**
   * The paper the design names, so every count here is about the sheet that
   * comes out of the tray. A card-size design (0506) holds one card a page.
   */
  pageSize?: string;
}) {
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [skipWithoutPhoto, setSkipWithoutPhoto] = useState(false);
  const [pending, setPending] = useState(false);
  const [sheet, setSheet] = useState<CardSheet | null>(null);
  const [previewing, setPreviewing] = useState(false);

  const chosen = rows.filter((row) => picked.has(row.department));
  const countOf = (row: BulkDepartmentRow) => (skipWithoutPhoto ? row.withPhoto : row.total);

  const cards = chosen.reduce((total, row) => total + countOf(row), 0);
  const missing = chosen.reduce((total, row) => total + (row.total - row.withPhoto), 0);
  // Each department starts on a fresh sheet, so the paper cost is the sum of
  // each bundle rounded up — not one rounding over the whole run.
  const sheets = chosen.reduce((total, row) => total + sheetsFor(countOf(row), pageSize), 0);
  const overLimit = cards > RUN_LIMIT;

  /** Lay the bundle out and show it. Nothing reaches a printer until it is read. */
  async function preview() {
    if (chosen.length === 0) return;
    setPreviewing(true);
    setSheet(null);
    setPending(true);
    const result = await printStaffIdCardBundle({
      departments: chosen.map((row) => row.department),
      skipWithoutPhoto,
    });
    setPending(false);
    if (!result.ok) {
      setPreviewing(false);
      notifyActionFailure(result);
      return;
    }
    setSheet(result.data);
    toast.success(
      `${result.data.count} cards across ${result.data.groups.length} department${result.data.groups.length === 1 ? '' : 's'}.`,
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface/60 p-3">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setPicked(new Set(rows.map((row) => row.department)))}
        >
          <Layers className="size-4" aria-hidden />
          Every department
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={picked.size === 0}
          onClick={() => setPicked(new Set())}
        >
          <X className="size-4" aria-hidden />
          Clear
        </Button>

        {/* Radix's Switch renders a <button>, and a button is labelable — a
            WRAPPING label forwards activation back into it and the two loop
            until the main thread stops answering. `htmlFor` beside the control
            is the pairing that does not. */}
        <div className="ml-auto flex items-center gap-2.5 text-sm">
          <Switch
            id="staff-bulk-skip-without-photo"
            checked={skipWithoutPhoto}
            onCheckedChange={setSkipWithoutPhoto}
          />
          <Label htmlFor="staff-bulk-skip-without-photo" className="cursor-pointer font-normal">
            <span>
              Leave out people with no photograph
              <span className="block text-xs text-muted-foreground">
                Otherwise the card prints with an empty frame for the office to stick one into.
              </span>
            </span>
          </Label>
        </div>
      </div>

      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {rows.map((row) => {
          const on = picked.has(row.department);
          const count = countOf(row);
          const noPhoto = row.total - row.withPhoto;

          return (
            <li key={row.department}>
              {/* Same loop, on every department card. */}
              <button
                type="button"
                role="checkbox"
                aria-checked={on}
                aria-label={row.department}
                onClick={() =>
                  setPicked((current) => {
                    const next = new Set(current);
                    if (on) next.delete(row.department);
                    else next.add(row.department);
                    return next;
                  })
                }
                className={cn(
                  'flex h-full w-full cursor-pointer items-start gap-3 rounded-lg border p-3 text-left transition-colors',
                  on
                    ? 'border-primary/45 bg-primary-subtle/40'
                    : 'border-border bg-card hover:border-border/70 hover:bg-accent/30',
                )}
              >
                <span
                  className={cn(
                    'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border transition-colors',
                    on ? 'border-primary bg-primary text-primary-foreground' : 'border-input',
                  )}
                  aria-hidden
                >
                  {on && <Check className="size-3" />}
                </span>
                <div className="min-w-0 flex-1 space-y-1">
                  <span className="block truncate text-sm font-semibold">{row.department}</span>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1 tabular-nums">
                      <Users className="size-3.5" aria-hidden />
                      {row.total} on strength
                    </span>
                    <span className="tabular-nums">
                      {cardPhrase(count)}
                      {count > 0 && ` · ${sheetPhrase(count, pageSize)}`}
                    </span>
                  </span>
                </div>
                {noPhoto > 0 && (
                  <span
                    className="flex shrink-0 items-center gap-1 rounded bg-warning-subtle px-1.5 py-0.5 text-[0.6875rem] font-medium text-warning-strong tabular-nums"
                    title={`${noPhoto} without a photograph`}
                  >
                    <CameraOff className="size-3" aria-hidden />
                    {noPhoto}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>

      <div className="sticky bottom-[var(--app-dock-inset,0px)] z-20 -mx-4 flex flex-wrap items-center gap-3 border-t border-border bg-background px-4 py-3 shadow-[0_-8px_16px_-12px_rgb(0_0_0/0.25)] sm:-mx-6 sm:px-6">
        <Layers className="size-5 text-muted-foreground" aria-hidden />
        <p className="text-sm">
          <span className="font-semibold tabular-nums">{cards}</span>
          <span className="text-muted-foreground">
            {' '}
            card{cards === 1 ? '' : 's'} · {chosen.length} department
            {chosen.length === 1 ? '' : 's'} · {sheets}{' '}
            {pageSize && pageSize.startsWith('ID Card') ? 'page' : 'sheet'}
            {sheets === 1 ? '' : 's'}
          </span>
        </p>

        {missing > 0 && !skipWithoutPhoto && (
          <Badge variant="warning">
            <CameraOff aria-hidden />
            {missing} without a photograph
          </Badge>
        )}

        {overLimit && (
          <Badge variant="destructive">Over {RUN_LIMIT} in one run — choose fewer departments</Badge>
        )}

        <Button
          className="ml-auto"
          disabled={pending || cards === 0 || overLimit}
          onClick={preview}
        >
          {pending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <IdCard className="size-4" aria-hidden />
          )}
          Preview the bundle
        </Button>
      </div>

      <CardSheetPreviewDialog
        sheet={sheet}
        open={previewing}
        onOpenChange={(next) => {
          setPreviewing(next);
          if (!next) setSheet(null);
        }}
        pages={sheets}
        scope={`${chosen.length} department${chosen.length === 1 ? '' : 's'} · ${cardPhrase(cards)}`}
        note="Each department starts on a fresh sheet under its own heading. So the stack comes out already sorted into the bundles it is handed out in. Print opens one print sheet for all of them. Download saves the same document as a file."
      />
    </div>
  );
}
