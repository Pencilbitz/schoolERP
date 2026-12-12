'use client';

import { Copy, Loader2 } from '@/components/icon-set';
import { useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { copyFeeStructure } from '@/features/fees/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

export interface CopyTarget {
  id: string;
  name: string;
  /** Whether this category is offered in that class at all. */
  offered: boolean;
  /** Whether that class already has priced heads under this category. */
  priced: boolean;
}

/**
 * Price one class, then the rest.
 *
 * A structure prices one class and one category, so a school of thirteen
 * classes and three categories has thirty-nine grids to fill in — most of them
 * differing from their neighbour by a few hundred rupees, or by nothing.
 *
 * ── Why the uplift is here rather than in a second pass ─────────────────────
 * "Class VI is five per cent above Class V" is how a fee committee actually
 * says it. Offering copy-then-edit would mean re-entering the same arithmetic
 * by hand twelve times, which is the thing this screen exists to stop.
 *
 * ── Why replace is a switch and not a tick already on ───────────────────────
 * Copying over a class somebody spent an afternoon pricing cannot be undone
 * from here. Classes already priced are shown, listed, and left alone unless
 * somebody turns the switch on knowing what it says.
 */
export function StructureCopyDialog({
  sourceClassId,
  sourceClassName,
  categoryId,
  categoryName,
  targets,
}: {
  sourceClassId: string;
  sourceClassName: string;
  categoryId: string;
  categoryName: string;
  targets: CopyTarget[];
}) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [uplift, setUplift] = useState('0');
  const [replace, setReplace] = useState(false);
  const [pending, startTransition] = useTransition();

  const selectable = targets.filter((target) => target.offered);
  const chosen = selectable.filter((target) => picked.has(target.id));
  const willSkip = chosen.filter((target) => target.priced && !replace);

  function toggle(id: string) {
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function reset() {
    setPicked(new Set());
    setUplift('0');
    setReplace(false);
  }

  function copy() {
    if (chosen.length === 0) return;
    startTransition(async () => {
      const result = await copyFeeStructure({
        source_class_id: sourceClassId,
        category_id: categoryId,
        target_class_ids: chosen.map((target) => target.id),
        uplift_percent: Number(uplift) || 0,
        replace,
      });

      const data = toastResult(result);
      if (!data) return;

      toast.success(
        `Copied to ${data.copied.length} class${data.copied.length === 1 ? '' : 'es'}: ${data.copied.join(', ')}`,
      );
      // Reported one by one rather than as a count. "3 skipped" sends somebody
      // hunting through thirteen classes to find out which three.
      for (const row of data.skipped) {
        toast.warning(`${row.name} — ${row.why}`);
      }
      setOpen(false);
      reset();
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" disabled={selectable.length === 0}>
          <Copy className="size-4" aria-hidden />
          Copy to other classes
        </Button>
      </DialogTrigger>

      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Copy {sourceClassName}’s prices</DialogTitle>
          <DialogDescription>
            Every head on this page, its plan and its instalment prices, written onto the classes
            you pick — under {categoryName}. Concessions, fines and students are not touched.
          </DialogDescription>
        </DialogHeader>

        <fieldset className="space-y-1">
          <legend className="mb-1.5 text-sm font-medium">Classes</legend>
          <div className="grid gap-1 sm:grid-cols-2">
            {targets.map((target) => (
              <div
                key={target.id}
                className={cn(
                  'flex items-center gap-2.5 rounded-md border p-2 text-sm',
                  target.offered
                    ? 'border-border hover:bg-accent/50'
                    : 'border-dashed border-border opacity-60',
                )}
              >
                {/* Tick and class name are PAIRED by id, never nested. Radix
                    draws the box as a `<button>`, a button is a labelable
                    element, and a `<label>` wrapped around one re-fires the
                    click it just received back at it — the two loop until the
                    tab stops answering, which reads as a dead server rather
                    than an error. */}
                <Checkbox
                  id={`copy-target-${target.id}`}
                  checked={picked.has(target.id)}
                  onCheckedChange={() => toggle(target.id)}
                  disabled={!target.offered}
                  aria-label={target.name}
                />
                <label
                  htmlFor={`copy-target-${target.id}`}
                  className={cn(
                    'min-w-0 flex-1 truncate',
                    target.offered && 'cursor-pointer',
                  )}
                >
                  {target.name}
                  {!target.offered && (
                    <span className="block text-xs text-muted-foreground">
                      {categoryName} not offered
                    </span>
                  )}
                  {target.offered && target.priced && (
                    <span className="block text-xs text-warning-strong">already priced</span>
                  )}
                </label>
              </div>
            ))}
          </div>

          {selectable.length > 0 && (
            <div className="flex gap-2 pt-1">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setPicked(new Set(selectable.map((target) => target.id)))}
              >
                Select all
              </Button>
              {picked.size > 0 && (
                <Button type="button" size="sm" variant="ghost" onClick={() => setPicked(new Set())}>
                  Clear
                </Button>
              )}
            </div>
          )}
        </fieldset>

        <div className="space-y-1.5">
          <Label htmlFor="uplift">Change every amount by</Label>
          <div className="flex items-center gap-2">
            <Input
              id="uplift"
              type="number"
              step="0.5"
              value={uplift}
              onChange={(event) => setUplift(event.target.value)}
              className="w-28"
            />
            <span className="text-sm text-muted-foreground">
              % — leave at 0 to copy the prices exactly. Rounded to whole rupees.
            </span>
          </div>
        </div>

        <div className="flex items-start gap-3 rounded-md border border-border p-3">
          <Switch id="replace" checked={replace} onCheckedChange={setReplace} />
          <Label htmlFor="replace" className="cursor-pointer font-normal">
            <span className="block text-sm font-medium">Overwrite classes that are already priced</span>
            <span className="block text-xs text-muted-foreground">
              Their existing heads are deleted and replaced by these. There is no undo on this
              screen.
            </span>
          </Label>
        </div>

        {willSkip.length > 0 && (
          <p className="rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
            {willSkip.map((target) => target.name).join(', ')}{' '}
            {willSkip.length === 1 ? 'is' : 'are'} already priced and will be left alone.
          </p>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={copy} disabled={pending || chosen.length === 0}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Copy to {chosen.length || 'no'} class{chosen.length === 1 ? '' : 'es'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
