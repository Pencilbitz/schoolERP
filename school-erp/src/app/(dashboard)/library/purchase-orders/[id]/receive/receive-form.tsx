'use client';

import { Loader2 } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { receiveLibraryGrn } from '@/features/library/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

interface Line {
  purchase_order_item_id: string;
  bookTitle: string;
  bookCode: string | null;
  outstanding: number;
  unitPrice: number;
}

interface LineState {
  received: number;
  accepted: number;
}

export function ReceiveForm({ poId, lines }: { poId: string; lines: Line[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [challan, setChallan] = useState('');
  const [notes, setNotes] = useState('');
  const [state, setState] = useState<Record<string, LineState>>(
    Object.fromEntries(lines.map((l) => [l.purchase_order_item_id, { received: 0, accepted: 0 }])),
  );

  function update(id: string, patch: Partial<LineState>) {
    setState((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  }

  const activeLines = lines.filter((l) => state[l.purchase_order_item_id]?.received > 0);

  function submit() {
    startTransition(async () => {
      const result = await receiveLibraryGrn({
        po_id: poId,
        supplier_challan_number: challan || undefined,
        notes: notes || undefined,
        items: activeLines.map((l) => {
          const line = state[l.purchase_order_item_id];
          return {
            purchase_order_item_id: l.purchase_order_item_id,
            received_quantity: line.received,
            accepted_quantity: line.accepted,
            rejected_quantity: line.received - line.accepted,
            unit_price: l.unitPrice,
          };
        }),
      });
      toastResult(result, 'Receipt recorded.');
      if (result.ok) router.push(`/library/purchase-orders/${poId}`);
    });
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Delivery details</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Supplier challan / delivery note no.</Label>
            <Input value={challan} onChange={(e) => setChallan(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Notes</Label>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={1} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Books outstanding</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {lines.map((line) => {
            const value = state[line.purchase_order_item_id];
            const rejected = Math.max(0, value.received - value.accepted);
            return (
              <div key={line.purchase_order_item_id} className="grid items-end gap-3 rounded-lg border p-3 sm:grid-cols-[1fr_110px_110px_90px]">
                <div>
                  <p className="font-medium">{line.bookTitle}</p>
                  <p className="text-xs text-muted-foreground">
                    {line.bookCode ? `${line.bookCode} · ` : ''}
                    {line.outstanding} outstanding
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Received</Label>
                  <Input
                    type="number"
                    min={0}
                    max={line.outstanding}
                    value={value.received}
                    onChange={(e) => {
                      const received = Math.max(0, Math.min(line.outstanding, Number(e.target.value) || 0));
                      update(line.purchase_order_item_id, {
                        received,
                        accepted: Math.min(value.accepted, received),
                      });
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Accepted</Label>
                  <Input
                    type="number"
                    min={0}
                    max={value.received}
                    value={value.accepted}
                    onChange={(e) =>
                      update(line.purchase_order_item_id, {
                        accepted: Math.max(0, Math.min(value.received, Number(e.target.value) || 0)),
                      })
                    }
                  />
                </div>
                <p className="pb-2 text-sm text-muted-foreground">{rejected > 0 ? `${rejected} rejected` : ''}</p>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={() => router.back()} disabled={pending}>
          Cancel
        </Button>
        <Button onClick={submit} disabled={pending || activeLines.length === 0}>
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
          Record receipt
        </Button>
      </div>
    </div>
  );
}
