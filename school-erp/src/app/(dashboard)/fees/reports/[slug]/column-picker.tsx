'use client';

import { ChevronDown, RotateCcw } from '@/components/icon-set';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DEFAULT_FIELDS,
  FEE_REPORT_FIELD_CATEGORIES,
  resolveFields,
  type ReportField,
} from '@/features/fees/reports/fields';
import { cn } from '@/lib/utils';

/**
 * The custom report's column picker.
 *
 * ── Why the selection lives in the URL ─────────────────────────────────────
 * Every other control on this screen writes to the query string, and the export
 * re-runs the query from it rather than posting the table back up. A column
 * picker held in component state would break both halves of that: the report
 * would stop being a link somebody can send, and the workbook would have to be
 * told separately which columns to write — which is exactly how a file ends up
 * disagreeing with the screen that asked for it.
 *
 * ── Why there is a local copy anyway ───────────────────────────────────────
 * A navigation per tick is a tick that appears a beat after it is pressed, and
 * a checkbox that lags reads as a checkbox that did not register. So a tick
 * paints from a local copy and the URL catches up behind it.
 *
 * That copy is dropped DURING RENDER when the incoming value changes, not from
 * an effect. React's own rule refuses a synchronous setState in an effect body
 * — it re-renders before the browser paints — and the documented way to reset
 * state when a prop changes is to compare it against the last one you saw and
 * adjust on the spot. Comparing the raw string rather than the resolved list
 * keeps it a scalar comparison, and a remount keyed on the value would throw
 * away which sections the reader has open.
 *
 * Tick nothing and the report falls back to the six columns that identify a
 * payment — a table with no columns is not a state worth rendering.
 */
export function ColumnPicker({
  value,
  disabled,
  onChange,
}: {
  value: string | null;
  disabled: boolean;
  onChange: (fields: string | null) => void;
}) {
  /** The tick the reader just made, held until the URL carries it. */
  const [pendingPick, setPendingPick] = useState<string[] | null>(null);
  const [lastValue, setLastValue] = useState(value);

  if (lastValue !== value) {
    setLastValue(value);
    setPendingPick(null);
  }

  const selected = pendingPick ?? resolveFields(value).map((field) => field.id);

  function commit(next: string[]) {
    setPendingPick(next);
    // The defaults are what an empty selection means, so they go up as "no
    // fields chosen" rather than as a list that happens to equal them — it
    // keeps the URL short and the shared link stable.
    onChange(sameAsDefault(next) ? null : next.join(','));
  }

  const toggle = (id: string) =>
    commit(selected.includes(id) ? selected.filter((field) => field !== id) : [...selected, id]);

  const toggleGroup = (fields: ReportField[]) => {
    const ids = fields.map((field) => field.id);
    const allOn = ids.every((id) => selected.includes(id));
    commit(
      allOn
        ? selected.filter((id) => !ids.includes(id))
        : Array.from(new Set([...selected, ...ids])),
    );
  };

  return (
    <div className={cn('rounded-none border bg-card', disabled && 'opacity-70')}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <div className="min-w-0">
          <h2 className="leading-tight font-medium">Columns</h2>
          <p className="text-sm text-muted-foreground">
            Tick what you want in the table. It redraws as you go.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="secondary" className="tabular-nums">
            {selected.length} selected
          </Badge>
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled || sameAsDefault(selected)}
            onClick={() => commit([...DEFAULT_FIELDS])}
          >
            <RotateCcw className="size-4" aria-hidden /> Reset
          </Button>
        </div>
      </div>

      <div className="divide-y">
        {FEE_REPORT_FIELD_CATEGORIES.map((group) => (
          <FieldGroup
            key={group.key}
            title={group.key}
            fields={group.fields}
            selected={selected}
            disabled={disabled}
            onToggle={toggle}
            onToggleAll={() => toggleGroup(group.fields)}
          />
        ))}
      </div>
    </div>
  );
}

const sameAsDefault = (selected: string[]) =>
  selected.length === DEFAULT_FIELDS.length && DEFAULT_FIELDS.every((id) => selected.includes(id));

/** One category, open by default on the two that identify a payment. */
function FieldGroup({
  title,
  fields,
  selected,
  disabled,
  onToggle,
  onToggleAll,
}: {
  title: string;
  fields: ReportField[];
  selected: string[];
  disabled: boolean;
  onToggle: (id: string) => void;
  onToggleAll: () => void;
}) {
  const [open, setOpen] = useState(title === 'Receipt' || title === 'Money');
  const chosen = fields.filter((field) => selected.includes(field.id)).length;

  return (
    <div>
      <div className="flex items-center gap-2 px-4 py-2.5">
        <button
          type="button"
          onClick={() => setOpen((current) => !current)}
          aria-expanded={open}
          className="flex flex-1 items-center gap-2 text-left text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <ChevronDown
            className={cn(
              'size-4 text-muted-foreground transition-transform',
              !open && '-rotate-90',
            )}
            aria-hidden
          />
          {title}
          <span className="text-xs text-muted-foreground tabular-nums">
            {chosen}/{fields.length}
          </span>
        </button>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 text-xs"
          disabled={disabled}
          onClick={onToggleAll}
        >
          {chosen === fields.length ? 'None' : 'All'}
        </Button>
      </div>

      {open && (
        <div className="grid gap-2 px-4 pb-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-fill-4">
          {fields.map((field) => {
            const checked = selected.includes(field.id);
            return (
              <button
                key={field.id}
                type="button"
                onClick={() => onToggle(field.id)}
                aria-pressed={checked}
                disabled={disabled}
                className={cn(
                  'flex items-center gap-2.5 rounded-md border px-3 py-2 text-left text-sm transition-colors',
                  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  checked
                    ? 'border-primary/45 bg-primary-subtle text-primary-subtle-foreground'
                    : 'bg-background hover:bg-accent/40',
                )}
              >
                <Tick checked={checked} />
                <span className="truncate">{field.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Tick({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors',
        checked ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-background',
      )}
    >
      {checked && (
        <svg viewBox="0 0 12 10" fill="none" className="size-3">
          <path
            d="M1.5 5L4.5 8L10.5 1.5"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
    </span>
  );
}
