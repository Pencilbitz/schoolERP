'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm, useWatch, type Control } from 'react-hook-form';

import { Lock, Users } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { saveFeeType } from '@/features/fees/actions';
import {
  NOTHING_COLLECTED,
  describeCollection,
  isLocked,
  type Collected,
} from '@/features/fees/collection-lock';
import {
  FEE_GENDER_LABELS,
  FEE_GENDERS,
  FEE_NATURE_LABELS,
  FEE_NATURES,
  feeTypeSchema,
  type FeeTypeInput,
} from '@/features/fees/schema';
import {
  LedgerFooter,
  LedgerNote,
  LedgerRow,
  LedgerSelect,
  LedgerSheet,
  LedgerStack,
  LedgerText,
  LedgerTextArea,
  LedgerToggle,
} from '@/features/fees/ui';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { handleActionResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { FeeColour, FeeLedgerRow, FeeTypeRow } from '@/types/database';

import { ClassMapPicker, type ClassOption } from './class-map-picker';
import { FEE_RAIL, FEE_TILE, FEE_WASH, autoFeeColour, tileInitials } from './colour';
import { ColourPicker } from './colour-picker';
import { RetireFeeType } from './retire-fee-type';

/**
 * The fee-type editor.
 *
 * A full page rather than a dialog. The class map alone is thirteen controls,
 * and a dialog that scrolls is a dialog that hides half its form behind a
 * gesture — you cannot see what you have ticked and what you are about to save
 * at the same time.
 *
 * ── Why it is two columns ──────────────────────────────────────────────────
 * The sheets are ruled label-left control-right, and every control on them is
 * width-capped — a date is not wider for being on a 27" monitor. So the form
 * column was never using the right half of the screen, and a bursar setting a
 * head up had twenty controls across six cards with nothing anywhere saying
 * what they added up to. The rail spends that space on the one thing the form
 * itself cannot show: the head as it will actually behave, recomputed as it is
 * typed, with the ways it can end up billing nobody named out loud.
 *
 * The order of the sheets is the order the questions are actually asked in:
 * what this head is, who it reaches, how it is charged, what parents see, and
 * only then the accounting question — a bursar naming a head has no reason to
 * read as far as the ledger, and an accountant mapping one has no reason to
 * read the class map.
 *
 * ── What is not on it ──────────────────────────────────────────────────────
 * No "recurring" switch: how often a head is charged is decided by the
 * instalments its price list puts it on, each with its own due date, and the
 * switch changed nothing a bill did. No tax section: a head's tax answer is
 * kept and still applied (0270), but it is not edited here. Both fields stay
 * in the form's values, read from the record, so saving a head never resets
 * either one.
 */
export function FeeTypeForm({
  feeType,
  classes,
  categories,
  ledgers,
  sessionId,
  mappedClassIds,
  mappedCategoryIds,
  takingUp = 0,
  raised = { count: 0, total: 0 },
  collected = NOTHING_COLLECTED,
  lockedClassIds = [],
  lockedCategoryIds = [],
  canEdit,
}: {
  feeType: FeeTypeRow | null;
  classes: ClassOption[];
  categories: { id: string; name: string }[];
  ledgers: Pick<FeeLedgerRow, 'id' | 'name' | 'code' | 'ledger_group'>[];
  sessionId: string;
  mappedClassIds: string[];
  mappedCategoryIds: string[];
  /** Students recorded as taking this head, in the selected session (0267). */
  takingUp?: number;
  /** Adhoc charges standing under this head this session, and their total (0271). */
  raised?: { count: number; total: number };
  /**
   * Everything ever collected under this head, in any session.
   *
   * The three controls it closes are the three that would restate a bill
   * already paid — see `collection-lock.ts`. Everything else on this form stays
   * open, which is most of it: the name, the description, the ledger, the
   * portal switches, the dates and the pause switch.
   */
  collected?: Collected;
  /** Classes that have paid under it this session, which may not be unticked. */
  lockedClassIds?: string[];
  /** Categories that have paid under it, which the map may not narrow past. */
  lockedCategoryIds?: string[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<FeeTypeInput>({
    resolver: zodResolver(feeTypeSchema),
    defaultValues: {
      academic_session_id: sessionId,
      class_ids: mappedClassIds,
      category_ids: mappedCategoryIds,
      name: feeType?.name ?? '',
      code: feeType?.code ?? '',
      label: feeType?.label ?? '',
      /*
       * Left empty on a new head, which is what `saveFeeType` reads as "paint
       * it from the name" (see `autoFeeColour`). On an existing one the stored
       * hue is what the grid draws, so the picker opens on it rather than on a
       * default that would quietly restyle the card at the next save.
       */
      colour: feeType?.colour ?? undefined,
      nature: feeType?.nature ?? 'mandatory',
      ledger_id: feeType?.ledger_id ?? null,
      applies_to_gender:
        (feeType?.applies_to_gender?.toLowerCase() as FeeTypeInput['applies_to_gender']) ?? null,
      show_in_parent_portal: feeType?.show_in_parent_portal ?? true,
      payable_online: feeType?.payable_online ?? true,
      is_refundable_deposit: feeType?.is_refundable_deposit ?? false,
      tax_mode: feeType?.tax_mode ?? 'default',
      tax_percent: feeType?.tax_percent ?? null,
      max_amount: feeType?.max_amount ?? null,
      description: feeType?.description ?? '',
      is_recurring: feeType?.is_recurring ?? false,
      is_active: feeType?.is_active ?? true,
      sort_order: feeType?.sort_order ?? 0,
    },
  });

  // `useWatch`, not `form.watch` — the latter cannot be memoized safely, and a
  // description that re-renders the whole form on every keystroke is a poor
  // trade for one line of helper text.
  const nature = useWatch({ control: form.control, name: 'nature' });

  // The one pair 0187 refuses to let disagree. Watched so the editor can say so
  // where the choice is made, rather than as a failed save afterwards.
  const ledgerId = useWatch({ control: form.control, name: 'ledger_id' });
  const isDeposit = useWatch({ control: form.control, name: 'is_refundable_deposit' });

  const chosenLedger = ledgers.find((row) => row.id === ledgerId) ?? null;
  const depositClash = Boolean(isDeposit && chosenLedger?.ledger_group === 'income');

  /**
   * Money has moved under this head, so part of this form is now a record.
   *
   * One flag rather than a per-field test, because the answer is the same for
   * all three: a single live receipt closes them, and nothing reopens them
   * short of a cancellation. The server refuses each of them independently
   * (see `saveFeeType`), which is what makes this safe to state as a fact
   * rather than enforce as one.
   */
  const settled = isLocked(collected);

  /**
   * The category map, watched — because the lock on it is conditional.
   *
   * With nothing ticked the head reaches every category (0188), so no category
   * is excluded and nothing needs holding down. The moment the reader ticks
   * their first one the map starts NARROWING, and every category that has
   * already paid has to be in it or those families stop being charged. Watched
   * rather than read off the saved map, so the note appears on the tick that
   * causes the problem rather than on the save that fails because of it.
   */
  const pickedCategories = (useWatch({ control: form.control, name: 'category_ids' }) ??
    []) as string[];
  const narrowing = pickedCategories.length > 0;
  const paidCategoriesLeftOut = narrowing
    ? lockedCategoryIds.filter((id) => !pickedCategories.includes(id))
    : [];

  function onSubmit(values: FeeTypeInput) {
    startTransition(async () => {
      const result = await saveFeeType(feeType?.id ?? null, values);
      if (handleActionResult(form, result, { successMessage: 'Fee type saved.' })) {
        router.push('/fees/types');
        router.refresh();
      }
    });
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)}>
        {/* `items-start` is what lets the rail stick — a stretched grid item is
            as tall as its row and has nothing to slide within. The save bar
            spans both columns so that on a narrow screen, where the grid
            collapses, it is still the last thing on the page rather than
            stranded above the summary. */}
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,21rem)]">
          <LedgerStack className="min-w-0">
            {/* First, above everything it explains.
                Three controls on this form are disabled once money has moved,
                and a disabled control with a hint on it is only read by
                somebody who was already reaching for it. The reader who opened
                this page to change the nature should meet the answer before
                they scroll to the question. */}
            {settled && (
              <LedgerSheet
                caption="Already collected"
                tone="warning"
                note="A head that has taken money is partly a record of what families were told they owed, and the parts that say so are fixed. Everything else here is still editable."
              >
                <LedgerRow full>
                  <p className="flex items-start gap-2.5 text-sm leading-relaxed">
                    <Lock className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
                    <span>
                      <strong className="font-semibold">{describeCollection(collected)}</strong> has
                      been collected under this head. Its <strong>nature</strong>, its{' '}
                      <strong>refundable-deposit</strong> switch, and the classes and categories
                      that have paid are locked. Its name, description, ledger, portal
                      switches and pause switch are not — and neither is any class or
                      category nobody has paid from.
                    </span>
                  </p>
                </LedgerRow>
                <LedgerRow full>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    If the school really charges something different now, retire this head at the
                    foot of the page and set up its replacement. That way
                    every receipt already written can still say what it was
                    for, which editing this one in place would not allow. If a
                    payment was taken by mistake, cancel that receipt instead.
                    Only live receipts hold anything here, so a cancelled or
                    bounced one unlocks this page on its own.
                  </p>
                </LedgerRow>
              </LedgerSheet>
            )}

            <LedgerSheet
              caption="What this head is"
              note="The name on the bill, and its nature, which is the one decision everything else follows from."
            >
              <LedgerText
                control={form.control}
                name="name"
                label="Fee type name"
                hint="What a parent will read on the bill, such as Tuition Fee, Transport or Music Club."
                placeholder="Tuition Fee"
                required
                disabled={!canEdit}
              />
              <LedgerText
                control={form.control}
                name="code"
                label="Code"
                hint="Two letters shown on the tile and the receipt. If left blank, the name's initials are used, and the summary beside this form shows which."
                placeholder="TF"
                width="xs"
                disabled={!canEdit}
              />
              {/*
                  Renamed and re-described, because what this field DOES changed
                  (0288, 0542).

                  It used to say "the short internal word this head is grouped and
                  reported by", and nothing grouped or reported by it — the column
                  was written on create and read by nothing. It now decides two
                  things a parent sees: which heads share a line on a receipt,
                  challan and fee card, and what that line is called.

                  A school reading the old sentence would type a slug, and the
                  slug would be printed on paper handed to a family. The
                  placeholder said `tuition` for the same reason and is now the
                  kind of word a document can carry.
              */}
              <LedgerText
                control={form.control}
                name="label"
                label="Prints as"
                hint="Optional. Fee heads sharing this word are billed as one line, named by it, so a parent reads that name. Leave it blank to print this fee head under its own name."
                placeholder="Tuition Fee"
                width="sm"
                disabled={!canEdit}
              />
              {/* Asked for rather than derived, and asked for HERE.
                  The hue was settled from the name on create and never
                  offered again, which is right for a category — there is no
                  answer to what colour "RTE" is — and wrong for a head. A
                  school's fee grid is twenty tiles whose names are "DAY SCHOOL
                  FEE" and "DAY BOARDING FEE", the office already thinks of
                  transport as the amber one, and until now there was no way to
                  say so. The summary beside this form repaints as it is
                  picked, so the choice is made against the tile it produces. */}
              <LedgerRow
                label="Tile colour"
                hint="The colour this fee head uses on the fee grid — the rail down its card, its initials chip, and the tint behind its name. It makes one head easy to find among twenty whose names all begin the same way. Parents never see it."
              >
                <ColourRow control={form.control} disabled={!canEdit} offerAuto={!feeType} />
              </LedgerRow>
              <LedgerSelect
                control={form.control}
                name="nature"
                label="Nature"
                required
                showValue
                /* Closed once anything has been collected. The nature is the
                   decision every other rule on this head follows from — a
                   mandatory head switched to adhoc stops being billed by any
                   price list at all — so changing it after receipts exist
                   leaves those receipts allocated to a head that no longer
                   works the way they were raised under. */
                disabled={!canEdit || settled}
                options={FEE_NATURES.map((value) => ({ value, label: FEE_NATURE_LABELS[value] }))}
                hint={
                  settled
                    ? `Fixed — ${describeCollection(collected)} has already been collected under this head, and the nature is what decides how it is billed. Retire this head and set up its replacement if the school genuinely charges something different now.`
                    : nature === 'mandatory'
                      ? 'Charged to every student the classes below reach.'
                      : nature === 'optional'
                        ? 'Charged ONLY to the families recorded as taking it — see the roll below. Until somebody is on it, this head bills nobody however it is priced.'
                        : nature === 'adhoc'
                          ? 'Raised case by case, on one child at a time, for a figure decided then. Never pulled into a price list — set the ceiling below and raise charges from the register.'
                          : 'Charged once, in the year a student joins — and only to a student the Admission module enrolled. A record typed straight into the student list went through no admission, so it is not charged one.'
                }
              />

              {/* Only for an adhoc head, because only an adhoc head has an
                  answer. Every other nature is priced by a structure, where the
                  figure IS the ceiling — a limit there would be a second price
                  disagreeing with the first. */}
              {nature === 'adhoc' && (
                <LedgerText
                  control={form.control}
                  name="max_amount"
                  label="Most per charge"
                  type="number"
                  inputMode="decimal"
                  prefix="₹"
                  min={0}
                  step="0.01"
                  width="sm"
                  disabled={!canEdit}
                  hint="The maximum for any single charge raised under this fee head. Leave it blank for no limit. The clerk raising the charge types the figure either way, and this is what stops a typing mistake becoming a demand."
                />
              )}

              <LedgerTextArea
                control={form.control}
                name="description"
                label="Description"
                hint="For whoever opens this head next year and has to work out what it was for. Parents never see it."
                disabled={!canEdit}
              />
            </LedgerSheet>

            {/* Second, because it is the question with consequences: a head
                mapped to no class is a head that cannot be priced at all, and
                that is worth reaching before the ledger. */}
            <LedgerSheet
              caption="Who it reaches"
              note="The classes decide which price lists may carry this fee head. Everything below them narrows it further within those classes. Leave them unchanged and the fee head reaches every student in those classes."
            >
              <LedgerRow full>
                <ClassMapPicker
                  control={form.control}
                  name="class_ids"
                  classes={classes}
                  disabled={!canEdit}
                  description="Select the classes this head applies to, for the selected session."
                  lockedIds={lockedClassIds}
                  lockedTitle="Already collected in this class — it cannot be unticked."
                  lockedNote={
                    <>
                      <strong className="font-semibold">
                        {lockedClassIds.length === 1
                          ? 'One class has already paid under this head'
                          : `${lockedClassIds.length} classes have already paid under this head`}
                      </strong>{' '}
                      and {lockedClassIds.length === 1 ? 'stays' : 'stay'} ticked. Unticking{' '}
                      {lockedClassIds.length === 1 ? 'it' : 'one'} would take this head off the
                      price list those families were billed from, leaving their receipts pointing
                      at a charge the school no longer makes there. Every other class is still free
                      to tick and untick.
                    </>
                  }
                />
              </LedgerRow>

              <LedgerRow full>
                <ClassMapPicker
                  control={form.control}
                  name="category_ids"
                  classes={categories}
                  disabled={!canEdit}
                  legend="Fee categories"
                  selectAllLabel="Every category"
                  description="Tick nothing to charge this fee head to every category, which is what it does now. If you tick some categories, it is charged only to those. For example, an RTE student who is exempt from an activity fee. The class map cannot express this."
                  emptyNote="No fee categories have been set up yet, so this head reaches everybody."
                  /* Only locked once the map is actually narrowing. With nothing
                     ticked the head reaches every category (0188), so no
                     category is being excluded and there is nothing to hold in
                     place — pinning tiles there would invent a restriction the
                     school never made. */
                  lockedIds={narrowing ? lockedCategoryIds : []}
                  lockedTitle="Already collected from this category — it cannot be left out."
                  lockedNote={
                    <>
                      Ticking categories NARROWS this head to the ones ticked, so leaving out a
                      category that has already paid would stop charging families mid-year.{' '}
                      {lockedCategoryIds.length === 1
                        ? 'The one that has'
                        : `The ${lockedCategoryIds.length} that have`}{' '}
                      stays ticked. Untick every category to go back to charging all of them.
                    </>
                  }
                />
              </LedgerRow>

              {/* The refusal, printed on the tick that causes it rather than on
                  the save that fails. `saveFeeType` says the same thing back if
                  this is ignored — a note is guidance, and the server is the
                  rule. */}
              {paidCategoriesLeftOut.length > 0 && (
                <LedgerNote tone="danger">
                  <strong className="font-semibold">
                    {paidCategoriesLeftOut.length === 1
                      ? 'A fee category that has already paid is left out'
                      : `${paidCategoriesLeftOut.length} fee categories that have already paid are left out`}
                  </strong>{' '}
                  —{' '}
                  {paidCategoriesLeftOut
                    .map((id) => categories.find((row) => row.id === id)?.name ?? 'a category')
                    .join(', ')}
                  . Ticking any category narrows this head to the ones ticked, so saving this would
                  stop charging families who have already paid under it. Tick{' '}
                  {paidCategoriesLeftOut.length === 1 ? 'it' : 'them'} as well, or untick every
                  category to charge all of them.
                </LedgerNote>
              )}

              {/* Not session scoped, and the label says so. The class map above is
                  re-ticked each April because classes belong to a year; a category
                  does not, and a bursar has to know which of the two lists they
                  are looking at. */}
              <LedgerNote>Fee categories are not re-ticked each year. Classes are.</LedgerNote>

              <LedgerSelect
                control={form.control}
                name="applies_to_gender"
                label="Gender"
                disabled={!canEdit}
                allowClear
                clearLabel="Everyone"
                placeholder="Everyone"
                showValue
                width="sm"
                options={FEE_GENDERS.map((value) => ({ value, label: FEE_GENDER_LABELS[value] }))}
                hint="For a fee head charged to only one gender, such as a girls' hostel fee. A student whose gender is not recorded is not charged, and their fee card says so."
              />
            </LedgerSheet>

            {/* Whether the money is earned, and whether it is charged at all —
                the answers that change what the engine does with a price rather
                than who gets it. HOW OFTEN is not asked: every price is written
                against an instalment that carries its own due date, so the
                price list already says it, and a switch here only claimed to. */}
            <LedgerSheet caption="How it is charged">
              {/* Closed once anything has been collected. This switch decides
                  whether money the school is already holding is its income or
                  somebody else's deposit, and flipping it re-reports every
                  rupee taken under the head — in both directions. */}
              <LedgerToggle
                control={form.control}
                name="is_refundable_deposit"
                label="Refundable deposit"
                hint={
                  settled
                    ? `Fixed — ${describeCollection(collected)} has already been collected under this head, and this decides whether that money is earned or held.`
                    : 'Returned when the student leaves, so it is held rather than earned and is not counted as income.'
                }
                disabled={!canEdit || settled}
                states={{ on: 'Refundable', off: 'Earned' }}
              />
              {/* "Retired" was the wrong word for the off state and it sat one
                  card away from the control that genuinely retires a head. The
                  two are different: this pauses the charge, retiring takes the
                  head off every picker. */}
              <LedgerToggle
                control={form.control}
                name="is_active"
                label="Active"
                hint="Paused stops this fee head being charged on new bills. It stays on every screen, every picker, and every bill already created. Retiring it, at the foot of this page, is what takes it out of use."
                disabled={!canEdit}
                states={{ on: 'Active', off: 'Paused' }}
              />
            </LedgerSheet>

            <LedgerSheet caption="How parents see it">
              {/* Two switches, not one. Hiding a head and marking it pay-at-office
                  are different promises, and one control cannot say both. */}
              <LedgerToggle
                control={form.control}
                name="show_in_parent_portal"
                label="Show this fee type in the parent portal"
                hint="Off hides it from parents entirely."
                disabled={!canEdit}
                states={{ on: 'Shown', off: 'Hidden' }}
              />
              <LedgerToggle
                control={form.control}
                name="payable_online"
                label="Payable online"
                hint="Off shows it to parents as payable at the school office only."
                disabled={!canEdit}
                states={{ on: 'Online', off: 'At office' }}
              />
            </LedgerSheet>

            {/* Where the money is REPORTED, as against who is charged it. Its own
                sheet because it is the accountant's question and nobody else's —
                a bursar setting up a head has no reason to read past it. */}
            <LedgerSheet
              caption="Where it lands in the books"
              note={
                ledgers.length === 0
                  ? 'No ledgers have been set up yet. Collection under this head will be reported as “Not mapped” until one is.'
                  : undefined
              }
            >
              <LedgerSelect
                control={form.control}
                name="ledger_id"
                label="Ledger"
                disabled={!canEdit}
                allowClear
                showValue
                clearLabel="Not mapped"
                placeholder="Not mapped"
                options={ledgers.map((row) => ({
                  value: row.id,
                  label: row.code ? `${row.name} · ${row.code}` : row.name,
                }))}
                hint={
                  depositClash ? (
                    // The database refuses this outright. Saying so here is what
                    // makes the refusal legible before it is reached — and it
                    // names both halves, because either one can be the wrong one.
                    <span className="text-destructive">
                      This head is marked a refundable deposit, so it cannot be reported under
                      “{chosenLedger?.name}”, which is an income ledger. Money returned at exit is
                      held, not earned — pick a liability ledger, or turn the refundable-deposit
                      switch off.
                    </span>
                  ) : (
                    'The account this head is reported under. Several heads usually share one. Leave it unmapped and the reports say so rather than dropping the collection.'
                  )
                }
              />
            </LedgerSheet>

            {/* Only for an optional head, because only an optional head has an
                answer. The engine charges one to the families recorded as taking
                it and to nobody else — so a school that prices an optional head
                and never opens this roll has built a head that bills zero, with
                no error anywhere to say so. That is worth a sheet, not a link in
                a corner. */}
            {nature === 'optional' && (
              <LedgerSheet
                caption="Who takes it"
                tone={feeType && takingUp === 0 ? 'warning' : 'default'}
                note="An optional head is charged only to the students recorded as taking it. Term by term, from the day they joined it."
                aside={
                  feeType && (
                    <Button asChild size="sm" variant="outline">
                      <Link href={`/fees/types/${feeType.id}/students`}>
                        <Users className="size-4" aria-hidden />
                        Open the roll
                      </Link>
                    </Button>
                  )
                }
              >
                {!feeType ? (
                  <LedgerNote>
                    Create the head first. Students can be put on it as soon as it exists and has
                    its classes mapped.
                  </LedgerNote>
                ) : takingUp === 0 ? (
                  <LedgerNote tone="warning">
                    <strong>Nobody is taking this head.</strong> However it is priced, it is
                    currently billing zero — open the roll and record who is in it.
                  </LedgerNote>
                ) : (
                  <LedgerNote tone="success">
                    <strong>{takingUp}</strong> student{takingUp === 1 ? ' is' : 's are'} recorded as
                    taking it this session.
                  </LedgerNote>
                )}
              </LedgerSheet>
            )}

            {/* The adhoc head's own half. It reaches nobody through a price
                list — by design — so the only thing that puts it on a bill is
                somebody raising a charge, and this is where that is said and
                where the register is reached from. */}
            {nature === 'adhoc' && (
              <LedgerSheet
                caption="What has been raised"
                note="An adhoc fee head charges no one until someone raises a charge against a named child. Each charge carries its own amount and reason, and the same fee head can be raised as often as the school needs."
                aside={
                  feeType && (
                    <Button asChild size="sm" variant="outline">
                      <Link href={`/fees/types/${feeType.id}/students`}>
                        <Users className="size-4" aria-hidden />
                        Open the register
                      </Link>
                    </Button>
                  )
                }
              >
                {!feeType ? (
                  <LedgerNote>
                    Create the head first. Charges can be raised on it as soon as it exists and has
                    its classes mapped.
                  </LedgerNote>
                ) : raised.count === 0 ? (
                  <LedgerNote>
                    <strong>Nothing raised under this head yet.</strong> That is not a gap — an
                    adhoc head sits idle until something happens that the school decides to charge
                    for. Open the register when it does.
                  </LedgerNote>
                ) : (
                  <LedgerNote tone="success">
                    <strong>{raised.count}</strong> charge{raised.count === 1 ? '' : 's'} raised this
                    session, {formatCurrency(raised.total)} in all.
                  </LedgerNote>
                )}
              </LedgerSheet>
            )}

            {/* Only on an existing head. There is nothing to retire on a head that
                has not been created, and a control that is present but inert is a
                question the reader has to answer before they can ignore it. */}
            {feeType && (
              <RetireFeeType
                id={feeType.id}
                name={feeType.name}
                archived={feeType.archived_at !== null}
                canEdit={canEdit}
              />
            )}
          </LedgerStack>

          <HeadSummary
            control={form.control}
            classes={classes}
            categories={categories}
            ledgers={ledgers}
            existing={Boolean(feeType)}
            archived={Boolean(feeType?.archived_at)}
            colour={(feeType?.colour ?? null) as FeeColour | null}
            takingUp={takingUp}
          />

          <LedgerFooter
            className="xl:col-span-2"
            label={feeType ? 'Save fee type' : 'Create fee type'}
            pending={pending}
            canEdit={canEdit}
            secondary={
              <Button type="button" variant="outline" onClick={() => router.push('/fees/types')}>
                Cancel
              </Button>
            }
          />
        </div>
      </form>
    </Form>
  );
}

/**
 * The head as it will actually behave, recomputed as the form is typed.
 *
 * ── Why a summary and not a section index ──────────────────────────────────
 * Six sheets is not enough to get lost in; a jump list would be furniture. What
 * a person setting up a head genuinely cannot see is the *product* of twenty
 * controls spread over those six sheets — a mandatory head, ticked to four
 * classes, restricted to one fee category, paused, is a head that bills nobody,
 * and every one of those four facts is individually fine and on a different
 * card.
 *
 * So the rail reads the whole form back in one paragraph of facts, and ends on
 * the only question that matters after Save: does this head reach anyone. The
 * tile at its head closes the other loop — the Code field promises "two letters
 * on the tile and the receipt", and until now there was no tile to look at.
 *
 * Its own component, watching the whole form: `useWatch` with no `name` returns
 * every value and re-renders on every keystroke, which is exactly what a live
 * read-back wants and exactly what the form around it must not do. Kept out of
 * the parent, the cost is one small card re-rendering.
 */
function HeadSummary({
  control,
  classes,
  categories,
  ledgers,
  existing,
  archived,
  colour,
  takingUp,
}: {
  control: Control<FeeTypeInput>;
  classes: ClassOption[];
  categories: { id: string; name: string }[];
  ledgers: Pick<FeeLedgerRow, 'id' | 'name' | 'code' | 'ledger_group'>[];
  existing: boolean;
  archived: boolean;
  colour: FeeColour | null;
  takingUp: number;
}) {
  const values = useWatch({ control }) as Partial<FeeTypeInput>;

  const name = (values.name ?? '').trim();
  const nature = values.nature ?? 'mandatory';
  const classIds = values.class_ids ?? [];
  const categoryIds = values.category_ids ?? [];
  const active = values.is_active ?? true;

  /*
   * The hue this head will actually be painted in, in the order the server
   * settles it: what the picker holds, else what the record already carries,
   * else the one derived from the name. The last is the same derivation
   * `saveFeeType` makes, so the tile on this rail is the tile that ends up on
   * the grid rather than a stand-in for it — and picking a swatch repaints it
   * here, which is the only place the choice can be judged against its result.
   */
  const tile = (values.colour as FeeColour | undefined) ?? colour ?? autoFeeColour(name || 'fee');

  const classesReached =
    classes.length === 0
      ? 'This session has no classes'
      : classIds.length === 0
        ? 'No classes ticked'
        : classIds.length === classes.length
          ? `All ${classes.length} classes`
          : `${classIds.length} of ${classes.length} classes`;

  const categoriesReached =
    categories.length === 0
      ? 'Every student — no categories exist'
      : categoryIds.length === 0 || categoryIds.length === categories.length
        ? 'Every fee category'
        : `${categoryIds.length} of ${categories.length} categories`;

  const gender = values.applies_to_gender
    ? FEE_GENDER_LABELS[values.applies_to_gender as keyof typeof FEE_GENDER_LABELS]
    : null;

  const ledger = ledgers.find((row) => row.id === values.ledger_id) ?? null;

  /*
   * Every way this head can currently bill nobody, named.
   *
   * Listed rather than counted because the fixes are different — a head with no
   * classes needs the map opened, a paused one needs a switch, an optional one
   * with an empty roll needs a different screen entirely — and "this head bills
   * nobody" without saying which is a puzzle rather than a warning.
   */
  /*
   * Typed at the read: this is the schema's INPUT shape, so the box holds a string while it is being typed into and
   * null when it is cleared.
   */
  const ceiling = Number(values.max_amount ?? 0);

  const silent: string[] = [];
  if (archived) silent.push('it is retired');
  if (!active) silent.push('it is paused');
  if (classes.length === 0) silent.push('the session has no classes to map it to');
  else if (classIds.length === 0) silent.push('no class is ticked');
  if (nature === 'optional' && existing && takingUp === 0) silent.push('nobody is on its roll');
  /*
   * An adhoc head with nothing raised is NOT listed here.
   *
   * The rest of this list is configuration somebody forgot; an idle adhoc head
   * is a school that has had nothing to charge for, which is the ordinary case
   * and not a warning. Its own note below says what does put it on a bill.
   */

  return (
    <aside className="min-w-0 xl:sticky xl:top-[4.5rem]">
      {/* Painted in the head's own colour, at the two weights the grid uses: a
          full-strength rail down the edge and a wash behind the head band. The
          rail is not decoration here — it is the read-back's last claim. The
          card this form produces is found on the grid by its colour, and the
          only way to judge a swatch is against the thing it paints. */}
      <div className="relative overflow-hidden rounded-card border border-card-border bg-card pl-1.5 shadow-[var(--card-shadow)]">
        <span
          className={cn('absolute inset-y-0 left-0 w-1.5', FEE_RAIL[tile] ?? FEE_RAIL.sky)}
          aria-hidden
        />
        <div
          className={cn(
            'flex items-start gap-3 border-b border-border px-4 py-3.5',
            FEE_WASH[tile] ?? FEE_WASH.sky,
          )}
        >
          <span
            className={cn(
              'flex size-10 shrink-0 items-center justify-center rounded-lg text-sm font-semibold tracking-wide',
              FEE_TILE[tile] ?? FEE_TILE.sky,
            )}
            aria-hidden
          >
            {tileInitials(values.code ?? null, name)}
          </span>
          <div className="min-w-0 flex-1">
            <p
              className={cn(
                'truncate text-sm font-semibold',
                !name && 'text-muted-foreground italic',
              )}
            >
              {name || 'Unnamed head'}
            </p>
            <div className="mt-1 flex flex-wrap gap-1">
              <Badge variant={nature === 'mandatory' ? 'default' : 'secondary'}>
                {FEE_NATURE_LABELS[nature as keyof typeof FEE_NATURE_LABELS]}
              </Badge>
              {values.is_refundable_deposit && <Badge variant="info">Deposit</Badge>}
              {!active && <Badge variant="warning">Paused</Badge>}
              {archived && <Badge variant="destructive">Retired</Badge>}
            </div>
          </div>
        </div>

        <dl className="divide-y divide-border">
          <Fact label="Reaches">
            {classesReached}
            <span className="text-muted-foreground"> · {categoriesReached}</span>
            {gender && <span className="text-muted-foreground"> · {gender}</span>}
          </Fact>
          <Fact label="Charged">
            {nature === 'adhoc'
              ? 'Case by case, on a named child'
              : 'On the instalments its price list sets, each on its own due date'}
          </Fact>
          <Fact label="Parents">
            {values.show_in_parent_portal
              ? values.payable_online
                ? 'Shown, payable online'
                : 'Shown, pay at the office'
              : 'Hidden from parents'}
          </Fact>
          <Fact label="Books">{ledger ? ledger.name : 'Not mapped'}</Fact>
        </dl>

        {silent.length > 0 ? (
          <p className="border-t border-warning/40 bg-warning-subtle px-4 py-3 text-xs leading-relaxed text-warning-strong">
            <strong className="font-semibold">Bills nobody as it stands</strong> — {joinClauses(silent)}.
          </p>
        ) : nature === 'adhoc' ? (
          <p className="border-t border-border bg-info-subtle/40 px-4 py-3 text-xs leading-relaxed text-info-strong">
            Raised case by case, so it never joins a price list. Nothing here puts it on a bill —
            a charge on a named child does, from the register.{' '}
            {ceiling > 0
              ? `No one charge may exceed ${formatCurrency(ceiling)}.`
              : 'No ceiling is set, so any figure may be raised.'}
          </p>
        ) : (
          <p className="border-t border-border bg-success-subtle/50 px-4 py-3 text-xs leading-relaxed text-success-strong">
            Ready to be priced. Put it on a fee structure and it starts billing the students above.
          </p>
        )}
      </div>
    </aside>
  );
}

/**
 * The colour swatches, watching the name.
 *
 * Its own component for the reason `HeadSummary` is one: the "Automatic" chip
 * has to show the hue the CURRENT name derives, which means watching a field
 * that changes on every keystroke. Kept out of the parent, the cost of that is
 * seven circles re-rendering rather than a form of twenty controls.
 */
function ColourRow({
  control,
  disabled,
  offerAuto,
}: {
  control: Control<FeeTypeInput>;
  disabled: boolean;
  /** Only when creating — on an existing head an empty field keeps the stored hue. */
  offerAuto: boolean;
}) {
  const name = useWatch({ control, name: 'name' }) ?? '';

  return (
    <ColourPicker
      control={control}
      name="colour"
      label="Tile colour"
      hideLabel
      disabled={disabled}
      auto={offerAuto ? autoFeeColour(name || 'fee') : undefined}
    />
  );
}

/** One read-back line: what the fact is about, then the fact. */
function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 px-4 py-2.5">
      <dt className="pt-px text-[0.65rem] font-medium tracking-[0.08em] text-muted-foreground uppercase">
        {label}
      </dt>
      <dd className="text-xs leading-relaxed">{children}</dd>
    </div>
  );
}

/** "a, b and c" — read out, because a comma-joined list of three reads as two. */
function joinClauses(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? '';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}
