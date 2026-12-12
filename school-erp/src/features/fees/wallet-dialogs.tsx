'use client';

import { Loader2, TriangleAlert } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { useEffect, useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
import {
  adjustWallet,
  closeStudentWallet,
  depositToWallet,
  payoutWallet,
  searchWalletTransferTargets,
  transferWallet,
} from '@/features/fees/actions';
import { chainFor, type ApprovalBand } from '@/features/fees/approval-band-policy';
import {
  MODES_WITHOUT_REFERENCE,
  MODE_LABELS,
  type CollectableMode,
} from '@/features/fees/collection-rules';
import {
  spendable,
  validateTransfer,
  validateWithdrawal,
  type StudentWallet,
} from '@/features/fees/wallet';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * The four things a person does to a wallet, in four dialogs (0281).
 *
 * ── Why they live in one file ──────────────────────────────────────────────
 * They are opened from two screens — the counter and the passbook — and three
 * of the four are the same form with a different verb on the button. Split
 * across four files they would drift: the payout would learn about the claim
 * and the adjustment would not, and the two would start quoting a family
 * different figures for the same balance on the same afternoon.
 *
 * ── The one rule they share ────────────────────────────────────────────────
 * Nothing here decides anything. Every check below is `validateWithdrawal` from
 * `wallet.ts`, which is the same function the server actions run against what
 * was actually posted — so a clerk is never refused something the screen
 * offered, nor offered something the action will refuse.
 */

/** A child the balance may be moved onto, as the picker lists them. */
export interface TransferTarget {
  id: string;
  name: string;
  admissionNo: string | null;
  className: string | null;
  /** A recorded sibling of the child the money is coming off. */
  sibling: boolean;
  /** What they already hold, so the ceiling can be checked before the save. */
  balance: number;
}

function money(raw: string): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/* -------------------------------------------------------------------------- */
/* Taking money in                                                            */
/* -------------------------------------------------------------------------- */

/**
 * A deposit.
 *
 * ── Why the mode matters here as much as at the counter ────────────────────
 * Money is arriving. It reaches the same drawer, the same day book and the same
 * bank account as a fee payment, and the only difference is that it settles
 * nothing yet. A deposit taken as "cash" when it was a cheque is a day book
 * that will not reconcile, exactly as it would be on a fee receipt.
 *
 * ── Why there is no allocation control ─────────────────────────────────────
 * Because there is nothing to allocate. That is what makes this a deposit and
 * not a payment: the family has handed the school money and has not yet said —
 * or does not yet know — what it is for. The moment they do, it is spent at the
 * counter in `wallet` mode, and THAT receipt says which instalments it settles.
 */
export function WalletDepositDialog({
  open,
  studentId,
  studentName,
  /** The eight arrival modes this school accepts. `wallet` is not one of them. */
  modes,
  banks,
  requireBank,
  /** What is already on the wallet, or null when this opens the first one. */
  wallet,
  onDone,
}: {
  open: boolean;
  studentId: string;
  studentName: string;
  modes: CollectableMode[];
  banks: { id: string; name: string }[];
  requireBank: boolean;
  wallet: StudentWallet | null;
  onDone: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState<CollectableMode>(modes[0] ?? 'cash');
  const [reference, setReference] = useState('');
  const [bankId, setBankId] = useState('');
  const [remark, setRemark] = useState('');

  const value = money(amount);
  const needsReference = !MODES_WITHOUT_REFERENCE.includes(mode);
  const needsBank = requireBank && mode !== 'cash' && banks.length > 0;
  const ready = value > 0 && (!needsBank || Boolean(bankId));

  function submit() {
    startTransition(async () => {
      const done = toastResult(
        await depositToWallet({
          student_id: studentId,
          amount: value,
          payment_mode: mode,
          reference_no: reference,
          bank_account_id: bankId || null,
          remark,
        }),
      );

      if (done) {
        // The balance is read back off the action rather than added up here:
        // another window may have moved it since this dialog opened, and the
        // figure quoted to a parent has to be the stored one.
        toast.success(
          `${formatCurrency(value)} held on account. Balance ${formatCurrency(done.balance)}.`,
        );
        setAmount('');
        setReference('');
        setRemark('');
        router.refresh();
        onDone();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onDone()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Hold money on account</DialogTitle>
          <DialogDescription>
            {`Taken from ${studentName} and held against future fees. It settles nothing today — the receipt says so, and the family can spend it at the counter whenever they decide what it is for.`}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {wallet && wallet.balance > 0 && (
            <p className="rounded-md border border-border bg-surface px-3 py-2 text-sm text-surface-foreground">
              {`${formatCurrency(wallet.balance)} is already on this wallet. This adds to it.`}
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="wallet-deposit-amount">Amount</Label>
              <Input
                id="wallet-deposit-amount"
                inputMode="decimal"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                placeholder="0.00"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="wallet-deposit-mode">How it arrived</Label>
              <Select value={mode} onValueChange={(next) => setMode(next as CollectableMode)}>
                <SelectTrigger id="wallet-deposit-mode">
                  {/* The label as children, not as a `placeholder`: a bare
                      `SelectValue` renders blank on this component across the
                      app. */}
                  <SelectValue>{MODE_LABELS[mode]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {modes.map((option) => (
                    <SelectItem key={option} value={option}>
                      {MODE_LABELS[option]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {needsReference && (
            <div className="space-y-1.5">
              <Label htmlFor="wallet-deposit-reference">Reference</Label>
              <Input
                id="wallet-deposit-reference"
                value={reference}
                onChange={(event) => setReference(event.target.value)}
                placeholder="Cheque number, UTR, approval code"
              />
            </div>
          )}

          {banks.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="wallet-deposit-bank">
                {needsBank ? 'Banked into' : 'Banked into (optional)'}
              </Label>
              <Select value={bankId} onValueChange={setBankId}>
                <SelectTrigger id="wallet-deposit-bank">
                  <SelectValue>
                    {banks.find((bank) => bank.id === bankId)?.name ?? 'Not recorded'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {banks.map((bank) => (
                    <SelectItem key={bank.id} value={bank.id}>
                      {bank.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="wallet-deposit-remark">Note (optional)</Label>
            <Textarea
              id="wallet-deposit-remark"
              value={remark}
              onChange={(event) => setRemark(event.target.value)}
              rows={2}
              placeholder="Advance for the year — father posted overseas"
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onDone} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!ready || pending}>
            {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {value > 0 ? `Hold ${formatCurrency(value)}` : 'Hold on account'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Giving it back                                                             */
/* -------------------------------------------------------------------------- */

/**
 * A payout — the end-of-year act.
 *
 * ── Why it says how many signatures it will need, before it is raised ──────
 * Because the clerk is standing in front of a family who have asked for their
 * money back, and "it has gone for approval" is a different sentence from "here
 * it is". `chainFor` reads the school's own refund bands (0280) — the same
 * bands an ordinary refund is held to, because a school that said "₹40,000
 * comes to me" meant it about ₹40,000 leaving the building and does not stop
 * meaning it because the money was sitting on a wallet.
 *
 * ── Why the ceiling is not the balance ─────────────────────────────────────
 * It is the balance less what is already waiting to be signed for. Two clerks
 * working through the same list of leavers on the last week of term is not a
 * hypothetical, and the second one promising money the first has already
 * promised is how a family gets told two true things that cannot both happen.
 */
export function WalletPayoutDialog({
  open,
  wallet,
  studentName,
  modes,
  banks,
  needsApproval,
  bands,
  approverNames,
  onDone,
}: {
  open: boolean;
  wallet: StudentWallet;
  studentName: string;
  modes: CollectableMode[];
  banks: { id: string; name: string }[];
  /** The on/off switch, which decides only where no band covers the amount. */
  needsApproval: boolean;
  bands: ApprovalBand[];
  approverNames: Record<string, string>;
  onDone: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const available = spendable(wallet);

  const [amount, setAmount] = useState(available > 0 ? String(available) : '');
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState<CollectableMode>(modes[0] ?? 'cash');
  const [reference, setReference] = useState('');
  const [bankId, setBankId] = useState('');

  const value = money(amount);
  const errors = useMemo(() => validateWithdrawal(wallet, value), [wallet, value]);
  const reasonShort = reason.trim().length < 10;
  const ready = value > 0 && !errors.amount && !errors.wallet && !reasonShort;

  /**
   * Who will have to sign, worked out from the bands as they stand.
   *
   * `null` means no band covers this amount, and the school's on/off switch
   * decides instead — which is every school that has never opened the bands
   * editor. An EMPTY chain means a band explicitly covers it and needs nobody.
   */
  const chain = chainFor(bands, value);
  const willWait = chain === null ? needsApproval : chain.length > 0;
  const signatories = (chain ?? []).map((id) => approverNames[id] ?? 'somebody').filter(Boolean);

  function submit() {
    startTransition(async () => {
      const done = toastResult(
        await payoutWallet({
          wallet_id: wallet.id,
          amount: value,
          reason,
          mode,
          reference_no: reference,
          bank_account_id: bankId || null,
        }),
      );

      if (done) {
        toast.success(
          done.status === 'approved'
            ? `${formatCurrency(value)} paid back on voucher ${done.refundNo ?? ''}.`
            : `Voucher ${done.refundNo ?? ''} raised. The money stays on the wallet until it is signed for.`,
        );
        setReason('');
        router.refresh();
        onDone();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onDone()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Pay back the balance</DialogTitle>
          <DialogDescription>
            {`Returning money the school has been holding for ${studentName}. It reopens no instalment — this balance never settled one.`}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border">
            <div className="bg-card px-3 py-2">
              <dt className="text-[0.65rem] font-semibold tracking-[0.1em] text-muted-foreground uppercase">
                On the wallet
              </dt>
              <dd className="mt-0.5 text-lg font-semibold tabular-nums">
                {formatCurrency(wallet.balance)}
              </dd>
            </div>
            <div className="bg-card px-3 py-2">
              <dt className="text-[0.65rem] font-semibold tracking-[0.1em] text-muted-foreground uppercase">
                May be returned
              </dt>
              <dd
                className={cn(
                  'mt-0.5 text-lg font-semibold tabular-nums',
                  wallet.claimed > 0 && 'text-warning-strong',
                )}
              >
                {formatCurrency(available)}
              </dd>
            </div>
          </dl>

          {wallet.claimed > 0 && (
            <p className="flex items-start gap-2 rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-sm text-warning-strong">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
              {`${formatCurrency(wallet.claimed)} is already on a voucher waiting to be signed for. Decide that one before promising the rest.`}
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="wallet-payout-amount">Amount</Label>
              <Input
                id="wallet-payout-amount"
                inputMode="decimal"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
              {errors.amount && <p className="text-xs text-destructive">{errors.amount}</p>}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="wallet-payout-mode">How it goes back</Label>
              <Select value={mode} onValueChange={(next) => setMode(next as CollectableMode)}>
                <SelectTrigger id="wallet-payout-mode">
                  <SelectValue>{MODE_LABELS[mode]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {modes.map((option) => (
                    <SelectItem key={option} value={option}>
                      {MODE_LABELS[option]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {!MODES_WITHOUT_REFERENCE.includes(mode) && (
            <div className="space-y-1.5">
              <Label htmlFor="wallet-payout-reference">Reference</Label>
              <Input
                id="wallet-payout-reference"
                value={reference}
                onChange={(event) => setReference(event.target.value)}
                placeholder="Cheque number, UTR"
              />
            </div>
          )}

          {banks.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="wallet-payout-bank">Paid out of (optional)</Label>
              <Select value={bankId} onValueChange={setBankId}>
                <SelectTrigger id="wallet-payout-bank">
                  <SelectValue>
                    {banks.find((bank) => bank.id === bankId)?.name ?? 'Not recorded'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {banks.map((bank) => (
                    <SelectItem key={bank.id} value={bank.id}>
                      {bank.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="wallet-payout-reason">Why it is going back</Label>
            <Textarea
              id="wallet-payout-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={2}
              placeholder="The child left in October, so the advance for Terms 2 and 3 is being returned"
            />
            <p className={cn('text-xs', reasonShort ? 'text-muted-foreground' : 'text-success-strong')}>
              {reasonShort
                ? 'At least 10 characters — this is recorded permanently.'
                : 'Recorded on the voucher.'}
            </p>
          </div>

          <p className="text-xs leading-relaxed text-muted-foreground">
            {willWait
              ? signatories.length > 0
                ? `This will wait for ${signatories.join(', then ')}. The balance does not move until it is signed for.`
                : 'This will wait for somebody holding the approve permission. The balance does not move until it is signed for.'
              : 'Nobody has to sign for this amount, so the money leaves the wallet as soon as it is raised.'}
          </p>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onDone} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!ready || pending}>
            {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {willWait ? 'Raise the voucher' : `Pay back ${formatCurrency(value)}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Moving it by hand, and shutting it                                         */
/* -------------------------------------------------------------------------- */

/**
 * An adjustment.
 *
 * The only movement with no document behind it, which is why it is the only one
 * whose reason is compulsory and the only one held to the approve permission. The
 * ordinary use is a school entering the balances it carried in from the paper
 * register it kept before this product.
 */
export function WalletAdjustDialog({
  open,
  studentId,
  studentName,
  wallet,
  onDone,
}: {
  open: boolean;
  studentId: string;
  studentName: string;
  /** Null when no wallet exists yet — an adjustment opens one, as a deposit does. */
  wallet: StudentWallet | null;
  onDone: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [direction, setDirection] = useState<'in' | 'out'>('in');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');

  const value = money(amount);
  const errors =
    direction === 'out' && wallet ? validateWithdrawal(wallet, value) : ({} as Record<string, string>);
  const noteShort = note.trim().length < 10;
  const ready = value > 0 && !errors.amount && !errors.wallet && !noteShort;

  function submit() {
    startTransition(async () => {
      const done = toastResult(
        await adjustWallet({ student_id: studentId, direction, amount: value, note }),
      );

      if (done) {
        toast.success(`Balance is now ${formatCurrency(done.balance)}.`);
        setAmount('');
        setNote('');
        router.refresh();
        onDone();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onDone()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Adjust the balance by hand</DialogTitle>
          <DialogDescription>
            {`Every other way ${studentName}'s wallet moves has a receipt or a voucher behind it. This one has only your reason, so it is recorded as an adjustment and it needs one.`}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="wallet-adjust-direction">Which way</Label>
              <Select
                value={direction}
                onValueChange={(next) => setDirection(next as 'in' | 'out')}
              >
                <SelectTrigger id="wallet-adjust-direction">
                  <SelectValue>{direction === 'in' ? 'Add to the balance' : 'Take off the balance'}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="in">Add to the balance</SelectItem>
                  <SelectItem value="out">Take off the balance</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="wallet-adjust-amount">Amount</Label>
              <Input
                id="wallet-adjust-amount"
                inputMode="decimal"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
              {errors.amount && <p className="text-xs text-destructive">{errors.amount}</p>}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="wallet-adjust-note">Why</Label>
            <Textarea
              id="wallet-adjust-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              rows={2}
              placeholder="Opening balance carried in from the 2025-26 counter register, page 41"
            />
            <p className="text-xs text-muted-foreground">
              At least 10 characters. This is the only record of why the balance changed.
            </p>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onDone} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!ready || pending}>
            {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Post the adjustment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Moving a balance to another child (0286).
 *
 * ── The one thing this screen must not let happen quietly ──────────────────
 * Picking the wrong child. Everything else here is recoverable — a transfer
 * goes back the same way it came — but a family whose advance landed on a
 * stranger's wallet finds out weeks later, and by then it has been spent. So
 * the chosen child is restated in full above the button, with their class and
 * admission number and what they already hold, and the button says both names.
 *
 * ── Why recorded siblings lead the list ────────────────────────────────────
 * Because that is what this is nearly always for: one family, two children, the
 * advance left against the wrong one. They are marked rather than filtered to —
 * `student_siblings` is a link somebody has to have made and most schools have
 * made none, so requiring one would refuse every legitimate transfer at the
 * schools least likely to understand why.
 */
export function WalletTransferDialog({
  open,
  fromStudentId,
  fromName,
  wallet,
  cap,
  onDone,
}: {
  open: boolean;
  fromStudentId: string;
  fromName: string;
  wallet: StudentWallet;
  /** The school's ceiling per family, or 0 for none — it applies to the RECEIVING end. */
  cap: number;
  onDone: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [searching, startSearch] = useTransition();

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<TransferTarget[]>([]);
  const [target, setTarget] = useState<TransferTarget | null>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');

  const available = spendable(wallet);
  const value = money(amount);

  /*
   * The siblings, fetched as the dialog opens rather than waiting for somebody
   * to type. With no search term the action returns the siblings and nothing
   * else — a blank box listing the first ten children in the school would put a
   * stranger under the cursor of a person about to move a family's money.
   */
  useEffect(() => {
    if (!open) return;
    startSearch(async () => {
      const result = await searchWalletTransferTargets(fromStudentId, query);
      if (result.ok) setResults(result.data);
    });
  }, [open, query, fromStudentId]);

  const errors = useMemo(
    () =>
      target
        ? validateTransfer({
            from: wallet,
            /*
             * Always an open wallet as far as this screen is concerned. The
             * search only offers children whose wallet is open or absent, and
             * `closedAt: null` says so rather than leaving `validateTransfer`
             * to infer it from a missing field. The action re-reads the real
             * row and the database refuses a closed one whatever this says.
             */
            to: { balance: target.balance, closedAt: null, closeReason: null },
            toName: target.name,
            amount: value,
            cap,
          })
        : {},
    [target, wallet, value, cap],
  );

  const noteShort = note.trim().length < 10;
  const ready = Boolean(target) && value > 0 && !errors.amount && !errors.wallet && !noteShort;

  function submit() {
    if (!target) return;
    startTransition(async () => {
      const done = toastResult(
        await transferWallet({
          from_student_id: fromStudentId,
          to_student_id: target.id,
          amount: value,
          note,
        }),
      );

      if (done) {
        toast.success(
          `${formatCurrency(value)} moved to ${target.name}. ${fromName} now holds ${formatCurrency(done.balance)}.`,
        );
        setAmount('');
        setNote('');
        setTarget(null);
        setQuery('');
        router.refresh();
        onDone();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onDone()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Move this balance to another student</DialogTitle>
          <DialogDescription>
            {`No money leaves the school — it stops being held for ${fromName} and starts being held for somebody else. Both passbooks will say so, and both will name the other child.`}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <p className="rounded-md border border-border bg-surface px-3 py-2 text-sm text-surface-foreground">
            {`${fromName} has ${formatCurrency(available)} that may be moved.`}
          </p>

          <div className="space-y-1.5">
            <Label htmlFor="wallet-transfer-search">Move it to</Label>
            <Input
              id="wallet-transfer-search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setTarget(null);
              }}
              placeholder="Name or admission number"
            />

            {!target && (
              <div className="max-h-52 overflow-y-auto rounded-md border border-border">
                {results.length === 0 ? (
                  <p className="px-3 py-2.5 text-xs text-muted-foreground">
                    {searching
                      ? 'Looking…'
                      : query.trim().length >= 2
                        ? 'Nobody on the roll matches that.'
                        : 'No siblings are recorded for this student. Type a name or an admission number.'}
                  </p>
                ) : (
                  results.map((person) => (
                    <button
                      key={person.id}
                      type="button"
                      onClick={() => setTarget(person)}
                      className="flex w-full items-start justify-between gap-3 border-b border-border px-3 py-2 text-left last:border-b-0 hover:bg-accent/40"
                    >
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">
                          {person.name}
                          {person.sibling && (
                            <span className="ml-2 rounded bg-info-subtle px-1.5 py-0.5 text-[0.65rem] text-info-strong">
                              Recorded sibling
                            </span>
                          )}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {[person.admissionNo, person.className].filter(Boolean).join(' · ') ||
                            'No class recorded'}
                        </span>
                      </span>
                      {person.balance > 0 && (
                        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                          {`holds ${formatCurrency(person.balance)}`}
                        </span>
                      )}
                    </button>
                  ))
                )}
              </div>
            )}

            {/* Restated in full once chosen. Picking the wrong child is the one
                mistake here that is not caught by anything downstream. */}
            {target && (
              <div className="flex items-start justify-between gap-3 rounded-md border border-info/45 bg-info-subtle/45 px-3 py-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-info-strong">{target.name}</p>
                  <p className="text-xs text-info-strong/80">
                    {[target.admissionNo, target.className].filter(Boolean).join(' · ') ||
                      'No class recorded'}
                    {target.balance > 0 && ` · already holds ${formatCurrency(target.balance)}`}
                  </p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => setTarget(null)}>
                  Change
                </Button>
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="wallet-transfer-amount">Amount</Label>
            <Input
              id="wallet-transfer-amount"
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              placeholder="0.00"
            />
            {(errors.amount || errors.wallet) && (
              <p className="text-xs text-destructive">{errors.amount ?? errors.wallet}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="wallet-transfer-note">Why it is moving</Label>
            <Textarea
              id="wallet-transfer-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              rows={2}
              placeholder="Paid against the elder child by mistake, and both are on the same fee bill"
            />
            <p className="text-xs text-muted-foreground">
              At least 10 characters. There is no receipt or voucher behind a move like this — this
              sentence is the only record of it, on both passbooks.
            </p>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onDone} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!ready || pending}>
            {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {target && value > 0
              ? `Move ${formatCurrency(value)} to ${target.name}`
              : 'Move the balance'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Closing a wallet.
 *
 * Closing is not emptying, and the dialog says so plainly when there is a
 * balance left on it: a school that closes a wallet with ₹200 on it has to be
 * the one that decided what happens to that ₹200, and the reason box is where
 * it says so. A "close and absorb" button would make a family's money disappear
 * on one click with the explanation optional.
 */
export function WalletCloseDialog({
  open,
  wallet,
  studentName,
  onDone,
}: {
  open: boolean;
  wallet: StudentWallet;
  studentName: string;
  onDone: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [reason, setReason] = useState('');

  const ready = reason.trim().length >= 10;

  function submit() {
    startTransition(async () => {
      const done = toastResult(await closeStudentWallet({ id: wallet.id, reason }), 'Wallet closed.');
      if (done) {
        setReason('');
        router.refresh();
        onDone();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onDone()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Close this wallet</DialogTitle>
          <DialogDescription>
            {`Nothing more goes in or out of ${studentName}'s wallet. The passbook stays, and so does anything left on it.`}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {wallet.balance > 0 && (
            <p className="flex items-start gap-2 rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-sm text-warning-strong">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
              {`${formatCurrency(wallet.balance)} is still on this wallet. Closing does not return it and does not absorb it — say below what happened to it.`}
            </p>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="wallet-close-reason">Why it is being closed</Label>
            <Textarea
              id="wallet-close-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={3}
              placeholder="Child has left and the residue was paid back on voucher RF0042"
            />
            <p className="text-xs text-muted-foreground">
              At least 10 characters. This is what someone reads when they ask where the balance went.
            </p>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onDone} disabled={pending}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={submit} disabled={!ready || pending}>
            {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Close the wallet
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
