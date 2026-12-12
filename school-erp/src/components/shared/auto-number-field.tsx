'use client';

import { Hash, PenLine } from '@/components/icon-set';
import type { Control, FieldPath, FieldValues } from 'react-hook-form';

import { TextField } from '@/components/shared/form-fields';
import { cn } from '@/lib/utils';

/**
 * How the number in the box was decided.
 *
 * `auto` means the school's register will issue it when the record is saved,
 * and the value on screen is what the register says it will be. `manual` means
 * somebody typed it, and the register is left exactly where it was.
 */
export type NumberingMode = 'auto' | 'manual';

/**
 * A number the school's register can issue, or a clerk can type.
 *
 * ── Why this is one control and not three ──────────────────────────────────
 * Three screens ask for one: an admission number when an enquiry is confirmed,
 * an admission number when a child is added straight from the student list, and
 * an employee id when a staff record is created. All three want the same thing
 * — offer what the register would give, let the exception be typed — and two of
 * them shipped as a bare text box, which is why a school with a register
 * configured still had clerks reading the last admission number off a list and
 * adding one.
 *
 * ── What "Automatic" actually promises ──────────────────────────────────────
 * The number shown is a PREVIEW. It is not taken until the record is saved, and
 * it is taken by the database inside the same write — so a save that fails
 * takes its number back with it, and two clerks saving at the same moment get
 * two numbers rather than one number and an error. That is why `readOnly` and
 * not `disabled`: the value is still on screen to be read back to a parent.
 *
 * Pressing "Enter manually" overrides the register for THIS record only. The
 * counter is untouched and the next record is offered the same number as
 * before, which is what a sibling block or a number left free by a withdrawal
 * needs.
 */
export function AutoNumberField<TValues extends FieldValues>({
  control,
  name,
  label,
  register,
  series,
  mode,
  onModeChange,
  required,
  disabled,
  autoNote,
  manualNote,
}: {
  control: Control<TValues>;
  name: FieldPath<TValues>;
  label: string;
  /**
   * What this register is called in a sentence — "admission register",
   * "employee register". It appears in the copy under the box.
   */
  register: string;
  /**
   * `undefined` while the register is being asked, `null` once it is known the
   * school has none, otherwise the number it would issue next.
   *
   * The three states are not decoration: a school that numbers by hand must not
   * be shown an Automatic button with nothing to put in the field, and a school
   * that has a register must not be made to retype what it already knows.
   */
  series: string | null | undefined;
  mode: NumberingMode;
  onModeChange: (mode: NumberingMode) => void;
  required?: boolean;
  disabled?: boolean;
  /** Replaces the default sentence shown under the box while Automatic. */
  autoNote?: string;
  /** Replaces the default sentence shown under the box while manual. */
  manualNote?: string;
}) {
  const asking = series === undefined;

  return (
    <div className="space-y-2">
      {/*
        The label belongs above the pair, not between them.

        `TextField` draws its own label immediately over the box, which put the
        Automatic / Enter manually switch ABOVE the words it applies to — the
        reader met two buttons with nothing yet saying what they were choosing
        for. So the label is drawn here, once, and the field's own is kept for
        screen readers only: the input still has to be announced by name, and a
        `<label>` two elements up is not programmatically attached to it.
      */}
      {series !== null && (
        <p className="text-sm leading-none font-medium">
          {label}
          {required && (
            <span className="text-destructive" aria-hidden>
              *
            </span>
          )}
        </p>
      )}

      {series !== null && (
        <div className="flex rounded-md border p-0.5" role="group" aria-label={`How ${label.toLowerCase()} is set`}>
          <ModeButton
            active={mode === 'auto'}
            icon={Hash}
            label="Automatic"
            disabled={disabled || asking}
            onClick={() => onModeChange('auto')}
          />
          <ModeButton
            active={mode === 'manual'}
            icon={PenLine}
            label="Enter manually"
            disabled={disabled}
            onClick={() => onModeChange('manual')}
          />
        </div>
      )}

      <TextField
        control={control}
        name={name}
        label={label}
        // Drawn above the switch instead — unless there is no switch, in which
        // case this is an ordinary field and its own label is the only one.
        srOnlyLabel={series !== null}
        required={required}
        disabled={disabled}
        readOnly={mode === 'auto'}
        description={
          mode === 'auto'
            ? asking
              ? `Reading the next number from this school’s ${register}…`
              : (autoNote ??
                `The next number in this school’s ${register}. It is taken when this is ` +
                  'saved, so if somebody else uses it first you are given the one after it ' +
                  'rather than a duplicate.')
            : series
              ? (manualNote ??
                `Overridden for this record only — the ${register}’s own counter is not moved on.`)
              : `This school has no ${register} set up, so the number is typed in.`
        }
      />
    </div>
  );
}

/** One half of the Automatic / Enter manually pair. */
function ModeButton({
  active,
  icon: Icon,
  label,
  disabled,
  onClick,
}: {
  active: boolean;
  icon: typeof Hash;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex flex-1 items-center justify-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors',
        active ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted',
        disabled && 'opacity-60',
      )}
    >
      <Icon className="size-3.5" aria-hidden />
      {label}
    </button>
  );
}
