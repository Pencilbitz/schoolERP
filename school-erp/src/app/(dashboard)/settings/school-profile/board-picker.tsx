'use client';

import { Check, ChevronsUpDown, Plus, X } from '@/components/icon-set';
import { useId, useMemo, useState } from 'react';
import type { Control, FieldPath, FieldValues, PathValue } from 'react-hook-form';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { BOARD_OPTIONS, boardTone, describeBoard } from '@/features/school/boards';
import { cn } from '@/lib/utils';

/**
 * Which boards the school is affiliated to — a dropdown that takes more than
 * one answer.
 *
 * ── Why not a plain `<Select>` ─────────────────────────────────────────────
 * A native select with `multiple` is a scrolling list box that requires ctrl or
 * cmd to add a second item, which nobody discovers and nobody can do on a
 * phone. So the trigger looks like a select and the panel behind it is a list
 * of checkboxes — every item is one tap, and what is chosen stays visible as
 * chips on the trigger rather than as highlighted rows behind a closed panel.
 *
 * ── Why order is preserved and shown ───────────────────────────────────────
 * The FIRST board is the school's primary affiliation. It is what the sign-in
 * page prints under the name, what the platform console filters on, and what
 * the `board` scalar in the database is derived from (0226). That is a real
 * decision, not an ordering accident, so the chips carry a "Primary" marker on
 * the first one and can be reordered by removing and re-adding — the panel
 * appends, so re-ticking a board puts it last.
 *
 * ── Why a school can type its own ──────────────────────────────────────────
 * `BOARD_OPTIONS` covers the boards nearly every Indian school is under, and
 * the rest — a state board named in full, a foreign accreditation — are real
 * and would otherwise force a school to pick something untrue. What the
 * catalogue buys is that CBSE is spelled "CBSE" everywhere; it was never meant
 * to be the whole world.
 */
export function BoardPicker<TValues extends FieldValues>({
  control,
  name,
  disabled,
}: {
  control: Control<TValues>;
  name: FieldPath<TValues>;
  disabled?: boolean;
}) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className="sm:col-span-2">
          <FormLabel>Boards</FormLabel>
          <FormControl>
            <BoardPickerControl
              value={(field.value as string[] | undefined) ?? []}
              onChange={(next) => field.onChange(next as PathValue<TValues, typeof name>)}
              disabled={disabled}
            />
          </FormControl>
          <FormDescription>
            Every board this school runs. The first is the primary affiliation and is what appears
            on the sign-in page and on printed documents. Classes can then be created board by
            board.
          </FormDescription>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

function BoardPickerControl({
  value,
  onChange,
  disabled,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState('');

  /**
   * Prefixes the per-row ids.
   *
   * POSITIONAL, not the board name: a school can add a board called anything,
   * and `htmlFor` cannot name an id with a space in it — which is most of the
   * catalogue ("State Board", "Madrasa Board"). A `useId()` prefix keeps the
   * positions apart should the picker ever render twice on one screen.
   */
  const pickerId = useId();

  const chosen = useMemo(() => new Set(value.map((board) => board.toLowerCase())), [value]);

  /**
   * The catalogue, plus anything the school typed that is not in it.
   *
   * A board added by hand has to appear in the panel as a ticked row — a chip
   * on the trigger that the panel behind it does not know about looks like a
   * bug, and there would be no way to untick it.
   */
  const rows = useMemo(() => {
    const extra = value
      .filter((board) => !BOARD_OPTIONS.some((o) => o.value.toLowerCase() === board.toLowerCase()))
      .map((board) => ({ value: board, description: 'Added by your school' }));
    return [...BOARD_OPTIONS, ...extra];
  }, [value]);

  function toggle(board: string, on: boolean) {
    // Appending rather than splicing back into catalogue order: the position of
    // a board in this array IS its priority, and re-ticking one is the only way
    // to move it.
    onChange(
      on
        ? [...value, board]
        : value.filter((existing) => existing.toLowerCase() !== board.toLowerCase()),
    );
  }

  function addCustom() {
    const board = custom.trim();
    if (!board || chosen.has(board.toLowerCase())) {
      setCustom('');
      return;
    }
    onChange([...value, board]);
    setCustom('');
  }

  return (
    <div className="space-y-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            disabled={disabled}
            className="h-auto min-h-10 w-full justify-between px-3 py-2 font-normal"
          >
            <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-left">
              {value.length === 0 ? (
                <span className="text-muted-foreground">Select the boards you are affiliated to…</span>
              ) : (
                value.map((board, index) => (
                  <Badge
                    key={board}
                    variant="outline"
                    className={cn('gap-1 ring-1 ring-inset', boardTone(value, board).chip)}
                  >
                    {board}
                    {index === 0 && value.length > 1 && (
                      <span className="text-[0.65rem] font-normal opacity-70">Primary</span>
                    )}
                  </Badge>
                ))
              )}
            </span>
            <ChevronsUpDown className="size-4 shrink-0 opacity-50" aria-hidden />
          </Button>
        </PopoverTrigger>

        <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
          <div className="max-h-64 overflow-y-auto p-1.5">
            {rows.map((option, index) => {
              const on = chosen.has(option.value.toLowerCase());
              const optionId = `${pickerId}-board-${index}`;
              /* A <div> around the box and a sibling <label> pointing at it.
                 The row used to be a <label> that BOTH wrapped the Checkbox and
                 named it by id — and Radix renders a Checkbox as a <button>, so
                 the label kept re-firing the click at the box it contained
                 until the tab stopped answering. */
              return (
                <div
                  key={option.value}
                  className={cn(
                    'flex items-start gap-2.5 rounded-md px-2 py-2 text-sm transition-colors',
                    on ? 'bg-primary-subtle text-primary-subtle-foreground' : 'hover:bg-accent/40',
                  )}
                >
                  <Checkbox
                    id={optionId}
                    checked={on}
                    onCheckedChange={(next) => toggle(option.value, next === true)}
                    className="mt-0.5"
                  />
                  <label htmlFor={optionId} className="min-w-0 flex-1 cursor-pointer">
                    <span className="block font-medium">{option.value}</span>
                    <span
                      className={cn(
                        'block text-xs',
                        on ? 'opacity-80' : 'text-muted-foreground',
                      )}
                    >
                      {option.description}
                    </span>
                  </label>
                  {on && <Check className="mt-0.5 size-4 shrink-0" aria-hidden />}
                </div>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 border-t p-1.5">
            <Input
              value={custom}
              onChange={(event) => setCustom(event.target.value)}
              placeholder="Another board…"
              aria-label="Add a board that is not listed"
              className="h-8"
              onKeyDown={(event) => {
                // The panel sits inside the profile form; Enter here must add a
                // board, not submit the whole school record.
                if (event.key === 'Enter') {
                  event.preventDefault();
                  addCustom();
                }
              }}
            />
            <Button type="button" size="sm" variant="secondary" onClick={addCustom} disabled={!custom.trim()}>
              <Plus className="size-3.5" aria-hidden />
              Add
            </Button>
          </div>
        </PopoverContent>
      </Popover>

      {/* Removable outside the panel too — undoing a mis-tap should not need
          the dropdown reopened.

          Labelled with the board NAME, matching the chip on the trigger above
          it. Showing the expansion here instead made the two rows read as two
          different lists — "CBSE" up top and "Central Board of Secondary
          Education" below it, with nothing saying they were the same board. */}
      {value.length > 0 && !disabled && (
        <div className="flex flex-wrap gap-1.5">
          {value.map((board) => (
            <button
              key={board}
              type="button"
              onClick={() => toggle(board, false)}
              title={describeBoard(board) ?? undefined}
              className="group inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
              aria-label={`Remove ${board}`}
            >
              Remove {board}
              <X className="size-3" aria-hidden />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
