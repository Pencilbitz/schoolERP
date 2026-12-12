'use client';

import { Archive, Pencil, Plus } from '@/components/icon-set';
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
import { Switch } from '@/components/ui/switch';
import {
  archiveTenantBankAccount,
  saveTenantBankAccount,
} from '@/features/platform/integrations/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

export interface TenantBank {
  id: string;
  name: string;
  accountNumber: string | null;
  ifsc: string | null;
  isDefault: boolean;
  isActive: boolean;
  /** True when a live settlement destination pays into it — it cannot be retired. */
  hasDestination: boolean;
}

/**
 * A school's bank accounts, as many as it banks in.
 *
 * ── Why this is on the operator's screen at all ────────────────────────────
 * The school has always had its own — `/fees/banking`, where the bursar adds an
 * account and knows the IFSC — and that screen is unchanged. This one exists
 * because of the order the work happens in: a linked settlement account attaches
 * to a bank account, so an operator setting up split settlement needs the bank
 * to EXIST before there is anything to attach to. Without this the operator's
 * only recourse is to telephone the school and talk somebody through a screen in
 * a different part of the product before they can finish their own job.
 *
 * ── The cost, stated plainly ───────────────────────────────────────────────
 * Two editors for one table. The operator and the bursar can both change the
 * same row and neither sees the other doing it. That is accepted for the reason
 * `payment_gateways` is operator-only while the routing that points at it is
 * not: the person who needs the row to exist and the person who knows what goes
 * in it are different people, and making either wait on the other is how
 * onboarding stalls.
 *
 * What must not happen is the two paths disagreeing about the RULES, so "one
 * default per school" lives in SQL (0313) rather than in either screen.
 */
export function TenantBanksManager({
  schoolId,
  schoolName,
  banks,
  canEdit,
}: {
  schoolId: string;
  schoolName: string;
  banks: TenantBank[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<TenantBank | null | undefined>(undefined);

  return (
    <div className="space-y-4">
      {canEdit && (
        <div className="flex justify-end">
          <Button size="sm" onClick={() => setEditing(null)}>
            <Plus className="size-4" aria-hidden />
            Add bank account
          </Button>
        </div>
      )}

      {banks.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
          {/* Template literal — JSX eats the space after an expression when the
              sentence wraps, giving "Greenwood Highhas no bank accounts". */}
          {`${schoolName} has no bank accounts. Add one here, or the school can add its own ` +
            'under Fees → Banking — a settlement destination has nothing to attach to until ' +
            'one exists.'}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted/60">
              <tr className="text-left">
                <th className="px-4 py-3 font-medium">Account</th>
                <th className="px-4 py-3 font-medium">Number</th>
                <th className="px-4 py-3 font-medium">IFSC</th>
                <th className="px-4 py-3 font-medium">Status</th>
                {canEdit && (
                  <th className="w-24 px-4 py-3">
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {banks.map((bank) => (
                <tr key={bank.id}>
                  <td className="px-4 py-3 font-medium">{bank.name}</td>
                  <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                    {bank.accountNumber ?? '—'}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                    {bank.ifsc ?? '—'}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {bank.isActive ? <Badge>Live</Badge> : <Badge variant="outline">Off</Badge>}
                      {bank.isDefault && <Badge variant="outline">Default</Badge>}
                      {/*
                        Said here rather than only at the moment of refusal. The
                        retire button is disabled below and this is the reason
                        why — a disabled control with no explanation reads as a
                        fault in the screen.
                      */}
                      {bank.hasDestination && <Badge variant="outline">Settles directly</Badge>}
                    </div>
                  </td>
                  {canEdit && (
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        <Button
                          size="icon"
                          variant="ghost"
                          className="size-8"
                          aria-label={`Edit ${bank.name}`}
                          onClick={() => setEditing(bank)}
                        >
                          <Pencil className="size-3.5" aria-hidden />
                        </Button>
                        {bank.hasDestination ? (
                          <Button
                            size="icon"
                            variant="ghost"
                            className="size-8"
                            disabled
                            aria-label={`${bank.name} cannot be retired while a destination pays into it`}
                            title="Retire its settlement destination first, because it still receives gateway money."
                          >
                            <Archive className="size-3.5" aria-hidden />
                          </Button>
                        ) : (
                          <ConfirmDialog
                            trigger={
                              <Button
                                size="icon"
                                variant="ghost"
                                className="size-8"
                                aria-label={`Retire ${bank.name}`}
                              >
                                <Archive className="size-3.5" aria-hidden />
                              </Button>
                            }
                            title={`Retire “${bank.name}”?`}
                            description="It stops being offered on new receipts and stops being the default. Receipts already settled into it keep naming it."
                            confirmLabel="Retire account"
                            onConfirm={async () => {
                              toastResult(
                                await archiveTenantBankAccount(schoolId, bank.id),
                                'Bank account retired.',
                              );
                              router.refresh();
                            }}
                          />
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing !== undefined && (
        <BankDialog
          schoolId={schoolId}
          bank={editing}
          onClose={() => setEditing(undefined)}
        />
      )}
    </div>
  );
}

function BankDialog({
  schoolId,
  bank,
  onClose,
}: {
  schoolId: string;
  bank: TenantBank | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [form, setForm] = useState({
    name: bank?.name ?? '',
    account_number: bank?.accountNumber ?? '',
    ifsc: bank?.ifsc ?? '',
    branch: '',
    is_default: bank?.isDefault ?? false,
    is_active: bank?.isActive ?? true,
  });

  function submit() {
    startTransition(async () => {
      const result = await saveTenantBankAccount(
        schoolId,
        {
          name: form.name,
          account_number: form.account_number || null,
          ifsc: form.ifsc || null,
          branch: form.branch || null,
          is_default: form.is_default,
          is_active: form.is_active,
        },
        bank?.id,
      );
      if (toastResult(result, 'Bank account saved.')) {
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
          <DialogTitle>{bank ? 'Edit bank account' : 'Add bank account'}</DialogTitle>
          <DialogDescription>
            One of the school&rsquo;s own accounts. Fees are mapped to it on the school&rsquo;s
            banking screen, and a linked settlement account attaches to it here.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="bank-name">Account name</Label>
            <Input
              id="bank-name"
              value={form.name}
              onChange={(event) => setForm((f) => ({ ...f, name: event.target.value }))}
              placeholder="ICICI Bank — Transport A/c"
            />
            <p className="text-xs text-muted-foreground">
              What the office calls it. It is what a receipt names.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="bank-number">Account number</Label>
            <Input
              id="bank-number"
              value={form.account_number}
              onChange={(event) => setForm((f) => ({ ...f, account_number: event.target.value }))}
              className="font-mono"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="bank-ifsc">IFSC</Label>
            <Input
              id="bank-ifsc"
              value={form.ifsc}
              onChange={(event) => setForm((f) => ({ ...f, ifsc: event.target.value }))}
              className="font-mono"
            />
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="bank-branch">Branch</Label>
            <Input
              id="bank-branch"
              value={form.branch}
              onChange={(event) => setForm((f) => ({ ...f, branch: event.target.value }))}
            />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-border px-4 py-3">
            <div className="space-y-0.5">
              <Label htmlFor="bank-active">Live</Label>
              <p className="text-xs text-muted-foreground">Offered when a receipt is written.</p>
            </div>
            <Switch
              id="bank-active"
              checked={form.is_active}
              onCheckedChange={(checked) => setForm((f) => ({ ...f, is_active: checked }))}
            />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-border px-4 py-3">
            <div className="space-y-0.5">
              <Label htmlFor="bank-default">Default</Label>
              <p className="text-xs text-muted-foreground">
                What a receipt names when the clerk does not choose. Setting this clears it
                elsewhere.
              </p>
            </div>
            <Switch
              id="bank-default"
              checked={form.is_default}
              onCheckedChange={(checked) => setForm((f) => ({ ...f, is_default: checked }))}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={pending || form.name.trim().length < 2}>
            {pending ? 'Saving…' : 'Save account'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
