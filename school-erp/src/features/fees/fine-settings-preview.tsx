'use client';

import { CalendarClock, Check, CircleSlash, Info, Scissors, X } from '@/components/icon-set';
import { useMemo, useState } from 'react';

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { capStudentFines, fineStartsOn, type FineSettings } from '@/features/fees/fine-policy';
import { daysLate, lateFeeFor } from '@/features/fees/money';
import type { FineDueDateInput } from '@/features/fees/schema';
import { formatCurrency, formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { FeeFineDueDateRow, FeeFineRow, FeeFineSlabRow } from '@/types/database';

/**
 * The settings screen, worked on one student.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * Four switches and a per-head date table are each defensible on their own and
 * together describe a bill nobody on this screen can picture. "Spare dues that
 * fell due before the child joined", "stop once something has been paid",
 * "₹2,000 ceiling", "transport counts from the 25th" — a bursar setting all
 * four is holding an arithmetic problem in their head, and the first time they
 * find out they got it wrong is a parent at the counter in March.
 *
 * So the panel does the arithmetic, on the draft — not on what is saved. Every
 * keystroke in the forms to the left moves these figures.
 *
 * ── Why it may be worked on a real rule ────────────────────────────────────
 * The rules and the switches above them are now one screen, so the register is
 * sitting six inches away and the panel can charge with a rule the school
 * actually wrote rather than only with a stand-in. "What does MY late fee come
 * to under this ceiling" is the question a bursar has, and a sample rule can
 * only answer the shape of it.
 *
 * What the panel deliberately does NOT do is check the rule's reach. Whether
 * that rule lands on this line is the register's column and the allocation
 * screen's whole subject; here it is assumed to land, because the reader is
 * asking what it charges and what the settings take off.
 *
 * ── It is not a second implementation ──────────────────────────────────────
 * `fineStartsOn`, `lateFeeFor` and `capStudentFines` are the functions the
 * engine charges with, called here on a row shaped as the engine reads one. A
 * panel that re-derived the arithmetic would eventually disagree with the bill.
 *
 * ── Why a fixed student and a fixed today ──────────────────────────────────
 * The reader is checking the SETTINGS, not the data. A scenario that shifted
 * with the calendar would give two people reading the same configuration two
 * different answers, and neither could quote it to the other. The one variable
 * is the stand-in rule's daily rate, because that is the number a school knows
 * off by heart and wants to see its own value of.
 */

/** The day the example is worked on. Fixed, so two readers see one answer. */
const TODAY = '2025-11-30';

/** The day the sample child was admitted — after instalment I, before II. */
const JOINED_ON = '2025-10-01';

/** The picker's value for the stand-in rule, which has no id of its own. */
const SAMPLE = 'sample';

/**
 * Three overdue lines, chosen so each setting has exactly one line to act on.
 *
 * I fell due before the child joined; II has a part payment against it; III is
 * plainly, uncontroversially late. A reader flipping one switch sees one line
 * move, which is the only way to tell four settings apart.
 */
const LINES = [
  { key: 'i', label: 'Instalment I', head: 0, dueOn: '2025-07-10', open: 5000, paid: 0 },
  { key: 'ii', label: 'Instalment II', head: 0, dueOn: '2025-10-10', open: 4000, paid: 1200 },
  { key: 'iii', label: 'Instalment III', head: 1, dueOn: '2025-11-10', open: 2000, paid: 0 },
] as const;

/** A stand-in for a school that has not written its fee heads yet. */
const FALLBACK_HEAD = { id: '', name: 'Tuition' };

/** A rule the school actually wrote, with the bands the engine needs to read it. */
export interface FinePreviewRule {
  fine: FeeFineRow;
  slabs: FeeFineSlabRow[];
}

/**
 * The two heads the example is worked on.
 *
 * It reads as a school's own if the heads are the ones it would have picked —
 * tuition for the ordinary line, transport for the one a school actually moves
 * the date on. Falling back to whatever exists, and then to a stand-in, because
 * a school with no heads yet still deserves the worked example: it is the
 * SETTINGS being explained, and the head names are only labels here.
 */
export function previewHeads(heads: { id: string; name: string }[]) {
  const named = (needle: string) =>
    heads.find((head) => head.name.toLowerCase().includes(needle));

  const first = named('tuition') ?? heads[0] ?? FALLBACK_HEAD;
  const second = named('transport') ?? heads.find((head) => head.id !== first.id) ?? first;

  return [first, second] as const;
}

/** The draft date rule as the engine's row, or nothing when it is the default. */
function asDateRow(rule: FineDueDateInput | undefined): FeeFineDueDateRow | null {
  if (!rule || rule.mode === 'installment') return null;

  return {
    id: 'preview',
    school_id: '',
    fee_type_id: rule.fee_type_id,
    mode: rule.mode as 'offset' | 'day_of_month' | 'fixed',
    offset_days: Number(rule.offset_days) || 0,
    day_of_month: Number(rule.day_of_month) || 1,
    fixed_date: (rule.fixed_date as string) || null,
    created_at: '',
    updated_at: '',
  } satisfies FeeFineDueDateRow;
}

/**
 * The stand-in rule: a plain daily late fee with no cap of its own, so every
 * figure the panel shows is the school's SETTINGS talking and not the rule's.
 */
function sampleRule(perDay: number): FeeFineRow {
  return {
    id: 'preview',
    school_id: '',
    name: 'Sample rule',
    fine_kind: 'late',
    fine_type: 'daily',
    slab_mode: 'applicable',
    value: Number.isFinite(perDay) && perDay > 0 ? perDay : 0,
    grace_days: 0,
    is_active: true,
    max_amount: null,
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
}

/** What a rule charges, in the words the register uses for the same row. */
function describeRule(fine: FeeFineRow, bands: number): string {
  const charge =
    fine.fine_type === 'slab'
      ? `${bands} ${bands === 1 ? 'band' : 'bands'}`
      : fine.fine_type === 'percent'
        ? `${fine.value}% of what is open`
        : fine.fine_type === 'daily_percent'
          ? `${fine.value}% of what is open, per day`
          : fine.fine_type === 'daily'
            ? `${formatCurrency(Number(fine.value))} a day`
            : formatCurrency(Number(fine.value));

  const parts = [charge];
  if (fine.grace_days > 0) parts.push(`${fine.grace_days} days’ grace`);
  parts.push(
    fine.max_amount === null
      ? 'no cap of its own'
      : `capped at ${formatCurrency(Number(fine.max_amount))} a line`,
  );

  return parts.join(' · ');
}

export function FineSettingsPreview({
  settings,
  dueDates,
  heads,
  rules = [],
}: {
  /** The draft, not the saved row — this panel is answering "what if". */
  settings: FineSettings;
  /** The date editor's draft, keyed by head. */
  dueDates: Record<string, FineDueDateInput>;
  heads: { id: string; name: string }[];
  /**
   * Live late-fee rules the reader may work the example on. Bounce rules are
   * left out upstream: they are not charged off a due date, so there is nothing
   * for a date table or a "days late" column to say about them.
   */
  rules?: FinePreviewRule[];
}) {
  const [rate, setRate] = useState('10');
  const [pick, setPick] = useState<string>(SAMPLE);

  const chosen = rules.find((row) => row.fine.id === pick) ?? null;

  // Memoised so the card below names the same head the worked example does. A
  // panel explaining a setting with one head and demonstrating it with another
  // is two examples, and the reader has to reconcile them.
  const [headA, headB] = useMemo(() => previewHeads(heads), [heads]);

  const worked = useMemo(() => {
    const fine = chosen?.fine ?? sampleRule(Number(rate));
    const slabs = chosen?.slabs ?? [];

    const rows = LINES.map((line) => {
      const head = line.head === 0 ? headA : headB;
      const dateRow = asDateRow(dueDates[head.id]);
      const startsOn = fineStartsOn(line.dueOn, dateRow);

      // Both figures, so the panel can show what the settings took off rather
      // than only what survived them.
      const gross = lateFeeFor(fine, startsOn, line.open, TODAY, { slabs });
      const kept = lateFeeFor(fine, startsOn, line.open, TODAY, {
        slabs,
        paid: line.paid,
        stopWhenPartlyPaid: settings.stop_when_partly_paid,
        joinedOn: settings.skip_before_joining ? JOINED_ON : null,
      });

      const spared = settings.skip_before_joining && !!startsOn && startsOn < JOINED_ON;

      return {
        ...line,
        head,
        startsOn,
        moved: dateRow !== null && startsOn !== line.dueOn,
        days: daysLate(startsOn, fine.grace_days ?? 0, TODAY),
        gross,
        kept,
        spared,
        stopped: !spared && settings.stop_when_partly_paid && line.paid > 0,
      };
    });

    // Lines are handed to the ceiling in due-date order, which is the order the
    // engine spends it in — oldest debt first.
    const held = capStudentFines(
      rows.map((row) => row.kept),
      settings.student_cap,
    );

    return rows.map((row, index) => ({ ...row, final: held[index] }));
  }, [rate, chosen, dueDates, settings, headA, headB]);

  const charged = worked.reduce((sum, row) => sum + row.final, 0);
  const before = worked.reduce((sum, row) => sum + row.gross, 0);
  const trimmed = Math.round((before - charged) * 100) / 100;

  // A real rule dated from next April charges nothing on a November example,
  // and a panel of three zeroes with no explanation reads as a broken panel.
  const dormant =
    chosen && before === 0
      ? chosen.fine.effective_from && chosen.fine.effective_from > LINES[2].dueOn
        ? `This rule takes effect from ${formatDate(chosen.fine.effective_from)}, after every line in the example.`
        : chosen.fine.fine_type === 'slab' && chosen.slabs.length === 0
          ? 'This rule is a slab rule with no bands written yet, so it charges nothing.'
          : 'This rule charges nothing on the example — check its rate and its grace period.'
      : null;

  return (
    <div className="space-y-4">
      <Card className="relative gap-4 overflow-hidden">
        <span className="absolute inset-x-0 top-0 h-1 bg-primary" aria-hidden />
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <span className="flex size-7 items-center justify-center rounded-md border border-primary/35 bg-primary-subtle text-primary-subtle-foreground">
              <Info className="size-4" aria-hidden />
            </span>
            Live preview
          </CardTitle>
          <CardDescription>
            One student, three overdue lines, worked through the same functions that charge a
            family. It moves as you change the settings — nothing here is saved.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-3">
          <div className="space-y-2 rounded-lg border border-dashed border-border bg-muted/40 px-3 py-2.5">
            <div className="flex items-center gap-2">
              <span className="shrink-0 text-xs font-medium text-foreground">Charge with</span>
              <Select value={pick} onValueChange={setPick}>
                <SelectTrigger className="h-8 flex-1 bg-background text-xs" aria-label="Rule to work the example on">
                  {/* The label is passed rather than left to `SelectValue` to
                      read it off the selected item: until the menu has been
                      opened once, nothing has registered its text and the
                      trigger renders blank. */}
                  <SelectValue>
                    {chosen ? chosen.fine.name : 'A stand-in daily rule'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={SAMPLE}>A stand-in daily rule</SelectItem>
                  {rules.map((row) => (
                    <SelectItem key={row.fine.id} value={row.fine.id}>
                      {row.fine.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {chosen ? (
              <p className="text-xs text-muted-foreground">
                {describeRule(chosen.fine, chosen.slabs.length)}. Whether it reaches these lines is
                its own map’s business — here it is assumed to.
              </p>
            ) : (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-muted-foreground">
                <span aria-hidden>₹</span>
                <Input
                  aria-label="Stand-in rule — rupees a day"
                  className="h-7 w-16 bg-background text-xs"
                  inputMode="numeric"
                  value={rate}
                  onChange={(event) => setRate(event.target.value)}
                />
                <span>a day, no cap of its own — so every figure below is the settings talking.</span>
              </div>
            )}

            <p className="text-[0.7rem] text-muted-foreground">Worked as at {formatDate(TODAY)}.</p>
          </div>

          {dormant && (
            <p className="rounded-lg border border-warning/45 bg-warning-subtle/40 px-3 py-2 text-xs text-warning-strong">
              {dormant}
            </p>
          )}

          <div className="rounded-lg border border-border">
            <div className="flex items-baseline justify-between gap-3 border-b border-border bg-muted/40 px-3 py-2">
              <p className="text-sm font-semibold">Aarav Sharma</p>
              <p className="text-xs text-muted-foreground">
                Class VI · B · admitted {formatDate(JOINED_ON)}
              </p>
            </div>

            <ul className="divide-y divide-border">
              {worked.map((row) => (
                <li key={row.key} className="space-y-1.5 px-3 py-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {row.label} · {row.head.name}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {formatCurrency(row.open)} open · due {formatDate(row.dueOn)}
                        {row.paid > 0 && ` · ${formatCurrency(row.paid)} paid`}
                      </p>
                    </div>

                    <div className="shrink-0 text-right">
                      <p
                        className={cn(
                          'text-sm font-semibold tabular-nums',
                          row.final === 0 ? 'text-muted-foreground' : 'text-foreground',
                        )}
                      >
                        {formatCurrency(row.final)}
                      </p>
                      {row.final !== row.gross && (
                        <p className="text-xs text-muted-foreground line-through tabular-nums">
                          {formatCurrency(row.gross)}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Note tone="neutral">
                      {row.days} {row.days === 1 ? 'day' : 'days'} late
                    </Note>

                    {row.moved && (
                      <Note tone="info" icon={CalendarClock}>
                        counts from {formatDate(row.startsOn ?? row.dueOn)}
                      </Note>
                    )}

                    {row.spared && (
                      <Note tone="success" icon={CircleSlash}>
                        spared — fell due before he joined
                      </Note>
                    )}

                    {row.stopped && (
                      <Note tone="success" icon={CircleSlash}>
                        stopped — something has been paid on it
                      </Note>
                    )}

                    {/* Nothing left and something owed are two different
                        things to a clerk reading the line, and the ceiling is
                        spent oldest debt first — so a later line showing ₹0 has
                        not been forgiven, it has been overtaken. */}
                    {row.final < row.kept && (
                      <Note tone="warning" icon={Scissors}>
                        {row.final === 0
                          ? 'ceiling already spent on older debt'
                          : 'trimmed to the family ceiling'}
                      </Note>
                    )}
                  </div>
                </li>
              ))}
            </ul>

            <div className="flex items-baseline justify-between gap-3 border-t border-border bg-muted/40 px-3 py-2.5">
              <div>
                <p className="text-sm font-medium">Charged to this student</p>
                <p className="text-xs text-muted-foreground">
                  {trimmed > 0
                    ? `${formatCurrency(before)} before the settings — ${formatCurrency(trimmed)} taken off.`
                    : 'The settings take nothing off this student.'}
                </p>
              </div>
              <p className="text-base font-semibold tabular-nums">{formatCurrency(charged)}</p>
            </div>
          </div>

          <p className="text-xs text-muted-foreground">
            The due dates above are what the family was told, and they never move. Only the day the
            penalty starts counting does.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

/**
 * What the method will let a rule be pointed at.
 *
 * The setting itself is a word — "fee heads", "instalments and classes" — and
 * the consequence is a different editor. Stating both sides, including what the
 * chosen method will NOT offer, is the difference between a bursar picking the
 * right one now and discovering the wrong one when the editor lacks the control
 * they went looking for.
 *
 * ── Why it is a panel and not a card ───────────────────────────────────────
 * It used to sit in the rail under the worked example, which put the answer to
 * "what does this radio do" a column away from the radio. It nests inside the
 * method card instead, and the rail is left to the one thing that has to stay
 * in view while you scroll: the money.
 */
export function FineMethodPreview({
  method,
  head,
}: {
  method: FineSettings['charge_on'];
  head: string;
}) {
  const offers =
    method === 'fee_type'
      ? [
          { on: true, text: `A rule pointed at a head — ${head} — reaching every class that charges it.` },
          { on: true, text: 'A blanket rule that names no head and reaches all of them.' },
          { on: false, text: 'Naming particular instalments, or particular classes.' },
        ]
      : [
          { on: true, text: 'A rule naming exact instalments of exact classes.' },
          { on: true, text: 'Or a whole class, every instalment of it.' },
          { on: true, text: 'Heads still narrow it: a rule may charge only the heads it names.' },
        ];

  return (
    <div className="rounded-lg border border-border bg-muted/30 p-3">
      <p className="text-xs font-semibold tracking-[0.08em] text-muted-foreground uppercase">
        What the fine editor will then offer
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        {method === 'fee_type'
          ? `e.g. ₹10 a day on ${head}, school-wide.`
          : 'e.g. ₹50 on Instalment II, Classes IX–XII only.'}
      </p>
      <ul className="mt-2 space-y-1.5">
        {offers.map((row) => (
          <li key={row.text} className="flex items-start gap-2 text-sm">
            {row.on ? (
              <Check className="mt-0.5 size-4 shrink-0 text-success-strong" aria-hidden />
            ) : (
              <X className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            )}
            <span className={cn(row.on ? 'text-foreground' : 'text-muted-foreground')}>
              {row.text}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A one-phrase reason, tinted by whether it spared, moved or trimmed money. */
function Note({
  tone,
  icon: Icon,
  children,
}: {
  tone: 'neutral' | 'info' | 'success' | 'warning';
  icon?: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs',
        tone === 'neutral' && 'border-border bg-muted/60 text-muted-foreground',
        tone === 'info' && 'border-info/40 bg-info-subtle/50 text-info-strong',
        tone === 'success' && 'border-success/40 bg-success-subtle/50 text-success-strong',
        tone === 'warning' && 'border-warning/45 bg-warning-subtle/50 text-warning-strong',
      )}
    >
      {Icon && <Icon className="size-3" aria-hidden />}
      {children}
    </span>
  );
}
