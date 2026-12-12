'use client';

import { Loader2, Plus, Trash2 } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { createLibraryPurchaseOrder } from '@/features/library/actions';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { toastResult } from '@/lib/forms';

interface BookOption {
  id: string;
  title: string;
  book_code: string | null;
}
interface LibraryOption {
  id: string;
  library_name: string;
}
interface SupplierOption {
  id: string;
  company_name: string;
}
interface RequestOption {
  id: string;
  request_no: string;
  library_id: string;
  items: { book_id: string; quantity: number }[];
}

interface Line {
  book_id: string;
  quantity: number;
  unit_price: number;
}

const NONE = '__none__';

export function PurchaseOrderForm({
  books,
  libraries,
  suppliers,
  requests,
}: {
  books: BookOption[];
  libraries: LibraryOption[];
  suppliers: SupplierOption[];
  requests: RequestOption[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [libraryId, setLibraryId] = useState(libraries[0]?.id ?? '');
  const [supplierId, setSupplierId] = useState('');
  const [requestId, setRequestId] = useState(NONE);
  const [expectedDeliveryDate, setExpectedDeliveryDate] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Line[]>([{ book_id: '', quantity: 1, unit_price: 0 }]);

  function applyRequest(id: string) {
    setRequestId(id);
    if (id === NONE) return;
    const request = requests.find((r) => r.id === id);
    if (!request) return;
    setLibraryId(request.library_id);
    setLines(request.items.map((item) => ({ book_id: item.book_id, quantity: item.quantity, unit_price: 0 })));
  }

  function addLine() {
    setLines((prev) => [...prev, { book_id: '', quantity: 1, unit_price: 0 }]);
  }
  function removeLine(index: number) {
    setLines((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== index)));
  }
  function updateLine(index: number, patch: Partial<Line>) {
    setLines((prev) => prev.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  }

  const total = lines.reduce((sum, l) => sum + l.quantity * l.unit_price, 0);

  function submit() {
    startTransition(async () => {
      const result = await createLibraryPurchaseOrder({
        library_id: libraryId,
        supplier_id: supplierId,
        request_id: requestId === NONE ? null : requestId,
        expected_delivery_date: expectedDeliveryDate || undefined,
        notes: notes || undefined,
        items: lines
          .filter((l) => l.book_id)
          .map((l) => ({ book_id: l.book_id, quantity: l.quantity, unit_price: l.unit_price })),
      });
      toastResult(result, 'Purchase order created.');
      if (result.ok) router.push(`/library/purchase-orders/${result.data.id}`);
    });
  }

  const canSubmit = libraryId && supplierId && lines.some((l) => l.book_id && l.quantity > 0);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Details</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          {requests.length > 0 && (
            <div className="space-y-1.5 sm:col-span-2">
              <Label>Start from an approved request (optional)</Label>
              <Select value={requestId} onValueChange={applyRequest}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>None — build this order manually</SelectItem>
                  {requests.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {r.request_no}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label>Library</Label>
            <Select value={libraryId} onValueChange={setLibraryId}>
              <SelectTrigger>
                <SelectValue placeholder="Pick a library" />
              </SelectTrigger>
              <SelectContent>
                {libraries.map((l) => (
                  <SelectItem key={l.id} value={l.id}>
                    {l.library_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Supplier</Label>
            <Select value={supplierId} onValueChange={setSupplierId}>
              <SelectTrigger>
                <SelectValue placeholder="Pick a supplier" />
              </SelectTrigger>
              <SelectContent>
                {suppliers.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.company_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {suppliers.length === 0 && (
              <p className="text-xs text-muted-foreground">No suppliers yet. Add one under Inventory, then Suppliers.</p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label>Expected delivery date</Label>
            <Input type="date" value={expectedDeliveryDate} onChange={(e) => setExpectedDeliveryDate(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Notes</Label>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={1} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Books</CardTitle>
          <Button type="button" variant="outline" size="sm" onClick={addLine}>
            <Plus className="size-4" aria-hidden />
            Add book
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          {lines.map((line, i) => (
            <div key={i} className="grid items-end gap-3 rounded-lg border p-3 sm:grid-cols-[1fr_100px_120px_100px_40px]">
              <div className="space-y-1.5">
                <Label className="text-xs">Book</Label>
                <Select value={line.book_id} onValueChange={(v) => updateLine(i, { book_id: v })}>
                  <SelectTrigger>
                    <SelectValue placeholder="Pick a book" />
                  </SelectTrigger>
                  <SelectContent>
                    {books.map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.title} {b.book_code ? `(${b.book_code})` : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Quantity</Label>
                <Input
                  type="number"
                  min={1}
                  value={line.quantity}
                  onChange={(e) => updateLine(i, { quantity: Math.max(1, Number(e.target.value) || 1) })}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Unit price</Label>
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={line.unit_price}
                  onChange={(e) => updateLine(i, { unit_price: Math.max(0, Number(e.target.value) || 0) })}
                />
              </div>
              <p className="pb-2 text-sm tabular-nums text-muted-foreground">
                {formatCurrency(line.quantity * line.unit_price)}
              </p>
              <Button type="button" variant="ghost" size="icon" onClick={() => removeLine(i)} disabled={lines.length <= 1}>
                <Trash2 className="size-4 text-muted-foreground" aria-hidden />
              </Button>
            </div>
          ))}
          <p className="text-right text-sm font-medium">Total: {formatCurrency(total)}</p>
        </CardContent>
      </Card>

      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={() => router.back()} disabled={pending}>
          Cancel
        </Button>
        <Button onClick={submit} disabled={pending || !canSubmit}>
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
          Create order
        </Button>
      </div>
    </div>
  );
}
