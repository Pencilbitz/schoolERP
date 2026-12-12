'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { HandCoins, Loader2 } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { setCommissionTerms } from '@/features/platform/partners/actions';
import {
  COMMISSION_KIND_LABELS,
  describeCommission,
  type CommissionKind,
} from '@/features/platform/partners/types';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

interface PartnerOption {
  id: string;
  code: string;
  name: string;
  kind: string;
  value: number;
}

const NOBODY = '__nobody__';

/**
 * Who introduced this school, and what they earn for it.
 *
 * ── Why this is its own panel and not four more fields on the order form ──
 * The order form is frozen the moment the order is approved — correctly, since
 * a re-priced order cannot be reconciled against invoices already raised under
 * it. The partner's share is not the school's price: it is what WE pay, out of
 * money already collected, and it routinely needs setting after the fact
 * (a partner signed up late, a share renegotiated at renewal). Locking it to
 * the order's approval would mean the commission could only ever be recorded
 * in the few days before the school went live.
 *
 * What it cannot do is rewrite history: `accrue_partner_commissions` stamps the
 * basis on each earning when it accrues, so changing the share here changes
 * what is earned from the NEXT invoice onward and leaves the months already
 * worked out exactly as they were.
 */
export function CommissionPanel({
  purchaseOrderId,
  partners,
  partnerId,
  commissionKind,
  commissionValue,
  commissionPeriods,
  commissionNote,
  canEdit,
}: {
  purchaseOrderId: string;
  partners: PartnerOption[];
  partnerId: string | null;
  commissionKind: CommissionKind | null;
  commissionValue: number | null;
  commissionPeriods: number | null;
  commissionNote: string | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [partner, setPartner] = useState(partnerId ?? NOBODY);
  const [kind, setKind] = useState<CommissionKind>(commissionKind ?? 'percent');
  const [value, setValue] = useState(String(commissionValue ?? ''));
  const [periods, setPeriods] = useState(String(commissionPeriods ?? ''));
  const [note, setNote] = useState(commissionNote ?? '');
  const [saving, startSaving] = useTransition();

  const chosen = partners.find((option) => option.id === partner);
  const tagged = partner !== NOBODY;

  function onPartnerChange(next: string) {
    setPartner(next);
    // Pre-fill from what this partner usually earns, so the common case is
    // two clicks. Only when the field is still empty — never overwrite a
    // number somebody has typed.
    const option = partners.find((p) => p.id === next);
    if (option && !value) {
      setKind(option.kind as CommissionKind);
      setValue(String(option.value));
    }
  }

  function onSave() {
    startSaving(async () => {
      const result = await setCommissionTerms({
        purchaseOrderId,
        partnerId: tagged ? partner : '',
        commissionKind: tagged ? kind : '',
        commissionValue: tagged ? Number(value || 0) : null,
        commissionPeriods: periods ? Number(periods) : null,
        commissionNote: note,
      });
      if (toastResult(result, tagged ? 'Commission saved.' : 'Partner removed from this order.')) {
        router.refresh();
      }
    });
  }

  return (
    <div className="surface-card space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <HandCoins className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">
            {chosen ? chosen.name : 'Nobody is tagged to this order'}
          </p>
          <p className="text-xs text-muted-foreground">
            {chosen
              ? `${chosen.code} · ${describeCommission(kind, Number(value || 0))}`
              : 'Tag the partner who signed this school up, and their share is worked out from every invoice.'}
          </p>
        </div>
        {chosen && (
          <Button asChild variant="ghost" size="sm">
            <Link href={`/master/partners/${chosen.id}`}>Open partner</Link>
          </Button>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1.5">
          <Label htmlFor="commission-partner">Partner</Label>
          <Select value={partner} onValueChange={onPartnerChange} disabled={!canEdit}>
            <SelectTrigger id="commission-partner">
              {/* Label as children — a bare SelectValue paints an empty trigger
                  until the menu has been opened once. */}
              <SelectValue>{chosen ? chosen.name : 'Nobody'}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NOBODY}>Nobody</SelectItem>
              {partners.map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  {option.name} · {option.code}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="commission-kind">What they earn</Label>
          <Select
            value={kind}
            onValueChange={(next) => setKind(next as CommissionKind)}
            disabled={!canEdit || !tagged}
          >
            <SelectTrigger id="commission-kind">
              <SelectValue>{COMMISSION_KIND_LABELS[kind]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {Object.entries(COMMISSION_KIND_LABELS).map(([optionValue, label]) => (
                <SelectItem key={optionValue} value={optionValue}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="commission-value">
            {kind === 'percent' ? 'Percent of each bill' : 'Rupees'}
          </Label>
          <Input
            id="commission-value"
            type="number"
            min={0}
            step="0.01"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            disabled={!canEdit || !tagged}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="commission-periods">For how long</Label>
          <Input
            id="commission-periods"
            type="number"
            min={1}
            placeholder="Every bill, for ever"
            value={periods}
            onChange={(event) => setPeriods(event.target.value)}
            disabled={!canEdit || !tagged}
          />
          <p className="text-xs text-muted-foreground">
            Blank means for as long as the school keeps paying. A number is that many bills.
          </p>
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="commission-note">Note</Label>
        <Input
          id="commission-note"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder="Anything agreed that the numbers above do not say"
          disabled={!canEdit}
        />
      </div>

      {canEdit && (
        <div className="flex justify-end">
          <Button size="sm" onClick={onSave} disabled={saving}>
            {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Save commission
          </Button>
        </div>
      )}
    </div>
  );
}
