'use client';

import { format, isValid, parse } from 'date-fns';
import { CalendarDays, X } from '@/components/icon-set';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

/** The wire format of every `date` column, and what this component reads and writes. */
const ISO = 'yyyy-MM-dd';

/** What the school sees and types. Unambiguous here in a way `03/04/2026` is not anywhere else. */
const TYPED = ['dd/MM/yyyy', 'd/M/yyyy', 'dd-MM-yyyy', 'd-M-yyyy', ISO];

export function parseTypedDate(text: string): Date | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  for (const pattern of TYPED) {
    const parsed = parse(trimmed, pattern, new Date());
    if (isValid(parsed) && format(parsed, pattern) === trimmed) return parsed;
  }
  return null;
}

export interface DatePickerProps {
  /** `yyyy-MM-dd`, or null/'' for empty. */
  value: string | null | undefined;
  onChange: (value: string | null) => void;
  onBlur?: () => void;
  placeholder?: string;
  disabled?: boolean;
  min?: string | null;
  max?: string | null;
  /** Offers the clear button. Off for a date the record cannot do without. */
  clearable?: boolean;
  id?: string;
  /** Named like any other form control, so the DOM says which date this is. */
  name?: string;
  className?: string;
  'aria-invalid'?: boolean;
}

/**
 * One date control for the whole ERP.
 *
 * `<input type="date">` was what this replaces, and it is worth writing down
 * why: it renders differently in every browser, it cannot be styled, its
 * placeholder is a locale-guessed `mm/dd/yyyy` that reads as wrong to a school
 * in India, and its picker is unreachable from a screenshot-driving agent.
 *
 * Both ways in are kept, because the two people using this want opposite
 * things. The registrar entering four hundred dates of birth wants to type
 * `07/04/2011` and never see a calendar; the teacher picking next Tuesday
 * wants the grid and no typing at all. So the field is a real text input with
 * the calendar hung off a button beside it, and typing accepts every separator
 * an Indian keyboard is likely to produce.
 *
 * The value is always `yyyy-MM-dd` — the wire format of a Postgres `date` — so
 * this is a drop-in for the `type="date"` inputs it replaces, and no caller
 * has to think about display format at all.
 */
export function DatePicker({
  value,
  onChange,
  onBlur,
  placeholder = 'dd/mm/yyyy',
  disabled,
  min,
  max,
  clearable = true,
  id,
  name,
  className,
  'aria-invalid': ariaInvalid,
}: DatePickerProps) {
  const selected = value ? parse(value, ISO, new Date()) : null;
  const valid = selected && isValid(selected) ? selected : null;

  const [open, setOpen] = useState(false);
  // What is in the box while it is being typed, and nothing otherwise. Holding
  // the draft only during editing means the form's value needs no mirror to
  // keep in sync: a reset, a copied date or a click in the grid simply shows
  // through, because there is no stale copy of it here to correct afterwards.
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? (valid ? format(valid, 'dd/MM/yyyy') : '');

  function commit(raw: string) {
    const parsed = parseTypedDate(raw);
    if (parsed) {
      onChange(format(parsed, ISO));
      return;
    }
    // Half-typed or nonsense: an empty box means empty, anything else is left
    // on screen for the user to finish rather than erased under their cursor.
    if (!raw.trim()) onChange(null);
  }

  const bound = (limit: string | null | undefined) => {
    if (!limit) return null;
    const parsed = parse(limit, ISO, new Date());
    return isValid(parsed) ? parsed : null;
  };

  return (
    <div className={cn('relative', className)}>
      <Input
        id={id}
        name={name}
        value={text}
        disabled={disabled}
        placeholder={placeholder}
        inputMode="numeric"
        autoComplete="off"
        aria-invalid={ariaInvalid}
        className="pr-16"
        onChange={(event) => {
          setDraft(event.target.value);
          commit(event.target.value);
        }}
        onBlur={() => {
          // Dropping the draft snaps the box back to the canonical display, or
          // to the last good value if what was typed never parsed.
          setDraft(null);
          onBlur?.();
        }}
      />

      <div className="absolute inset-y-0 right-1 flex items-center gap-0.5">
        {clearable && valid && !disabled && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Clear date"
            onClick={() => {
              onChange(null);
              setDraft(null);
            }}
          >
            <X />
          </Button>
        )}

        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={disabled}
              aria-label="Open calendar"
            >
              <CalendarDays />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-auto p-3">
            <Calendar
              selected={valid}
              min={bound(min)}
              max={bound(max)}
              onSelect={(day) => {
                onChange(format(day, ISO));
                setOpen(false);
              }}
            />
            <div className="mt-2 flex items-center justify-between border-t pt-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  onChange(format(new Date(), ISO));
                  setOpen(false);
                }}
              >
                Today
              </Button>
              {clearable && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    onChange(null);
                    setOpen(false);
                  }}
                >
                  Clear
                </Button>
              )}
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}
