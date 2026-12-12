'use client';

import { differenceInMonths, format, isValid, parse, subMonths } from 'date-fns';
import { CalendarDays, Eraser, Hash, Loader2, ShieldOff, TriangleAlert } from '@/components/icon-set';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { DatePicker } from '@/components/ui/date-picker';
import { Input } from '@/components/ui/input';
import { notifyActionFailure } from '@/components/feedback/notice';
import { saveAgeCriteria } from '@/features/admission/settings-actions';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

/**
 * The age each class admits.
 *
 * ── The labels are the feature ─────────────────────────────────────────────
 * The reference product's columns are "Born after" and "Born before". Read
 * literally those are strict, so a child born exactly on the date is out; read
 * as a school means them, they are the advertised window and that child is in.
 * The columns here say "Born on or after" and "Born on or before" and the
 * database is inclusive to match (0081). The boundary day is the one that turns
 * into an argument at a counter, so it is the one the wording has to settle.
 *
 * ── Why both pairs are kept ────────────────────────────────────────────────
 * A school publishes either dates or an age; the same constraint, different
 * reference point, and a prospectus will use one of them. Switching mode
 * changes which pair is edited and enforced, never which pair is stored — so a
 * school can look at the other and switch back with its figures intact.
 *
 * ── Why the "what this means" column exists ────────────────────────────────
 * The two pairs are the same fact said two ways, and a school typing one of
 * them is usually checking it against the other in its head: "born on or after
 * 1 April 2020 — that is the five-year-olds, isn't it?" Getting that wrong is
 * a whole intake admitted a year out, discovered in June. So the screen does
 * the arithmetic in the other direction and shows it, using the same
 * years-plus-months the trigger in 0081 uses, rather than leaving it to be done
 * on the back of an envelope.
 */

export interface ClassRow {
  id: string;
  name: string;
  sessionName: string | null;
}

export interface CriteriaRow {
  class_id: string;
  dob_from: string;
  dob_to: string;
  min_age: string;
  max_age: string;
}

const EMPTY: Omit<CriteriaRow, 'class_id'> = {
  dob_from: '',
  dob_to: '',
  min_age: '',
  max_age: '',
};

export function AgeCriteriaEditor({
  classes,
  initial,
  mode: initialMode,
  reference: initialReference,
  referenceDate: initialReferenceDate,
  today,
  enforced,
  canEdit,
}: {
  classes: ClassRow[];
  initial: Record<string, CriteriaRow>;
  mode: 'dob' | 'age';
  reference: 'today' | 'date';
  referenceDate: string;
  /**
   * The server's date, `yyyy-MM-dd`.
   *
   * Passed in rather than read as `new Date()` here, for two reasons. It is a
   * value that differs between the render on the server and the one in the
   * browser — React calls that out as a hydration mismatch, and across midnight
   * or a timezone it genuinely is one. And the rule this column is previewing
   * is enforced by a trigger against the DATABASE's date (0081), so the
   * server's day is the honest thing to measure against, not the day it happens
   * to be on the reader's laptop.
   */
  today: string;
  /** Whether Admission setup is actually applying these. See `age_criteria`. */
  enforced: boolean;
  canEdit: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [mode, setMode] = useState(initialMode);
  const [reference, setReference] = useState(initialReference);
  const [referenceDate, setReferenceDate] = useState(initialReferenceDate);
  const [rows, setRows] = useState<Record<string, CriteriaRow>>(initial);

  // What the readout column measures against. In date mode it is the school's
  // own figure; otherwise the server's today, which is what the trigger would
  // use. Never `new Date()` — see the `today` prop.
  const referencePoint =
    (reference === 'date' && toDate(referenceDate)) || toDate(today) || new Date();

  const filled = classes.filter((klass) => hasRange(rows[klass.id], mode)).length;

  function edit(classId: string, field: keyof CriteriaRow, next: string) {
    setRows((current) => ({
      ...current,
      [classId]: { ...(current[classId] ?? { class_id: classId, ...EMPTY }), [field]: next },
    }));
  }

  /** Clears both ends for one class — the way a range is removed, not zeroed. */
  function clearRow(classId: string) {
    setRows((current) => ({ ...current, [classId]: { class_id: classId, ...EMPTY } }));
  }

  function save() {
    startTransition(async () => {
      const result = await saveAgeCriteria({
        age_mode: mode,
        age_reference: reference,
        age_reference_date: reference === 'date' ? referenceDate : '',
        rows: classes.map((klass) => {
          const row = rows[klass.id];
          return {
            class_id: klass.id,
            dob_from: row?.dob_from || '',
            dob_to: row?.dob_to || '',
            min_age: row?.min_age === '' || row?.min_age == null ? null : Number(row.min_age),
            max_age: row?.max_age === '' || row?.max_age == null ? null : Number(row.max_age),
          };
        }),
      });

      if (result.ok) {
        toast.success(
          result.data.saved === 0
            ? 'Saved. No class has an age range set, so nothing is being checked.'
            : `Saved. ${result.data.saved} class${result.data.saved === 1 ? '' : 'es'} now have an age range.`,
        );
        return;
      }
      notifyActionFailure(result, { title: 'The age criteria could not be saved.' });
    });
  }

  return (
    <div className="space-y-5">
      {/* Said before anything is typed. Ranges saved while the check is off are
          stored and ignored, and a school that does not know that believes it is
          turning away under-age children when it is not. */}
      {!enforced && (
        <div className="flex flex-wrap items-start gap-3 rounded-lg border border-warning/40 bg-warning-subtle/60 p-3.5 text-sm">
          <ShieldOff className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />
          <p className="min-w-0 flex-1 leading-relaxed">
            <span className="font-semibold">Age checking is off.</span> You can set the ranges here,
            but nothing is being refused until you turn on{' '}
            <em>Check the child is the right age for the class</em> on the Online form tab.
          </p>
          <Button asChild variant="outline" size="sm">
            <Link href="/settings/admission-setup?tab=form">Turn it on</Link>
          </Button>
        </div>
      )}

      <Card>
        <CardHeader className="border-b">
          <CardTitle>How you want to say it</CardTitle>
          <CardDescription>
            Both are the same rule written differently, and both are kept — switching back and forth
            never loses the figures you typed. This choice applies to every class.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-5">
          <fieldset>
            <legend className="eyebrow mb-2">Say the range as</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <Choice
                name="mode"
                value="dob"
                icon={CalendarDays}
                checked={mode === 'dob'}
                disabled={!canEdit || pending}
                onSelect={() => setMode('dob')}
                label="Dates of birth"
                detail="Born on or after one date, on or before another. This is what most prospectuses print."
              />
              <Choice
                name="mode"
                value="age"
                icon={Hash}
                checked={mode === 'age'}
                disabled={!canEdit || pending}
                onSelect={() => setMode('age')}
                label="An age in years"
                detail="At least this old, at most that old, measured on the date you pick below."
              />
            </div>
          </fieldset>

          {mode === 'age' && (
            <fieldset className="rounded-lg border p-4">
              <legend className="eyebrow px-1">Measured on</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <Choice
                  name="reference"
                  value="date"
                  checked={reference === 'date'}
                  disabled={!canEdit || pending}
                  onSelect={() => setReference('date')}
                  label="A fixed date"
                  detail="What every board publishes, and the only version two people asking in different months will agree on."
                >
                  {reference === 'date' && (
                    <div className="mt-3 max-w-[13rem]">
                      <DatePicker
                        value={referenceDate}
                        onChange={(next) => setReferenceDate(next ?? '')}
                        disabled={!canEdit || pending}
                        aria-invalid={!referenceDate}
                      />
                      {!referenceDate && (
                        <p className="mt-1 text-xs text-warning-foreground">
                          Pick a date, or ages will be measured against today.
                        </p>
                      )}
                    </div>
                  )}
                </Choice>
                <Choice
                  name="reference"
                  value="today"
                  checked={reference === 'today'}
                  disabled={!canEdit || pending}
                  onSelect={() => setReference('today')}
                  label="Whatever today is"
                  detail="This moves under a family: a child who qualifies in March does not in April. Offered because it gets asked for, not because it is a good idea."
                />
              </div>
            </fieldset>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="border-b">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <CardTitle>The range for each class</CardTitle>
              <CardDescription className="max-w-2xl">
                Leave a class blank and nothing is checked for it — a school that sets ranges only
                for its entry classes is not refusing everybody else.
                {mode === 'dob' &&
                  ' Both dates are inclusive: a child born on either one is accepted.'}
              </CardDescription>
            </div>
            <Badge variant={filled > 0 ? 'success' : 'secondary'} className="shrink-0 tabular-nums">
              {filled} of {classes.length} set
            </Badge>
          </div>
        </CardHeader>

        <CardContent>
          {classes.length === 0 ? (
            <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
              No classes are set up for the session taking admissions yet.
            </p>
          ) : (
            <div
              role="region"
              aria-label="Class age ranges"
              tabIndex={0}
              className="overflow-x-auto rounded-lg border focus-visible:outline-2 focus-visible:outline-ring"
            >
              <table className="w-full min-w-[44rem] text-sm">
                <thead>
                  <tr className="border-b bg-surface text-left">
                    <th scope="col" className="eyebrow sticky left-0 z-10 w-28 bg-surface px-3 py-2.5">
                      Class
                    </th>
                    <th scope="col" className="eyebrow w-48 px-3 py-2.5">
                      {mode === 'dob' ? 'Born on or after' : 'At least (years)'}
                    </th>
                    <th scope="col" className="eyebrow w-48 px-3 py-2.5">
                      {mode === 'dob' ? 'Born on or before' : 'At most (years)'}
                    </th>
                    <th scope="col" className="eyebrow px-3 py-2.5">
                      {mode === 'dob'
                        ? `Age on ${format(referencePoint, 'd MMM yyyy')}`
                        : 'Which means born'}
                    </th>
                    <th scope="col" className="w-10 px-2 py-2.5">
                      <span className="sr-only">Clear</span>
                    </th>
                  </tr>
                </thead>

                <tbody>
                  {classes.map((klass) => {
                    const row = rows[klass.id];
                    const set = hasRange(row, mode);
                    const halfOpen = set && !isComplete(row, mode);

                    return (
                      <tr
                        key={klass.id}
                        className="border-b transition-colors last:border-0 hover:bg-accent/25"
                      >
                        {/* The class, and nothing else. Every row belongs to the
                            same session — named once in the page description —
                            and "not set" is already the sentence in the readout
                            column. Repeating either thirteen times is noise the
                            reader has to look past to find the row they want. */}
                        <th scope="row" className="sticky left-0 bg-card px-3 py-3 text-left align-top font-medium">
                          {klass.name}
                        </th>

                        <td className="px-3 py-2 align-top">
                          <RangeInput
                            mode={mode}
                            value={mode === 'dob' ? (row?.dob_from ?? '') : (row?.min_age ?? '')}
                            disabled={!canEdit || pending}
                            onChange={(next) =>
                              edit(klass.id, mode === 'dob' ? 'dob_from' : 'min_age', next)
                            }
                            label={`${klass.name} — ${mode === 'dob' ? 'born on or after' : 'minimum age'}`}
                          />
                        </td>

                        <td className="px-3 py-2 align-top">
                          <RangeInput
                            mode={mode}
                            value={mode === 'dob' ? (row?.dob_to ?? '') : (row?.max_age ?? '')}
                            disabled={!canEdit || pending}
                            onChange={(next) =>
                              edit(klass.id, mode === 'dob' ? 'dob_to' : 'max_age', next)
                            }
                            label={`${klass.name} — ${mode === 'dob' ? 'born on or before' : 'maximum age'}`}
                          />
                        </td>

                        <td className="px-3 py-2.5 align-top text-xs">
                          <p className={cn(set ? 'text-foreground' : 'text-muted-foreground')}>
                            {explain(row, mode, referencePoint)}
                          </p>
                          {halfOpen && (
                            <p className="mt-1 flex items-start gap-1 text-warning-foreground">
                              <TriangleAlert className="mt-px size-3 shrink-0" aria-hidden />
                              One end is open, so nothing is checked on that side.
                            </p>
                          )}
                        </td>

                        <td className="px-2 py-2 align-top">
                          {canEdit && set && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              disabled={pending}
                              onClick={() => clearRow(klass.id)}
                              aria-label={`Clear the range for ${klass.name}`}
                              title="Clear this class"
                            >
                              <Eraser className="size-4" />
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>

        {canEdit && classes.length > 0 && (
          <CardFooter className="border-t">
            <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-2">
              <Button onClick={save} disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Save age criteria
              </Button>
              <p className="text-xs text-muted-foreground">
                {filled === 0
                  ? 'Nothing is set, so every class will accept any age.'
                  : `${filled} class${filled === 1 ? '' : 'es'} will be checked; the rest accept any age.`}
              </p>
            </div>
          </CardFooter>
        )}
      </Card>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * One end of a range.
 *
 * In date mode this is the ERP's own `DatePicker` rather than
 * `<input type="date">`: the native control renders differently in every
 * browser, shows a `mm/dd/yyyy` placeholder to a school that writes dates the
 * other way round, and gives a registrar entering a column of them no way to
 * simply type. The picker takes and returns `yyyy-MM-dd`, exactly what the
 * native input did, so the row above it did not have to change.
 */
function RangeInput({
  mode,
  value,
  disabled,
  onChange,
  label,
}: {
  mode: 'dob' | 'age';
  value: string;
  disabled: boolean;
  onChange: (next: string) => void;
  label: string;
}) {
  if (mode === 'dob') {
    return (
      <DatePicker
        value={value}
        onChange={(next) => onChange(next ?? '')}
        disabled={disabled}
        className="w-44"
      />
    );
  }

  return (
    <Input
      type="number"
      inputMode="decimal"
      step="0.5"
      min={0}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
      className="w-24"
      placeholder="—"
      aria-label={label}
    />
  );
}

function Choice({
  name,
  value,
  checked,
  disabled,
  onSelect,
  label,
  detail,
  icon: Icon,
  children,
}: {
  name: string;
  value: string;
  checked: boolean;
  disabled: boolean;
  onSelect: () => void;
  label: string;
  detail: string;
  icon?: React.ComponentType<{ className?: string }>;
  children?: React.ReactNode;
}) {
  return (
    <label
      className={cn(
        'flex cursor-pointer items-start gap-3 rounded-lg border p-3.5 transition-colors',
        checked ? 'border-primary/40 bg-primary-subtle/40' : 'hover:bg-accent/40',
        disabled && 'cursor-not-allowed opacity-70',
      )}
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={onSelect}
        className="mt-0.5 size-4 accent-[var(--primary)]"
      />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 text-sm font-medium">
          {Icon && <Icon className="size-4 text-muted-foreground" />}
          {label}
        </span>
        <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{detail}</span>
        {children}
      </span>
    </label>
  );
}

/* ---- The arithmetic behind the "what this means" column ------------------ */

const ISO = 'yyyy-MM-dd';

function toDate(iso: string): Date | null {
  if (!iso) return null;
  const parsed = parse(iso, ISO, new Date());
  return isValid(parsed) ? parsed : null;
}

/** True once either end has been given a figure. */
function hasRange(row: CriteriaRow | undefined, mode: 'dob' | 'age'): boolean {
  if (!row) return false;
  return mode === 'dob'
    ? Boolean(row.dob_from || row.dob_to)
    : Boolean(row.min_age !== '' || row.max_age !== '');
}

/** True only when both ends are given — a range closed at each side. */
function isComplete(row: CriteriaRow | undefined, mode: 'dob' | 'age'): boolean {
  if (!row) return false;
  return mode === 'dob'
    ? Boolean(row.dob_from && row.dob_to)
    : row.min_age !== '' && row.max_age !== '';
}

/**
 * Years and months, the way 0081 measures them.
 *
 * The trigger computes `years + months/12` from Postgres `age()`, so whole
 * months is the resolution the rule actually has — reporting days here would be
 * a precision the check does not possess.
 */
function ageLabel(dob: Date, reference: Date): string {
  const months = Math.max(0, differenceInMonths(reference, dob));
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return rest === 0 ? `${years}y` : `${years}y ${rest}m`;
}

/** The same range said the other way round, or why it cannot be. */
function explain(
  row: CriteriaRow | undefined,
  mode: 'dob' | 'age',
  reference: Date,
): string {
  if (!hasRange(row, mode)) return 'Any age accepted';

  if (mode === 'dob') {
    // Born earliest = oldest child, so `dob_from` is the TOP of the age range.
    const oldest = toDate(row?.dob_from ?? '');
    const youngest = toDate(row?.dob_to ?? '');
    if (oldest && youngest) {
      return `About ${ageLabel(youngest, reference)} to ${ageLabel(oldest, reference)} old`;
    }
    if (oldest) return `About ${ageLabel(oldest, reference)} old or younger`;
    if (youngest) return `About ${ageLabel(youngest, reference)} old or older`;
    return 'Any age accepted';
  }

  const min = row?.min_age === '' ? null : Number(row?.min_age);
  const max = row?.max_age === '' ? null : Number(row?.max_age);
  const asDate = (years: number) =>
    format(subMonths(reference, Math.round(years * 12)), 'd MMM yyyy');

  if (min !== null && max !== null && !Number.isNaN(min) && !Number.isNaN(max)) {
    return `Between ${asDate(max)} and ${asDate(min)}`;
  }
  if (min !== null && !Number.isNaN(min)) return `On or before ${asDate(min)}`;
  if (max !== null && !Number.isNaN(max)) return `On or after ${asDate(max)}`;
  return 'Any age accepted';
}
