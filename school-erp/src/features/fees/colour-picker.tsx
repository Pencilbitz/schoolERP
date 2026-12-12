'use client';

import { Check, Sparkles } from '@/components/icon-set';
import type { Control, FieldValues, Path } from 'react-hook-form';
import { useController } from 'react-hook-form';

import { cn } from '@/lib/utils';
import type { FeeColour } from '@/types/database';

import { FEE_COLOUR_NAMES, FEE_SWATCH } from './colour';

/**
 * The tile colour.
 *
 * Six swatches rather than a colour input, because the palette has to survive
 * being read as a wall of tiles in both themes — a free picker produces the
 * three barely-distinguishable blues that make a grid unreadable, and it is the
 * grid this colour exists to serve.
 *
 * The name is on the swatch's label rather than beside it: colour alone is not
 * an accessible answer to "which one is selected", so the tick carries the
 * state and the label carries the meaning.
 *
 * ── The seventh swatch ─────────────────────────────────────────────────────
 * `auto` adds an "Automatic" chip in front of the six, showing the hue the
 * record's own name would be painted (see `autoFeeColour`). Choosing it clears
 * the field rather than writing a hue, which is what keeps a head created today
 * following its name as the name is edited instead of freezing whichever
 * colour happened to be showing when the reader last looked.
 *
 * It is offered on creation only. On an existing record the stored colour is
 * what the grid draws, and a save that leaves the field empty keeps it — so an
 * "Automatic" chip there would be a control that appears to do nothing.
 */
export function ColourPicker<TValues extends FieldValues>({
  control,
  name,
  disabled,
  label = 'Colour',
  hideLabel = false,
  auto,
}: {
  control: Control<TValues>;
  name: Path<TValues>;
  disabled?: boolean;
  label?: string;
  /** For a ruled row that already carries the label on its left. */
  hideLabel?: boolean;
  /** The hue the name derives, offered as an "Automatic" choice. */
  auto?: FeeColour;
}) {
  const { field } = useController({ control, name });
  const chosen = field.value as FeeColour | null | undefined;
  const value = auto ? (chosen ?? null) : ((chosen as FeeColour) ?? 'sky');

  return (
    <fieldset disabled={disabled} className="space-y-2">
      <legend className={cn('text-sm font-medium', hideLabel && 'sr-only')}>{label}</legend>
      <div className="flex flex-wrap items-center gap-2.5">
        {auto && (
          <button
            type="button"
            role="radio"
            aria-checked={value === null}
            aria-label={`Automatic — ${FEE_COLOUR_NAMES[auto]}, from the name`}
            onClick={() => field.onChange(undefined)}
            className={cn(
              'flex size-9 items-center justify-center rounded-full text-white transition-transform',
              'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none',
              'disabled:cursor-not-allowed disabled:opacity-60',
              FEE_SWATCH[auto],
              value === null
                ? 'scale-105 ring-2 ring-ring ring-offset-2'
                : 'opacity-70 hover:scale-105 hover:opacity-100',
            )}
          >
            <Sparkles className="size-4" aria-hidden />
          </button>
        )}

        {(Object.keys(FEE_SWATCH) as FeeColour[]).map((colour) => {
          const on = colour === value;
          return (
            <button
              key={colour}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={FEE_COLOUR_NAMES[colour]}
              onClick={() => field.onChange(colour)}
              className={cn(
                'flex size-9 items-center justify-center rounded-full text-white transition-transform',
                'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none',
                'disabled:cursor-not-allowed disabled:opacity-60',
                FEE_SWATCH[colour],
                on ? 'scale-105 ring-2 ring-ring ring-offset-2' : 'hover:scale-105',
              )}
            >
              {on && <Check className="size-4" aria-hidden />}
            </button>
          );
        })}

        <span className="text-xs text-muted-foreground">
          {value === null ? `Automatic — ${FEE_COLOUR_NAMES[auto!]}` : FEE_COLOUR_NAMES[value]}
        </span>
      </div>
    </fieldset>
  );
}
