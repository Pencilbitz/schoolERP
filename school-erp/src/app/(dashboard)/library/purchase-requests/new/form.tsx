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
import { createLibraryPurchaseRequest } from '@/features/library/actions';
import { useTransition } from '@/hooks/use-transition';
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

interface Line {
  book_id: string;
  quantity: number;
}

export function PurchaseRequestForm({ books, libraries }: { books: BookOption[]; libraries: LibraryOption[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [libraryId, setLibraryId] = useState(libraries[0]?.id ?? '');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Line[]>([{ book_id: '', quantity: 1 }]);

  function addLine() {
    setLines((prev) => [...prev, { book_id: '', quantity: 1 }]);
  }
  function removeLine(index: number) {
    setLines((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== index)));
  }
  function updateLine(index: number, patch: Partial<Line>) {
    setLines((prev) => prev.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  }

  function submit() {
    startTransition(async () => {
      const result = await createLibraryPurchaseRequest({
        library_id: libraryId,
        notes: notes || undefined,
        items: lines.filter((l) => l.book_id).map((l) => ({ book_id: l.book_id, quantity: l.quantity })),
      });
      toastResult(result, 'Purchase request raised.');
      if (result.ok) router.push('/library/purchase-requests');
    });
  }

  const canSubmit = libraryId && lines.some((l) => l.book_id && l.quantity > 0);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Details</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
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
            <Label>Notes</Label>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={1} placeholder="Why these books?" />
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
            <div key={i} className="grid items-end gap-3 rounded-lg border p-3 sm:grid-cols-[1fr_120px_40px]">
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
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => removeLine(i)}
                disabled={lines.length <= 1}
              >
                <Trash2 className="size-4 text-muted-foreground" aria-hidden />
              </Button>
            </div>
          ))}
        </CardContent>
      </Card>

      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={() => router.back()} disabled={pending}>
          Cancel
        </Button>
        <Button onClick={submit} disabled={pending || !canSubmit}>
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
          Raise request
        </Button>
      </div>
    </div>
  );
}
