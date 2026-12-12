'use client';

import { FeeHelp } from "@/features/fees/ui/fee-help";
import { Wallet } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';

import { SwitchField, TextField } from '@/components/shared/form-fields';
import { Form } from '@/components/ui/form';
import { saveWalletSettings } from '@/features/fees/actions';
import type { WalletSettings } from '@/features/fees/fee-policy';
import { walletSettingsSchema, type WalletSettingsInput } from '@/features/fees/schema';
import {
  SettingsCard,
  SettingsFooter,
  SettingsLede,
  SettingsNote,
} from '@/features/fees/settings-chrome';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { handleActionResult } from '@/lib/forms';

/**
 * Fee Settings — Wallet (0281).
 *
 * ── Why holding money is a setting and not simply a feature ────────────────
 * A wallet balance is a liability: the school has somebody else's money and may
 * have to give all of it back. A school that has never decided to do that must
 * not discover that its clerks now can — an advance the office never agreed to
 * take sits on the books with nobody's authority behind it, and the first
 * person to notice is an auditor.
 *
 * So it ships OFF, against the pattern of most of this module. The usual rule
 * is "default to how the product behaved before the setting existed", and
 * before this the product held nobody's money. Off IS that behaviour.
 *
 * ── The asymmetry the screen has to explain ────────────────────────────────
 * Turning it off stops money going IN and nothing else. Families who already
 * have a balance keep it, keep being able to spend it at the counter, and keep
 * being able to be paid back.
 *
 * That is not a limitation, it is the only safe reading: a switch that froze
 * the balances as well would leave families owed money they could neither spend
 * nor be given back, and the only way to release it would be turning the
 * setting back on. The card says so, because a bursar hovering over that switch
 * is asking exactly this question.
 */
export function WalletSettingsForm({
  settings,
  canEdit,
  /**
   * What the school is holding right now, and for how many families.
   *
   * Shown on the switch, not on a report. "Turn this off" means something
   * different when the answer is nothing and when it is ₹3,40,000 across
   * eleven families, and the person deciding should not have to open another
   * screen to find out which they are in.
   */
  holding,
  families,
}: {
  settings: WalletSettings;
  canEdit: boolean;
  holding: number;
  families: number;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<WalletSettingsInput>({
    resolver: zodResolver(walletSettingsSchema),
    defaultValues: {
      enabled: settings.enabled,
      max_balance: settings.max_balance,
    },
  });

  const enabled = form.watch('enabled');
  const cap = Number(form.watch('max_balance')) || 0;

  function onSubmit(values: WalletSettingsInput) {
    startTransition(async () => {
      const result = await saveWalletSettings(values);
      if (handleActionResult(form, result, { successMessage: 'Wallet settings saved.' })) {
        router.refresh();
      }
    });
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
        <SettingsLede icon={Wallet} title="Money held on account" canEdit={canEdit}>
          A wallet holds money a family has given the school that the school has not yet
          earned. It may be an advance for the year, the change off a round
          figure, or the amount still owed to a child who left in October. It
          settles nothing until it is spent at the counter. Whatever is left
          at the end of the year is either spent, paid back, or explained.
        </SettingsLede>

        <SettingsCard
          accent="emerald"
          icon={Wallet}
          title="Take money in to be held"
          description="Whether the counter may accept a deposit. Also whether a clerk may keep the change from a payment instead of putting it into an instalment."
          active={enabled}
        >
          <SwitchField
            control={form.control}
            name="enabled"
            label="Allow money to be held on account"
            help={<FeeHelp iconOnly title="Wallet deposits">When on, staff can accept deposits and keep payment change in the wallet. Existing balances can still be used or returned after deposits are turned off.</FeeHelp>}
            description={
              holding > 0
                ? `${formatCurrency(holding)} is currently held across ${families} ${families === 1 ? 'family' : 'families'}.`
                : 'Nothing is held for anybody at the moment.'
            }
            disabled={!canEdit}
          />

          {/* The one thing a person hovering over that switch is actually
              asking. Said here rather than in a tooltip: it is the difference
              between a reversible setting and a destructive one. */}
          {!enabled && holding > 0 && (
            <SettingsNote>
              {`Switching this off stops new deposits. It does not freeze the ${formatCurrency(holding)} already held — those families can still spend their balance at the counter and can still be paid back, which is the only way the money can reach them at all.`}
            </SettingsNote>
          )}

          {enabled && (
            <SettingsNote>
              A deposit is receipted like any other payment and counted in the day book, because the
              money really does arrive. It is not counted as fee income until it settles a fee — see
              Fees → Wallets.
            </SettingsNote>
          )}
        </SettingsCard>

        <SettingsCard
          accent="sky"
          icon={Wallet}
          title="The most one family may hold"
          description="Put 0 for no ceiling. That is how the box starts."
        >
          <TextField
            control={form.control}
            name="max_balance"
            label="Ceiling per family"
            help={
              <FeeHelp iconOnly title="Ceiling per family">
                {"Checked against the current balance plus the amount being added, wherever money is received — a deposit, change kept at the counter, or an adjustment. There is no limit on a single deposit, because two separate deposits would simply go past it, and the school would believe it had a limit that did not work."}
              </FeeHelp>
            }
            type="number"
            min={0}
            step="0.01"
            disabled={!canEdit || !enabled}
          />

          {enabled && cap > 0 && (
            <SettingsNote>
              {`A family already holding ${formatCurrency(cap)} will be refused the next deposit, with the figure quoted. Lowering this later does not claw anything back — a balance taken while the ceiling was higher is money the school agreed to hold, and it stays until it is spent or returned.`}
            </SettingsNote>
          )}
        </SettingsCard>

        <SettingsFooter
          canEdit={canEdit}
          pending={pending}
          dirty={form.formState.isDirty}
          label="Save wallet settings"
        />
      </form>
    </Form>
  );
}
