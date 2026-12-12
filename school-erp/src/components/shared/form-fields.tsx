'use client';

import type { ReactNode } from 'react';
import type { FieldValues } from 'react-hook-form';

import { Labelled, type BaseFieldProps } from '@/components/shared/text-field';
import { Checkbox } from '@/components/ui/checkbox';
import { DatePicker } from '@/components/ui/date-picker';
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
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

/**
 * Thin, typed wrappers over shadcn's `FormField`. They exist so a screen with
 * 60 inputs (the admission form) reads as data rather than as 400 lines of
 * repeated render props — and so label/description/error wiring is identical
 * everywhere.
 */

// The shared props, the label and TextField live in their own module so a page
// that needs only a text box does not ship every field type — see the note in
// `text-field.tsx`. Re-exported so imports from this module are unchanged.
export { TextField } from '@/components/shared/text-field';

/**
 * The date field every screen should use.
 *
 * Typed entry and a calendar in one control, with `yyyy-MM-dd` on both sides —
 * see `DatePicker` for why the native input was not good enough. Swapping a
 * `TextField type="date"` for this is a one-word change at the call site.
 */
export function DateField<TValues extends FieldValues>({
  control,
  name,
  label,
  description,
  placeholder,
  disabled,
  required,
  className,
  srOnlyLabel,
  min,
  max,
  clearable,
}: BaseFieldProps<TValues> & {
  /** Bounds as `yyyy-MM-dd`; days outside them cannot be picked. */
  min?: string | null;
  max?: string | null;
  clearable?: boolean;
}) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <FormItem className={className}>
          <Labelled label={label} required={required} srOnly={srOnlyLabel} />
          <FormControl>
            <DatePicker
              name={field.name}
              value={field.value ?? null}
              onChange={field.onChange}
              onBlur={field.onBlur}
              placeholder={placeholder}
              disabled={disabled}
              min={min}
              max={max}
              clearable={clearable}
              aria-invalid={Boolean(fieldState.error)}
            />
          </FormControl>
          {description && <FormDescription>{description}</FormDescription>}
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

export function TextAreaField<TValues extends FieldValues>({
  control,
  name,
  label,
  description,
  placeholder,
  disabled,
  required,
  className,
  rows = 3,
}: BaseFieldProps<TValues> & { rows?: number }) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className={className}>
          <Labelled label={label} required={required} />
          <FormControl>
            <Textarea
              {...field}
              rows={rows}
              placeholder={placeholder}
              disabled={disabled}
              value={field.value ?? ''}
            />
          </FormControl>
          {description && <FormDescription>{description}</FormDescription>}
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

export interface Option {
  label: string;
  value: string;
  disabled?: boolean;
}

export function SelectField<TValues extends FieldValues>({
  control,
  name,
  label,
  description,
  help,
  placeholder = 'Select…',
  disabled,
  required,
  className,
  options,
  allowClear = false,
  clearLabel = 'All',
  onValueChange,
}: BaseFieldProps<TValues> & {
  options: Option[];
  /** Adds a sentinel entry that maps back to `null`, for optional selects. */
  allowClear?: boolean;
  clearLabel?: string;
  /**
   * Runs after the field is updated, for the case where one select invalidates
   * another — changing a class clears the section, changing a stakeholder drops
   * the forms it can no longer appear on. Fires with the sentinel resolved, so
   * a cleared select reports `null` rather than the internal marker.
   */
  onValueChange?: (value: string | null) => void;
}) {
  const CLEAR = '__clear__';
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => {
        /**
         * The label, resolved here rather than left to Radix.
         *
         * `<SelectValue />` normally portals the chosen item's text into the
         * trigger — but with @radix-ui/react-select 2.3.7 on React 19 nothing
         * registers until the menu content first mounts, so every select in the
         * app renders an EMPTY trigger on first paint even with a valid value.
         * A screen full of blank dropdowns reads as half-configured, and it is
         * never caused by whatever the reader just changed, so it costs a
         * debugging pass every time somebody meets it.
         *
         * Passing children fixes it because this component, unlike the
         * primitive, holds the option list and can look the label up itself.
         */
        const selected =
          field.value === null || field.value === undefined || field.value === ''
            ? allowClear
              ? clearLabel
              : undefined
            : options.find((option) => String(option.value) === String(field.value))?.label;

        return (
        <FormItem className={className}>
          <div className={help ? 'flex items-center gap-1' : undefined}>
            <Labelled label={label} required={required} />
            {help}
          </div>
          <Select
            // Compared against null/undefined/'' rather than falsiness: a
            // numeric option whose value is 0 (Sunday, "no discount") is a real
            // selection and must not render as an empty trigger.
            value={
              field.value === null || field.value === undefined || field.value === ''
                ? allowClear
                  ? CLEAR
                  : ''
                : String(field.value)
            }
            onValueChange={(value) => {
              const next = value === CLEAR ? null : value;
              field.onChange(next);
              onValueChange?.(next);
            }}
            disabled={disabled || options.length === 0}
          >
            <FormControl>
              <SelectTrigger className="w-full">
                <SelectValue placeholder={placeholder}>{selected}</SelectValue>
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
          {description && <FormDescription>{description}</FormDescription>}
          <FormMessage />
        </FormItem>
        );
      }}
    />
  );
}

export function SwitchField<TValues extends FieldValues>({
  control,
  name,
  label,
  description,
  disabled,
  className,
  help,
}: BaseFieldProps<TValues>) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem
          className={cn(
            'flex flex-row items-center justify-between gap-4 rounded-lg border p-3',
            className,
          )}
        >
          <div className="space-y-0.5">
            <div className={help ? 'flex items-center gap-1' : undefined}>
              <FormLabel className="cursor-pointer">{label}</FormLabel>
              {help}
            </div>
            {description && <FormDescription>{description}</FormDescription>}
          </div>
          <FormControl>
            <Switch
              checked={Boolean(field.value)}
              onCheckedChange={field.onChange}
              disabled={disabled}
            />
          </FormControl>
        </FormItem>
      )}
    />
  );
}

export function CheckboxField<TValues extends FieldValues>({
  control,
  name,
  label,
  description,
  disabled,
  className,
}: BaseFieldProps<TValues>) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className={cn('flex flex-row items-start gap-3', className)}>
          <FormControl>
            <Checkbox
              checked={Boolean(field.value)}
              onCheckedChange={field.onChange}
              disabled={disabled}
              className="mt-0.5"
            />
          </FormControl>
          <div className="space-y-0.5 leading-none">
            <FormLabel className="cursor-pointer">{label}</FormLabel>
            {description && <FormDescription>{description}</FormDescription>}
          </div>
        </FormItem>
      )}
    />
  );
}

/**
 * The column class for a field grid of the given width.
 *
 * Exported because a group of fields is not always one grid: a section that
 * splits into sub-blocks (father, then mother) draws one grid per block and
 * every one of them has to break at the same widths as the rest of the form.
 * Two copies of these breakpoints is two chances for one section to wrap
 * differently from the section above it.
 */
export function fieldGridClass(columns: 1 | 2 | 3 | 4 = 3) {
  return {
    1: 'grid-cols-1',
    2: 'grid-cols-1 sm:grid-cols-2',
    3: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3',
    4: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4',
  }[columns];
}

/** Layout helper: a titled block of fields in a responsive grid. */
export function FieldGroup({
  title,
  description,
  children,
  columns = 3,
  className,
}: {
  title?: string;
  description?: string;
  children: ReactNode;
  columns?: 1 | 2 | 3 | 4;
  className?: string;
}) {
  return (
    <section className={cn('space-y-4', className)}>
      {(title || description) && (
        <div className="space-y-0.5">
          {title && <h3 className="text-sm font-semibold tracking-tight">{title}</h3>}
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
      )}
      <div className={cn('grid gap-4', fieldGridClass(columns))}>{children}</div>
    </section>
  );
}
