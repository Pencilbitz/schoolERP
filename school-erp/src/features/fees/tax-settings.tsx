'use client';

import {
  BadgeCheck,
  CircleSlash,
  FileText,
  Info,
  Percent,
  ReceiptText,
  TriangleAlert,
} from '@/components/icon-set';
import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { SwitchField, TextField } from '@/components/shared/form-fields';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Form } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { saveFeeTax } from '@/features/fees/actions';
import { feeTaxSchema, type FeeTaxInput } from '@/features/fees/schema';
import { SettingsFooter, SettingsLede } from '@/features/fees/settings-chrome';
import {
  HEAD_TAX_MODE_LABELS,
  TAX_BASES,
  TAX_BASIS_HINTS,
  TAX_BASIS_LABELS,
  TAX_SPLIT_LABELS,
  TAX_SPLITS,
  rateForHead,
  taxComponents,
  taxOn,
  type HeadTaxMode,
  type TaxBasis,
  type TaxSettings,
  type TaxSplit,
} from '@/features/fees/tax-policy';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { handleActionResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/** A live head, with whatever answer it gives about tax. */
export interface TaxHead {
  id: string;
  name: string;
  mode: HeadTaxMode;
  percent: number | null;
}

/**
 * Fee Settings — Tax.
 *
 * ── Why this screen refuses to be a single percentage ──────────────────────
 * Because a school is not taxed as one thing. Tuition is exempt almost
 * everywhere; the bus, the hostel and the uniform counter are not. A screen
 * offering one rate for the whole module would be configured once, applied to
 * everything, and then quietly corrected by hand on every bill — which is how a
 * fee register ends up disagreeing with a tax return.
 *
 * So the rate is set here, and a head that already carries its own answer —
 * exempt, or its own rate — keeps it, and this screen reads those back rather
 * than pretending they do not exist. The answer is no longer edited on the
 * head's page; it is kept and still applied (0270).
 *
 * ── Why the sample bill is the main event ──────────────────────────────────
 * Four controls here interact, and no two of them can be understood apart:
 * a rate, whether the price list is before or after it, whether it prints as
 * one line or two halves, and an answer sitting on each head. A bursar setting
 * all four is holding an arithmetic problem in their head, and the first time
 * they find out they got it wrong is a parent at the counter.
 *
 * So the panel prints the bill. Real heads, real overrides, the school's own
 * words — worked through `rateForHead` and `taxOn`, the same functions that
 * charge a family, so it cannot drift from what the counter will do. Nothing in
 * it is saved; every keystroke on the left moves it.
 */
export function TaxSettingsForm({
  settings,
  heads,
  canEdit,
}: {
  settings: TaxSettings;
  /** Every live head, in the order the fee module lists them. */
  heads: TaxHead[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const overrides = heads.filter((head) => head.mode !== 'default');
  const withOwnRate = overrides.filter((head) => head.mode === 'custom').length;

  const form = useForm<FeeTaxInput>({
    resolver: zodResolver(feeTaxSchema),
    values: { ...settings, heads_with_own_rate: withOwnRate },
  });

  const enabled = useWatch({ control: form.control, name: 'enabled' }) ?? false;
  const basis = (useWatch({ control: form.control, name: 'basis' }) ?? 'exclusive') as TaxBasis;
  const split = (useWatch({ control: form.control, name: 'split' }) ?? 'single') as TaxSplit;
  const label = String(useWatch({ control: form.control, name: 'label' }) ?? 'GST');
  const registration = String(useWatch({ control: form.control, name: 'registration' }) ?? '');
  const rawPercent = Number(useWatch({ control: form.control, name: 'percent' }) ?? 0);
  const percent = Number.isFinite(rawPercent) ? rawPercent : 0;

  /** The rule as the form currently states it — what the preview is worked on. */
  const draft: TaxSettings = {
    ...settings,
    enabled,
    basis,
    split,
    label: label.trim() || 'GST',
    registration: registration.trim(),
    percent,
  };

  /**
   * The change the school is actually about to make.
   *
   * Switching an off rule on under the exclusive basis, or moving a live rule
   * from inclusive to exclusive, reprices every open bill in the school. It is
   * stated before saving, in those words — a settings screen that lets that
   * happen silently is one the bursar hears about from a parent.
   */
  const repricing =
    basis === 'exclusive' && enabled && !(settings.enabled && settings.basis === 'exclusive');

  function onSubmit(values: FeeTaxInput) {
    startTransition(async () => {
      const result = await saveFeeTax(values);
      if (handleActionResult(form, result, { successMessage: 'Tax settings saved.' })) {
        router.refresh();
      }
    });
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-4">
        <SettingsLede icon={Percent} title="What the school charges on top of a fee" canEdit={canEdit}>
          One rate for the school, followed by every head except any listed below. Off — how this ships —
          no bill, challan or receipt mentions tax at all, and nothing in the module changes.
        </SettingsLede>

        {/*
          Two columns, and the preview is the right-hand one rather than a card
          at the bottom. Every control on the left changes what the bill says,
          and a demonstration you have to scroll away from the switch to see is
          one nobody consults while deciding. It sticks, so it stays beside
          whichever control is being read.
        */}
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_23rem]">
          <div className="min-w-0 space-y-4">
            <Card className={cn(enabled && 'border-primary/45')}>
              <CardHeader>
                <CardTitle>The school&rsquo;s rule</CardTitle>
                <CardDescription>
                  Applied to every head that has not been given an answer of its own.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <SwitchField
                  control={form.control}
                  name="enabled"
                  label="Charge tax on fees"
                  description="If this is off, every figure below is ignored and no document prints a tax line. This is the on and off switch, not the rate. A school that has finished setting up but is not yet liable for tax should leave it off."
                  disabled={!canEdit}
                />

                <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_9rem]">
                  <TextField
                    control={form.control}
                    name="label"
                    label="What it is called"
                    placeholder="GST"
                    description="Printed on the bill and the receipt."
                    disabled={!canEdit || !enabled}
                  />
                  <TextField
                    control={form.control}
                    name="percent"
                    label="Rate (%)"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={100}
                    step="0.01"
                    disabled={!canEdit || !enabled}
                  />
                </div>

                {/*
                  The four rates a school in this market actually uses. Typed
                  out they are four keystrokes and a chance to type 1.8 for 18;
                  offered as chips they are one tap, and the set itself tells a
                  reader what shape of number belongs in the box.
                */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-muted-foreground">Common rates</span>
                  {[0, 5, 12, 18].map((rate) => (
                    <Button
                      key={rate}
                      type="button"
                      size="sm"
                      variant={percent === rate ? 'secondary' : 'outline'}
                      className="h-7 px-2.5 text-xs tabular-nums"
                      disabled={!canEdit || !enabled}
                      onClick={() =>
                        form.setValue('percent', rate, { shouldDirty: true, shouldValidate: true })
                      }
                    >
                      {rate}%
                    </Button>
                  ))}
                </div>

                <TextField
                  control={form.control}
                  name="registration"
                  label="Registration number"
                  placeholder="GSTIN"
                  description="Printed on documents. Leave it empty if the school does not have one. It is not required to charge a rate."
                  disabled={!canEdit || !enabled}
                />
              </CardContent>
            </Card>

            <Card className={cn(repricing && 'border-warning/50')}>
              <CardHeader>
                <CardTitle>Is the price list before tax, or after it?</CardTitle>
                <CardDescription>
                  The one choice on this page that changes what families owe. It asks what the
                  amounts already sitting in Fee Structures mean.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <Choice
                  value={basis}
                  options={TAX_BASES}
                  labels={TAX_BASIS_LABELS}
                  hints={TAX_BASIS_HINTS}
                  name="basis"
                  disabled={!canEdit || !enabled}
                  onChange={(next) => form.setValue('basis', next as TaxBasis, { shouldDirty: true })}
                />

                {repricing && (
                  <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-subtle/45 p-3 text-sm text-warning-strong">
                    <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                    <span>
                      <strong>This raises every open bill in the school.</strong> Saving adds{' '}
                      {shown(percent)}% to what each taxable head is worth, from the next page load,
                      on the fee card, the dues register, the counter and every challan issued after
                      it. Challans already handed to families keep the figure they were printed with.
                    </span>
                  </p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>How it prints</CardTitle>
                <CardDescription>
                  Whether a document shows one tax line or the two halves an intra-state invoice has
                  to carry.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <Choice
                  value={split}
                  options={TAX_SPLITS}
                  labels={TAX_SPLIT_LABELS}
                  hints={{
                    single: `One line reading “${draft.label} ${shown(percent)}%”. Right for a school taxed under a scheme with no central and state halves.`,
                    cgst_sgst:
                      'Two lines, each at half the rate, as an intra-state invoice must show. The halves always add back to exactly the tax charged.',
                  }}
                  name="split"
                  disabled={!canEdit || !enabled}
                  onChange={(next) => form.setValue('split', next as TaxSplit, { shouldDirty: true })}
                />

                <SwitchField
                  control={form.control}
                  name="apply_to_fines"
                  label="Tax late fees too"
                  description="Off by default, which is usually correct, because a penalty is not a supply. If you switch it on, a late fee is taxed at the same rate as its fee head. Switch it on only if your auditor has said to."
                  disabled={!canEdit || !enabled}
                />
              </CardContent>
            </Card>

            <SettingsFooter
              canEdit={canEdit}
              pending={pending}
              dirty={form.formState.isDirty}
              label="Save tax settings"
            />
          </div>

          {/*
            Both panels on the right are the same kind of thing: what the
            controls on the left actually mean. The roster belongs here rather
            than under the save button because it is the other half of the
            preview's answer — the bill shows four heads, and this says what the
            rest of them do.
          */}
          <div className="min-w-0 space-y-4 xl:sticky xl:top-4">
            <SampleBill settings={draft} heads={heads} />
            <Overrides heads={heads} overrides={overrides} enabled={enabled} />
          </div>
        </div>
      </form>
    </Form>
  );
}

/** A percentage as a person writes it: 5, 2.5, 18 — never 5.00 and never 2.50. */
function shown(value: number): string {
  return String(Number((Number.isFinite(value) ? value : 0).toFixed(2)));
}

/* -------------------------------------------------------------------------- */
/* The sample bill                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Heads a school that has not set any up yet can still be shown a bill with.
 *
 * The point of the panel is the arithmetic, and an empty panel on a new
 * school's screen teaches nothing at the moment somebody is deciding. These are
 * named as stand-ins so nobody mistakes them for their own heads.
 */
const STAND_IN: TaxHead[] = [
  { id: 'sample-tuition', name: 'Tuition fee', mode: 'default', percent: null },
  { id: 'sample-transport', name: 'Transport fee', mode: 'default', percent: null },
  { id: 'sample-exam', name: 'Examination fee', mode: 'default', percent: null },
];

/** How many heads the bill prints. Four is a bill; twenty is a spreadsheet. */
const SHOWN_HEADS = 4;

function SampleBill({ settings, heads }: { settings: TaxSettings; heads: TaxHead[] }) {
  /**
   * The price every head is put at.
   *
   * One figure rather than plausible different ones, because the reader is
   * checking the ARITHMETIC and equal rows make the tax column comparable at a
   * glance — an exempt head beside a taxed one is the whole point. Editable
   * because "what does it do to MY ₹4,500 term" is the question a bursar
   * actually has, and typing it is faster than doing the sum.
   */
  const [price, setPrice] = useState('1000');
  const amount = Math.max(0, Number(price) || 0);

  /*
   * Real heads win, and the ones carrying their own answer are pulled to the
   * front. A school with fifteen heads where the two interesting ones sort last
   * would see a preview of four identical rows and conclude the overrides do
   * nothing.
   */
  const shownHeads = useMemo(() => {
    const real = [...heads].sort((a, b) => Number(b.mode !== 'default') - Number(a.mode !== 'default'));
    return (real.length > 0 ? real : STAND_IN).slice(0, SHOWN_HEADS);
  }, [heads]);

  const usingStandIns = heads.length === 0;
  const hidden = Math.max(0, heads.length - shownHeads.length);

  const lines = shownHeads.map((head) => {
    const rate = rateForHead(settings, { tax_mode: head.mode, tax_percent: head.percent });
    // `taxOn` returns its own `rate`, and spreading it after would silently win.
    // They agree today; naming one of them keeps that from being load-bearing.
    return { head, ...taxOn(amount, rate, settings.basis), rate };
  });

  const fee = lines.reduce((sum, line) => sum + line.base, 0);
  const tax = lines.reduce((sum, line) => sum + line.tax, 0);
  const total = lines.reduce((sum, line) => sum + line.payable, 0);

  /*
   * The components are computed on ONE rate, so they are only shown when the
   * bill has one. A school charging 5% on transport and 18% on the shop cannot
   * print "CGST 2.5%" against a combined figure — that would be a false
   * statement about both, and the receipt printer withholds the rate for the
   * same reason.
   */
  const rates = [...new Set(lines.filter((line) => line.tax > 0).map((line) => line.rate))];
  const parts = rates.length === 1 ? taxComponents(settings, tax, rates[0]) : [];

  return (
    <Card className="relative gap-4 overflow-hidden">
      <span className="absolute inset-x-0 top-0 h-1 bg-primary" aria-hidden />
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <span className="flex size-7 items-center justify-center rounded-md border border-primary/35 bg-primary-subtle text-primary-subtle-foreground">
            <ReceiptText className="size-4" aria-hidden />
          </span>
          Sample bill
        </CardTitle>
        <CardDescription>
          {usingStandIns
            ? 'Three stand-in heads — this school has none set up yet.'
            : 'Your own heads, with the answers each of them gives.'}{' '}
          Worked through the same functions that charge a family. Nothing here is saved.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-border bg-muted/40 px-3 py-2.5">
          <Label htmlFor="sample-price" className="text-xs font-medium">
            Each head priced at
          </Label>
          <span className="text-xs text-muted-foreground" aria-hidden>
            ₹
          </span>
          <Input
            id="sample-price"
            className="h-7 w-24 bg-background text-xs tabular-nums"
            inputMode="numeric"
            value={price}
            onChange={(event) => setPrice(event.target.value)}
          />
        </div>

        {/* The document itself. Bordered and sectioned like the paper it stands
            in for, so it reads as a bill rather than as another settings card. */}
        <div className="overflow-hidden rounded-lg border border-border">
          <div className="flex items-center gap-2 border-b border-border bg-muted/40 px-3 py-2">
            <FileText className="size-3.5 text-muted-foreground" aria-hidden />
            <p className="text-xs font-semibold">Fee bill · one instalment</p>
          </div>

          <ul className="divide-y divide-border">
            {lines.map((line) => (
              <li key={line.head.id} className="flex items-start justify-between gap-3 px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm">{line.head.name}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {line.rate > 0 ? (
                      <>
                        {settings.label} {shown(line.rate)}%
                        {line.head.mode === 'custom' && ' · its own rate'}
                      </>
                    ) : line.head.mode === 'exempt' ? (
                      <span className="inline-flex items-center gap-1">
                        <CircleSlash className="size-3" aria-hidden />
                        exempt
                      </span>
                    ) : (
                      'not taxed'
                    )}
                  </p>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <p className="text-sm font-medium">{formatCurrency(line.payable)}</p>
                  {line.tax > 0 && (
                    <p className="text-xs text-muted-foreground">
                      {formatCurrency(line.base)} + {formatCurrency(line.tax)}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ul>

          <dl className="space-y-1 border-t border-border bg-muted/25 px-3 py-2.5 text-xs tabular-nums">
            <Row label="Fee" value={formatCurrency(fee)} />
            {tax > 0 &&
              (parts.length > 0 ? (
                parts.map((part) => (
                  <Row
                    key={part.label}
                    label={`${part.label} ${shown(part.percent)}%`}
                    value={formatCurrency(part.amount)}
                  />
                ))
              ) : (
                <Row label={`${settings.label} (mixed rates)`} value={formatCurrency(tax)} />
              ))}
            <div className="mt-1.5 flex items-baseline justify-between gap-3 border-t border-border pt-1.5 text-sm">
              <dt className="font-medium">The family pays</dt>
              <dd className="font-semibold">{formatCurrency(total)}</dd>
            </div>
          </dl>

          {settings.enabled && settings.registration && tax > 0 && (
            <p className="border-t border-border px-3 py-1.5 text-[0.7rem] text-muted-foreground">
              {settings.label} registration {settings.registration}
            </p>
          )}
        </div>

        {hidden > 0 && (
          <p className="text-xs text-muted-foreground">
            {hidden} more head{hidden === 1 ? '' : 's'} not shown — each is taxed by the same rule.
          </p>
        )}

        <Verdict settings={settings} fee={fee} total={total} tax={tax} />
      </CardContent>
    </Card>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/**
 * The one sentence the whole screen is for.
 *
 * A reader can check the figures above for themselves; what they cannot see in
 * a column of numbers is whether the price list they already have still means
 * what it used to. That is the difference between the two bases, and it is
 * stated as a consequence rather than as a definition.
 */
function Verdict({
  settings,
  fee,
  total,
  tax,
}: {
  settings: TaxSettings;
  fee: number;
  total: number;
  tax: number;
}) {
  if (!settings.enabled) {
    return (
      <p className="flex items-start gap-2 rounded-lg border border-border bg-muted/35 p-2.5 text-xs text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        Tax is off, so a bill shows the fee and nothing else. Everything on the left is recorded but
        charges nobody until the switch is on.
      </p>
    );
  }

  if (tax <= 0) {
    return (
      <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-subtle/45 p-2.5 text-xs text-warning-strong">
        <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        Tax is on, but nothing on this bill is taxed — the rate is zero, or every head shown is
        exempt. A bill would print a tax line of nothing.
      </p>
    );
  }

  const added = Math.round((total - fee) * 100) / 100;

  return (
    <p
      className={cn(
        'flex items-start gap-2 rounded-lg border p-2.5 text-xs',
        settings.basis === 'exclusive'
          ? 'border-warning/40 bg-warning-subtle/45 text-warning-strong'
          : 'border-success/40 bg-success-subtle/40 text-success-strong',
      )}
    >
      <BadgeCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      {settings.basis === 'exclusive' ? (
        <span>
          The price list holds {formatCurrency(fee)}, and the family is asked for{' '}
          {formatCurrency(total)} — <strong>{formatCurrency(added)} more</strong>. Every outstanding
          balance in the school moves by the same proportion.
        </span>
      ) : (
        <span>
          The family is asked for {formatCurrency(total)}, exactly what the price list says —{' '}
          <strong>nobody owes a rupee more</strong>. The bill simply discloses the{' '}
          {formatCurrency(tax)} of {settings.label} already inside it.
        </span>
      )}
    </p>
  );
}

/* -------------------------------------------------------------------------- */
/* Controls and the roster                                                    */
/* -------------------------------------------------------------------------- */

/**
 * A two-or-three way choice, as radio cards.
 *
 * Not a `SelectField`. Radix renders a controlled `<SelectValue />` blank until
 * the menu has been opened once in this app, which on a settings screen reads as
 * a half-configured page — and more to the point, each of these options needs a
 * sentence of consequence beside it that a dropdown cannot show until it is
 * open. The choice a school gets wrong here is expensive.
 */
function Choice<T extends string>({
  value,
  options,
  labels,
  hints,
  name,
  disabled,
  onChange,
}: {
  value: T;
  options: readonly T[];
  labels: Record<T, string>;
  hints: Record<T, string>;
  name: string;
  disabled: boolean;
  onChange: (next: string) => void;
}) {
  return (
    <RadioGroup value={value} onValueChange={onChange} disabled={disabled} className="gap-2">
      {/* The card is a <div> and its wording a SIBLING <label htmlFor>. It used
          to be a <label> that both wrapped the RadioGroupItem and named it by
          id: Radix renders that as a <button>, a <label> forwards activation to
          the control it wraps, and the two re-fire at each other until the main
          thread stops answering. */}
      {options.map((option) => (
        <div
          key={option}
          className={cn(
            'flex items-start gap-3 rounded-lg border p-3 transition-colors',
            value === option ? 'border-primary/50 bg-primary/5' : 'border-border hover:bg-muted/40',
            disabled && 'opacity-60 hover:bg-transparent',
          )}
        >
          <RadioGroupItem value={option} id={`${name}-${option}`} className="mt-0.5" />
          <label
            htmlFor={`${name}-${option}`}
            className={cn(
              'min-w-0 flex-1 space-y-0.5',
              disabled ? 'cursor-not-allowed' : 'cursor-pointer',
            )}
          >
            <span className="block text-sm font-medium text-foreground">{labels[option]}</span>
            <span className="block text-xs font-normal text-muted-foreground">{hints[option]}</span>
          </label>
        </div>
      ))}
    </RadioGroup>
  );
}

/**
 * The heads that do not follow the rule above.
 *
 * Read-only, and here on purpose. The rate is set on this screen and the
 * exceptions are kept on the heads, which means a bursar can configure 18% here
 * and be entirely wrong about what the school charges. Naming them — with the
 * count that DO follow the rule — is the difference between a settings screen
 * that states a policy and one that states a policy's actual reach.
 */
function Overrides({
  heads,
  overrides,
  enabled,
}: {
  heads: TaxHead[];
  overrides: TaxHead[];
  enabled: boolean;
}) {
  const following = heads.length - overrides.length;
  const exempt = overrides.filter((head) => head.mode === 'exempt').length;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Heads that answer for themselves</CardTitle>
        <CardDescription>
          An answer a head already carries keeps applying to every bill.{' '}
          {heads.length === 0
            ? 'No fee heads have been set up yet.'
            : `${following} of ${heads.length} follow the school’s rate${
                exempt > 0 ? `, ${exempt} ${exempt === 1 ? 'is' : 'are'} exempt` : ''
              }.`}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {overrides.length === 0 ? (
          <p className="flex items-start gap-2 text-sm text-muted-foreground">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
            {heads.length === 0
              ? 'Once heads exist, they follow the school’s rate.'
              : enabled
                ? 'Every head follows the school’s rate.'
                : 'Every head follows the school’s rate. Nothing is taxed while the switch above is off.'}
          </p>
        ) : (
          <dl className="divide-y divide-border text-sm">
            {overrides.map((head) => (
              <div
                key={head.id}
                className="flex items-center justify-between gap-4 py-2 first:pt-0 last:pb-0"
              >
                <dt className="min-w-0">
                  <Link
                    href={`/fees/types/${head.id}`}
                    className="truncate font-medium text-foreground underline-offset-2 hover:underline"
                  >
                    {head.name}
                  </Link>
                </dt>
                <dd className="shrink-0">
                  <Badge variant={head.mode === 'exempt' ? 'secondary' : 'outline'}>
                    {head.mode === 'exempt'
                      ? HEAD_TAX_MODE_LABELS.exempt
                      : `${shown(head.percent ?? 0)}%`}
                  </Badge>
                </dd>
              </div>
            ))}
          </dl>
        )}
      </CardContent>
    </Card>
  );
}
