'use client';

import type { ReactNode } from 'react';
import type { Control, FieldPath, FieldValues } from 'react-hook-form';

import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';

/**
 * `TextField`, and the two pieces every field wrapper shares, in a module of
 * their own.
 *
 * ── Why this is not just part of `form-fields.tsx` ─────────────────────────
 * It was. But that module also holds the date, select, switch and checkbox
 * wrappers, and importing ANY name from it shipped all of them: the sign-in
 * form wanted one text box and its first load carried the calendar, date-fns,
 * Radix Select and their positioning library with it — downloaded by every
 * person before they can sign in, usually on a phone (measured with
 * `next analyze`, 2026-12-03). `form-fields.tsx` re-exports everything here, so
 * the 100-odd screens importing from it are unchanged; a page that must stay
 * light imports from this file instead.
 */

export interface BaseFieldProps<TValues extends FieldValues> {
  help?: ReactNode;
  control: Control<TValues>;
  name: FieldPath<TValues>;
  label?: string;
  description?: string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  className?: string;
  /**
   * Keep the label for screen readers but take it off the screen. For a field
   * inside a table, where the column heading is the visible label — dropping
   * the label entirely would leave the input announced as nothing at all, and
   * a column heading is not programmatically attached to the cells under it.
   */
  srOnlyLabel?: boolean;
}

export function Labelled({
  label,
  required,
  srOnly,
}: {
  label?: string;
  required?: boolean;
  srOnly?: boolean;
}) {
  if (!label) return null;
  return (
    <FormLabel className={srOnly ? 'sr-only' : undefined}>
      {label}
      {required && (
        <span className="text-destructive" aria-hidden>
          *
        </span>
      )}
    </FormLabel>
  );
}

export function TextField<TValues extends FieldValues>({
  control,
  name,
  label,
  description,
  help,
  placeholder,
  disabled,
  required,
  className,
  srOnlyLabel,
  type = 'text',
  inputMode,
  autoComplete,
  min,
  max,
  step,
  readOnly,
}: BaseFieldProps<TValues> & {
  type?: 'text' | 'email' | 'tel' | 'password' | 'number' | 'date' | 'time' | 'datetime-local';
  inputMode?: 'text' | 'numeric' | 'tel' | 'email' | 'decimal';
  autoComplete?: string;
  min?: number | string;
  max?: number | string;
  step?: number | string;
  /**
   * Shown, not editable — as against `disabled`, which is greyed out.
   *
   * The difference matters wherever the field holds a value the reader is meant
   * to USE: an admission number generated from the school's register is there
   * to be read back to a parent and copied onto a form, and a greyed-out box is
   * the one thing a clerk cannot do either with. The value is still submitted,
   * which `disabled` on a plain input would not be.
   */
  readOnly?: boolean;
}) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className={className}>
          <div className={help ? 'flex items-center gap-1' : undefined}>
            <Labelled label={label} required={required} srOnly={srOnlyLabel} />
            {help}
          </div>
          <FormControl>
            <Input
              {...field}
              type={type}
              inputMode={inputMode}
              autoComplete={autoComplete}
              min={min}
              max={max}
              step={step}
              placeholder={placeholder}
              disabled={disabled}
              readOnly={readOnly}
              value={field.value ?? ''}
              onChange={(event) => {
                const raw = event.target.value;
                field.onChange(type === 'number' ? (raw === '' ? null : Number(raw)) : raw);
              }}
            />
          </FormControl>
          {description && <FormDescription>{description}</FormDescription>}
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
