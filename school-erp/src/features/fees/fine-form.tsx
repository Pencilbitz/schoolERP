'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  Ban,
  Calculator,
  Check,
  Plus,
  ReceiptIndianRupee,
  Target,
  TrendingUp,
  TriangleAlert,
  X,
} from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { saveFine } from '@/features/fees/actions';
import {
  FINE_KINDS,
  FINE_KIND_LABELS,
  FINE_KIND_NOTES,
  FINE_MAPPING_LABELS,
  FINE_TYPES,
  FINE_TYPE_LABELS,
  FINE_TYPE_NOTES,
  SLAB_MODES,
  SLAB_MODE_LABELS,
  SLAB_MODE_NOTES,
  feeFineSchema,
  type FeeFineInput,
} from '@/features/fees/schema';
import {
  LedgerFooter,
  LedgerNote,
  LedgerSelect,
  LedgerSheet,
  LedgerSlot,
  LedgerStack,
  LedgerText,
  LedgerToggle,
} from '@/features/fees/ui';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { formatCurrency } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { FeeFineRow } from '@/types/database';

import type { FineEditorData } from './fine-data';
import {
  FineClassRates,
  rateSaysSomething,
  type ClassRateValue,
} from './fine-class-rates';
import { FineMap, type FineMapValue } from './fine-map';
import { lateFeeFor } from './money';

/** One band of a climbing fine, as the editor holds it. */
interface Band {
  from_day: string;
  to_day: string;
  slab_type: 'fixed' | 'daily' | 'percent';
  value: string;
}

const BAND_LABELS: Record<Band['slab_type'], string> = {
  fixed: 'Flat ₹',
  daily: '₹ per day',
  percent: '% of what is open',
};

/**
 * The dates the worked example is computed against.
 *
 * Fixed rather than today's date, deliberately. An example computed from
 * `new Date()` renders one figure on the server and another in the browser the
 * moment the clock crosses midnight between them, and React calls that a
 * hydration error. It also makes the example move under a reader who is only
 * trying to compare two rules.
 */
const EXAMPLE_DUE = '2025-06-10';

/**
 * The days worth showing for a given slab table.
 *
 * The first day of each band and one day past its end, deduplicated and
 * trimmed — because those are the days where the two readings of a table
 * differ, and a fixed 1/7/30 can miss every one of them on a table of months.
 */
function slabMarks(bands: { from_day: string; to_day: string }[]): number[] {
  const marks = new Set<number>([1]);
  for (const band of bands) {
    const from = Number(band.from_day);
    if (Number.isFinite(from) && from >= 1) marks.add(from);
    const to = Number(band.to_day);
    if (Number.isFinite(to) && to >= 1) marks.add(to);
  }
  return [...marks].sort((a, b) => a - b).slice(0, 4);
}


function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * The fine editor.
 *
 * ── Three questions, in the order a school answers them ────────────────────
 * What is charged, how it climbs, and where it lands. The reference product
 * asks the last one first, on a screen of thirteen checkboxes per instalment,
 * with the arithmetic in a floating card off to the side — so a bursar picks
 * the classes before deciding what they are picking them for.
 *
 * ── Why the worked example is inside the sheet ─────────────────────────────
 * It is not decoration and it is not a preview: it is the same
 * `lateFeeFor` the engine charges with, on the values in the form. A school
 * reading "₹10 per day, capped at ₹500" cannot tell what a month late costs
 * without doing the arithmetic, and the whole class of mistake this screen
 * exists to prevent is a rule that means something other than what it looked
 * like. Computed here, it is checked before it is saved rather than in March.
 */
export function FineForm({ data }: { data: FineEditorData }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const { fine, classes, schedules, feeTypes, claims, settings, canEdit } = data;

  const [targets, setTargets] = useState<FineMapValue>(() =>
    Object.fromEntries(data.targets.map((row) => [row.classId, row.installmentIds])),
  );

  // Empty is not "unset" — it is the blanket rule, every head (0180). Held as
  // state rather than a form field for the same reason the map is: the picker
  // is a grid of toggles, not a control react-hook-form knows how to register.
  const [headIds, setHeadIds] = useState<string[]>(() => data.headIds);

  /**
   * What each class is charged, where it differs from the rule (0494).
   *
   * Held as state beside the map and the head list, for the same reason those
   * are: the control is a table of typed cells, not something react-hook-form
   * can register. Seeded from the rows on file, so a class nobody has touched
   * has no entry at all — which is the difference between "charged the rule"
   * and "charged nothing".
   */
  const [classRates, setClassRates] = useState<ClassRateValue>(() =>
    Object.fromEntries(
      data.classRates.map((row) => [
        row.class_id,
        {
          value: row.value === null ? '' : String(row.value),
          max: row.max_amount === null ? '' : String(row.max_amount),
          exempt: row.is_exempt,
        },
      ]),
    ),
  );

  const [bands, setBands] = useState<Band[]>(() =>
    data.slabs.map((slab) => ({
      from_day: String(slab.from_day),
      to_day: slab.to_day === null ? '' : String(slab.to_day),
      slab_type: slab.slab_type,
      value: String(slab.value),
    })),
  );

  const form = useForm<FeeFineInput>({
    resolver: zodResolver(feeFineSchema),
    defaultValues: {
      name: fine?.name ?? '',
      fine_kind: fine?.fine_kind ?? 'late',
      fine_type: fine?.fine_type ?? 'fixed',
      slab_mode: fine?.slab_mode ?? 'applicable',
      value: fine?.value ?? 0,
      mapping_mode: fine?.mapping_mode ?? (settings.charge_on === 'installment' ? 'installment' : 'fee_type'),
      grace_days: fine?.grace_days ?? 0,
      max_amount: fine?.max_amount ?? '',
      effective_from: fine?.effective_from ?? '',
      is_active: fine?.is_active ?? true,
    },
  });

  const kind = useWatch({ control: form.control, name: 'fine_kind' }) ?? 'late';
  const type = useWatch({ control: form.control, name: 'fine_type' }) ?? 'fixed';
  const slabMode = useWatch({ control: form.control, name: 'slab_mode' }) ?? 'applicable';
  const mode = useWatch({ control: form.control, name: 'mapping_mode' }) ?? 'fee_type';
  const value = Number(useWatch({ control: form.control, name: 'value' }) ?? 0);
  const grace = Number(useWatch({ control: form.control, name: 'grace_days' }) ?? 0);
  const ceiling = useWatch({ control: form.control, name: 'max_amount' });

  const percentish = type === 'percent' || type === 'daily_percent';
  const bounce = kind === 'cheque_bounce';

  // A bounce fine is charged once, by an event. Everything a delay needs —
  // per-day rates, slabs, grace, a start date, a map of instalments — is not
  // hidden from it out of tidiness: none of it would ever be read, and a field
  // the engine ignores is a promise the screen cannot keep.
  const types = bounce ? (['fixed', 'percent'] as const) : FINE_TYPES;

  /* ---- The worked example ------------------------------------------------ */

  const [sample, setSample] = useState('5000');

  const example = useMemo(() => {
    const outstanding = Number(sample);
    if (!Number.isFinite(outstanding) || outstanding <= 0) return null;

    // A row shaped exactly as the engine reads one, so the figures below are
    // the figures a family will be charged — not a second implementation of
    // the same rule, which is the drift every comment in this module warns of.
    const shaped = {
      id: 'preview',
      school_id: '',
      name: 'preview',
      fine_kind: 'late' as const,
      fine_type: type,
      slab_mode: slabMode,
      value,
      grace_days: grace,
      is_active: true,
      max_amount: ceiling === '' || ceiling === null || ceiling === undefined ? null : Number(ceiling),
      effective_from: null,
      mapping_mode: 'fee_type',
      created_at: '',
      archived_at: null,
      archived_by: null,
      // Never persisted — this row exists to be priced on screen, so it belongs
      // to no academic year and was carried from nothing.
      academic_session_id: null,
      carried_from_id: null,
    } satisfies FeeFineRow;

    const slabs = bands
      .filter((band) => band.from_day !== '')
      .map((band, index) => ({
        id: `preview-${index}`,
        school_id: '',
        fine_id: 'preview',
        from_day: Number(band.from_day),
        to_day: band.to_day === '' ? null : Number(band.to_day),
        slab_type: band.slab_type,
        value: Number(band.value) || 0,
        created_at: '',
      }));

    // Day one, inside the first band, and past the end of it — the three
    // questions a school asks of a slab table, and the ones where the two
    // readings of it disagree.
    const marks = type === 'slab' ? slabMarks(bands) : [1, 7, 30];

    return marks.map((days) => ({
      days,
      // Grace is added on top of the days late, so "1 day late" means one day
      // after the fine starts biting rather than one day after the due date —
      // which is what a reader comparing two rules with different grace
      // periods is actually asking.
      amount: lateFeeFor(shaped, EXAMPLE_DUE, outstanding, addDays(EXAMPLE_DUE, grace + days), {
        slabs,
      }),
    }));
  }, [sample, type, value, grace, ceiling, bands, slabMode]);

  /**
   * What a bounce charge comes to on a cheque of the sample amount.
   *
   * The same arithmetic `bounceReceipt` runs server-side when the bank returns
   * one — a flat amount, or a percentage of the cheque, held to the ceiling.
   */
  const bounceCharge = useMemo(() => {
    const cheque = Number(sample);
    if (!Number.isFinite(cheque) || cheque <= 0) return 0;

    const raw = type === 'percent' ? (cheque * value) / 100 : value;
    const cap = ceiling === '' || ceiling === null || ceiling === undefined ? null : Number(ceiling);
    const capped = cap === null ? raw : Math.min(raw, cap);
    return Math.max(0, Math.round(capped * 100) / 100);
  }, [sample, type, value, ceiling]);

  /**
   * Where the rule lands, as a sentence, recomputed as the toggles move.
   *
   * The configuration is spread over three sheets and a grid of a hundred and
   * thirty cells; the thing a school actually wants to know before saving is
   * one line — who does this charge? Built from the same state the save sends,
   * so it cannot describe a rule other than the one about to be written.
   */
  const reach = useMemo(() => {
    const heads =
      headIds.length === 0
        ? 'every fee head'
        : headIds.length === feeTypes.length
          ? 'every fee head'
          : feeTypes
              .filter((row) => headIds.includes(row.id))
              .map((row) => row.name)
              .join(', ');

    if (bounce) return `${heads}, on any cheque this school has returned`;

    if (mode === 'fee_type') return `${heads}, in every class that charges them`;

    const classCount = Object.keys(targets).length;
    if (classCount === 0) return 'nothing yet — no class has been picked';

    const classes = `${classCount} ${classCount === 1 ? 'class' : 'classes'}`;

    if (mode === 'class') return `${heads}, every instalment of ${classes}`;

    const lines = Object.values(targets).reduce((sum, list) => sum + list.length, 0);
    return `${heads}, on ${lines} ${lines === 1 ? 'instalment' : 'instalments'} across ${classes}`;
  }, [headIds, feeTypes, bounce, mode, targets]);

  /**
   * And what it does NOT charge, which the reach sentence cannot say.
   *
   * A spared class is inside the rule's reach by every other measure — it is
   * billed the head, it is named by the map — and is charged nothing. Left out,
   * "every fee head, in every class that charges them" would be a sentence the
   * rule contradicts three rows further down.
   */
  const sparedNames = useMemo(() => {
    const spared = classes.filter((klass) => classRates[klass.id]?.exempt);
    return spared.map((klass) => klass.name);
  }, [classes, classRates]);

  /**
   * What the school's own settings will do to the figures above.
   *
   * The rule is not the last word — `fine-policy.ts` reads four settings every
   * time a figure is computed, and a bursar reading "₹10 a day, uncapped" is
   * entitled to know that no family will be charged past ₹2,000 whatever this
   * says. Listed rather than folded into the numbers, because they apply per
   * student and this example is per line.
   */
  const caveats = bounce
    ? []
    : [
        settings.student_cap > 0
          ? `No student is charged more than ${formatCurrency(settings.student_cap)} of late fee in total, however many rules reach them.`
          : null,
        settings.skip_before_joining
          ? 'Dues that fell due before a child joined are spared.'
          : null,
        settings.stop_when_partly_paid
          ? 'A line with anything paid against it stops accruing.'
          : null,
      ].filter(Boolean);

  /**
   * The rule as a sentence a bursar can check without reading the fields.
   *
   * Written from the same values the example computes from, so a rule that says
   * one thing and charges another is visible in the two inches between them.
   */
  const formula = bounce
    ? type === 'percent'
      ? 'Fine = returned cheque × Percentage, once per bounce'
      : 'Fine = ₹ Amount, once per bounce'
    : type === 'slab'
      ? slabMode === 'applicable'
        ? 'Fine = the one band the overdue days fall into'
        : 'Fine = every band the delay passed through, each over its own days'
      : type === 'daily'
        ? 'Fine = ₹ Amount × days late'
        : type === 'daily_percent'
          ? 'Fine = what is open × Percentage × days late'
          : type === 'percent'
            ? 'Fine = what is open × Percentage'
            : 'Fine = ₹ Amount';

  /* ---- Bands ------------------------------------------------------------- */

  // Checked here as well as by the database (0178), because a school building a
  // four-band table should not have to press Save to learn that band two eats
  // band three.
  const overlap = useMemo(() => {
    const parsed = bands
      .map((band) => ({
        from: Number(band.from_day),
        to: band.to_day === '' ? Number.MAX_SAFE_INTEGER : Number(band.to_day),
      }))
      .filter((band) => Number.isFinite(band.from));

    for (let i = 0; i < parsed.length; i += 1) {
      for (let j = i + 1; j < parsed.length; j += 1) {
        if (parsed[i].from <= parsed[j].to && parsed[j].from <= parsed[i].to) return true;
      }
    }
    return false;
  }, [bands]);

  const openBand = bands.some((band) => band.to_day === '');

  function setBand(index: number, patch: Partial<Band>) {
    setBands((previous) =>
      previous.map((band, position) => (position === index ? { ...band, ...patch } : band)),
    );
  }

  /* ---- Save -------------------------------------------------------------- */

  function onSubmit(values: FeeFineInput) {
    const payload =
      values.mapping_mode === 'fee_type'
        ? []
        : Object.entries(targets).map(([classId, installmentIds]) => ({
            classId,
            installmentIds,
          }));

    const slabs =
      values.fine_type === 'slab'
        ? bands.map((band) => ({
            from_day: band.from_day,
            to_day: band.to_day,
            slab_type: band.slab_type,
            value: band.value,
          }))
        : [];

    // Only the classes somebody has actually said something about. An empty
    // draft is not an override — it is a class charged the rule, which is the
    // state every class is in until it is not, and writing it as a row would
    // leave a record that reads on the next load as an exception nobody made.
    const rates = Object.entries(classRates)
      .filter(([, draft]) => rateSaysSomething(draft))
      .map(([classId, draft]) => ({
        classId,
        value: draft.exempt ? '' : draft.value.trim(),
        max_amount: draft.exempt ? '' : draft.max.trim(),
        is_exempt: draft.exempt,
      }));

    startTransition(async () => {
      const result = await saveFine(
        fine?.id ?? null,
        { ...values, fee_type_ids: headIds },
        payload,
        slabs,
        rates,
      );
      if (handleActionResult(form, result, { successMessage: 'Fine rule saved.' })) {
        router.push('/fees/fines');
        router.refresh();
      }
    });
  }

  const mappedLines = Object.values(targets).reduce(
    (sum, list) => sum + Math.max(1, list.length),
    0,
  );

  /**
   * Whether this rule can reach a class at all.
   *
   * A head-mapped rule reaches every class that is billed the head, so the
   * answer is yes for all of them. A mapped rule reaches the classes it names
   * and no others — and pricing a class it does not name would be a figure
   * nothing ever reads, which is precisely the kind of setting this module
   * refuses to ship.
   */
  const ruleReachesClass = (classId: string) =>
    mode === 'fee_type' || bounce || classId in targets;

  /**
   * Priced apart and spared, counted separately.
   *
   * They were one number, and it read wrong in both directions: a school with
   * four re-priced classes and two spared ones was told "6 differ", which is
   * true and useless — the two facts have different consequences and the
   * sentence under the table already states them apart. A count that disagrees
   * with the sentence beneath it is a screen nobody trusts.
   */
  const ratedCount = Object.values(classRates).filter(
    (draft) => !draft.exempt && rateSaysSomething(draft),
  ).length;

  const sparedCount = Object.values(classRates).filter((draft) => draft.exempt).length;

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
        <LedgerStack>
          <LedgerSheet
            caption="What the rule charges"
            accent="rose"
            icon={<Ban className="size-4" aria-hidden />}
            note={
              bounce
                ? 'A bounce charge is put on the family the moment the returned cheque is recorded. It is an event, not a calculation, so changing this rule later does not change it.'
                : 'A late fee is computed from the due date and today. It is never stored, so correcting a rule corrects every figure it has produced.'
            }
          >
            <LedgerSlot label="What sets it off" hint={FINE_KIND_NOTES[kind]}>
              <div className="flex flex-wrap gap-1.5">
                {FINE_KINDS.map((key) => {
                  const on = kind === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      disabled={!canEdit}
                      onClick={() => {
                        form.setValue('fine_kind', key, { shouldDirty: true });
                        // A bounce fine cannot be per-day, slabbed, graced or
                        // mapped, and the database refuses all four. Reset them
                        // as the radio moves rather than letting the save fail
                        // on a field the reader can no longer see.
                        if (key === 'cheque_bounce') {
                          if (type !== 'fixed' && type !== 'percent') {
                            form.setValue('fine_type', 'fixed', { shouldDirty: true });
                          }
                          form.setValue('grace_days', 0, { shouldDirty: true });
                          form.setValue('mapping_mode', 'fee_type', { shouldDirty: true });
                          form.setValue('effective_from', '', { shouldDirty: true });
                          setBands([]);
                          setTargets({});
                        }
                      }}
                      className={cn(
                        'rounded-md border px-3.5 py-1.5 text-sm font-medium transition-colors',
                        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                        on
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border hover:bg-accent',
                      )}
                    >
                      {FINE_KIND_LABELS[key]}
                    </button>
                  );
                })}
              </div>
            </LedgerSlot>

            <LedgerText
              control={form.control}
              name="name"
              label="Name"
              hint="What the office calls it, and what a parent will see beside the charge."
              placeholder="e.g. Late payment — senior school"
              required
              disabled={!canEdit}
            />

            <LedgerSelect
              control={form.control}
              name="fine_type"
              label="How it is computed"
              hint={FINE_TYPE_NOTES[type]}
              options={types.map((key) => ({ label: FINE_TYPE_LABELS[key], value: key }))}
              // Radix leaves a controlled trigger EMPTY until its menu has been
              // opened once, and this is the field that decides whether the
              // figure beside it is rupees or per cent. A blank box there reads
              // as "nothing chosen" on a rule that is charging money today.
              showValue
              disabled={!canEdit}
            />

            {type !== 'slab' && (
              <LedgerText
                control={form.control}
                name="value"
                label={percentish ? 'Percentage' : 'Amount'}
                hint={
                  bounce
                    ? type === 'percent'
                      ? 'Of the returned cheque. Cap it below if a large cheque should not carry a large penalty.'
                      : 'Charged once per returned cheque, whatever it was for.'
                    : type === 'daily'
                      ? 'Charged for each day late. Set a ceiling below, or this reaches four figures by March.'
                      : type === 'daily_percent'
                        ? 'Of what is still open, for every day late.'
                        : type === 'percent'
                          ? 'Of what is still open on the line, taken once.'
                          : 'Charged once, whatever the delay.'
                }
                type="number"
                min={0}
                step="0.01"
                prefix={percentish ? undefined : '₹'}
                suffix={percentish ? '%' : undefined}
                width="sm"
                disabled={!canEdit}
              />
            )}

            {!bounce && (
              <LedgerText
                control={form.control}
                name="grace_days"
                label="Grace days"
                hint="Days after the due date before anything is charged. The fine starts on the day after the grace ends."
                type="number"
                min={0}
                width="xs"
                disabled={!canEdit}
              />
            )}

            <LedgerText
              control={form.control}
              name="max_amount"
              label="Ceiling"
              hint={
                bounce
                  ? 'The most this rule may charge for one returned cheque. Blank is uncapped.'
                  : 'The most this rule may charge on one instalment. Blank is uncapped — which on a per-day fine means it never stops.'
              }
              type="number"
              min={0}
              step="0.01"
              prefix="₹"
              width="sm"
              disabled={!canEdit}
            />

            {!bounce && (
              <LedgerText
                control={form.control}
                name="effective_from"
                label="Applies from"
                hint="Instalments that fell due before this date are never fined. Without it, saving a rule today invents arrears going back to April."
                type="date"
                width="sm"
                disabled={!canEdit}
              />
            )}

            <LedgerToggle
              control={form.control}
              name="is_active"
              label="In force"
              hint="Turned off, the rule stays on file and charges nothing from today. It does not unwind fines already collected."
              states={{ on: 'Charging', off: 'Dormant' }}
              disabled={!canEdit}
            />
          </LedgerSheet>

          {type === 'slab' && (
            <LedgerSheet
              caption="How it climbs"
              accent="amber"
              icon={<TrendingUp className="size-4" aria-hidden />}
              note="Day one is the first chargeable day. That is the due date plus the grace period above, not the due date itself."
              tone={overlap ? 'danger' : 'default'}
            >
              <LedgerSlot
                label="How the table is read"
                hint={SLAB_MODE_NOTES[slabMode]}
              >
                <div className="flex flex-wrap gap-1.5">
                  {SLAB_MODES.map((key) => {
                    const on = slabMode === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        disabled={!canEdit}
                        onClick={() => form.setValue('slab_mode', key, { shouldDirty: true })}
                        className={cn(
                          'rounded-md border px-3.5 py-1.5 text-sm font-medium transition-colors',
                          'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                          on
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border hover:bg-accent',
                        )}
                      >
                        {SLAB_MODE_LABELS[key]}
                      </button>
                    );
                  })}
                </div>
              </LedgerSlot>

              <LedgerSlot
                label="Bands"
                hint="Each band names the days it covers and what it charges over them. Leave the last band's end empty so a payment late enough still meets a rate."
              >
                <div className="space-y-2">
                  {bands.length === 0 && (
                    <p className="text-sm text-muted-foreground">
                      No bands yet. A slab rule with none charges nothing at all.
                    </p>
                  )}

                  {bands.map((band, index) => (
                    <div key={index} className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-muted-foreground">Days</span>
                      <Input
                        aria-label={`Band ${index + 1} first day`}
                        className="w-16"
                        inputMode="numeric"
                        value={band.from_day}
                        disabled={!canEdit}
                        onChange={(event) => setBand(index, { from_day: event.target.value })}
                      />
                      <span className="text-xs text-muted-foreground">to</span>
                      <Input
                        aria-label={`Band ${index + 1} last day`}
                        className="w-20"
                        inputMode="numeric"
                        placeholder="onwards"
                        value={band.to_day}
                        disabled={!canEdit}
                        onChange={(event) => setBand(index, { to_day: event.target.value })}
                      />

                      <Select
                        value={band.slab_type}
                        disabled={!canEdit}
                        onValueChange={(next) =>
                          setBand(index, { slab_type: next as Band['slab_type'] })
                        }
                      >
                        <SelectTrigger className="w-[11rem]" aria-label={`Band ${index + 1} charge`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {(Object.keys(BAND_LABELS) as Band['slab_type'][]).map((key) => (
                            <SelectItem key={key} value={key}>
                              {BAND_LABELS[key]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>

                      <Input
                        aria-label={`Band ${index + 1} value`}
                        className="w-24"
                        inputMode="decimal"
                        value={band.value}
                        disabled={!canEdit}
                        onChange={(event) => setBand(index, { value: event.target.value })}
                      />

                      {canEdit && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove band ${index + 1}`}
                          onClick={() =>
                            setBands((previous) =>
                              previous.filter((_, position) => position !== index),
                            )
                          }
                        >
                          <X className="size-4" aria-hidden />
                        </Button>
                      )}
                    </div>
                  ))}

                  {canEdit && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setBands((previous) => [
                          ...previous,
                          {
                            // Starts the day after the last band ends, which is
                            // what a school is about to type anyway.
                            from_day: String(
                              previous.reduce(
                                (max, band) => Math.max(max, Number(band.to_day || band.from_day) || 0),
                                0,
                              ) + 1,
                            ),
                            to_day: '',
                            slab_type: 'daily',
                            value: '',
                          },
                        ])
                      }
                    >
                      <Plus className="size-4" aria-hidden />
                      Add a band
                    </Button>
                  )}
                </div>
              </LedgerSlot>

              {overlap && (
                <LedgerNote tone="danger" icon={<TriangleAlert className="size-4" aria-hidden />}>
                  Two bands cover the same day. A day covered twice has two answers, and the
                  database will refuse this — fix the ranges before saving.
                </LedgerNote>
              )}

              {bands.length > 0 && !openBand && (
                <LedgerNote tone="warning">
                  Every band has an end, so a payment later than the last one is charged nothing.
                  Leave the final band&rsquo;s end empty if that is not what you mean.
                </LedgerNote>
              )}
            </LedgerSheet>
          )}

          <LedgerSheet
            caption="Where it lands"
            accent="sky"
            icon={<Target className="size-4" aria-hidden />}
            note={
              bounce
                ? 'A returned cheque has no instalment to be late on, so a bounce fine attaches to a head. The charge lands on whichever line the cheque was paying.'
                : settings.charge_on === 'installment'
                  ? 'This school maps fines to instalments and classes. Every line may carry one rule and no more.'
                  : 'This school maps fines to fee heads. To map by instalment or class, change the method under Settings — it locks once rules exist. Charging some classes more than others needs none of that: price them below.'
            }
          >
            <LedgerSlot label="Attach this rule to">
              <div className="flex flex-wrap gap-1.5">
                {(bounce ? (['fee_type'] as const) : (['fee_type', 'installment', 'class'] as const)).map((key) => {
                  // The school-wide method decides what may be authored. The
                  // engine always reads what is actually mapped, so this is a
                  // gate on writing rather than a reinterpretation of them.
                  const allowed = bounce
                    ? key === 'fee_type'
                    : key === 'fee_type'
                      ? settings.charge_on === 'fee_type'
                      : settings.charge_on === 'installment';
                  const on = mode === key;

                  return (
                    <button
                      key={key}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      disabled={!canEdit || !allowed}
                      onClick={() => form.setValue('mapping_mode', key, { shouldDirty: true })}
                      className={cn(
                        'rounded-md border px-3.5 py-1.5 text-sm font-medium transition-colors',
                        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                        !allowed
                          ? 'cursor-not-allowed border-dashed border-border text-muted-foreground/60'
                          : on
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border hover:bg-accent',
                      )}
                    >
                      {FINE_MAPPING_LABELS[key]}
                    </button>
                  );
                })}
              </div>
            </LedgerSlot>

            {/*
              Heads are a LIST, and an empty one means every head (0180).
              Checkboxes rather than a select, because the question a school
              actually answers is "which of these do we fine?" — and a select
              showing one head hides the four it is not charging.

              Shown in every mapping mode: a rule on instalment 2 of the senior
              classes may perfectly well charge tuition and not transport, and
              that narrowing has nowhere else to live.
            */}
            <LedgerSlot
              label="Fee heads"
              hint={
                headIds.length === 0
                  ? 'None ticked means EVERY head — the blanket rule, and the common case. Tick heads to charge only those.'
                  : `Charged on ${headIds.length} of ${feeTypes.length} heads. Clear them all for a blanket rule across every head.`
              }
            >
              <div className="space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {feeTypes.map((row) => {
                    const on = headIds.includes(row.id);
                    return (
                      <button
                        key={row.id}
                        type="button"
                        role="checkbox"
                        aria-checked={on}
                        disabled={!canEdit}
                        onClick={() =>
                          setHeadIds((previous) =>
                            previous.includes(row.id)
                              ? previous.filter((id) => id !== row.id)
                              : [...previous, row.id],
                          )
                        }
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-medium transition-colors',
                          'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                          on
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border hover:bg-accent',
                        )}
                      >
                        {on && <Check className="size-3.5" aria-hidden />}
                        {row.name}
                      </button>
                    );
                  })}
                </div>

                {canEdit && feeTypes.length > 0 && (
                  <div className="flex gap-3 text-xs font-medium">
                    <button
                      type="button"
                      className="text-primary-strong hover:underline"
                      onClick={() => setHeadIds(feeTypes.map((row) => row.id))}
                    >
                      Select all
                    </button>
                    <button
                      type="button"
                      className="text-primary-strong hover:underline"
                      onClick={() => setHeadIds([])}
                    >
                      Every head (clear)
                    </button>
                  </div>
                )}
              </div>
            </LedgerSlot>

            {mode === 'fee_type' ? null : (
              <LedgerSlot
                label={mode === 'class' ? 'Classes' : 'Instalments'}
                hint={
                  mode === 'class'
                    ? 'Every instalment of the classes picked here.'
                    : 'The exact lines this rule charges. Nothing else is fined by it.'
                }
              >
                <FineMap
                  mode={mode}
                  classes={classes}
                  schedules={schedules}
                  claims={claims}
                  value={targets}
                  onChange={setTargets}
                  disabled={!canEdit}
                />
              </LedgerSlot>
            )}

            {mode !== 'fee_type' && Object.keys(targets).length === 0 && (
              <LedgerNote tone="warning">
                This rule reaches nothing yet, so it will charge nobody. Pick the lines it applies
                to above.
              </LedgerNote>
            )}
          </LedgerSheet>

          {/*
            Class-wise rates.
            After the map, because a school picks the classes before it prices
            them — and before the worked example, because the example is the
            check on everything above it.
          */}
          <LedgerSheet
            caption="What each class pays"
            accent="violet"
            icon={<ReceiptIndianRupee className="size-4" aria-hidden />}
            note={
              bounce
                ? 'One bounce charge, and the classes that are charged something else for it. A returned cheque has no instalment, but the family still belongs to a class.'
                : 'One rule, and the classes that are charged something else by it. A class left alone is charged the rule — which is what almost every class means.'
            }
            aside={
              <span className="text-xs text-muted-foreground tabular-nums">
                {[
                  ratedCount > 0 ? `${ratedCount} of ${classes.length} priced apart` : null,
                  sparedCount > 0 ? `${sparedCount} spared` : null,
                ]
                  .filter(Boolean)
                  .join(' · ') ||
                  `${classes.length} ${classes.length === 1 ? 'class' : 'classes'}, one rate`}
              </span>
            }
          >
            {classes.length === 0 ? (
              <LedgerNote tone="warning">
                This academic year has no classes yet, so there is nothing to price differently.
                Add the classes first and this table fills itself.
              </LedgerNote>
            ) : (
              <LedgerSlot
                label="Rate by class"
                hint="Leave a class blank to charge it the rule. Type over it to change the amount, or use the circle to spare it entirely."
              >
                <FineClassRates
                  classes={classes}
                  rule={{
                    fine_type: type,
                    value,
                    max_amount:
                      ceiling === '' || ceiling === null || ceiling === undefined
                        ? null
                        : Number(ceiling),
                  }}
                  slabCount={bands.length}
                  value={classRates}
                  onChange={setClassRates}
                  reaches={ruleReachesClass}
                  mapped={(classId) => classId in targets}
                  bounce={bounce}
                  disabled={!canEdit}
                />
              </LedgerSlot>
            )}
          </LedgerSheet>

          {/* The worked example: same function, same arithmetic, real figures. */}
          <LedgerSheet
            caption="What that comes to"
            accent="emerald"
            icon={<Calculator className="size-4" aria-hidden />}
            note="Computed by the same code that charges it, on the values above."
          >
            <LedgerSlot label="Who it charges">
              <p className={cn('text-sm', Object.keys(targets).length === 0 && mode !== 'fee_type' && !bounce && 'text-warning-strong')}>
                {reach}
              </p>
              {sparedNames.length > 0 && (
                <p className="mt-1 text-sm text-muted-foreground">
                  Except {sparedNames.join(', ')} — not fined by this rule at all.
                </p>
              )}
            </LedgerSlot>

            <LedgerSlot label="The rule, in one line">
              <div className="space-y-2">
                <p className="rounded-md border border-border bg-surface px-3 py-2 font-mono text-sm">
                  {formula}
                </p>

                {type === 'slab' && bands.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {bands.map((band, index) => (
                      <span
                        key={index}
                        className="rounded-sm bg-info-subtle/60 px-2 py-0.5 text-xs font-medium text-info-strong tabular-nums"
                      >
                        S{index + 1} · {band.from_day || '?'}–{band.to_day || 'onwards'} ·{' '}
                        {BAND_LABELS[band.slab_type]} {band.value || '0'}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </LedgerSlot>

            <LedgerSlot
              label={bounce ? 'On a cheque of' : 'On an instalment of'}
              hint={
                bounce
                  ? 'Change the figure to see the charge against a cheque your school actually takes.'
                  : 'Change the figure to see the rule against a bill your school actually raises.'
              }
            >
              <Input
                aria-label="Sample outstanding amount"
                className="w-32"
                inputMode="decimal"
                value={sample}
                onChange={(event) => setSample(event.target.value)}
              />
            </LedgerSlot>

            <div
              className={cn(
                'grid gap-px bg-border',
                bounce ? 'sm:grid-cols-1' : 'sm:grid-cols-3',
              )}
            >
              {bounce ? (
                <div className="bg-card px-5 py-3">
                  <p className="text-[0.7rem] font-semibold tracking-[0.1em] text-muted-foreground uppercase">
                    On a returned cheque of {formatCurrency(Number(sample) || 0)}
                  </p>
                  <p className="mt-1 text-xl font-semibold tabular-nums">
                    {formatCurrency(bounceCharge)}
                  </p>
                </div>
              ) : (
                (example ?? []).map((row) => (
                  <div key={row.days} className="bg-card px-5 py-3">
                    <p className="text-[0.7rem] font-semibold tracking-[0.1em] text-muted-foreground uppercase">
                      {row.days} {row.days === 1 ? 'day' : 'days'} late
                    </p>
                    <p
                      className={cn(
                        'mt-1 text-xl font-semibold tabular-nums',
                        row.amount === 0 && 'text-muted-foreground',
                      )}
                    >
                      {formatCurrency(row.amount)}
                    </p>
                  </div>
                ))
              )}
            </div>

            {example === null && (
              <LedgerNote tone="warning">
                Give a sample instalment amount to see what this rule charges.
              </LedgerNote>
            )}

            {/*
              The figures above are the RULE's. A class charged something else
              is charged something else, and an example that did not say so
              would be read as the answer for the whole school — which is the
              one misreading this whole screen is built to prevent.
            */}
            {ratedCount > 0 && (
              <LedgerNote tone="info">
                <span className="font-medium">These are the rule&rsquo;s figures. </span>
                {ratedCount} {ratedCount === 1 ? 'class is' : 'classes are'} charged a different
                rate — the table above says what each of them pays.
              </LedgerNote>
            )}

            {caveats.length > 0 && (
              <LedgerNote tone="info">
                <span className="font-medium">This school&rsquo;s settings also apply. </span>
                {caveats.join(' ')}
              </LedgerNote>
            )}

            <p className="px-5 py-3 text-xs leading-relaxed text-muted-foreground">
              {bounce ? (
                <>
                  Charged once, when the returned cheque is recorded on the receipt register. The
                  figure is stamped on the family at that moment — raising this rule later does not
                  restate a charge already made.
                </>
              ) : (
                <>
                  Counted from the first chargeable day, so the grace period is already taken off.
                  {grace > 0 &&
                    ` With ${grace} grace ${grace === 1 ? 'day' : 'days'}, "1 day late" is ${grace + 1} days after the due date.`}
                </>
              )}
            </p>
          </LedgerSheet>

          <LedgerFooter
            label={fine ? 'Save fine rule' : 'Create fine rule'}
            pending={pending}
            canEdit={canEdit}
            status={
              [
                mode === 'fee_type'
                  ? null
                  : `${Object.keys(targets).length} ${
                      Object.keys(targets).length === 1 ? 'class' : 'classes'
                    }${mode === 'installment' ? `, ${mappedLines} lines` : ''}`,
                ratedCount > 0 ? `${ratedCount} priced apart` : null,
                sparedCount > 0 ? `${sparedCount} spared` : null,
              ]
                .filter(Boolean)
                .join(' · ') || undefined
            }
            secondary={
              <Button type="button" variant="outline" onClick={() => router.push('/fees/fines')}>
                Cancel
              </Button>
            }
          />
        </LedgerStack>
      </form>
    </Form>
  );
}
