'use client';

import { Archive, Landmark, Pencil, Plus } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { Badge } from '@/components/ui/badge';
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
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import {
  archiveLinkedAccount,
  saveLinkedAccount,
} from '@/features/platform/integrations/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { splitProfileFor } from '@/lib/payments/types';

export interface LinkedAccount {
  id: string;
  gatewayId: string;
  bankAccountId: string;
  name: string;
  providerAccountId: string;
  status: 'pending' | 'active' | 'suspended';
  isActive: boolean;
  note: string | null;
}

export interface MerchantOption {
  id: string;
  name: string;
  provider: string;
  /** False when no adapter in this system can send a split for that provider. */
  splits: boolean;
}

const STATUSES: { value: LinkedAccount['status']; label: string; hint: string }[] = [
  {
    value: 'pending',
    label: 'Pending at the gateway',
    hint: 'Onboarding or KYC is not finished. Money sent here would be held, so it cannot be switched on.',
  },
  { value: 'active', label: 'Active', hint: 'The gateway has activated it and it can receive settlement.' },
  {
    value: 'suspended',
    label: 'Suspended',
    hint: 'The gateway has stopped it. Payments routed to its bank are refused rather than misdirected.',
  },
];

/**
 * The accounts a school's money is split into, under one merchant account.
 *
 * ── The division of labour this screen is one half of ──────────────────────
 * The school owns its banks and decides which fees belong to which — it does
 * that at Fees → Banking, in its own vocabulary, without ever seeing a
 * credential. This screen is the other half: an operator says which gateway-side
 * account each of those banks corresponds to. Neither side has to know about the
 * other, and the payment path joins them (see `attachLinkedAccount`).
 *
 * That split is why the bank picker here is the important field. It is not a
 * label — it is the join key. A destination attached to the wrong bank sends
 * transport money to the tuition account and nothing in this product will say
 * so, because both halves are individually valid.
 *
 * ── Why one merchant account and not several ───────────────────────────────
 * Because the alternative — a full `payment_gateways` row per bank, which is
 * what existed before 0310 — needs a separate merchant onboarding, PAN and
 * settlement cycle per bank account. No school does that. Every gateway sells
 * this instead: Razorpay calls it Route, Cashfree calls it Easy Split, PayU and
 * Atom call it sub-merchants. One set of credentials, many destinations.
 */
export function LinkedAccountsManager({
  schoolId,
  accounts,
  merchants,
  banks,
  canEdit,
}: {
  schoolId: string;
  accounts: LinkedAccount[];
  merchants: MerchantOption[];
  banks: { id: string; name: string }[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<LinkedAccount | null | undefined>(undefined);

  const merchantById = useMemo(
    () => new Map(merchants.map((row) => [row.id, row])),
    [merchants],
  );
  const bankById = useMemo(() => new Map(banks.map((row) => [row.id, row])), [banks]);

  /*
   * Which banks still have nowhere to settle.
   *
   * Shown rather than left to be noticed, because the failure it predicts is
   * the quiet one: a bank with no destination takes its money into the merchant
   * account, which is a legitimate configuration for a school that wants it and
   * an invisible mistake for a school that does not.
   */
  const unmapped = banks.filter(
    (bank) => !accounts.some((account) => account.bankAccountId === bank.id),
  );

  if (merchants.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
        Add a merchant account above first. A linked account is a destination
        <em> under </em>
        one merchant account — it is charged through that account&rsquo;s credentials and cannot
        exist on its own.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {canEdit && (
        <div className="flex justify-end">
          <Button size="sm" onClick={() => setEditing(null)}>
            <Plus className="size-4" aria-hidden />
            Add linked account
          </Button>
        </div>
      )}

      {accounts.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
          No linked accounts. Every fee this school collects online settles into the merchant
          account itself.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted/60">
              <tr className="text-left">
                <th className="px-4 py-3 font-medium">Destination</th>
                <th className="px-4 py-3 font-medium">Bank account</th>
                <th className="px-4 py-3 font-medium">Under</th>
                <th className="px-4 py-3 font-medium">Status</th>
                {canEdit && (
                  <th className="w-24 px-4 py-3">
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {accounts.map((account) => {
                const merchant = merchantById.get(account.gatewayId);
                const profile = splitProfileFor(merchant?.provider ?? '');
                return (
                  <tr key={account.id}>
                    <td className="px-4 py-3">
                      <p className="font-medium">{account.name}</p>
                      <p className="font-mono text-xs text-muted-foreground">
                        {account.providerAccountId}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1.5">
                        <Landmark className="size-3.5 text-muted-foreground" aria-hidden />
                        {bankById.get(account.bankAccountId)?.name ?? 'A retired account'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      <p>{merchant?.name ?? '—'}</p>
                      <p className="text-xs">{profile.featureLabel}</p>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {account.isActive ? <Badge>On</Badge> : <Badge variant="outline">Off</Badge>}
                        {account.status !== 'active' && (
                          <Badge variant="outline" className="text-destructive">
                            {account.status}
                          </Badge>
                        )}
                        {/*
                          The same honesty the merchant table shows about an
                          unimplemented provider, one level down. A destination
                          configured against a gateway this system cannot split
                          through will REFUSE the payment rather than misdirect
                          it — being told now is much better than at the counter.
                        */}
                        {merchant && !merchant.splits && (
                          <Badge variant="outline">Cannot split yet</Badge>
                        )}
                      </div>
                    </td>
                    {canEdit && (
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-1">
                          <Button
                            size="icon"
                            variant="ghost"
                            className="size-8"
                            aria-label={`Edit ${account.name}`}
                            onClick={() => setEditing(account)}
                          >
                            <Pencil className="size-3.5" aria-hidden />
                          </Button>
                          <ConfirmDialog
                            trigger={
                              <Button
                                size="icon"
                                variant="ghost"
                                className="size-8"
                                aria-label={`Retire ${account.name}`}
                              >
                                <Archive className="size-3.5" aria-hidden />
                              </Button>
                            }
                            title={`Retire “${account.name}”?`}
                            description="Fees mapped to its bank account will settle into the main merchant account from the next payment onwards. Payments already taken keep their own record of where the money went."
                            confirmLabel="Retire destination"
                            onConfirm={async () => {
                              toastResult(
                                await archiveLinkedAccount(schoolId, account.id),
                                'Destination retired.',
                              );
                              router.refresh();
                            }}
                          />
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {accounts.length > 0 && unmapped.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Settling into the merchant account: {unmapped.map((bank) => bank.name).join(', ')}.
        </p>
      )}

      {editing !== undefined && (
        <LinkedAccountDialog
          schoolId={schoolId}
          account={editing}
          merchants={merchants}
          banks={banks}
          taken={accounts}
          onClose={() => setEditing(undefined)}
        />
      )}
    </div>
  );
}

function LinkedAccountDialog({
  schoolId,
  account,
  merchants,
  banks,
  taken,
  onClose,
}: {
  schoolId: string;
  account: LinkedAccount | null;
  merchants: MerchantOption[];
  banks: { id: string; name: string }[];
  /** Every destination that exists, so a bank already spoken for can be greyed. */
  taken: LinkedAccount[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [form, setForm] = useState({
    gateway_id: account?.gatewayId ?? merchants[0]?.id ?? '',
    bank_account_id: account?.bankAccountId ?? '',
    name: account?.name ?? '',
    provider_account_id: account?.providerAccountId ?? '',
    status: account?.status ?? ('pending' as LinkedAccount['status']),
    is_active: account?.isActive ?? false,
    note: account?.note ?? '',
  });

  const merchant = merchants.find((row) => row.id === form.gateway_id);
  /*
   * The field label, the placeholder and the hint all come from here.
   *
   * An operator reading "Linked account ID" while their Cashfree dashboard says
   * "Vendor ID" types something, and what they type is only wrong at the moment
   * a parent pays. The vocabulary follows the provider for exactly that reason.
   */
  const profile = splitProfileFor(merchant?.provider ?? '');
  const status = STATUSES.find((row) => row.value === form.status);

  /*
   * A bank another destination already owns, under the SAME merchant account.
   *
   * 0310's unique index refuses this, and the action turns the refusal into a
   * sentence — but a disabled option explains it before somebody fills in a
   * whole form. Scoped by merchant, because one bank may legitimately have a
   * destination under each of two merchant accounts.
   */
  const spokenFor = new Set(
    taken
      .filter((row) => row.gatewayId === form.gateway_id && row.id !== account?.id)
      .map((row) => row.bankAccountId),
  );

  function submit() {
    startTransition(async () => {
      const result = await saveLinkedAccount(
        schoolId,
        {
          gateway_id: form.gateway_id,
          bank_account_id: form.bank_account_id,
          name: form.name,
          provider_account_id: form.provider_account_id,
          status: form.status,
          is_active: form.is_active,
          note: form.note || null,
        },
        account?.id,
      );
      if (toastResult(result, 'Settlement destination saved.')) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      {/* `sm:` prefix, or the base `sm:max-w-lg` wins and this renders at 512px. */}
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{account ? 'Edit destination' : 'Add linked account'}</DialogTitle>
          <DialogDescription>
            Money for the fees mapped to this bank account is settled here instead of into the
            merchant account. The school chooses which fees under Fees → Banking.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="linked-merchant">Merchant account</Label>
            <Select
              value={form.gateway_id}
              onValueChange={(value) => setForm((f) => ({ ...f, gateway_id: value }))}
            >
              <SelectTrigger id="linked-merchant" className="w-full">
                {/*
                  Children AND a placeholder, both needed for different states.

                  A bare `SelectValue` renders blank in this app — hence the
                  children. But Radix ignores those children entirely while
                  nothing is selected and renders `placeholder` instead, so a
                  fresh form with no value shows an empty trigger the width of
                  its chevron. That is what this pair fixes.
                */}
                <SelectValue placeholder="Pick an account">{merchant?.name}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {merchants.map((row) => (
                  <SelectItem key={row.id} value={row.id}>
                    {row.name} · {row.provider}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              Charged through this account&rsquo;s credentials. {profile.featureLabel}.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="linked-bank">Settles into</Label>
            <Select
              value={form.bank_account_id}
              onValueChange={(value) => setForm((f) => ({ ...f, bank_account_id: value }))}
            >
              <SelectTrigger id="linked-bank" className="w-full">
                <SelectValue placeholder="Pick a bank">
                  {banks.find((bank) => bank.id === form.bank_account_id)?.name}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {banks.map((bank) => (
                  <SelectItem key={bank.id} value={bank.id} disabled={spokenFor.has(bank.id)}>
                    {bank.name}
                    {spokenFor.has(bank.id) ? ' — already mapped' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              The school&rsquo;s own bank account. Fees routed to it are credited here.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="linked-name">Name</Label>
            <Input
              id="linked-name"
              value={form.name}
              onChange={(event) => setForm((f) => ({ ...f, name: event.target.value }))}
              placeholder="Transport A/C"
            />
            <p className="text-xs text-muted-foreground">
              What the office calls it. Appears in the reason when a payment is refused.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="linked-id">
              {profile.accountNoun.charAt(0).toUpperCase() + profile.accountNoun.slice(1)} ID
            </Label>
            <Input
              id="linked-id"
              value={form.provider_account_id}
              onChange={(event) =>
                setForm((f) => ({ ...f, provider_account_id: event.target.value }))
              }
              className="font-mono"
              placeholder={merchant?.provider === 'razorpay' ? 'acc_LxWq93hR2mKtPz' : ''}
            />
            <p className="text-xs text-muted-foreground">From {profile.where}.</p>
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="linked-status">Status at the gateway</Label>
            <Select
              value={form.status}
              onValueChange={(value) =>
                setForm((f) => ({ ...f, status: value as LinkedAccount['status'] }))
              }
            >
              <SelectTrigger id="linked-status" className="w-full">
                <SelectValue placeholder="Pick a status">{status?.label}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {STATUSES.map((row) => (
                  <SelectItem key={row.value} value={row.value}>
                    {row.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">{status?.hint}</p>
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="linked-note">Note</Label>
            <Textarea
              id="linked-note"
              value={form.note}
              rows={2}
              onChange={(event) => setForm((f) => ({ ...f, note: event.target.value }))}
              placeholder="Optional. Who asked for this account, or which organisation it belongs to."
            />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-border px-4 py-3 sm:col-span-2">
            <div className="space-y-0.5">
              <Label htmlFor="linked-active">Use this destination</Label>
              <p className="text-xs text-muted-foreground">
                Off means fees mapped to this bank settle into the merchant account as before.
              </p>
            </div>
            <Switch
              id="linked-active"
              checked={form.is_active}
              onCheckedChange={(checked) => setForm((f) => ({ ...f, is_active: checked }))}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={pending || !form.bank_account_id || !form.gateway_id}>
            {pending ? 'Saving…' : 'Save destination'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
