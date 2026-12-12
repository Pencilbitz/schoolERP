'use client';

import { HandCoins } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { PayableLine } from '@/features/fees/collect-fee-dialog';
import { waiverCeiling, waiverOffers } from '@/features/fees/waiver-offer';
import { requestWaivers } from '@/features/fees/actions';
import {
  bandFor,
  type ApprovalBand,
  type BandCandidate,
} from '@/features/fees/approval-band-policy';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { toastResult } from '@/lib/forms';

const MIN_REASON = 10;

/**
 * The two things that can be forgiven, and how each of them reads.
 *
 * One dialog rather than two components: the act is identical — pick the lines,
 * name the sums, say why, wait for a decision — and the only differences are the
 * words and which figure is the ceiling. Two files would drift on the third
 * change, and one of the two would be the one nobody tested.
 */
const FLAVOUR = {
  fee: {
    trigger: 'Request waiver',
    title: 'Request a waiver',
    blurb: 'dues',
    noun: 'waiver',
    plural: 'waivers',
    open: 'open',
    empty: 'Nothing is outstanding to write off.',
    placeholder:
      'The father died in November and the trustees agreed to write off the transport dues.',
  },
  fine: {
    trigger: 'Write off a fine',
    title: 'Write off a late fee',
    blurb: 'late fees',
    noun: 'write-off',
    plural: 'write-offs',
    open: 'charged',
    empty: 'No late fee is standing against this student.',
    placeholder:
      'The bank rejected the mandate twice through no fault of the family, so the penalty was dropped.',
  },
} as const;

/**
 * Asking for part of a family's dues to be written off.
 *
 * ── Why this reuses the collect dialog's line list ─────────────────────────
 * A waiver settles nothing but it targets exactly what a payment targets: one
 * head, one instalment, with one outstanding figure. Taking `PayableLine[]`
 * means the two dialogs cannot drift into disagreeing about which lines are
 * open — the page builds the list once and hands it to both.
 *
 * ── Why the list is a list and not a picker ────────────────────────────────
 * It used to be a `Select`: one head, one instalment, one amount, one click.
 * That is the shape of a waiver ROW, and it was mistaken for the shape of the
 * DECISION. A school does not resolve to forgive "Transport — Instalment 2"; it
 * forgives the transport, which is four instalments, or it forgives a bereaved
 * family the rest of the year, which is every line on the card. Through the
 * picker that was one dialog per line: re-pick, re-type the figure, re-type the
 * same sentence, and four unrelated-looking requests arriving in the approver's
 * queue.
 *
 * So every open line is on screen at once, with its own box already carrying
 * what it would take to clear it, and the reason — the one thing that really is
 * shared — is asked once. Ticking a line is the common case (write off the
 * whole line); the box is there for the case where only part of it is being
 * given up. `requestWaivers` still writes one row per line, because that is
 * what makes a waiver reduce the right due.
 *
 * ── What this deliberately does not do ─────────────────────────────────────
 * It does not apply anything. Each submitted row is `pending` and reduces no
 * due until somebody with the approve permission decides it — unless the amount
 * falls in a band that names nobody, which the summary says out loud before the
 * click. A dialog that closed with "Dues updated" would be lying to the clerk
 * about what they had just done.
 */
export function WaiverRequestDialog({
  studentId,
  studentName,
  lines,
  kind = 'fee',
  bands = [],
  approvers = [],
  open: openProp,
  onOpenChange,
  hideTrigger = false,
}: {
  studentId: string;
  studentName: string;
  lines: PayableLine[];
  /** Which half of the line is being forgiven — the fee, or the penalty on it. */
  kind?: 'fee' | 'fine';
  /**
   * This school's write-off bands, so the dialog can say what the typed amount
   * will do before it is typed wrong.
   *
   * Defaulted to empty rather than required: the dialog is rendered from more
   * than one page, and a caller that has not been taught about bands should get
   * the dialog it always got rather than a build error — the server decides
   * either way.
   */
  bands?: ApprovalBand[];
  /** Names for the people the bands name. Ids alone would draw a uuid. */
  approvers?: BandCandidate[];
  /**
   * Controlled open state, for a caller that owns the opening.
   *
   * The fee card renders its own trigger and keeps its own state — that is the
   * uncontrolled path and it is unchanged. The write-off ROLL cannot: it has to
   * fetch the student's lines before there is a dialog to show, so the click
   * that opens it happens before this component exists. Passing `open` hands
   * that decision to the caller; leaving it off keeps the original behaviour.
   */
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
  /** Drop the built-in trigger when the caller supplies its own. */
  hideTrigger?: boolean;
}) {
  const router = useRouter();
  const fieldId = useId();
  const [openState, setOpenState] = useState(false);

  /*
   * Controlled when the caller passes `open`, self-owned otherwise. Written as
   * one pair rather than branching at every use, so the submit path and the
   * reset path cannot end up driving different state.
   */
  const controlled = openProp !== undefined;
  const open = controlled ? openProp : openState;
  const setOpen = (next: boolean) => {
    if (!controlled) setOpenState(next);
    onOpenChange?.(next);
  };

  /**
   * The picked lines, keyed the way the row is keyed, holding what was typed.
   *
   * A map rather than a set of keys plus a map of amounts: two structures that
   * have to agree about which lines are ticked is one structure with a bug in
   * it. Present means ticked; the value is the raw text, kept as typed so a
   * half-entered "1" does not become a validated figure mid-keystroke.
   */
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [pending, startTransition] = useTransition();

  const words = FLAVOUR[kind];

  // A penalty is written off against the penalty, never against the fee. A line
  // carrying no fine is not a line this dialog can act on, so it is not offered
  // — the alternative is a list of instalments that all refuse on submit.
  const ceilingOf = (line: PayableLine) => waiverCeiling(line, kind);
  /**
   * An adhoc charge is not offered here (0271).
   *
   * `fee_waivers` points at a head and an instalment, and an adhoc charge has
   * neither to point at — every charge under one head would be written off by
   * one waiver keyed to that head's year. A charge the school decides should
   * not stand is withdrawn instead, which is what the register's own control
   * does; a waiver offered here would look like it worked and change nothing.
   */
  const offered = waiverOffers(lines, kind);

  // The key has to survive a null instalment, which is the year-charged line.
  const keyOf = (line: PayableLine) => `${line.feeTypeId}:${line.installmentId ?? 'year'}`;

  /** What each ticked line is asking for, judged one line at a time. */
  const chosen = offered
    .filter((line) => keyOf(line) in picked)
    .map((line) => {
      const raw = picked[keyOf(line)] ?? '';
      const typed = Number(raw);
      const ceiling = ceilingOf(line);
      const positive = raw.trim().length > 0 && Number.isFinite(typed) && typed > 0;

      return {
        line,
        key: keyOf(line),
        raw,
        amount: typed,
        ceiling,
        // Two separate complaints, because they read differently under the box:
        // an empty or nonsense figure is not the same mistake as one that is
        // simply larger than the line.
        problem: !positive
          ? 'Put an amount on this line, or untick it.'
          : typed > ceiling
            ? `Only ${formatCurrency(ceiling)} is ${words.open} on this line.`
            : null,
      };
    });

  const valid = chosen.filter((entry) => entry.problem === null);
  const total = valid.reduce((sum, entry) => sum + entry.amount, 0);
  const shortReason = reason.trim().length < MIN_REASON;
  const blocked =
    chosen.length === 0 || chosen.some((entry) => entry.problem) || shortReason || pending;

  /**
   * What these amounts are about to set in motion, said before the click rather
   * than discovered in a queue.
   *
   * ── Why it is grouped and not one sentence ───────────────────────────────
   * The band is matched per LINE, because that is how the server matches it —
   * ₹500 of stationery and ₹50,000 of tuition in the same click are genuinely
   * two different acts and one of them may need the principal. A single
   * sentence about the total would be the one thing this preview must never be:
   * a rule that disagrees with `bandedApproval`. So identical outcomes are
   * merged and each is stated with the money and the count it applies to.
   *
   * Silent when the school has no bands, because then the answer is whatever
   * the approval switch says, and this dialog has never claimed to know that.
   */
  const outcomes = (() => {
    if (bands.length === 0 || valid.length === 0) return [];

    const groups = new Map<string, { text: string; count: number; amount: number }>();

    for (const entry of valid) {
      const band = bandFor(bands, entry.amount);
      if (!band) continue;

      const named = band.approvers.map(
        (id) => approvers.find((person) => person.id === id)?.name ?? 'a named approver',
      );

      const text =
        named.length === 0
          ? 'no approval needed; it comes off the bill as soon as you save.'
          : named.length === 1
            ? `${named[0]} has to sign before this comes off the bill.`
            : `Needs ${named.length} signatures, in order: ${named.join(', then ')}.`;

      const held = groups.get(text) ?? { text, count: 0, amount: 0 };
      groups.set(text, { text, count: held.count + 1, amount: held.amount + entry.amount });
    }

    return [...groups.values()];
  })();

  function toggle(line: PayableLine, on: boolean) {
    const key = keyOf(line);
    setPicked((held) => {
      const next = { ...held };
      // Ticking fills in what it would take to clear the line, because that is
      // what a write-off nearly always is. Part of a line is still typeable;
      // it is just not what the tick has to mean.
      if (on) next[key] = String(ceilingOf(line));
      else delete next[key];
      return next;
    });
  }

  function retype(line: PayableLine, raw: string) {
    // Typing into an unticked row ticks it. The alternative — a disabled box
    // that has to be unlocked first — makes "write off half of this one" a
    // two-step act for no reason anybody could name.
    setPicked((held) => ({ ...held, [keyOf(line)]: raw }));
  }

  const allPicked = offered.length > 0 && chosen.length === offered.length;

  function pickAll(on: boolean) {
    setPicked(
      on ? Object.fromEntries(offered.map((line) => [keyOf(line), String(ceilingOf(line))])) : {},
    );
  }

  function reset() {
    setPicked({});
    setReason('');
  }

  function submit() {
    if (blocked) return;
    startTransition(async () => {
      const result = await requestWaivers({
        student_id: studentId,
        kind,
        reason: reason.trim(),
        lines: valid.map((entry) => ({
          fee_type_id: entry.line.feeTypeId,
          installment_id: entry.line.installmentId,
          amount: entry.amount,
        })),
      });

      const noun = kind === 'fine' ? 'Late-fee write-off' : 'Waiver';
      const done = toastResult(result);

      if (!done) return;

      /*
       * The count comes back from the server, not from the form. A line that
       * was paid at the counter while this dialog was open is refused there and
       * reported here — telling the clerk "6 requested" when four were written
       * is exactly the lie the batch action goes to the trouble of avoiding.
       */
      const granted = done.written.filter((row) => row.status === 'approved').length;
      toast.success(
        done.written.length === 1
          ? `${noun} for ${formatCurrency(done.total)} ${granted === 1 ? 'written off.' : 'requested — it now needs approval.'}`
          : `${done.written.length} ${words.plural} for ${formatCurrency(done.total)}${
              granted === done.written.length
                ? ' written off.'
                : granted > 0
                  ? ` — ${granted} applied, the rest need approval.`
                  : ' requested — they now need approval.'
            }`,
      );

      if (done.refused.length > 0) {
        toast.warning(
          `${done.refused.length} line${done.refused.length === 1 ? '' : 's'} could not be written off`,
          { description: done.refused.join(' ') },
        );
      }

      setOpen(false);
      reset();
      router.refresh();
    });
  }

  // Nothing to act on is not an empty dialog, it is no button at all.
  if (offered.length === 0) return null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      {!hideTrigger && (
        <DialogTrigger asChild>
          <Button variant="outline" size="sm">
            <HandCoins className="size-4" aria-hidden />
            {words.trigger}
          </Button>
        </DialogTrigger>
      )}

      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{words.title}</DialogTitle>
          <DialogDescription>
            Tick every line of {studentName}&rsquo;s {words.blurb} being written off — one reason
            covers them all. Nothing changes until somebody who can approve fees agrees to it.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label>Which lines</Label>
              {offered.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => pickAll(!allPicked)}
                >
                  {allPicked ? 'Clear all' : `Select all ${offered.length}`}
                </Button>
              )}
            </div>

            {/* Capped in height rather than paginated: a family with twenty open
                lines is rare and scrolling them is not a hardship, while a
                dialog that grows past the viewport hides its own submit. */}
            <div className="max-h-64 divide-y divide-border overflow-y-auto rounded-md border border-border">
              {offered.map((line) => {
                const key = keyOf(line);
                const entry = chosen.find((row) => row.key === key) ?? null;
                const boxId = `${fieldId}-${key}`;

                return (
                  <div
                    key={key}
                    className={`flex items-start gap-3 px-3 py-2.5 transition-colors ${
                      entry ? 'bg-accent/40' : 'hover:bg-accent/20'
                    }`}
                  >
                    <Checkbox
                      id={boxId}
                      className="mt-1"
                      checked={Boolean(entry)}
                      onCheckedChange={(next) => toggle(line, next === true)}
                    />

                    <div className="min-w-0 flex-1">
                      <label htmlFor={boxId} className="block cursor-pointer text-sm font-medium">
                        {line.label}
                      </label>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {formatCurrency(ceilingOf(line))} {words.open}
                      </p>
                      {entry?.problem && (
                        <p className="mt-1 text-xs text-destructive">{entry.problem}</p>
                      )}
                    </div>

                    <div className="shrink-0">
                      <Input
                        aria-label={`Amount to write off on ${line.label}`}
                        inputMode="decimal"
                        className="h-8 w-28 text-right tabular-nums"
                        value={entry?.raw ?? ''}
                        onChange={(event) => retype(line, event.target.value)}
                        placeholder={String(ceilingOf(line))}
                        aria-invalid={Boolean(entry?.problem)}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {/*
              Checked here so the clerk sees it while typing, and checked AGAIN
              in `requestWaivers` against a freshly computed due — these figures
              are from whenever the page was drawn, and a parent may have paid
              since.
            */}
            <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-md bg-muted/50 px-3 py-2 text-sm">
              <span className="text-muted-foreground">
                {chosen.length === 0
                  ? 'Nothing picked yet'
                  : `${chosen.length} of ${offered.length} line${offered.length === 1 ? '' : 's'} picked`}
              </span>
              <span className="font-semibold tabular-nums">{formatCurrency(total)}</span>
            </div>

            {outcomes.length > 0 && (
              <ul className="space-y-1 text-xs text-muted-foreground">
                {outcomes.map((group) => (
                  <li key={group.text}>
                    <span className="font-medium text-foreground tabular-nums">
                      {formatCurrency(group.amount)}
                    </span>{' '}
                    on {group.count} line{group.count === 1 ? '' : 's'} — {group.text}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor={`${fieldId}-reason`}>Why</Label>
            <Textarea
              id={`${fieldId}-reason`}
              rows={3}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder={words.placeholder}
            />
            {shortReason && (
              <p className="text-xs text-muted-foreground">
                At least {MIN_REASON} characters — this is recorded on every line above,
                permanently, and shown to whoever decides them.
              </p>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={blocked}>
            {chosen.length > 1
              ? `Request ${chosen.length} ${words.plural}`
              : `Request ${words.noun}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
