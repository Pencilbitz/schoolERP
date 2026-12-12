'use client';

import { AlertTriangle, Bus } from '@/components/icon-set';
import Link from 'next/link';
import { useMemo } from 'react';
import type { Control, Path, UseFormWatch } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { SelectField, type Option } from '@/components/shared/form-fields';
import type { SeatOptions } from '@/features/admission/seat-data';
import type { EnquiryInput } from '@/features/admission/schema';
import { formatCurrency } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * Fees and transport, as a section of the admission form itself.
 *
 * ── Why it is on the form and not a panel of its own ───────────────────────
 * It was a separate card above the tabs, with its own Save button, and that
 * made mapping a child a second act performed on a second control after the
 * form had already been filled in and saved. The office does not think of it
 * that way: the price list a child goes on and the stop they are picked up
 * from are answers on the admission form, taken in the same conversation as
 * the mother's mobile number. So they are asked in the same place, and the
 * form's one Save writes all of it — `updateEnquiry` carries the four columns
 * through with everything else.
 *
 * ── Why the money is quoted here at all ────────────────────────────────────
 * Because the question a parent asks the moment a category is named is "what
 * will that cost", and a registrar who has to open the fee module to answer it
 * will instead guess. The figures are the structure's LIST prices — there is
 * no student row yet, so no concession, pro rata or tax can be resolved — and
 * the caption says so rather than letting a quoted figure be mistaken for the
 * first demand note.
 *
 * ── Why nothing here charges anybody ───────────────────────────────────────
 * Saving writes four columns on the enquiry. `confirm_admission` is what turns
 * them into a category on the student, rows in `student_optional_fees` and a
 * seat in `transport_assignments` — in the one transaction that creates the
 * child, so there is no window in which a student is on the roll and unbilled.
 */

const DIRECTION_OPTIONS: Option[] = [
  { label: 'Both ways', value: 'both' },
  { label: 'Pick-up only', value: 'pickup' },
  { label: 'Drop only', value: 'drop' },
];

export function SeatFields({
  control,
  watch,
  options,
  canEdit,
  onToggleHead,
}: {
  control: Control<EnquiryInput>;
  watch: UseFormWatch<EnquiryInput>;
  options: SeatOptions;
  canEdit: boolean;
  /** Ticking a head is a list edit, which `SelectField` cannot express. */
  onToggleHead: (headId: string, taken: boolean) => void;
}) {
  const name = (key: string) => key as Path<EnquiryInput>;

  const categoryId = (watch(name('fee_category_id')) as string | null) ?? '';
  const stopId = (watch(name('transport_stop_id')) as string | null) || null;
  const taken = (watch(name('optional_fee_type_ids')) as string[] | undefined) ?? [];

  const category = options.categories.find((row) => row.id === categoryId) ?? null;
  const stop = options.stops.find((row) => row.id === stopId) ?? null;

  /*
   * The heads this family could take up, narrowed by the category they are on.
   *
   * A head named to "RTE" is not an unticked box in "General" — it is not a row
   * there at all (0188). A head already ticked that falls out of range when the
   * category changes stays in the stored list but is not counted or priced:
   * un-ticking it silently would lose the family's answer if the clerk changes
   * the category back.
   */
  const offeredHeads = useMemo(
    () =>
      options.optionalHeads.filter(
        (head) =>
          head.categoryIds.length === 0 || (categoryId && head.categoryIds.includes(categoryId)),
      ),
    [options.optionalHeads, categoryId],
  );

  const chosenHeads = offeredHeads.filter((head) => taken.includes(head.id));

  const schoolFee = category?.perAnnum ?? 0;
  const optionalFee = chosenHeads.reduce((sum, head) => sum + head.amount, 0);
  const transportFee = stop?.fare ?? 0;

  if (options.categories.length === 0 && options.stops.length === 0) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed p-4">
        <p className="text-xs text-muted-foreground">
          Nothing is priced for {options.className ?? 'this class'} yet, so this child would be
          admitted onto no price list and billed nothing.
        </p>
        <Button asChild variant="outline" size="sm">
          <Link href="/fees/structures">Set up fees</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_17rem] lg:items-start">
      <div className="space-y-5">
        <div className="space-y-2">
          <SelectField
            control={control}
            name={name('fee_category_id')}
            label="Fee category"
            required={options.categoriesConfigured}
            disabled={!canEdit || options.categories.length === 0}
            placeholder="Not chosen"
            options={options.categories.map((row) => ({
              label: row.unstructured
                ? `${row.name} · not priced`
                : `${row.name} · ${formatCurrency(row.perAnnum)} a year`,
              value: row.id,
            }))}
            description={
              options.categories.length === 0
                ? 'No fee category is offered to this class.'
                : 'The price list this child is billed on from the day they are admitted. Needed before the admission can be confirmed.'
            }
          />

          {/* The state that reads as finished and charges nothing. Named here,
              because it is invisible on every other screen in the module. */}
          {category?.unstructured && (
            <p className="flex items-start gap-1.5 text-xs text-warning-strong">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              {options.className ?? 'This class'} has no price list in {category.name}. A child
              admitted onto it is billed nothing.
            </p>
          )}
          {!category?.unstructured && (category?.unpriced ?? 0) > 0 && (
            <p className="text-xs text-warning-strong">
              {category?.unpriced} head{category?.unpriced === 1 ? ' is' : 's are'} switched on in{' '}
              {category?.name} with no amount against {category?.unpriced === 1 ? 'it' : 'them'}.
            </p>
          )}
        </div>

        <div className="space-y-2">
          <Label className="text-sm font-medium">Optional fees</Label>
          {offeredHeads.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {options.optionalHeads.length === 0
                ? `No optional head is offered to ${options.className ?? 'this class'}.`
                : 'None of the optional heads reach the category chosen above.'}
            </p>
          ) : (
            <ul className="grid gap-1.5 sm:grid-cols-2">
              {offeredHeads.map((head) => (
                <li key={head.id} className="flex items-center gap-2 rounded-md border p-2 text-sm">
                  {/*
                    The checkbox and its label are siblings, deliberately. A
                    Radix checkbox inside a wrapping <label> re-fires its own
                    click through the label and loops until the page stops
                    responding.
                  */}
                  <Checkbox
                    id={`head-${head.id}`}
                    checked={taken.includes(head.id)}
                    disabled={!canEdit}
                    onCheckedChange={(checked) => onToggleHead(head.id, checked === true)}
                  />
                  <Label htmlFor={`head-${head.id}`} className="min-w-0 flex-1 truncate font-normal">
                    {head.name}
                  </Label>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                    {head.amount > 0 ? formatCurrency(head.amount) : 'Not priced'}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">
            Not required. A family who takes none is a complete answer, and the confirmation dialog
            says so rather than refusing.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_11rem]">
          {/*
            "Does not take the bus" is `allowClear`'s sentinel, not a value of
            our own.

            It was `'none'`, which Radix was happy to hold and `z.uuid()` threw
            out — the field sat there reading "Does not take the bus" with
            *Invalid UUID* under it and refused every save, on the one choice
            most families make. `SelectField` already owns a sentinel that maps
            back to `null` on the way out; using it means the empty case is
            spelled the same way here, in the column, and in the RPC.
          */}
          <SelectField
            control={control}
            name={name('transport_stop_id')}
            label="Bus stop"
            disabled={!canEdit || options.stops.length === 0}
            allowClear
            clearLabel={options.stops.length === 0 ? 'No stops set up' : 'Does not take the bus'}
            options={options.stops.map((row) => ({
              label: `${row.name}${row.routeName ? ` · ${row.routeName}` : ''} · ${
                row.fare > 0 ? formatCurrency(row.fare) : 'not priced'
              }`,
              value: row.id,
            }))}
          />
          <SelectField
            control={control}
            name={name('transport_direction')}
            label="Direction"
            disabled={!canEdit || !stopId}
            placeholder="Both ways"
            options={DIRECTION_OPTIONS}
          />
        </div>

        {stop && stop.fare === 0 && (
          <p className="flex items-start gap-1.5 text-xs text-warning-strong">
            <Bus className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {stop.name} carries no fare for {options.className ?? 'this class'}, so the ride will be
            billed nothing. Price it under Transport → Fees.
          </p>
        )}
        {stop?.unbillable && (
          <p className="flex items-start gap-1.5 text-xs text-warning-strong">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {stop.name} has a fare but no fee head to charge it against, so nothing will appear on
            the bill.
          </p>
        )}
      </div>

      {/* ---- What the family will be billed ------------------------------- */}
      <div className="rounded-lg border bg-surface p-3">
        <p className="eyebrow">This year</p>
        <ul className="mt-2 space-y-1.5 text-sm">
          <Line
            label={category ? `School fee · ${category.name}` : 'School fee'}
            amount={schoolFee}
            muted={!category}
          />
          <Line
            label={chosenHeads.length === 0 ? 'Optional fees' : `Optional fees · ${chosenHeads.length}`}
            amount={optionalFee}
            muted={chosenHeads.length === 0}
          />
          <Line
            label={stop ? `Transport · ${stop.name}` : 'Transport'}
            amount={transportFee}
            muted={!stop}
          />
        </ul>
        <div className="mt-2 flex items-center justify-between border-t pt-2">
          <span className="text-sm font-medium">Year total</span>
          <span className="text-lg font-semibold tabular-nums">
            {formatCurrency(schoolFee + optionalFee + transportFee)}
          </span>
        </div>
        <p className="mt-2 text-[0.7rem] leading-relaxed text-muted-foreground">
          List prices for {options.className ?? 'this class'}
          {options.sessionName ? ` in ${options.sessionName}` : ''}. Concessions, pro rata and tax
          are worked out on the fee card once the student record exists. Nothing is charged from
          this form.
        </p>
      </div>
    </div>
  );
}

function Line({ label, amount, muted }: { label: string; amount: number; muted: boolean }) {
  return (
    <li className="flex items-center justify-between gap-2">
      <span className={cn('min-w-0 flex-1 truncate', muted && 'text-muted-foreground')}>
        {label}
      </span>
      <span className={cn('shrink-0 tabular-nums', muted && 'text-muted-foreground')}>
        {muted && amount === 0 ? '—' : formatCurrency(amount)}
      </span>
    </li>
  );
}
