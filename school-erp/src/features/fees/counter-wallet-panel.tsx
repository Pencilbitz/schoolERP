'use client';

import { Wallet } from '@/components/icons';
import Link from 'next/link';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import type { CollectableMode } from '@/features/fees/collection-rules';
import { describeBalance, type StudentWallet } from '@/features/fees/wallet';
import { WalletDepositDialog } from '@/features/fees/wallet-dialogs';
import { cn } from '@/lib/utils';

/**
 * The wallet, as the last row of the student's card (0281).
 *
 * ── Why it sits above the payment and not inside it ────────────────────────
 * Taking a deposit is not a step of a payment — it is a different transaction,
 * and one that arrives at the window in its own right: "we want to leave
 * ₹60,000 with you for the year". Putting it inside the three-step flow would
 * mean a clerk ticking instalments the parent explicitly declined to pay yet in
 * order to reach a button that says they are not paying them.
 *
 * ── Why it is a row and not a card ─────────────────────────────────────────
 * That argument says the offer must be near the top of the screen, and it is —
 * but it was a full-width card of its own, ABOVE the child's name, which on the
 * family with no balance spent the loudest band on the counter saying "Nothing
 * held on account". What the school is holding for a family is a fact about
 * that family, of exactly the kind the card underneath is made of, so it is now
 * that card's last rule: as findable, one panel cheaper, and no longer
 * introducing a student by talking about their wallet.
 *
 * It follows from that placement that this renders on step one only. On the
 * mode screen the balance is already offered as a way to pay, and on the
 * receipt screen the payment is over — `CounterWorkspace` decides.
 *
 * ── Why it renders at all when there is no wallet ──────────────────────────
 * Because that is the case where the button is most needed. A family with no
 * balance is the family about to open one, and a control that only appeared
 * once money had been left would be a control nobody could find the first time.
 * It says nothing about a balance when there is none — just the offer.
 */
export function CounterWalletPanel({
  studentId,
  studentName,
  wallet,
  modes,
  banks,
  requireBank,
  canCollect,
  walletEnabled,
}: {
  studentId: string;
  studentName: string;
  wallet: StudentWallet | null;
  modes: CollectableMode[];
  banks: { id: string; name: string }[];
  requireBank: boolean;
  canCollect: boolean;
  /**
   * Whether the school takes money in at all (0281).
   *
   * Off hides the button and nothing else: the balance is still shown and the
   * passbook is still reachable, because a family who already has credit still
   * has it and the clerk at the window still has to be able to say so.
   */
  walletEnabled: boolean;
}) {
  const [open, setOpen] = useState(false);

  const closed = Boolean(wallet?.closedAt);
  const holding = (wallet?.balance ?? 0) > 0;

  /*
   * ── The one case where there is nothing to say and nothing to offer ───────
   *
   * A school that has switched deposits off, for a family that has never left
   * any, gets neither button — no passbook, because there is no passbook, and
   * no "Hold money on account", because the school is not taking it. What was
   * left was a rule of the student's card reading "Nothing held on account /
   * This school is not taking money on account at the moment": a sentence about
   * a feature nobody on this screen can use, above the bill they came to pay.
   *
   * The argument for rendering with no balance is that the family with none is
   * the family about to open one — and that argument needs the school to be
   * open to it. When it is not, this is a row of dead text and it goes.
   */
  if (!wallet && !walletEnabled) return null;

  return (
    <>
      <section className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-border px-5 py-2.5">
        <div className="flex min-w-0 items-start gap-2.5">
          <Wallet
            className={cn(
              'mt-0.5 size-4 shrink-0',
              holding ? 'text-violet-500' : 'text-muted-foreground',
            )}
            aria-hidden
          />
          <div className="min-w-0">
            <p className={cn('text-sm', holding ? 'font-semibold' : 'font-medium')}>
              {closed
                ? 'This family’s wallet is closed'
                : holding && wallet
                  ? describeBalance(wallet)
                  : 'Nothing held on account'}
            </p>
            <p className="mt-0.5 text-[0.7rem] leading-snug text-muted-foreground">
              {closed
                ? (wallet?.closeReason ?? 'No reason recorded.')
                : holding
                  ? 'Spendable at this counter — pick “Pay from the wallet” on the next screen.'
                  : walletEnabled
                    ? 'Money left with the school against future fees. It settles nothing until it is spent.'
                    : 'This school is not taking money on account at the moment.'}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {wallet && (
            <Button asChild variant="ghost" size="sm">
              <Link href={`/fees/wallets/${studentId}`}>Passbook</Link>
            </Button>
          )}
          {canCollect && walletEnabled && !closed && (
            <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
              {holding ? 'Add to it' : 'Hold money on account'}
            </Button>
          )}
        </div>
      </section>

      <WalletDepositDialog
        open={open}
        studentId={studentId}
        studentName={studentName}
        modes={modes}
        banks={banks}
        requireBank={requireBank}
        wallet={wallet}
        onDone={() => setOpen(false)}
      />
    </>
  );
}
