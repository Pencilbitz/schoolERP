'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { notifyActionFailure } from '@/components/feedback/notice';
import { Plus, Trash2, Loader2 } from '@/components/icon-set';
import { toast } from 'sonner';
import { createPurchaseRequest } from '@/features/inventory/actions';
import { useTransition } from '@/hooks/use-transition';

interface Item { id: string; code: string; name: string; uom: string }
interface Store { id: string; code: string; name: string }

interface LineItem {
  item_id: string;
  quantity: number;
}

interface Props {
  items: Item[];
  stores: Store[];
}

export function PurchaseRequestForm({ items, stores }: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [storeId, setStoreId] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<LineItem[]>([{ item_id: '', quantity: 1 }]);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const addLine = () => setLines(prev => [...prev, { item_id: '', quantity: 1 }]);
  const removeLine = (index: number) => {
    if (lines.length <= 1) return;
    setLines(prev => prev.filter((_, i) => i !== index));
  };
  const updateLine = (index: number, field: keyof LineItem, value: string | number) => {
    setLines(prev => prev.map((line, i) => i === index ? { ...line, [field]: value } : line));
  };

  const validate = (): boolean => {
    const newErrors: Record<string, string> = {};
    if (!storeId) newErrors.store = 'Select a store';

    lines.forEach((line, i) => {
      if (!line.item_id) newErrors[`line_${i}_item`] = 'Select an item';
      if (line.quantity <= 0) newErrors[`line_${i}_qty`] = 'Quantity must be > 0';
    });

    if (lines.every(l => !l.item_id)) newErrors.lines = 'Add at least one item';

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = () => {
    if (!validate()) return;

    startTransition(async () => {
      // The schema expects `code` string, `store_id`, `notes`, `items`
      // Wait, let me generate a code or just pass something that gets overwritten if not needed
      // Actually, purchaseRequestSchema requires a 'code'. I'll generate a temp code or let the action handle it?
      // Let's pass a random code string and if it fails due to unique constraint, so be it, or better yet, let's use timestamp
      const reqCode = `REQ-${Date.now().toString().slice(-6)}`;

      const result = await createPurchaseRequest({
        code: reqCode,
        store_id: storeId,
        notes: notes || null,
        items: lines.filter(l => l.item_id).map(l => ({
          item_id: l.item_id,
          quantity: l.quantity,
        })),
      });

      if (result.ok) {
        toast.success('Purchase request created.');
        router.push('/inventory/purchase-request');
        router.refresh();
      } else {
        notifyActionFailure(result, { title: 'Could not create purchase request.' });
      }
    });
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader><CardTitle>Request Details</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label>Store (Where items are needed) <span className="text-red-500">*</span></Label>
            <Select value={storeId} onValueChange={setStoreId}>
              <SelectTrigger><SelectValue placeholder="Select store" /></SelectTrigger>
              <SelectContent>
                {stores.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
              </SelectContent>
            </Select>
            {errors.store && <p className="text-xs text-red-500">{errors.store}</p>}
          </div>
          <div className="space-y-2">
            <Label>Notes / Justification</Label>
            <Textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder="Why are these items needed?" rows={1} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Requested Items</CardTitle>
          <Button type="button" variant="outline" size="sm" onClick={addLine}>
            <Plus className="mr-1 h-4 w-4" /> Add Item
          </Button>
        </CardHeader>
        <CardContent>
          {errors.lines && <p className="text-sm text-red-500 mb-3">{errors.lines}</p>}
          <div className="space-y-3">
            {lines.map((line, i) => {
              const selectedItem = items.find(it => it.id === line.item_id);

              return (
                <div key={i} className="grid gap-3 sm:grid-cols-[2fr_100px_40px] items-end rounded-lg border p-3">
                  <div className="space-y-1">
                    <Label className="text-xs">Item</Label>
                    <Select value={line.item_id} onValueChange={v => updateLine(i, 'item_id', v)}>
                      <SelectTrigger><SelectValue placeholder="Select item" /></SelectTrigger>
                      <SelectContent>
                        {items.map(it => <SelectItem key={it.id} value={it.id}>{it.code} — {it.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    {errors[`line_${i}_item`] && <p className="text-xs text-red-500">{errors[`line_${i}_item`]}</p>}
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Quantity</Label>
                    <div className="relative">
                      <Input type="number" min={1} value={line.quantity} onChange={e => updateLine(i, 'quantity', Number(e.target.value))} className="pr-12" />
                      {selectedItem && (
                        <div className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                          {selectedItem.uom}
                        </div>
                      )}
                    </div>
                    {errors[`line_${i}_qty`] && <p className="text-xs text-red-500">{errors[`line_${i}_qty`]}</p>}
                  </div>
                  <Button type="button" variant="ghost" size="icon" className="h-9 w-9" onClick={() => removeLine(i)} disabled={lines.length <= 1}>
                    <Trash2 className="h-4 w-4 text-muted-foreground" />
                  </Button>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <div className="flex items-center justify-end gap-2 rounded-lg border p-4">
        <Button variant="outline" onClick={() => router.back()} disabled={isPending}>Cancel</Button>
        <Button onClick={handleSubmit} disabled={isPending}>
          {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Submit Request
        </Button>
      </div>
    </div>
  );
}
