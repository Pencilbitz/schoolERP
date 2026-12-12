'use client';

import { CameraOff, Check, IdCard, Layers, Loader2, Minus, Users } from '@/components/icons';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import { CardSheetPreviewDialog, type CardSheet } from '@/components/shared/card-sheet-preview-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { notifyActionFailure } from '@/components/feedback/notice';
import { printIdCardBundle } from '@/features/students/actions';
import { cardPhrase, sheetPhrase, sheetsFor } from '@/features/templates/card-capacity';
import { cn } from '@/lib/utils';

/**
 * One class-section of the roll, which is one bundle.
 *
 * A bundle is what one class teacher is handed: it starts on a fresh sheet and
 * carries its own caption. That is why the tick is on the section rather than
 * the class — "5, but not 5-C, whose photographs arrive on Friday" is the
 * request every office actually makes. `section: null` is a bundle too: the
 * children in that class with no section on record.
 */
export interface BulkClassRow {
  className: string;
  section: string | null;
  total: number;
  withPhoto: number;
}

/** The server refuses more than this in one run; the bar says so before the click. */
const RUN_LIMIT = 600;

function keyOf(row: BulkClassRow): string {
  return `${row.className}::${row.section ?? ''}`;
}

/**
 * A whole session's cards in one run.
 *
 * ── Why this is not the class picker with a longer list ─────────────────────
 * The class picker asks "which of these thirty-eight children", and the answer
 * is a list of ids. This asks "which classes", and the answer is a list of
 * classes — the roll behind them is resolved on the server at the moment the
 * button is pressed. Eight hundred ids is a request no gateway will carry, and
 * a child admitted this morning belongs in the bundle.
 *
 * ── Why the bundle is one document and not one per class ────────────────────
 * A print dialog per class is twelve print dialogs. One document with a page
 * break between bundles is one dialog and one stack of paper that comes out of
 * the tray already sorted the way it is handed out — which is the only reason
 * the sheet builder learned about groups at all.
 *
 * ── Why nothing is ticked to begin with ─────────────────────────────────────
 * The class picker starts with everyone ticked because the run IS that class
 * and the exceptions are known. Here a stray tick is a hundred wasted cards and
 * a quarter of an hour of somebody's printer, so the run has to be asked for.
 */
export function IdCardBulk({
  rows,
  pageSize,
}: {
  rows: BulkClassRow[];
  /**
   * The paper the design names, so every count on this screen is about the
   * sheet that will actually come out of the tray. A card-size design (0506)
   * holds one card a page.
   */
  pageSize?: string;
}) {
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [skipWithoutPhoto, setSkipWithoutPhoto] = useState(false);
  const [pending, setPending] = useState(false);
  const [sheet, setSheet] = useState<CardSheet | null>(null);
  const [previewing, setPreviewing] = useState(false);

  /**
   * The same rows, gathered under their class for the eye only.
   *
   * They arrive in register order — class, then section — so a change of class
   * name is the start of the next card, and nothing has to be re-sorted to make
   * the screen agree with the order the bundles will print in.
   */
  const classes = useMemo(() => {
    const grouped: { className: string; rows: BulkClassRow[] }[] = [];
    for (const row of rows) {
      const last = grouped[grouped.length - 1];
      if (last?.className === row.className) last.rows.push(row);
      else grouped.push({ className: row.className, rows: [row] });
    }
    return grouped;
  }, [rows]);

  const chosen = rows.filter((row) => picked.has(keyOf(row)));
  const countOf = (row: BulkClassRow) => (skipWithoutPhoto ? row.withPhoto : row.total);

  const cards = chosen.reduce((total, row) => total + countOf(row), 0);
  const missing = chosen.reduce((total, row) => total + (row.total - row.withPhoto), 0);
  // Each bundle starts on a fresh sheet, so the paper cost is the sum of each
  // one rounded up — not one rounding over the whole run.
  const sheets = chosen.reduce((total, row) => total + sheetsFor(countOf(row), pageSize), 0);
  const overLimit = cards > RUN_LIMIT;

  function setKeys(keys: string[], on: boolean) {
    setPicked((current) => {
      const next = new Set(current);
      for (const key of keys) {
        if (on) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  }

  /**
   * Lay the bundles out and show them.
   *
   * A bundle is the run nobody proofreads — nobody reads six hundred cards — so
   * one look at the first sheet is the only chance to catch the design fault
   * that would otherwise be found on all sixty pages. Print and Download are
   * both inside the preview. See `CardSheetPreviewDialog`.
   */
  async function preview() {
    if (chosen.length === 0) return;
    setPreviewing(true);
    setSheet(null);
    setPending(true);
    const result = await printIdCardBundle({
      selections: chosen.map((row) => ({ className: row.className, section: row.section })),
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
      `${result.data.count} cards in ${result.data.groups.length} bundle${result.data.groups.length === 1 ? '' : 's'}.`,
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface/60 p-3">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setPicked(new Set(rows.map(keyOf)))}
        >
          <Layers className="size-4" aria-hidden />
          Every class
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setPicked(new Set())}>
          Clear
        </Button>

        {/* Radix's Switch is a <button> too, so a WRAPPING label forwards
            activation back into it and loops the same way the Checkbox did.
            `htmlFor` beside the control is the pairing that does not. */}
        <div className="ml-auto flex items-center gap-2.5 text-sm">
          <Switch
            id="bulk-skip-without-photo"
            checked={skipWithoutPhoto}
            onCheckedChange={setSkipWithoutPhoto}
          />
          <Label htmlFor="bulk-skip-without-photo" className="cursor-pointer font-normal">
            <span>
              Leave out children with no photograph
              <span className="block text-xs text-muted-foreground">
                Otherwise the card prints an empty frame for the office to stick one into.
              </span>
            </span>
          </Label>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {classes.map((group) => {
          const own = group.rows.map(keyOf);
          const all = own.every((key) => picked.has(key));
          const some = !all && own.some((key) => picked.has(key));
          const strength = group.rows.reduce((total, row) => total + row.total, 0);
          const noPhoto = group.rows.reduce((total, row) => total + (row.total - row.withPhoto), 0);

          return (
            <section
              key={group.className}
              className={cn(
                'overflow-hidden rounded-lg border transition-colors',
                all || some ? 'border-primary/50 bg-primary/5' : 'border-border bg-card',
              )}
            >
              {/*
                ── Why a <button role="checkbox"> and not a <label> ───────────
                Radix's Checkbox renders a BUTTON, a button is labelable, and a
                <label> forwards activation to the control it wraps — so the
                click bounced between the two until the main thread stopped
                answering. The first tick on this tab froze the tab.

                `aria-checked="mixed"` carries the third state the Radix
                `indeterminate` value used to, so a part-picked class still
                announces itself as part-picked.
              */}
              <button
                type="button"
                role="checkbox"
                aria-checked={all ? true : some ? 'mixed' : false}
                onClick={() => setKeys(own, !all)}
                className="flex w-full cursor-pointer items-center gap-2.5 border-b border-border/70 px-3 py-2.5 text-left"
              >
                <span
                  className={cn(
                    'flex size-4 shrink-0 items-center justify-center rounded border transition-colors',
                    all || some
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-input',
                  )}
                  aria-hidden
                >
                  {all ? <Check className="size-3" /> : some ? <Minus className="size-3" /> : null}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                  {group.className}
                </span>
                <span className="flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
                  <Users className="size-3.5" aria-hidden />
                  {strength}
                </span>
                {noPhoto > 0 && (
                  <span
                    className="flex items-center gap-1 rounded bg-warning-subtle px-1.5 py-0.5 text-[0.6875rem] font-medium text-warning-strong tabular-nums"
                    title={`${noPhoto} without a photograph`}
                  >
                    <CameraOff className="size-3" aria-hidden />
                    {noPhoto}
                  </span>
                )}
              </button>

              <ul className="divide-y divide-border/60">
                {group.rows.map((row) => {
                  const key = keyOf(row);
                  const count = countOf(row);
                  return (
                    <li key={key}>
                      {/* Same freeze as the class header above. */}
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={picked.has(key)}
                        onClick={() => setKeys([key], !picked.has(key))}
                        className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-accent/30"
                      >
                        <span
                          className={cn(
                            'flex size-4 shrink-0 items-center justify-center rounded border transition-colors',
                            picked.has(key)
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-input',
                          )}
                          aria-hidden
                        >
                          {picked.has(key) && <Check className="size-3" />}
                        </span>
                        <span className="min-w-0 flex-1 truncate">
                          {row.section ?? 'No section'}
                        </span>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {cardPhrase(count)}
                          {count > 0 && ` · ${sheetPhrase(count, pageSize)}`}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>

      <div className="sticky bottom-[var(--app-dock-inset,0px)] z-20 -mx-4 flex flex-wrap items-center gap-3 border-t border-border bg-background px-4 py-3 shadow-[0_-8px_16px_-12px_rgb(0_0_0/0.25)] sm:-mx-6 sm:px-6">
        <p className="text-sm">
          <span className="font-semibold tabular-nums">{cards}</span>
          <span className="text-muted-foreground">
            {' '}
            card{cards === 1 ? '' : 's'} · {chosen.length} bundle{chosen.length === 1 ? '' : 's'} ·{' '}
            {sheets} A4 sheet{sheets === 1 ? '' : 's'}
          </span>
        </p>

        {missing > 0 && !skipWithoutPhoto && (
          <Badge variant="warning">
            <CameraOff aria-hidden />
            {missing} without a photograph
          </Badge>
        )}

        {overLimit && (
          <Badge variant="destructive">
            Over {RUN_LIMIT} cards in one run — choose fewer classes
          </Badge>
        )}

        <Button className="ml-auto" onClick={preview} disabled={pending || cards === 0 || overLimit}>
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
        scope={`${chosen.length} bundle${chosen.length === 1 ? '' : 's'} · ${cardPhrase(cards)}`}
        note="Each bundle starts on a fresh sheet under its own heading, so the stack comes out already sorted the way it is handed out. Print opens one print sheet for all of them, and Download saves the same document as a file."
      />
    </div>
  );
}
