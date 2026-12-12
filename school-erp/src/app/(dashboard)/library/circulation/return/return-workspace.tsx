'use client';

import { CheckCircle2, Loader2, ScanLine, XCircle } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  findActiveLoanForCopy,
  findLibraryCopyByCode,
  returnLibraryBook,
  type ActiveLoan,
  type ScannedCopy,
} from '@/features/library/actions';
import { LIBRARY_BOOK_CONDITION_LABELS, LIBRARY_BOOK_CONDITIONS } from '@/features/library/schema';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { LibraryBookCondition } from '@/types/database';

export function ReturnWorkspace() {
  const router = useRouter();
  const [copyInput, setCopyInput] = useState('');
  const [copy, setCopy] = useState<ScannedCopy | null>(null);
  const [loan, setLoan] = useState<ActiveLoan | null>(null);
  const [condition, setCondition] = useState<LibraryBookCondition>('good');
  const [error, setError] = useState<string | null>(null);
  const [finding, startFind] = useTransition();
  const [returning, startReturn] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);

  function findCopy() {
    setError(null);
    setLoan(null);
    startFind(async () => {
      const copyResult = await findLibraryCopyByCode(copyInput);
      if (!copyResult.ok) {
        setError(copyResult.error);
        setCopy(null);
        return;
      }
      const loanResult = await findActiveLoanForCopy(copyResult.data.copy_id);
      if (!loanResult.ok) {
        setError(loanResult.error);
        setCopy(copyResult.data);
        return;
      }
      setCopy(copyResult.data);
      setLoan(loanResult.data);
      setCondition('good');
    });
  }

  function confirmReturn() {
    if (!copy) return;
    startReturn(async () => {
      const result = await returnLibraryBook({ copy_id: copy.copy_id, condition });
      toastResult(
        result,
        result.ok && result.data.fineOutstanding > 0
          ? `"${copy.book_title}" returned. Fine: ${formatCurrency(result.data.fineOutstanding)} — collect it in Fine Collection.`
          : `"${copy.book_title}" returned.`,
      );
      if (result.ok) {
        setCopy(null);
        setLoan(null);
        setCopyInput('');
        router.refresh();
        inputRef.current?.focus();
      }
    });
  }

  return (
    <Card className="mx-auto max-w-lg">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ScanLine className="size-4" aria-hidden />
          Scan book to return
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex gap-2">
          <div className="flex-1 space-y-1.5">
            <Label htmlFor="return-copy-code">Barcode / accession no.</Label>
            <Input
              id="return-copy-code"
              autoFocus
              ref={inputRef}
              value={copyInput}
              onChange={(e) => setCopyInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && findCopy()}
              placeholder="Scan or type…"
            />
          </div>
          <Button className="self-end" onClick={findCopy} disabled={finding || !copyInput.trim()}>
            {finding ? <Loader2 className="size-4 animate-spin" aria-hidden /> : 'Find'}
          </Button>
        </div>

        {error && (
          <p className="flex items-center gap-1.5 text-sm text-destructive">
            <XCircle className="size-4" aria-hidden /> {error}
          </p>
        )}

        {copy && loan && (
          <div className="space-y-3 rounded-lg border p-3">
            <div>
              <p className="font-medium">{copy.book_title}</p>
              <p className="font-mono text-xs text-muted-foreground">
                {copy.accession_number} · {copy.barcode}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-foreground">Held by</span>
              <span className="font-medium">{loan.member_name}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-muted-foreground">Due {loan.due_date}</span>
              {loan.is_overdue && (
                <Badge variant="destructive">{loan.overdue_days} day(s) overdue</Badge>
              )}
            </div>

            <div className="space-y-1.5">
              <Label>Condition on return</Label>
              <div className="flex flex-wrap gap-1.5">
                {LIBRARY_BOOK_CONDITIONS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCondition(c)}
                    className={cn(
                      'rounded-full border px-3 py-1 text-sm transition-colors',
                      condition === c
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border text-muted-foreground hover:bg-accent',
                    )}
                  >
                    {LIBRARY_BOOK_CONDITION_LABELS[c]}
                  </button>
                ))}
              </div>
            </div>

            <Button className="w-full" onClick={confirmReturn} disabled={returning}>
              {returning ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <CheckCircle2 className="size-4" aria-hidden />
              )}
              Confirm return
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
