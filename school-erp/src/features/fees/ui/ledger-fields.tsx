'use client';

import type { ReactNode } from 'react';
import type { Control, FieldPath, FieldValues } from 'react-hook-form';

import { Checkbox } from '@/components/ui/checkbox';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

import { FeeHelp } from './fee-help';

/**
 * The fee module's fields — the same react-hook-form wiring as the ERP's shared
 * ones, laid out as ledger lines instead of stacked labels.
 *
 * ── Why not reuse `@/components/shared/form-fields` ─────────────────────────
 * Because the layout IS the difference. Those render label over control over
 * description, in a single column, which is the right shape for a record form
 * where every field is a fact about one person and the reader fills them top to
 * bottom. A fee setting is not a fact, it is a rule — and a rule needs a
 * sentence saying what it binds to on the server, which in a single column
 * costs three lines between one control and the next.
 *
 * Ruled across instead: what is being set on the left with its explanation
 * under it, the control on the right, hairline between rows. Eight rules fit on
 * a screen, and the explanation is free because the left column already had the
 * space.
 *
 * The validation wiring is deliberately identical — `FormField`, `FormControl`,
 * `FormMessage` — so an error surfaces here exactly as it does everywhere else
 * and `handleActionResult`'s server-side field errors need no special case.
 */

/**
 * The row grid, shared by every field so the rules line up down the sheet.
 *
 * Both gap axes are stated because `FormItem` ships `gap-2` and a lone
 * `gap-x-6` after it is a merge question rather than a fact. Stated, it is a
 * fact.
 */
const ROW =
  'items-start gap-x-0 gap-y-2 px-5 py-3.5 md:grid-cols-[minmax(0,17rem)_minmax(0,1fr)] md:gap-x-6';

/** Right-column widths. A padding width and a signatory name are not the same question. */
const WIDTHS = {
  full: 'w-full',
  md: 'w-full max-w-sm',
  sm: 'w-full max-w-[11rem]',
  xs: 'w-full max-w-[7rem]',
} as const;

type Width = keyof typeof WIDTHS;

interface LedgerFieldProps<TValues extends FieldValues> {
  control: Control<TValues>;
  name: FieldPath<TValues>;
  label: string;
  /** The sentence under the label — say what this binds to, not what it is called. */
  hint?: ReactNode;
  disabled?: boolean;
  required?: boolean;
  width?: Width;
}

function RowLabel({
  label,
  required,
  hint,
}: {
  label: string;
  required?: boolean;
  hint?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-1">
      <FormLabel className="text-sm leading-snug font-medium">
        {label}
        {required && (
          <span className="text-destructive" aria-hidden>
            *
          </span>
        )}
      </FormLabel>
      {hint && <FeeHelp iconOnly title={label}>{hint}</FeeHelp>}
    </div>
  );
}

export function LedgerText<TValues extends FieldValues>({
  control,
  name,
  label,
  hint,
  disabled,
  required,
  width = 'md',
  type = 'text',
  placeholder,
  /** Printed inside the control's left edge — ₹, %, #. */
  prefix,
  suffix,
  inputMode,
  min,
  max,
  step,
}: LedgerFieldProps<TValues> & {
  type?: 'text' | 'email' | 'tel' | 'number' | 'date' | 'time';
  placeholder?: string;
  prefix?: string;
  suffix?: string;
  inputMode?: 'text' | 'numeric' | 'decimal' | 'tel' | 'email';
  min?: number | string;
  max?: number | string;
  step?: number | string;
}) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className={ROW}>
          <div className="min-w-0">
            <RowLabel label={label} required={required} hint={hint} />
          </div>
          <div className={cn('min-w-0 space-y-1.5', WIDTHS[width])}>
            <div className="relative">
              {prefix && (
                <span
                  className="pointer-events-none absolute inset-y-0 left-0 flex w-8 items-center justify-center text-sm text-muted-foreground"
                  aria-hidden
                >
                  {prefix}
                </span>
              )}
              <FormControl>
                <Input
                  {...field}
                  type={type}
                  inputMode={inputMode ?? (type === 'number' ? 'numeric' : undefined)}
                  placeholder={placeholder}
                  disabled={disabled}
                  min={min}
                  max={max}
                  step={step}
                  value={field.value ?? ''}
                  onChange={(event) => {
                    const raw = event.target.value;
                    field.onChange(type === 'number' ? (raw === '' ? null : Number(raw)) : raw);
                  }}
                  className={cn('tabular-nums', prefix && 'pl-8', suffix && 'pr-14')}
                />
              </FormControl>
              {suffix && (
                <span
                  className="pointer-events-none absolute inset-y-0 right-0 flex w-14 items-center justify-center text-xs text-muted-foreground"
                  aria-hidden
                >
                  {suffix}
                </span>
              )}
            </div>
            <FormMessage />
          </div>
        </FormItem>
      )}
    />
  );
}

export function LedgerTextArea<TValues extends FieldValues>({
  control,
  name,
  label,
  hint,
  disabled,
  required,
  width = 'full',
  placeholder,
  rows = 3,
}: LedgerFieldProps<TValues> & { placeholder?: string; rows?: number }) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className={ROW}>
          <div className="min-w-0">
            <RowLabel label={label} required={required} hint={hint} />
          </div>
          <div className={cn('min-w-0 space-y-1.5', WIDTHS[width])}>
            <FormControl>
              <Textarea
                {...field}
                rows={rows}
                placeholder={placeholder}
                disabled={disabled}
                value={field.value ?? ''}
              />
            </FormControl>
            <FormMessage />
          </div>
        </FormItem>
      )}
    />
  );
}

export function LedgerSelect<TValues extends FieldValues>({
  control,
  name,
  label,
  hint,
  disabled,
  required,
  width = 'md',
  options,
  placeholder = 'Select…',
  allowClear = false,
  clearLabel = 'All',
  showValue = false,
}: LedgerFieldProps<TValues> & {
  options: { label: string; value: string; disabled?: boolean }[];
  placeholder?: string;
  /**
   * Adds a sentinel entry that maps back to null, for a select whose empty
   * answer is a real one — "everyone", "not mapped yet".
   *
   * A sentinel rather than an option with an empty value because Radix reserves
   * `''` for "nothing selected" and refuses to render an item carrying it. Same
   * mechanism, same marker, as the shared `SelectField`.
   */
  allowClear?: boolean;
  clearLabel?: string;
  /**
   * Draw the trigger's text from the options rather than from Radix.
   *
   * A bare `<SelectValue />` with a controlled value renders an EMPTY trigger
   * in this app until the menu has been opened once: Radix portals the selected
   * item's text into the value node, and with `@radix-ui/react-select` 2.3.7 on
   * React 19 nothing registers until the content mounts. A column of blank
   * dropdowns reads as a half-configured screen.
   *
   * Opt-in rather than always-on, so no existing call site changes shape. Turn
   * it on where a blank trigger would hide a decision — "exempt" versus "the
   * school's rate" is not something a reader can infer from an empty box.
   */
  showValue?: boolean;
}) {
  const CLEAR = '__clear__';
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className={ROW}>
          <div className="min-w-0">
            <RowLabel label={label} required={required} hint={hint} />
          </div>
          <div className={cn('min-w-0 space-y-1.5', WIDTHS[width])}>
            <Select
              // Compared against null/undefined/'' rather than falsiness, for
              // the same reason the shared field does: an option whose value is
              // 0 is a real selection, not an empty trigger.
              value={
                field.value === null || field.value === undefined || field.value === ''
                  ? allowClear
                    ? CLEAR
                    : ''
                  : String(field.value)
              }
              onValueChange={(value) => field.onChange(value === CLEAR ? null : value)}
              disabled={disabled || options.length === 0}
            >
              <FormControl>
                <SelectTrigger className="w-full">
                  {showValue ? (
                    <SelectValue placeholder={placeholder}>
                      {options.find((option) => option.value === String(field.value))?.label ??
                        (field.value === null || field.value === undefined || field.value === ''
                          ? allowClear
                            ? clearLabel
                            : placeholder
                          : placeholder)}
                    </SelectValue>
                  ) : (
                    <SelectValue placeholder={placeholder} />
                  )}
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                {allowClear && <SelectItem value={CLEAR}>{clearLabel}</SelectItem>}
                {options.map((option) => (
                  <SelectItem key={option.value} value={option.value} disabled={option.disabled}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FormMessage />
          </div>
        </FormItem>
      )}
    />
  );
}

/**
 * A rule, switched.
 *
 * The switch sits hard right with the state spelled out beside it. A switch
 * alone is read by its position, and on a screen where "on" means no receipt
 * can be written until somebody turns it off, position is not enough — the word
 * is what a bursar checks before leaving the page.
 */
export function LedgerToggle<TValues extends FieldValues>({
  control,
  name,
  label,
  hint,
  disabled,
  /** Overrides "On"/"Off" where the rule reads better as a verb — "Locked"/"Open". */
  states,
}: Omit<LedgerFieldProps<TValues>, 'width' | 'required'> & {
  states?: { on: string; off: string };
}) {
  const words = states ?? { on: 'On', off: 'Off' };

  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => {
        const on = Boolean(field.value);
        return (
          <FormItem className={ROW}>
            <div className="min-w-0">
              <RowLabel label={label} hint={hint} />
            </div>
            <div className="flex min-w-0 items-center gap-3 md:justify-end">
              <span
                className={cn(
                  'text-[0.7rem] font-semibold tracking-[0.09em] uppercase',
                  disabled
                    ? 'text-muted-foreground/60'
                    : on
                      ? 'text-primary-strong'
                      : 'text-muted-foreground',
                )}
              >
                {on ? words.on : words.off}
              </span>
              <FormControl>
                <Switch checked={on} onCheckedChange={field.onChange} disabled={disabled} />
              </FormControl>
            </div>
          </FormItem>
        );
      }}
    />
  );
}

export function LedgerCheck<TValues extends FieldValues>({
  control,
  name,
  label,
  hint,
  disabled,
}: Omit<LedgerFieldProps<TValues>, 'width' | 'required'>) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className={ROW}>
          <div className="min-w-0">
            <RowLabel label={label} hint={hint} />
          </div>
          <div className="flex min-w-0 items-center md:justify-end">
            <FormControl>
              <Checkbox
                checked={Boolean(field.value)}
                onCheckedChange={field.onChange}
                disabled={disabled}
              />
            </FormControl>
          </div>
        </FormItem>
      )}
    />
  );
}

/**
 * One cell of a ruled table — a bare control, its label carried by the column
 * heading above it.
 *
 * Exists so the instalment grid does not have to reach back into the ERP's
 * shared fields for the one shape the ledger rows cannot make. A column heading
 * is not programmatically attached to the cells under it, so the label is still
 * rendered and still read out; it is only taken off the screen.
 */
export function LedgerCell<TValues extends FieldValues>({
  control,
  name,
  label,
  disabled,
  type = 'text',
  placeholder,
}: Omit<LedgerFieldProps<TValues>, 'hint' | 'width' | 'required'> & {
  type?: 'text' | 'number' | 'date';
  placeholder?: string;
}) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className="gap-1">
          <FormLabel className="sr-only">{label}</FormLabel>
          <FormControl>
            <Input
              {...field}
              type={type}
              placeholder={placeholder}
              disabled={disabled}
              value={field.value ?? ''}
              onChange={(event) => {
                const raw = event.target.value;
                field.onChange(type === 'number' ? (raw === '' ? null : Number(raw)) : raw);
              }}
              className="h-8 tabular-nums"
            />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

/**
 * A ledger line around something this file does not own — a colour picker, a
 * class map, a hand-built group of checkboxes.
 *
 * Not a `FormField`: the control inside brings its own. This is the row, so a
 * screen that mixes shipped fields with one bespoke control still reads as one
 * ruled sheet rather than a sheet with a card dropped into it.
 */
export function LedgerSlot({
  label,
  hint,
  align = 'start',
  error,
  children,
}: {
  label?: string;
  hint?: ReactNode;
  align?: 'start' | 'end';
  /** A message from `form.formState.errors`, for a control with no `FormMessage` of its own. */
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-y-2 px-5 py-3.5 md:grid-cols-[minmax(0,17rem)_minmax(0,1fr)] md:gap-x-6">
      <div className="min-w-0">
        <div className="flex items-center gap-1">
          {label && <p className="text-sm leading-snug font-medium">{label}</p>}
          {hint && <FeeHelp iconOnly title={label ?? 'Field'}>{hint}</FeeHelp>}
        </div>
      </div>
      <div className={cn('min-w-0 space-y-1.5', align === 'end' && 'md:flex md:justify-end')}>
        {children}
        {error && <p className="text-sm text-destructive">{error}</p>}
      </div>
    </div>
  );
}
