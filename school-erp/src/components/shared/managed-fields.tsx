'use client';

import { Fragment } from 'react';
import { useWatch, type Control, type FieldValues, type Path } from 'react-hook-form';

import {
  SelectField,
  SwitchField,
  TextAreaField,
  TextField,
  type Option,
} from '@/components/shared/form-fields';
import { MultiSelectField } from '@/components/shared/multi-select-field';
import { cn } from '@/lib/utils';

/**
 * One form's fields, described rather than written out.
 *
 * ── Why this is its own module ────────────────────────────────────────────
 * It was the body of `RecordManager`'s dialog, and it was private to it. That
 * was fine while every screen that wanted these fields was a record manager,
 * and it stopped being fine the moment a second screen needed to ask the SAME
 * questions in a different frame: the exam build step lets a school add a
 * subject it has just realised it needs, and a subject added there has to be
 * the same subject, with the same six answers, as one added in Settings.
 *
 * Two copies of that field list is the failure this avoids. They do not drift
 * loudly — they drift by one field, months apart, and the symptom is a subject
 * created from the exam screen that is missing the answer the other screen
 * always asked for. So the descriptors live in one place per form (see
 * `subject-fields.ts`) and the renderer lives here, and the two screens differ
 * only in the frame around them.
 */

export interface ManagedField<TValues extends FieldValues> {
  name: Path<TValues>;
  label: string;
  type?:
    | 'text'
    | 'number'
    | 'date'
    | 'email'
    | 'tel'
    | 'select'
    | 'multiselect'
    | 'switch'
    | 'textarea';
  options?: Option[];
  /** `multiselect` only: the option that already means all the others. */
  exclusive?: string;
  placeholder?: string;
  description?: string;
  required?: boolean;
  allowClear?: boolean;
  clearLabel?: string;
  /** Span the whole dialog row. */
  wide?: boolean;
  min?: number;
  step?: number | string;
  /**
   * A heading printed above this field, starting a run of related ones.
   *
   * Exists because a fifteen-field dialog is not a form, it is a list — the
   * communication template's five registration fields sat directly under its
   * message body with nothing to say they were a different subject, so the
   * person filling one in had no way to tell which half of the dialog they
   * were in. The heading is emitted once per run: give the same string to
   * every field that belongs together and leave it off the rest.
   */
  section?: string;
  /**
   * Leave the field out while the form's current answers say it does not
   * apply — an attendance status's day value, say, once it counts as Absent.
   * A hidden field keeps its value; the server decides what that means.
   */
  hidden?: (values: TValues) => boolean;
}

/**
 * The fields, in order, as grid children.
 *
 * Renders the CHILDREN of a `grid gap-4 sm:grid-cols-2` and not the grid
 * itself, because a caller may want other things in the same grid — the exam
 * build step puts its own note between two runs — and a component that owned
 * the container would force them into a second one that does not line up.
 */
export function ManagedFields<TValues extends FieldValues>({
  control,
  fields,
}: {
  control: Control<TValues>;
  fields: ManagedField<TValues>[];
}) {
  // Read only by fields with a `hidden` rule; watching costs a re-render of
  // this list per keystroke, which a dialog's handful of fields can afford.
  const values = useWatch({ control }) as TValues;

  return (
    <>
      {fields.map((field, index) => {
        /* The heading, printed once at the top of each run of fields sharing a
           `section`. Compared against the PREVIOUS field rather than tracked in
           a variable, so the list stays a pure map over `fields` and cannot get
           out of step with it. */
        const previous = index > 0 ? fields[index - 1].section : undefined;
        const heading =
          field.section && field.section !== previous ? (
            <div className="sm:col-span-2">
              <p className="text-xs font-extrabold tracking-wide uppercase text-muted-foreground">
                {field.section}
              </p>
              <span className="mt-2 block h-px bg-border" aria-hidden />
            </div>
          ) : null;

        if (field.hidden?.(values)) return <Fragment key={field.name}>{heading}</Fragment>;

        const shared = {
          control,
          name: field.name,
          label: field.label,
          placeholder: field.placeholder,
          description: field.description,
          required: field.required,
        };
        const className = cn(field.wide !== false && 'sm:col-span-2');
        const narrow = field.wide === false ? undefined : className;

        const body = (() => {
          switch (field.type) {
            case 'select':
              return (
                <SelectField
                  {...shared}
                  options={field.options ?? []}
                  allowClear={field.allowClear}
                  clearLabel={field.clearLabel}
                  className={narrow}
                />
              );
            case 'multiselect':
              return (
                <MultiSelectField
                  {...shared}
                  options={field.options ?? []}
                  exclusive={field.exclusive}
                  className={narrow}
                />
              );
            case 'switch':
              return <SwitchField {...shared} className={narrow} />;
            case 'textarea':
              return <TextAreaField {...shared} rows={3} className={narrow} />;
            case 'number':
              return (
                <TextField
                  {...shared}
                  type="number"
                  inputMode="decimal"
                  min={field.min}
                  step={field.step}
                  className={narrow}
                />
              );
            case 'date':
            case 'email':
            case 'tel':
              return <TextField {...shared} type={field.type} className={narrow} />;
            default:
              return <TextField {...shared} className={narrow} />;
          }
        })();

        return (
          <Fragment key={field.name}>
            {heading}
            {body}
          </Fragment>
        );
      })}
    </>
  );
}
