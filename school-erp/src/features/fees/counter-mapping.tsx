'use client';

import {
  ChevronDown,
  ExternalLink,
  Layers,
  Loader2,
  Plus,
  TriangleAlert,
  X,
} from '@/components/icons';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import Link from 'next/link';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  assignConcession,
  assignFeeCategory,
  previewCategoryChange,
  reallocateReceipts,
  setOptionalFeeTakeUp,
  withdrawConcession,
} from '@/features/fees/actions';
import { FEE_SWATCH } from '@/features/fees/colour';
import {
  OPEN_ENDED_VALUE,
  chainFor,
  type ApprovalBand,
} from '@/features/fees/approval-band-policy';
import { CONCESSION_CHIP, STATUS_LABEL } from '@/features/fees/concession-tone';
import type {
  CounterCategory,
  CounterCategoryOption,
  CounterConcession,
  CounterConcessionOption,
  CounterOptionalHead,
} from '@/features/fees/counter-data';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency, formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import {
  overConcessionTotal,
  type ConcessionRules,
} from '@/features/fees/concession-rules';
import { cn } from '@/lib/utils';

/**
 * What this child is mapped to — and, from here, what they are mapped to next.
 *
 * ── Why these three, and why here ──────────────────────────────────────────
 * Three settings decide what a family is charged, and each of them lived on a
 * screen of its own: the fee CATEGORY picks the price list, a CONCESSION takes
 * a share of it back off, and an OPTIONAL head is charged only to a family who
 * took it up. When the bill on the counter is not the figure the parent
 * expected, the answer is always one of those three — and a clerk with somebody
 * at the window cannot abandon a half-built payment to go and look at three
 * other screens for it.
 *
 * ── Why they are editable, having started read-only ────────────────────────
 * The first cut stated the three and linked out to the screens that own them,
 * on the argument that each is somebody else's decision with a record behind
 * it. That argument was about the RECORD, and it survives: nothing here writes
 * anything the other screens would not have written, through the same actions,
 * with the same approval rules and the same audit trail.
 *
 * What it got wrong was the WORK. The three questions a counter actually raises
 * — this child was never given a category, the sibling discount the office
 * promised is not on the bill, the family wants the bus from Monday — all
 * arrive with the parent standing there, and all of them were a link out, a
 * class roll to find the child in again, and a walk back to a counter whose
 * half-built payment had gone. So the panel picks up the three decisions it was
 * already explaining.
 *
 * ── What is still somebody else's job ──────────────────────────────────────
 * Every guard stays where it was, on the server: a concession still waits for
 * its approval chain when the school asks for one, the per-student cap is still
 * counted in `assignConcession`, a take-up is still refused on a head that is
 * not optional, and none of the three is offered at all without the edit grant
 * on Fees. This panel is a shortcut to those actions, never a way round them.
 *
 * A concession, once written, is NOT unassignable here — `withdrawConcession`
 * takes back a request nobody has decided yet, and that is all the button
 * offers. Undoing one the school has already approved is a decision with a
 * refund behind it, and it belongs on the screen that can explain it.
 */
export function CounterMapping({
  category,
  categoryOptions,
  hasClassWideStructure,
  concessions,
  concessionOptions,
  concessionBands = [],
  approverNames = {},
  optionalHeads,
  concessionTotal,
  concessionRules,
  concessionLimit,
  classId,
  sessionId,
  studentId,
  studentName,
  canEdit,
  flush = false,
}: {
  category: CounterCategory | null;
  categoryOptions: CounterCategoryOption[];
  hasClassWideStructure: boolean;
  concessions: CounterConcession[];
  concessionOptions: CounterConcessionOption[];
  /** The school's amount scale for a concession (0272). Empty means none set. */
  concessionBands?: ApprovalBand[];
  /** Approver id → name, so the panel can say WHO signs for each scheme. */
  approverNames?: Record<string, string>;
  optionalHeads: CounterOptionalHead[];
  /** What the concessions took off, in money. The card's own figure. */
  concessionTotal: number;
  /** The school's rules on what one student may be given (0350). */
  concessionRules: ConcessionRules;
  /** How those rules bit on THIS card — the card's own figures. */
  concessionLimit: { base: number; ceiling: number | null; trimmed: number };
  classId: string | null;
  sessionId: string | null;
  studentId: string;
  studentName: string;
  /** Edit on Fees. Without it every control below is a statement, as before. */
  canEdit: boolean;
  /**
   * Drawn as a band of the card above rather than as a card of its own.
   *
   * The counter merged the student's identity, the year's figures and this
   * mapping into one surface, because all three answer "who is this and what
   * are they charged" — three bordered boxes for one question is what made the
   * screen read as a stack. Flush, the panel keeps its own header and its own
   * fold and loses only its rim.
   */
  flush?: boolean;
}) {
  const reaching = concessions.filter((row) => row.status === 'approved');
  const waiting = concessions.filter((row) => row.status === 'pending');
  const takenUp = optionalHeads.filter((row) => row.taken);

  /*
   * ── Open when there is something wrong, folded when there is not ──────────
   *
   * It opened every time, on every student, and cost 180px above the fee table
   * — which is 180px of the reason a clerk had to scroll before they could tick
   * a single line. But the panel is not decoration: a child with no fee
   * category has a bill that cannot be right, and a concession the office
   * promised and nobody approved is the argument the parent is about to start.
   * Those are the two states where a clerk must see this without being told to
   * look, and they are rare.
   *
   * So the rule is the panel's own subject matter: unfold when it has bad news.
   * Otherwise the strip's badges already say what it holds — category, how many
   * concessions, how many optional heads — and opening it is one click for the
   * one payment in twenty that asks.
   */
  const [open, setOpen] = useState(!category || waiting.length > 0);

  return (
    <section
      className={
        flush
          ? 'border-t border-border'
          : 'overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]'
      }
    >
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-accent/40"
      >
        {/* The tinted chip, not a bare grey stroke: this strip sits between two
            panels that both carry one, and the odd one out reads as an
            afterthought rather than as the quieter thing it is. */}
        <span
          className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-200"
          aria-hidden
        >
          <Layers className="size-4" />
        </span>
        <span className="text-sm font-semibold">Fee mapping</span>

        {/* The summary stays on the strip when it is folded, so the fold does
            not hide whether there is anything to look at. */}
        <span className="flex flex-wrap items-center gap-1.5">
          <Badge variant={category ? 'secondary' : 'warning'}>
            {category ? category.name : 'No category'}
          </Badge>
          <Badge variant={reaching.length > 0 ? 'info' : 'ghost'}>
            {reaching.length === 0
              ? 'No concession'
              : `${reaching.length} concession${reaching.length === 1 ? '' : 's'}`}
          </Badge>
          {waiting.length > 0 && (
            <Badge variant="warning">{waiting.length} awaiting approval</Badge>
          )}
          {optionalHeads.length > 0 && (
            <Badge variant={takenUp.length > 0 ? 'info' : 'ghost'}>
              {takenUp.length} of {optionalHeads.length} optional
            </Badge>
          )}
        </span>

        <ChevronDown
          className={cn(
            'ml-auto size-4 shrink-0 text-muted-foreground transition-transform',
            open && 'rotate-180',
          )}
          aria-hidden
        />
      </button>

      {open && (
        <div className="grid gap-px border-t border-border bg-border md:grid-cols-3 2xl:grid-fill-3">
          <CategoryPanel
            category={category}
            options={categoryOptions}
            hasClassWideStructure={hasClassWideStructure}
            classId={classId}
            studentId={studentId}
            studentName={studentName}
            canEdit={canEdit}
          />
          <ConcessionPanel
            held={concessions}
            options={concessionOptions}
            bands={concessionBands}
            approverNames={approverNames}
            total={concessionTotal}
            rules={concessionRules}
            limit={concessionLimit}
            classId={classId}
            studentId={studentId}
            canEdit={canEdit}
          />
          <OptionalPanel
            heads={optionalHeads}
            sessionId={sessionId}
            studentId={studentId}
            canEdit={canEdit}
          />
        </div>
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* The price list this child is charged from                                  */
/* -------------------------------------------------------------------------- */

const NO_CATEGORY = '__none__';

function CategoryPanel({
  category,
  options,
  hasClassWideStructure,
  classId,
  studentId,
  studentName,
  canEdit,
}: {
  category: CounterCategory | null;
  options: CounterCategoryOption[];
  hasClassWideStructure: boolean;
  classId: string | null;
  studentId: string;
  studentName: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [picked, setPicked] = useState<string>(category?.id ?? NO_CATEGORY);
  /**
   * What the move would do to money already taken (0337).
   *
   * Fetched when a different category is chosen, not when it is applied: the
   * whole point is that somebody sees the consequence BEFORE the write. Null
   * while it is being worked out, which is the state the button waits in — a
   * change confirmed against a figure that has not arrived is the silence this
   * exists to end.
   */
  const [impact, setImpact] = useState<{
    payableBefore: number;
    payableAfter: number;
    received: number;
    stillOwed: number;
    overpaid: number;
    unpriced: boolean;
  } | null>(null);
  const [checked, setChecked] = useState('');
  const [agreed, setAgreed] = useState(false);

  const current = category?.id ?? NO_CATEGORY;
  const changed = picked !== current;

  /*
   * Priced as the picker changes, during render rather than in an effect —
   * React's own answer for state that has to follow a prop, and it avoids the
   * extra pass an effect would paint first. `checked` records which category
   * the figures on screen belong to, so a second change cannot leave yesterday's
   * consequence sitting under today's button.
   */
  if (checked !== picked) {
    setChecked(picked);
    setImpact(null);
    setAgreed(false);
    if (picked !== current) {
      void previewCategoryChange(studentId, picked === NO_CATEGORY ? null : picked).then(
        (result) => {
          if (result.ok) setImpact(result.data);
        },
      );
    }
  }

  const target = options.find((row) => row.id === picked) ?? null;

  /**
   * The category picked prices nothing for this class.
   *
   * Said before the move rather than discovered after it: a child moved into an
   * unpriced category has a bill of nothing, on a screen whose whole purpose is
   * to collect one. A class-wide structure covers them anyway, which is why it
   * is asked about.
   */
  const wouldUnprice = Boolean(target && !target.priced && !hasClassWideStructure);

  function apply() {
    startTransition(async () => {
      const result = await assignFeeCategory({
        student_ids: [studentId],
        category_id: picked === NO_CATEGORY ? null : picked,
      });

      if (
        toastResult(
          result,
          target ? `${studentName} is now priced from ${target.name}.` : 'Fee category removed.',
        )
      ) {
        /*
         * ── The receipts follow the price list (0337) ──────────────────────
         *
         * Immediately, and not as a thing somebody has to remember. Until now
         * the money stayed pointed at the OLD structure — at instalments the
         * new one may not have — so it went on counting toward what the family
         * had paid while no longer saying which instalment it had settled, and
         * the card silently reclassified it as unattributed credit.
         *
         * A second call rather than folded into the first: re-pricing a student
         * and re-pointing their receipts are two acts on two records, and each
         * leaves its own audit line. If this one fails the category change has
         * still happened and is still correct — the receipts are simply where
         * they were, which is where they used to stay for ever.
         */
        const moved = await reallocateReceipts({
          student_id: studentId,
          from_category: category?.name ?? null,
          to_category: target?.name ?? null,
        });

        if (moved.ok && moved.data.moved > 0) {
          toast.success(
            moved.data.unallocated > 0
              ? `Receipts reallocated onto the new prices. ${formatCurrency(moved.data.unallocated)} is left over and stays on the card as credit.`
              : 'Receipts reallocated onto the new prices.',
          );
        } else if (!moved.ok) {
          toast.warning(
            `The category moved, but the receipts could not be reallocated: ${moved.error}`,
          );
        }

        // The whole bill is re-priced by this, so the screen is re-read rather
        // than patched: every line, every figure and every concession's reach
        // can move, and a panel that updated itself alone would be the only
        // honest thing on a page of stale numbers.
        router.refresh();
      }
    });
  }

  return (
    <Panel
      title="Fee category"
      href={classId ? `/fees/categories/assign?class=${classId}` : '/fees/categories/assign'}
      hrefLabel="Roll"
    >
      {category ? (
        <div className="flex items-center gap-2">
          <span
            className={cn('size-2.5 shrink-0 rounded-full', FEE_SWATCH[category.colour])}
            aria-hidden
          />
          <span className="text-sm font-medium">{category.name}</span>
          {category.isRte && <Badge variant="info">RTE</Badge>}
        </div>
      ) : (
        <Warning>
          No category is allocated, so no price list reaches this student. Anything they owe was
          raised some other way.
        </Warning>
      )}

      {canEdit && options.length > 0 ? (
        <div className="mt-2.5 space-y-2">
          <Select value={picked} onValueChange={setPicked} disabled={pending}>
            <SelectTrigger size="sm" className="w-full">
              {/* The label is passed as children, not left to the Radix value —
                  see the app-wide note: a bare `SelectValue` renders blank. */}
              <SelectValue placeholder="Pick a category">
                {picked === NO_CATEGORY ? 'No category' : (target?.name ?? 'Pick a category')}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_CATEGORY}>No category</SelectItem>
              {options.map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  {option.name}
                  {!option.priced && ' — not priced for this class'}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {changed && (
            <>
              {wouldUnprice && (
                <Warning>
                  Nothing prices {target?.name} for this class, so moving them here empties their
                  bill until a structure is made.
                </Warning>
              )}
              {/* ── What this does to money already taken (0337) ────────────
                  This used to read "Re-prices the whole year from this
                  category's structure. Receipts already taken are untouched" —
                  true, and the exact shape of the problem: a family who had
                  paid for the old prices could be left overpaid by thousands
                  with nothing on any screen saying so. The figures below are
                  produced by the same engine that will produce the real bill,
                  under the category being chosen, before anything is written. */}
              {impact === null ? (
                <p className="text-[0.7rem] text-muted-foreground">
                  Working out what this does to what they have already paid…
                </p>
              ) : (
                <div
                  className={cn(
                    'space-y-1 rounded-md border px-2.5 py-2 text-[0.7rem] leading-relaxed',
                    impact.overpaid > 0
                      ? 'border-warning/50 bg-warning-subtle/40 text-warning-strong'
                      : 'border-border bg-muted/40 text-muted-foreground',
                  )}
                >
                  <p>
                    The year becomes{' '}
                    <strong className="font-semibold tabular-nums">
                      {formatCurrency(impact.payableAfter)}
                    </strong>{' '}
                    (was {formatCurrency(impact.payableBefore)}).{' '}
                    <strong className="font-semibold tabular-nums">
                      {formatCurrency(impact.received)}
                    </strong>{' '}
                    has already been received.
                  </p>
                  {impact.overpaid > 0 ? (
                    <p className="font-medium">
                      That leaves this family{' '}
                      <strong className="font-semibold tabular-nums">
                        {formatCurrency(impact.overpaid)}
                      </strong>{' '}
                      overpaid. The money stays on the card as credit — it is not refunded by this
                      change, and nothing reallocates the receipts. Raise a refund from the fee
                      card if the school is giving it back.
                    </p>
                  ) : (
                    <p>
                      {impact.stillOwed > 0
                        ? `${formatCurrency(impact.stillOwed)} would still be owed.`
                        : 'Nothing would be left owing.'}
                    </p>
                  )}
                </div>
              )}

              {/* An overpayment is the one outcome somebody has to agree to out
                  loud. Everything else is an ordinary re-pricing. */}
              {impact !== null && impact.overpaid > 0 && (
                <div className="flex items-start gap-2 text-[0.7rem] leading-relaxed">
                  {/* Tick and sentence are PAIRED, never nested. Radix draws
                      the box as a `<button>`, a button is a labelable element,
                      and a `<label>` wrapped around one re-fires the click it
                      just received back at it — the two loop until the tab
                      stops answering, which reads as a dead server rather than
                      an error. `htmlFor` on a sibling forwards exactly once. */}
                  <Checkbox
                    id="category-overpay-agreed"
                    checked={agreed}
                    onCheckedChange={(next) => setAgreed(next === true)}
                    disabled={pending}
                    className="mt-0.5"
                  />
                  <label htmlFor="category-overpay-agreed" className="cursor-pointer">
                    I have seen that this leaves {formatCurrency(impact.overpaid)} overpaid.
                  </label>
                </div>
              )}

              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  onClick={apply}
                  disabled={
                    pending ||
                    impact === null ||
                    (impact.overpaid > 0 && !agreed)
                  }
                >
                  {pending && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
                  {picked === NO_CATEGORY ? 'Remove category' : `Move to ${target?.name}`}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setPicked(current)}
                  disabled={pending}
                >
                  Cancel
                </Button>
              </div>
            </>
          )}
        </div>
      ) : (
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          Every price on this bill comes from the structure mapped to this category for their
          class.
        </p>
      )}
    </Panel>
  );
}

/* -------------------------------------------------------------------------- */
/* What is taken back off it                                                  */
/* -------------------------------------------------------------------------- */

function ConcessionPanel({
  held,
  options,
  bands,
  approverNames,
  total,
  rules,
  limit,
  classId,
  studentId,
  canEdit,
}: {
  held: CounterConcession[];
  options: CounterConcessionOption[];
  bands: ApprovalBand[];
  approverNames: Record<string, string>;
  total: number;
  rules: ConcessionRules;
  limit: { base: number; ceiling: number | null; trimmed: number };
  classId: string | null;
  studentId: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  /*
   * Counted the way `assignConcession` counts it: approved and pending together,
   * because a third sitting in the queue is not a free slot.
   *
   * Only a ceiling in `refuse` mode. Under `best` the school has said the BILL
   * chooses, so there is no room to run out of — the picker must not grey out a
   * concession the server would accept, which is the mirror of the failure this
   * panel exists to avoid.
   */
  const capped = rules.max_count > 0 && rules.over_count === 'refuse';
  const room = capped ? Math.max(0, rules.max_count - held.length) : options.length;
  const over = picked.size > room;

  /*
   * The year's ceiling, and whether this child has reached it.
   *
   * `overConcessionTotal` with nothing being added is exactly the question
   * `concessionGate` asks on the server for a catalogue scheme: has this student
   * already run out of room? Same function, same sentence, so the clerk reads
   * before clicking what they would otherwise read in a toast afterwards.
   */
  const noRoomLeft = overConcessionTotal(rules, limit.base, total, 0);

  function toggle(id: string) {
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /**
   * Assign every scheme ticked.
   *
   * One call each, in sequence rather than at once: `assignConcession` counts
   * what the student already holds before writing, and two concurrent calls
   * would both read the count before either wrote — which is how a school that
   * allows two ends up with three. Sequential is also what lets the toast say
   * which one was refused.
   */
  function assign() {
    const batch = [...picked];
    if (batch.length === 0) return;

    startTransition(async () => {
      let done = 0;
      for (const id of batch) {
        const result = await assignConcession({ student_id: studentId, concession_id: id });
        const name = options.find((row) => row.id === id)?.name ?? 'Concession';
        if (toastResult(result, `${name} assigned.`)) done += 1;
      }
      setPicked(new Set());
      if (done > 0) {
        setAdding(false);
        router.refresh();
      }
    });
  }

  function withdraw(assignmentId: string, name: string) {
    startTransition(async () => {
      const result = await withdrawConcession(assignmentId);
      if (toastResult(result, `${name} withdrawn.`)) router.refresh();
    });
  }

  return (
    <Panel
      title="Concessions"
      href={classId ? `/fees/concessions/assign?class=${classId}` : '/fees/concessions/assign'}
      hrefLabel="Roll"
      aside={
        total > 0 ? (
          <span className="text-xs font-semibold tabular-nums text-success-strong">
            −{formatCurrency(total)}
          </span>
        ) : undefined
      }
    >
      {held.length === 0 ? (
        <p className="text-xs leading-relaxed text-muted-foreground">
          No concession reaches this student. They are charged the full price list.
        </p>
      ) : (
        <ul className="space-y-2">
          {held.map((row) => (
            <li key={row.assignmentId ?? row.name} className="text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={cn(
                    'rounded-full px-1.5 py-0.5 text-[0.6rem] font-semibold tracking-wide uppercase',
                    CONCESSION_CHIP[row.kind],
                  )}
                >
                  {row.kind === 'smart_pay' ? 'Smart pay' : row.kind}
                </span>
                <span className="font-medium text-foreground">{row.name}</span>
                <span className="text-muted-foreground">{row.label}</span>
                {row.status === 'pending' && (
                  <Badge variant="warning">{STATUS_LABEL.pending}</Badge>
                )}
                {/* Only a request nobody has decided may be taken back here —
                    see the note at the top of the file. */}
                {canEdit && row.status === 'pending' && row.assignmentId && (
                  <button
                    type="button"
                    onClick={() => withdraw(row.assignmentId!, row.name)}
                    disabled={pending}
                    className="inline-flex items-center gap-0.5 text-[0.7rem] font-medium text-muted-foreground hover:text-destructive"
                  >
                    <X className="size-3" aria-hidden />
                    Withdraw
                  </button>
                )}
              </div>
              {/* Which heads it LANDED on, not which it names. A grant that
                  discounts nothing is the case worth saying out loud — a family
                  was promised something the bill does not show. */}
              <p
                className={cn(
                  'mt-0.5 leading-relaxed',
                  row.status === 'pending'
                    ? 'text-warning-strong'
                    : row.heads.length > 0
                      ? 'text-muted-foreground'
                      : 'text-warning-strong',
                )}
              >
                {row.status === 'pending'
                  ? 'Discounts nothing until it is approved'
                  : row.heads.length > 0
                    ? `Off ${row.heads.join(', ')}`
                    : row.reaches
                      ? 'Reaches this class, but took nothing off this bill'
                      : 'Names no head this student is charged under — it discounts nothing'}
              </p>
            </li>
          ))}
        </ul>
      )}

      {/* The school's ceiling, where it bit (0350). Said here rather than left to

          the fee card: the counter is where a parent asks why the discount is the

          figure it is, and a clerk reading "−₹2,000" against concessions that add

          to ₹4,000 has no way to answer from this screen. */}

      {limit.trimmed > 0 && limit.ceiling !== null && (

        <p className="mt-2 rounded-md border border-warning/40 bg-warning-subtle/45 px-2.5 py-2 text-[0.7rem] text-warning-strong">

          This school caps concessions at {formatCurrency(limit.ceiling)} a year per student. These

          would have come to {formatCurrency(limit.ceiling + limit.trimmed)}, so{' '}

          {formatCurrency(limit.trimmed)} was not given — the discount runs from the earliest

          instalment until the cap is reached.

        </p>

      )}


      {canEdit && (
        <div className="mt-2.5">
          {!adding ? (
            options.length === 0 ? (
              <p className="text-[0.7rem] text-muted-foreground">
                {held.length > 0
                  ? 'Every concession this school offers is already on this student.'
                  : 'This school has no active concession to assign.'}
              </p>
            ) : noRoomLeft ? (
              <p className="text-[0.7rem] text-warning-strong">{noRoomLeft}</p>
            ) : room === 0 ? (
              <p className="text-[0.7rem] text-warning-strong">
                This school allows at most {rules.max_count} concession
                {rules.max_count === 1 ? '' : 's'} per student.
              </p>
            ) : (
              <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
                <Plus className="size-3.5" aria-hidden />
                Assign a concession
              </Button>
            )
          ) : (
            <div className="space-y-2 rounded-md border border-border p-2.5">
              {/* Ticks rather than a picker: a family often qualifies for more
                  than one — a staff ward who is also a sibling — and assigning
                  them one at a time through a dropdown is the same decision
                  taken twice. */}
              <ul className="max-h-40 space-y-1.5 overflow-y-auto">
                {options.map((option) => (
                  <li key={option.id}>
                    <div className="flex items-start gap-2 text-xs">
                      <Checkbox
                        id={`concession-${option.id}`}
                        checked={picked.has(option.id)}
                        onCheckedChange={() => toggle(option.id)}
                        disabled={pending}
                        className="mt-0.5"
                      />
                      <label
                        htmlFor={`concession-${option.id}`}
                        className="min-w-0 cursor-pointer"
                      >
                        <span className="font-medium">{option.name}</span>
                        <span className="block text-muted-foreground">{option.label}</span>
                      </label>
                    </div>
                  </li>
                ))}
              </ul>

              {capped && (
                <p
                  className={cn(
                    'text-[0.7rem]',
                    over ? 'text-destructive' : 'text-muted-foreground',
                  )}
                >
                  {over
                    ? `Room for ${room} more at this school, and ${picked.size} are ticked.`
                    : `Room for ${room} more — this school allows ${rules.max_count} per student.`}
                </p>
              )}
              {/* Under `best` there is no room to run out of, but the clerk still
                  has to know the bill will not apply everything they tick — which
                  is a different sentence and the one this mode needs. */}
              {rules.max_count > 0 && rules.over_count === 'best' && (
                <p className="text-[0.7rem] text-muted-foreground">
                  This school counts only the {rules.max_count} largest concession
                  {rules.max_count === 1 ? '' : 's'} on each line. Anything else is recorded and
                  discounts nothing.
                </p>
              )}
              {/* ── What each TICKED scheme will actually need ────────────────
                  This said "a concession discounts nothing until it is
                  approved, if this school asks for a second signature" over
                  every scheme on the list — true in general and unhelpful in
                  particular, on a picker that may offer a ₹500 sibling discount
                  and a 50% staff waiver side by side. The amount decides who
                  signs, so the answer is per scheme and only worth giving once
                  one is ticked. `chainFor` is the same matcher
                  `assignConcession` runs; a percentage bands open-ended. */}
              {picked.size > 0 && (
                <ul className="space-y-1 text-[0.7rem] leading-relaxed">
                  {[...picked].map((id) => {
                    const option = options.find((row) => row.id === id);
                    if (!option) return null;
                    const chain = chainFor(
                      bands,
                      option.percent ? OPEN_ENDED_VALUE : option.value,
                    );
                    const names = (chain ?? []).map(
                      (who) => approverNames[who] ?? 'somebody who has since left',
                    );

                    return (
                      <li
                        key={id}
                        className={
                          chain === null || chain.length > 0
                            ? 'text-warning-strong'
                            : 'text-muted-foreground'
                        }
                      >
                        <strong className="font-medium">{option.name}</strong>{' '}
                        {chain === null
                          ? '— waits for a signature if this school asks for one.'
                          : chain.length === 0
                            ? '— inside the band that needs no signature. It comes off the bill at once.'
                            : `— ${names.join(', then ')} ${names.length === 1 ? 'has' : 'have'} to sign. It discounts nothing until then.`}
                      </li>
                    );
                  })}
                </ul>
              )}

              <div className="flex items-center gap-1.5">
                <Button size="sm" onClick={assign} disabled={pending || picked.size === 0 || over}>
                  {pending && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
                  Assign {picked.size > 0 && picked.size}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setAdding(false);
                    setPicked(new Set());
                  }}
                  disabled={pending}
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}

/* -------------------------------------------------------------------------- */
/* What is charged only if the family took it up                              */
/* -------------------------------------------------------------------------- */

function OptionalPanel({
  heads,
  sessionId,
  studentId,
  canEdit,
}: {
  heads: CounterOptionalHead[];
  sessionId: string | null;
  studentId: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);

  function set(head: CounterOptionalHead, takingUp: boolean) {
    if (!sessionId) return;
    setBusy(head.id);
    startTransition(async () => {
      const result = await setOptionalFeeTakeUp({
        fee_type_id: head.id,
        academic_session_id: sessionId,
        student_ids: [studentId],
        taking_up: takingUp,
        // Blank means today, which is what a clerk ticking a box in October
        // means — the engine overlaps it against each instalment's own period.
        starts_on: null,
      });

      const message = takingUp
        ? `${head.name} taken up — it bills from today.`
        : `${head.name} ended.`;
      if (toastResult(result, message)) router.refresh();
      setBusy(null);
    });
  }

  return (
    <Panel title="Optional fees" href={`/students/${studentId}/fees`} hrefLabel="Fee card">
      {heads.length === 0 ? (
        <p className="text-xs leading-relaxed text-muted-foreground">
          This class is offered no optional head. Everything on the bill is charged to the whole
          class.
        </p>
      ) : (
        <ul className="space-y-2">
          {heads.map((head) => (
            <li key={head.id} className="flex items-start justify-between gap-2 text-xs">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span
                    className={cn('size-2 shrink-0 rounded-full', FEE_SWATCH[head.colour])}
                    aria-hidden
                  />
                  <Link
                    href={`/fees/types/${head.id}/students`}
                    className="truncate font-medium hover:underline"
                  >
                    {head.name}
                  </Link>
                </div>
                <p className="mt-0.5 text-muted-foreground">
                  {head.taken
                    ? head.viaTransport
                      ? 'Taken up through Transport'
                      : head.since
                        ? `On it since ${formatDate(head.since)}`
                        : 'Taken up'
                    : 'Not taken up — it bills nothing'}
                  {head.until && ` · left ${formatDate(head.until)}`}
                </p>

                {/* A bus seat is the transport module's record, and ending it
                    here would leave the child on the bus with nothing billing
                    for it. The button is withheld rather than shown and
                    refused. */}
                {canEdit && sessionId && !head.viaTransport && (
                  <button
                    type="button"
                    onClick={() => set(head, !head.taken)}
                    disabled={pending}
                    className={cn(
                      'mt-1 inline-flex items-center gap-0.5 text-[0.7rem] font-medium',
                      head.taken
                        ? 'text-muted-foreground hover:text-destructive'
                        : 'text-primary-strong hover:underline',
                    )}
                  >
                    {busy === head.id && pending ? (
                      <Loader2 className="size-3 animate-spin" aria-hidden />
                    ) : head.taken ? (
                      <X className="size-3" aria-hidden />
                    ) : (
                      <Plus className="size-3" aria-hidden />
                    )}
                    {head.taken ? 'End it' : 'Take it up'}
                  </button>
                )}
              </div>

              {head.taken && (
                <span className="shrink-0 text-right tabular-nums">
                  <span className="font-medium">{formatCurrency(head.charged)}</span>
                  {head.due > 0 && (
                    <span className="block text-[0.65rem] text-warning-strong">
                      {formatCurrency(head.due)} open
                    </span>
                  )}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/* -------------------------------------------------------------------------- */

/** One of the three ruled columns. */
function Panel({
  title,
  href,
  hrefLabel,
  aside,
  children,
}: {
  title: string;
  href: string;
  hrefLabel: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-card px-4 py-3.5">
      <div className="mb-2 flex items-center gap-2">
        <p className="text-[0.65rem] font-semibold tracking-[0.11em] text-muted-foreground uppercase">
          {title}
        </p>
        {aside}
        <Link
          href={href}
          className="ml-auto inline-flex items-center gap-1 text-[0.7rem] font-medium text-primary-strong hover:underline"
        >
          {hrefLabel}
          <ExternalLink className="size-3" aria-hidden />
        </Link>
      </div>
      {children}
    </div>
  );
}

function Warning({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-1.5 text-xs leading-relaxed text-warning-strong">
      <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}
