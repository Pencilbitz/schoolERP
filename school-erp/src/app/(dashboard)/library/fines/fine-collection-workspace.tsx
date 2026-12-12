'use client';

import { Check, IndianRupee, Loader2, UserRound, X, XCircle } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import {
  collectLibraryFine,
  decideLibraryFineWaiver,
  findLibraryMemberByIdentifier,
  requestLibraryFineWaiver,
  type ScannedMember,
} from '@/features/library/actions';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import type { LibraryLoanCatalogueRow } from '@/types/database';

export interface PendingWaiverRow {
  id: string;
  loan_id: string;
  member_id: string;
  amount: number;
  reason: string;
  requested_at: string;
  book_title: string;
  member_name: string;
  /** Re-read at page-load time — may be lower than `amount` if partly settled since the request. */
  fine_outstanding: number;
}

export function FineCollectionWorkspace({
  fineableLoans,
  waivers,
  mayApprove,
}: {
  fineableLoans: LibraryLoanCatalogueRow[];
  waivers: PendingWaiverRow[];
  mayApprove: boolean;
}) {
  return (
    <Tabs defaultValue="collect">
      <TabsList>
        <TabsTrigger value="collect">Collect</TabsTrigger>
        <TabsTrigger value="waivers">
          Waivers
          {waivers.length > 0 && <Badge variant="secondary">{waivers.length}</Badge>}
        </TabsTrigger>
      </TabsList>

      <TabsContent value="collect">
        <CollectTab fineableLoans={fineableLoans} />
      </TabsContent>

      <TabsContent value="waivers">
        <WaiversTab waivers={waivers} mayApprove={mayApprove} />
      </TabsContent>
    </Tabs>
  );
}

function CollectTab({ fineableLoans }: { fineableLoans: LibraryLoanCatalogueRow[] }) {
  const router = useRouter();
  const [memberInput, setMemberInput] = useState('');
  const [member, setMember] = useState<ScannedMember | null>(null);
  const [memberError, setMemberError] = useState<string | null>(null);
  const [finding, startFinding] = useTransition();

  function findMember() {
    setMemberError(null);
    startFinding(async () => {
      const result = await findLibraryMemberByIdentifier(memberInput);
      if (!result.ok) {
        setMemberError(result.error);
        setMember(null);
        return;
      }
      setMember(result.data);
    });
  }

  const loans = member ? fineableLoans.filter((l) => l.member_id === member.member_id) : [];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <UserRound className="size-4" aria-hidden />
          Find a member
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex gap-2">
          <div className="max-w-xs flex-1 space-y-1.5">
            <Label htmlFor="fine-member-code">Admission / employee no.</Label>
            <Input
              id="fine-member-code"
              autoFocus
              value={memberInput}
              onChange={(e) => setMemberInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && findMember()}
              placeholder="Scan or type…"
            />
          </div>
          <Button className="self-end" onClick={findMember} disabled={finding || !memberInput.trim()}>
            {finding ? <Loader2 className="size-4 animate-spin" aria-hidden /> : 'Find'}
          </Button>
        </div>

        {memberError && (
          <p className="flex items-center gap-1.5 text-sm text-destructive">
            <XCircle className="size-4" aria-hidden /> {memberError}
          </p>
        )}

        {member && (
          <div className="space-y-3">
            <p className="font-medium">{member.display_name}</p>
            {loans.length === 0 ? (
              <p className="text-sm text-muted-foreground">No outstanding fines on returned books for this member.</p>
            ) : (
              <div className="space-y-2">
                {loans.map((loan) => (
                  <div key={loan.id} className="flex items-center justify-between gap-3 rounded-lg border p-3">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{loan.book_title}</p>
                      <p className="text-xs text-muted-foreground">
                        Due {loan.due_date} ·{' '}
                        {loan.status === 'lost'
                          ? 'Reported lost'
                          : `Returned ${loan.returned_at?.slice(0, 10) ?? ''}`}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="font-semibold tabular-nums">{formatCurrency(loan.fine_outstanding)}</span>
                      <WaiverRequestDialog loan={loan} onDone={() => router.refresh()} />
                      <PayDialog loan={loan} onDone={() => router.refresh()} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function PayDialog({ loan, onDone }: { loan: LibraryLoanCatalogueRow; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(String(loan.fine_outstanding));
  const [pending, startPay] = useTransition();

  function submit() {
    startPay(async () => {
      const result = await collectLibraryFine({ loan_id: loan.id, amount: Number(amount) });
      toastResult(result, `${formatCurrency(Number(amount))} collected for "${loan.book_title}".`);
      if (result.ok) {
        setOpen(false);
        onDone();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <IndianRupee className="size-3.5" aria-hidden />
          Pay
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Collect fine</DialogTitle>
          <DialogDescription>
            {loan.book_title} — {formatCurrency(loan.fine_outstanding)} outstanding.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="pay-amount">Amount</Label>
          <Input
            id="pay-amount"
            type="number"
            min={0.01}
            max={loan.fine_outstanding}
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>
        <DialogFooter>
          <Button
            onClick={submit}
            disabled={pending || Number(amount) <= 0 || Number(amount) > loan.fine_outstanding}
          >
            {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />}
            Collect
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function WaiverRequestDialog({ loan, onDone }: { loan: LibraryLoanCatalogueRow; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(String(loan.fine_outstanding));
  const [reason, setReason] = useState('');
  const [pending, startRequest] = useTransition();

  function submit() {
    startRequest(async () => {
      const result = await requestLibraryFineWaiver({ loan_id: loan.id, amount: Number(amount), reason });
      toastResult(result, `Waiver of ${formatCurrency(Number(amount))} requested for "${loan.book_title}".`);
      if (result.ok) {
        setOpen(false);
        setReason('');
        onDone();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          Waive
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Request a fine waiver</DialogTitle>
          <DialogDescription>
            {loan.book_title} — {formatCurrency(loan.fine_outstanding)} outstanding. Needs approval before it takes
            effect.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="waiver-amount">Amount</Label>
            <Input
              id="waiver-amount"
              type="number"
              min={0.01}
              max={loan.fine_outstanding}
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="waiver-reason">Reason</Label>
            <Textarea id="waiver-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} />
          </div>
        </div>
        <DialogFooter>
          <Button
            onClick={submit}
            disabled={
              pending ||
              Number(amount) <= 0 ||
              Number(amount) > loan.fine_outstanding ||
              reason.trim().length < 3
            }
          >
            {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : 'Request waiver'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function WaiversTab({ waivers, mayApprove }: { waivers: PendingWaiverRow[]; mayApprove: boolean }) {
  if (waivers.length === 0) {
    return (
      <Card>
        <CardContent className="pt-6 text-sm text-muted-foreground">No waivers awaiting a decision.</CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-2">
      {waivers.map((waiver) => (
        <WaiverRow key={waiver.id} waiver={waiver} mayApprove={mayApprove} />
      ))}
    </div>
  );
}

function WaiverRow({ waiver, mayApprove }: { waiver: PendingWaiverRow; mayApprove: boolean }) {
  const router = useRouter();
  const [remark, setRemark] = useState('');
  const [decision, setDecision] = useState<'approved' | 'rejected' | null>(null);
  const [pending, startDecide] = useTransition();

  function decide(next: 'approved' | 'rejected') {
    startDecide(async () => {
      const result = await decideLibraryFineWaiver({ id: waiver.id, decision: next, remark });
      toastResult(result, next === 'approved' ? 'Waiver approved.' : 'Waiver refused.');
      if (result.ok) {
        setDecision(null);
        setRemark('');
        router.refresh();
      }
    });
  }

  const exceedsCurrent = waiver.amount > waiver.fine_outstanding;

  return (
    <Card>
      <CardContent className="flex flex-wrap items-start justify-between gap-3 pt-6">
        <div className="min-w-0 space-y-1">
          <p className="font-medium">{waiver.book_title}</p>
          <p className="text-sm text-muted-foreground">{waiver.member_name}</p>
          <p className="text-sm">
            Requesting <span className="font-semibold">{formatCurrency(waiver.amount)}</span> waived —{' '}
            {formatCurrency(waiver.fine_outstanding)} outstanding today
            {exceedsCurrent && <span className="text-destructive"> (exceeds current outstanding)</span>}
          </p>
          <p className="text-xs text-muted-foreground">{waiver.reason}</p>
        </div>

        {mayApprove ? (
          decision ? (
            <div className="w-full space-y-2 sm:w-72">
              <Textarea
                placeholder="Decision remark (required)…"
                value={remark}
                onChange={(e) => setRemark(e.target.value)}
                rows={2}
              />
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setDecision(null)}>
                  <X className="size-3.5" aria-hidden /> Cancel
                </Button>
                <Button size="sm" onClick={() => decide(decision)} disabled={pending || remark.trim().length < 3}>
                  {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : 'Confirm'}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex shrink-0 gap-2">
              <Button size="sm" variant="outline" onClick={() => setDecision('rejected')}>
                Refuse
              </Button>
              <Button size="sm" onClick={() => setDecision('approved')}>
                Approve
              </Button>
            </div>
          )
        ) : (
          <Badge variant="secondary">Awaiting approval</Badge>
        )}
      </CardContent>
    </Card>
  );
}
