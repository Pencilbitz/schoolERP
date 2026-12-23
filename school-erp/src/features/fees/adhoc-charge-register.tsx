'use client';

import { Loader2, TriangleAlert, Undo2, UserCog } from '@/components/icon-set';
import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { raiseAdhocCharge, withdrawAdhocCharge } from '@/features/fees/actions';
import type { RollCategory } from '@/features/fees/optional-fee-roll';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency, formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/** One charge already standing against a student, as the register lists it. */
export interface RaisedCharge {
  id: string;
  amount: number;
  chargedOn: string;
  dueOn: string | null;
  reason: string;
  /** Settled by receipts. A charge with money against it cannot be withdrawn. */
  paid: number;
}

export interface AdhocChargeStudent {
  id: string;
  name: string;
  admissionNo: string | null;
  categoryId: string | null;
  categoryName: string | null;
  /** What has already been raised on them under this head, this session. */
  charges: RaisedCharge[];
  /**
   * True when the head names fee categories and this student's is not one of
   * them — the charge would be raised and never reach their bill.
   */
  outOfReach: boolean;
}

const ALL = '__all__';
const NONE = '__none__';

/**
 * Raising adhoc charges, a class at a time.
 *
 * ── Why this screen exists ─────────────────────────────────────────────────
 * `nature = 'adhoc'` means the head is charged case by case and never from a
 * price list. Until 0271 nothing could raise one, so an adhoc head was a head
 * with a name, a ledger and a tax rate that could not reach a single rupee.
 * This is the other half.
 *
 * ── Why it looks like the optional roll and behaves differently ────────────
 * The selection half is the same act — filter to a category, tick the children
 * — because that is how a school decides who a thing applies to, whatever the
 * thing is. What is not the same is that a charge carries a FIGURE and a
 * REASON, so those are typed once above the roll and applied to everybody
 * selected. "₹500 breakage, these four children, they broke the window" is one
 * decision, and asking for it four times would invite four different answers to
 * the same question.
 *
 * ── Why what is already raised is on the row ───────────────────────────────
 * An adhoc head is raised repeatedly on the same child by design, so "already
 * charged" is not a state the way a take-up is — it is a history. Showing it on
 * the row is what stops the same breakage being raised twice by two clerks who
 * each thought nobody had done it, which no ticked box could have said.
 */
export function AdhocChargeRegister({
  headName,
  feeTypeId,
  sessionId,
  maxAmount,
  students,
  categories,
  canEdit,
}: {
  headName: string;
  feeTypeId: string;
  sessionId: string;
  /** The head's ceiling, or null for none. Enforced by the action too. */
  maxAmount: number | null;
  students: AdhocChargeStudent[];
  categories: RollCategory[];
  canEdit: boolean;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<string>(ALL);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [dueOn, setDueOn] = useState('');
  const [pending, startTransition] = useTransition();
  const [withdrawing, setWithdrawing] = useState<string | null>(null);

  const shown = useMemo(() => {
    if (filter === ALL) return students;
    if (filter === NONE) return students.filter((student) => !student.categoryId);
    return students.filter((student) => student.categoryId === filter);
  }, [students, filter]);

  // Only what is on screen can be acted on, for the reason the optional roll
  // gives: a filter that hides a row but still submits it is how somebody
  // charges a category they had just excluded.
  const visibleSelected = useMemo(
    () => shown.filter((student) => selected.has(student.id)),
    [shown, selected],
  );

  const blocked = visibleSelected.filter((student) => student.outOfReach);

  const typed = Number(amount);
  const amountValid = Number.isFinite(typed) && typed > 0;
  const overCeiling = Boolean(maxAmount !== null && amountValid && typed > maxAmount);
  const reasonShort = reason.trim().length < 3;
  const cannotRaise =
    pending || visibleSelected.length === 0 || !amountValid || overCeiling || reasonShort;

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function raise() {
    if (cannotRaise) return;

    startTransition(async () => {
      const result = await raiseAdhocCharge({
        fee_type_id: feeTypeId,
        academic_session_id: sessionId,
        student_ids: visibleSelected.map((student) => student.id),
        amount: typed,
        // Blank means today, and blank means due on sight. The action decides
        // both, so an empty box is not turned into a date here.
        due_on: dueOn || null,
        reason: reason.trim(),
      });

      const data = toastResult(
        result,
        `${headName} ${formatCurrency(typed)} raised on ${visibleSelected.length} student${
          visibleSelected.length === 1 ? '' : 's'
        }.`,
      );
      if (data) {
        setSelected(new Set());
        setAmount('');
        setReason('');
        setDueOn('');
      }
    });
  }

  function withdraw(chargeId: string) {
    setWithdrawing(chargeId);
    startTransition(async () => {
      const result = await withdrawAdhocCharge({ id: chargeId });
      toastResult(result, 'Charge withdrawn.');
      setWithdrawing(null);
    });
  }

  const allShownSelected = shown.length > 0 && visibleSelected.length === shown.length;
  const someShownSelected = visibleSelected.length > 0 && !allShownSelected;

  return (
    <div className="space-y-3">
      {canEdit && (
        <div className="space-y-3 rounded-md border border-border bg-surface p-3">
          {/* The charge itself, above the roll: what is being raised is decided
              before who it is raised on, because the figure is the thing a
              school argues about and the names follow from it. */}
          <div className="grid gap-3 sm:grid-cols-[9rem_11rem_minmax(0,1fr)]">
            <div className="space-y-1.5">
              <Label htmlFor="adhoc-amount">Amount</Label>
              <Input
                id="adhoc-amount"
                type="number"
                inputMode="decimal"
                min={0}
                step="0.01"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                placeholder="500"
                aria-invalid={overCeiling}
              />
              <p
                className={cn(
                  'text-xs',
                  overCeiling ? 'text-destructive' : 'text-muted-foreground',
                )}
              >
                {maxAmount === null
                  ? 'No ceiling set on this head'
                  : overCeiling
                    ? `Over the ${formatCurrency(maxAmount)} ceiling`
                    : `Up to ${formatCurrency(maxAmount)}`}
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="adhoc-due">Due by</Label>
              <Input
                id="adhoc-due"
                type="date"
                value={dueOn}
                onChange={(event) => setDueOn(event.target.value)}
              />
              <p className="text-xs text-muted-foreground">Blank is payable on sight</p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="adhoc-reason">Reason</Label>
              <Textarea
                id="adhoc-reason"
                rows={2}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="Broke a classroom window on 14 August"
              />
              <p className="text-xs text-muted-foreground">
                This is the line a parent reads on the bill. Nothing else explains an adhoc charge.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <span className="text-sm font-medium">
              {visibleSelected.length === 0
                ? 'Nobody selected'
                : `${visibleSelected.length} selected`}
            </span>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setSelected(new Set(shown.map((student) => student.id)))}
            >
              Select all
            </Button>

            {visibleSelected.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setSelected(new Set())}
              >
                Clear
              </Button>
            )}

            <div className="ml-auto flex flex-wrap items-center gap-2">
              <Select value={filter} onValueChange={setFilter}>
                <SelectTrigger className="w-52" aria-label="Filter by fee category">
                  <SelectValue placeholder="Every category">
                    {filter === ALL
                      ? 'Every category'
                      : filter === NONE
                        ? 'No category'
                        : (categories.find((row) => row.id === filter)?.name ?? 'Every category')}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Every category</SelectItem>
                  {categories.map((category) => (
                    <SelectItem key={category.id} value={category.id}>
                      {category.name}
                    </SelectItem>
                  ))}
                  <SelectItem value={NONE}>No category</SelectItem>
                </SelectContent>
              </Select>

              <Button type="button" onClick={raise} disabled={cannotRaise}>
                {pending && !withdrawing && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {visibleSelected.length > 0 && amountValid && !overCeiling
                  ? `Raise ${formatCurrency(typed)} on ${visibleSelected.length}`
                  : 'Raise the charge'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Said after the selection is made and before it is raised, which is the
          only moment it answers a question somebody is asking. */}
      {canEdit && blocked.length > 0 && (
        <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning-subtle p-3 text-sm text-warning-strong">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            <strong>{blocked.length}</strong> of the selected are in a fee category this head does
            not charge, so a charge raised on them will not reach their bill. Widen the
            head&rsquo;s categories first, or leave them out.
          </span>
        </p>
      )}

      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-surface">
            <tr className="text-left [&>th]:px-4 [&>th]:py-2.5 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-surface-foreground [&>th]:uppercase">
              {canEdit && (
                <th className="w-10">
                  <Checkbox
                    checked={allShownSelected ? true : someShownSelected ? 'indeterminate' : false}
                    onCheckedChange={(value) =>
                      setSelected(
                        value === true ? new Set(shown.map((student) => student.id)) : new Set(),
                      )
                    }
                    aria-label="Select every student shown"
                  />
                </th>
              )}
              <th>Student</th>
              <th>Fee category</th>
              <th>Raised so far</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {shown.map((student) => {
              const checked = selected.has(student.id);
              const total = student.charges.reduce((sum, charge) => sum + charge.amount, 0);
              return (
                <tr
                  key={student.id}
                  className={cn(canEdit && 'cursor-pointer', checked && 'bg-accent/40')}
                  onClick={canEdit ? () => toggle(student.id) : undefined}
                >
                  {canEdit && (
                    // The checkbox stops its own click, or it also reaches the
                    // row handler and the two toggles cancel out.
                    <td className="px-4 py-3 align-top" onClick={(event) => event.stopPropagation()}>
                      <Checkbox
                        checked={checked}
                        onCheckedChange={() => toggle(student.id)}
                        aria-label={`Select ${student.name}`}
                      />
                    </td>
                  )}
                  <td className="px-4 py-3 align-top">
                    <p className="font-medium">{student.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {student.admissionNo ?? 'No admission number'}
                    </p>
                  </td>
                  <td className="px-4 py-3 align-top">
                    {student.categoryName ? (
                      <span className={cn(student.outOfReach && 'text-warning-strong')}>
                        {student.categoryName}
                        {student.outOfReach && ' · not charged this head'}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Not allocated</span>
                    )}
                  </td>
                  <td className="px-4 py-3 align-top">
                    {student.charges.length === 0 ? (
                      <span className="text-muted-foreground">Nothing raised</span>
                    ) : (
                      <div
                        className="space-y-1.5"
                        // The list carries its own controls, so a click inside
                        // it must not also tick the row underneath.
                        onClick={(event) => event.stopPropagation()}
                      >
                        <p className="font-medium tabular-nums">
                          {formatCurrency(total)}
                          <span className="ml-1 font-normal text-muted-foreground">
                            in {student.charges.length} charge
                            {student.charges.length === 1 ? '' : 's'}
                          </span>
                        </p>
                        {student.charges.map((charge) => (
                          <div
                            key={charge.id}
                            className="flex items-start gap-2 text-xs text-muted-foreground"
                          >
                            <span className="tabular-nums">{formatCurrency(charge.amount)}</span>
                            <span className="min-w-0 flex-1 truncate" title={charge.reason}>
                              {charge.reason}
                            </span>
                            <span className="shrink-0">{formatDate(charge.chargedOn)}</span>
                            {charge.paid > 0 ? (
                              // Not a button that fails. A charge with money on
                              // it is undone by refunding the receipt, and the
                              // register says so rather than offering a control
                              // the database will refuse.
                              <span className="shrink-0 font-medium text-success-strong">
                                {formatCurrency(charge.paid)} paid
                              </span>
                            ) : (
                              canEdit && (
                                <button
                                  type="button"
                                  onClick={() => withdraw(charge.id)}
                                  disabled={pending}
                                  className="shrink-0 rounded px-1 text-destructive hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
                                >
                                  {withdrawing === charge.id ? (
                                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                                  ) : (
                                    <span className="flex items-center gap-1">
                                      <Undo2 className="size-3.5" aria-hidden />
                                      Withdraw
                                    </span>
                                  )}
                                </button>
                              )
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}

            {shown.length === 0 && (
              <tr>
                <td
                  colSpan={canEdit ? 4 : 3}
                  className="px-4 py-8 text-center text-sm text-muted-foreground"
                >
                  No student in this class sits in that fee category.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {!canEdit && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <UserCog className="size-3.5" aria-hidden />
          You can see what has been raised under this head but not raise or withdraw anything.
        </p>
      )}
    </div>
  );
}
