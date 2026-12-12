'use client';

import { AlertTriangle, CheckCircle2, Loader2, PackageX, RefreshCcw, ScanLine, XCircle } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  findActiveLoanForCopy,
  findLibraryCopyByCode,
  reportLibraryDamaged,
  reportLibraryLost,
  resolveLibraryLostDamagedCopy,
  type ActiveLoan,
  type ScannedCopy,
  type UnresolvedLostDamagedCopy,
} from '@/features/library/actions';
import { LIBRARY_BOOK_COPY_STATUS_LABELS } from '@/features/library/schema';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { toastResult } from '@/lib/forms';

export function LostDamagedWorkspace({ unresolvedCopies }: { unresolvedCopies: UnresolvedLostDamagedCopy[] }) {
  return (
    <div className="space-y-4">
      <ReportPanel />
      <ResolutionQueue copies={unresolvedCopies} />
    </div>
  );
}

function ReportPanel() {
  const router = useRouter();
  const [copyInput, setCopyInput] = useState('');
  const [copy, setCopy] = useState<ScannedCopy | null>(null);
  const [loan, setLoan] = useState<ActiveLoan | null>(null);
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [finding, startFind] = useTransition();
  const [reporting, startReport] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);

  function findCopy() {
    setError(null);
    setLoan(null);
    setAmount('');
    setNotes('');
    startFind(async () => {
      const copyResult = await findLibraryCopyByCode(copyInput);
      if (!copyResult.ok) {
        setError(copyResult.error);
        setCopy(null);
        return;
      }
      setCopy(copyResult.data);

      if (copyResult.data.status === 'issued') {
        const loanResult = await findActiveLoanForCopy(copyResult.data.copy_id);
        if (loanResult.ok) setLoan(loanResult.data);
      }
    });
  }

  function reset() {
    setCopy(null);
    setLoan(null);
    setCopyInput('');
    inputRef.current?.focus();
  }

  function submitLost() {
    if (!loan) return;
    startReport(async () => {
      const result = await reportLibraryLost({
        loan_id: loan.loan_id,
        amount: amount.trim() ? Number(amount) : null,
        notes: notes.trim() || null,
      });
      toastResult(
        result,
        result.ok
          ? `Reported lost. ${formatCurrency(result.data.fineOutstanding)} outstanding — collect it in Fine Collection.`
          : undefined,
      );
      if (result.ok) {
        reset();
        router.refresh();
      }
    });
  }

  function submitDamaged() {
    if (!copy) return;
    startReport(async () => {
      const result = await reportLibraryDamaged({
        copy_id: copy.copy_id,
        loan_id: null,
        amount: amount.trim() ? Number(amount) : null,
        notes: notes.trim() || null,
      });
      toastResult(
        result,
        result.ok && result.data.amount > 0
          ? `Reported damaged. ${formatCurrency(result.data.amount)} charged — collect it in Fine Collection.`
          : result.ok
            ? 'Reported damaged. No loan to charge for it.'
            : undefined,
      );
      if (result.ok) {
        reset();
        router.refresh();
      }
    });
  }

  const alreadyResolved = copy && (copy.status === 'lost' || copy.status === 'damaged' || copy.status === 'withdrawn');

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ScanLine className="size-4" aria-hidden />
          Report a copy lost or damaged
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex gap-2">
          <div className="max-w-xs flex-1 space-y-1.5">
            <Label htmlFor="ld-copy-code">Barcode / accession no.</Label>
            <Input
              id="ld-copy-code"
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

        {copy && alreadyResolved && (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <AlertTriangle className="size-4" aria-hidden />
            This copy is already {LIBRARY_BOOK_COPY_STATUS_LABELS[copy.status].toLowerCase()}
            {copy.status !== 'withdrawn' && ' — resolve it below (Replace / Write off).'}
          </p>
        )}

        {copy && !alreadyResolved && (
          <div className="space-y-3 rounded-lg border p-3">
            <div>
              <p className="font-medium">{copy.book_title}</p>
              <p className="font-mono text-xs text-muted-foreground">
                {copy.accession_number} · {copy.barcode}
              </p>
            </div>

            {copy.status === 'issued' && !loan && (
              <p className="text-sm text-muted-foreground">Looking up who holds this copy…</p>
            )}

            {copy.status === 'issued' && loan && (
              <>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-muted-foreground">Held by</span>
                  <span className="font-medium">{loan.member_name}</span>
                  {loan.is_overdue && <Badge variant="destructive">{loan.overdue_days} day(s) overdue</Badge>}
                </div>
                <ChargeFields amount={amount} setAmount={setAmount} notes={notes} setNotes={setNotes} />
                <Button className="w-full" onClick={submitLost} disabled={reporting}>
                  {reporting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <PackageX className="size-4" aria-hidden />}
                  Report lost — close {loan.member_name}&rsquo;s loan
                </Button>
              </>
            )}

            {copy.status !== 'issued' && (
              <>
                <p className="text-sm text-muted-foreground">
                  No one has this copy now. If a member returned it damaged recently, the charge goes on that loan automatically.
                </p>
                <ChargeFields amount={amount} setAmount={setAmount} notes={notes} setNotes={setNotes} />
                <Button className="w-full" onClick={submitDamaged} disabled={reporting}>
                  {reporting ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  ) : (
                    <AlertTriangle className="size-4" aria-hidden />
                  )}
                  Report damaged
                </Button>
              </>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function ChargeFields({
  amount,
  setAmount,
  notes,
  setNotes,
}: {
  amount: string;
  setAmount: (v: string) => void;
  notes: string;
  setNotes: (v: string) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1.5">
        <Label htmlFor="ld-amount">Charge (optional override)</Label>
        <Input
          id="ld-amount"
          type="number"
          min={0}
          step="0.01"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="Auto — from Library Settings"
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="ld-notes">Notes</Label>
        <Input id="ld-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
      </div>
    </div>
  );
}

function ResolutionQueue({ copies }: { copies: UnresolvedLostDamagedCopy[] }) {
  if (copies.length === 0) {
    return (
      <Card>
        <CardContent className="pt-6 text-sm text-muted-foreground">
          No lost or damaged copies awaiting resolution.
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Awaiting resolution</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {copies.map((copy) => (
          <ResolutionRow key={copy.id} copy={copy} />
        ))}
      </CardContent>
    </Card>
  );
}

function ResolutionRow({ copy }: { copy: UnresolvedLostDamagedCopy }) {
  const router = useRouter();
  const [open, setOpen] = useState<'write_off' | 'replace' | null>(null);
  const [notes, setNotes] = useState('');
  const [pending, startResolve] = useTransition();

  function resolve() {
    if (!open) return;
    startResolve(async () => {
      const result = await resolveLibraryLostDamagedCopy({
        copy_id: copy.id,
        action: open,
        notes: notes.trim() || null,
      });
      toastResult(result, open === 'replace' ? 'Copy replaced with a fresh one.' : 'Copy written off.');
      if (result.ok) {
        setOpen(null);
        setNotes('');
        router.refresh();
      }
    });
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
      <div className="min-w-0">
        <p className="truncate font-medium">{copy.book_title}</p>
        <p className="font-mono text-xs text-muted-foreground">
          {copy.accession_number ?? copy.barcode ?? copy.id.slice(0, 8)}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Badge variant={copy.status === 'lost' ? 'destructive' : 'secondary'}>
          {LIBRARY_BOOK_COPY_STATUS_LABELS[copy.status]}
        </Badge>

        <Dialog open={open === 'write_off'} onOpenChange={(v) => setOpen(v ? 'write_off' : null)}>
          <DialogTrigger asChild>
            <Button size="sm" variant="outline">
              Write off
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Write off this copy</DialogTitle>
              <DialogDescription>
                {copy.book_title} is retired for good — it will no longer count toward the book&rsquo;s total copies.
              </DialogDescription>
            </DialogHeader>
            <Textarea placeholder="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
            <DialogFooter>
              <Button onClick={resolve} disabled={pending}>
                {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <CheckCircle2 className="size-4" aria-hidden />}
                Confirm write-off
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={open === 'replace'} onOpenChange={(v) => setOpen(v ? 'replace' : null)}>
          <DialogTrigger asChild>
            <Button size="sm">
              <RefreshCcw className="size-3.5" aria-hidden />
              Replace
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Replace this copy</DialogTitle>
              <DialogDescription>
                {copy.book_title}&rsquo;s copy is removed from use. The new copy gets its own library number and barcode.
              </DialogDescription>
            </DialogHeader>
            <Textarea placeholder="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
            <DialogFooter>
              <Button onClick={resolve} disabled={pending}>
                {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <CheckCircle2 className="size-4" aria-hidden />}
                Confirm replacement
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}
