'use client';

import { Archive, KeyRound, Pencil, Plus } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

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
import {
  archivePaymentGateway,
  savePaymentGateway,
} from '@/features/platform/integrations/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

const NO_BANK = '__none__';

export interface GatewayAccount {
  id: string;
  name: string;
  provider: string;
  mode: 'test' | 'live';
  keyId: string;
  /** `partner`: reached with SchoolRadar's partner key (0721). */
  connection: 'own' | 'partner';
  /** The school's Razorpay account id, for `partner`. */
  accountId: string | null;
  displayName: string | null;
  bankAccountId: string | null;
  isActive: boolean;
  sortOrder: number;
  /** Which credentials are stored. Never the values — only that they exist. */
  secretsSet: string[];
  /** False when no adapter can charge through this provider yet. */
  chargeable: boolean;
}

/**
 * The merchant accounts a school collects through.
 *
 * ── Why this screen exists separately from the Integrations tab ────────────
 * That screen edits ONE gateway, because `school_integrations` held one row per
 * kind. Since 0130 a school may run several — transport money into the bus
 * account, tuition into the main one — and without somewhere to add the second
 * one the entire routing feature is reachable only from SQL. The integrations
 * screen still works and still edits the primary account; this is where a
 * school that banks in more than one place manages the rest.
 *
 * ── Why a stored secret is never shown ─────────────────────────────────────
 * The server does not send it. The field renders empty on an account that has
 * one, which is why the label says so explicitly — otherwise an empty box on an
 * account that works reads as missing configuration, and somebody retypes a key
 * they did not need to.
 */
export function PaymentAccountsManager({
  schoolId,
  accounts,
  banks,
  providers,
  canEdit,
}: {
  /**
   * The tenant these accounts belong to.
   *
   * Passed to every action rather than read from the session: the operator
   * filling this in has no school, and the actions scope each write by school
   * as well as by row id so a stale form cannot reach a neighbouring tenant.
   */
  schoolId: string;
  accounts: GatewayAccount[];
  banks: { id: string; name: string }[];
  providers: { value: string; label: string }[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<GatewayAccount | null | undefined>(undefined);

  return (
    <div className="space-y-4">
      {canEdit && (
        <div className="flex justify-end">
          <Button size="sm" onClick={() => setEditing(null)}>
            <Plus className="size-4" aria-hidden />
            Add account
          </Button>
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-sm">
          <thead className="bg-muted/60">
            <tr className="text-left">
              <th className="px-4 py-3 font-medium">Account</th>
              <th className="px-4 py-3 font-medium">Provider</th>
              <th className="px-4 py-3 font-medium">Settles into</th>
              <th className="px-4 py-3 font-medium">Status</th>
              {canEdit && (
                <th className="w-24 px-4 py-3">
                  <span className="sr-only">Actions</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {accounts.map((account) => (
              <tr key={account.id}>
                <td className="px-4 py-3">
                  <p className="font-medium">{account.name}</p>
                  <p className="font-mono text-xs text-muted-foreground">{account.keyId || '—'}</p>
                </td>
                <td className="px-4 py-3">
                  <p>{account.provider}</p>
                  <Badge variant={account.mode === 'live' ? 'default' : 'outline'}>
                    {account.mode}
                  </Badge>
                </td>
                <td className="px-4 py-3 text-muted-foreground">
                  {banks.find((bank) => bank.id === account.bankAccountId)?.name ?? '—'}
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap gap-1">
                    {account.isActive ? (
                      <Badge>On</Badge>
                    ) : (
                      <Badge variant="outline">Off</Badge>
                    )}
                    {account.secretsSet.length === 0 && (
                      <Badge variant="outline" className="text-destructive">
                        No login details
                      </Badge>
                    )}
                    {/*
                      Said plainly rather than hidden. A school may legitimately
                      save Cashfree credentials before an adapter exists for it,
                      and being told is far better than a failure at the counter.
                    */}
                    {!account.chargeable && (
                      <Badge variant="outline">Cannot charge yet</Badge>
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
                        description="It stops accepting payments immediately, and any routing rule pointing to it stops working. Orders already created against it keep their own record."
                        confirmLabel="Retire account"
                        onConfirm={async () => {
                          toastResult(
                            await archivePaymentGateway(schoolId, account.id),
                            'Account retired.',
                          );
                          router.refresh();
                        }}
                      />
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing !== undefined && (
        <AccountDialog
          schoolId={schoolId}
          account={editing}
          banks={banks}
          providers={providers}
          onClose={() => setEditing(undefined)}
        />
      )}
    </div>
  );
}

function AccountDialog({
  schoolId,
  account,
  banks,
  providers,
  onClose,
}: {
  schoolId: string;
  account: GatewayAccount | null;
  banks: { id: string; name: string }[];
  providers: { value: string; label: string }[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [form, setForm] = useState({
    name: account?.name ?? '',
    provider: account?.provider ?? providers[0]?.value ?? 'razorpay',
    mode: account?.mode ?? 'test',
    key_id: account?.keyId ?? '',
    connection: account?.connection ?? 'own',
    account_id: account?.accountId ?? '',
    display_name: account?.displayName ?? '',
    key_secret: '',
    webhook_secret: '',
    bank_account_id: account?.bankAccountId ?? NO_BANK,
    is_active: account?.isActive ?? false,
    sort_order: String(account?.sortOrder ?? 0),
  });

  const hasStoredSecret = (account?.secretsSet ?? []).includes('key_secret');

  function submit() {
    startTransition(async () => {
      const result = await savePaymentGateway(
        schoolId,
        {
          name: form.name,
          provider: form.provider,
          mode: form.mode,
          key_id: form.key_id,
          connection: form.connection,
          account_id: form.account_id || null,
          display_name: form.display_name || null,
          key_secret: form.key_secret || null,
          webhook_secret: form.webhook_secret || null,
          bank_account_id: form.bank_account_id === NO_BANK ? null : form.bank_account_id,
          is_active: form.is_active,
          sort_order: Number(form.sort_order) || 0,
        },
        account?.id,
      );
      if (toastResult(result, 'Payment account saved.')) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{account ? `Edit “${account.name}”` : 'Add a payment account'}</DialogTitle>
          <DialogDescription>
            One merchant account. Which fees come through it is decided under Fees → Payment
            routing.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="gw-name">Account name</Label>
            <Input
              id="gw-name"
              value={form.name}
              placeholder="Razorpay — Transport"
              onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="gw-provider">Provider</Label>
            <Select
              value={form.provider}
              onValueChange={(value) => setForm((prev) => ({ ...prev, provider: value }))}
            >
              <SelectTrigger id="gw-provider">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {providers.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="gw-mode">Mode</Label>
            <Select
              value={form.mode}
              onValueChange={(value) =>
                setForm((prev) => ({ ...prev, mode: value as 'test' | 'live' }))
              }
            >
              <SelectTrigger id="gw-mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="test">Test</SelectItem>
                <SelectItem value="live">Live</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {form.provider === 'razorpay' && (
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="gw-connection">Connection</Label>
              <Select
                value={form.connection}
                onValueChange={(value) =>
                  setForm((prev) => ({ ...prev, connection: value as 'own' | 'partner' }))
                }
              >
                <SelectTrigger id="gw-connection">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="own">The school&rsquo;s own API keys</SelectItem>
                  <SelectItem value="partner">SchoolRadar partner key</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}

          {form.connection === 'partner' && form.provider === 'razorpay' ? (
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="gw-account">Razorpay account id</Label>
              <Input
                id="gw-account"
                value={form.account_id}
                placeholder="acc_XXXXXXXXXXXXXX"
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, account_id: event.target.value.trim() }))
                }
              />
              <p className="text-xs text-muted-foreground">
                From the partner dashboard&rsquo;s list of accounts. Every payment through this
                account is raised on it, so the money settles to this school&rsquo;s bank.
              </p>
            </div>
          ) : (
            <>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="gw-key">Key ID</Label>
              <Input
                id="gw-key"
                value={form.key_id}
                onChange={(event) => setForm((prev) => ({ ...prev, key_id: event.target.value }))}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="gw-secret">
                Key secret{hasStoredSecret && ' — stored'}
              </Label>
              <Input
                id="gw-secret"
                type="password"
                autoComplete="new-password"
                value={form.key_secret}
                placeholder={hasStoredSecret ? 'Leave blank to keep' : ''}
                onChange={(event) => setForm((prev) => ({ ...prev, key_secret: event.target.value }))}
              />
            </div>
            </>
          )}

          <div className="space-y-2">
            <Label htmlFor="gw-webhook">
              Webhook secret{(account?.secretsSet ?? []).includes('webhook_secret') && ' — stored'}
            </Label>
            <Input
              id="gw-webhook"
              type="password"
              autoComplete="new-password"
              value={form.webhook_secret}
              placeholder={
                (account?.secretsSet ?? []).includes('webhook_secret')
                  ? 'Leave blank to keep'
                  : ''
              }
              onChange={(event) =>
                setForm((prev) => ({ ...prev, webhook_secret: event.target.value }))
              }
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="gw-bank">Settles into</Label>
            <Select
              value={form.bank_account_id}
              onValueChange={(value) => setForm((prev) => ({ ...prev, bank_account_id: value }))}
            >
              <SelectTrigger id="gw-bank">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_BANK}>Not recorded</SelectItem>
                {banks.map((bank) => (
                  <SelectItem key={bank.id} value={bank.id}>
                    {bank.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="gw-order">Order</Label>
            <Input
              id="gw-order"
              inputMode="numeric"
              value={form.sort_order}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, sort_order: event.target.value }))
              }
            />
          </div>

          <div className="flex items-center gap-3 sm:col-span-2">
            <Switch
              id="gw-active"
              checked={form.is_active}
              onCheckedChange={(value) => setForm((prev) => ({ ...prev, is_active: value }))}
            />
            <Label htmlFor="gw-active" className="font-normal">
              Take payments through this account
            </Label>
          </div>
        </div>

        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <KeyRound className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {/*
            One address for every Razorpay account of every school: the order
            names the school (see /api/payments/razorpay). The secret is this
            account's own; a partner-connected account left blank uses the
            partner key's webhook secret.
          */}
          Razorpay webhook URL for this account: https://www.schoolradar.in/api/payments/razorpay
          — with the webhook secret above. Partner accounts may leave the secret blank to use the
          partner key&rsquo;s.
        </p>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            onClick={submit}
            disabled={
              pending ||
              !form.name ||
              (form.connection === 'partner' && form.provider === 'razorpay'
                ? !form.account_id
                : !form.key_id)
            }
          >
            Save account
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
