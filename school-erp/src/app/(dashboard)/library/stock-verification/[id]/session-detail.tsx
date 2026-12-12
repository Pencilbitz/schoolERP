'use client';

import { AlertTriangle, Ban, Check, CheckCircle2, Loader2, ScanLine, X } from '@/components/icon-set';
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
  cancelLibraryStockVerificationSession,
  completeLibraryStockVerificationScan,
  decideLibraryStockVerification,
  scanLibraryStockVerification,
} from '@/features/library/actions';
import { LIBRARY_SV_DISCREPANCY_TYPE_LABELS } from '@/features/library/schema';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import type { LibrarySVDiscrepancyType, LibrarySVSessionCatalogueRow } from '@/types/database';

export interface ScanRow {
  id: string;
  scanned_code: string;
  scanned_at: string;
  copy_id: string | null;
  book_title: string | null;
}

export interface DiscrepancyRow {
  id: string;
  discrepancy_type: LibrarySVDiscrepancyType;
  copy_id: string | null;
  book_title: string | null;
  accession_number: string | null;
  expected_location_name: string | null;
  observed_location_name: string | null;
  notes: string | null;
}

const ACTIONABLE: LibrarySVDiscrepancyType[] = ['missing', 'unexpected_location', 'recovered'];

const DISCREPANCY_TONE: Record<LibrarySVDiscrepancyType, 'destructive' | 'warning' | 'success' | 'secondary'> = {
  missing: 'destructive',
  unexpected_location: 'warning',
  recovered: 'success',
  wrong_library: 'warning',
  unexpected_issued: 'warning',
  unexpected_lost_damaged: 'warning',
  unrecognized_code: 'secondary',
};

export function SessionDetail({
  session,
  scans,
  discrepancies,
  mayApprove,
}: {
  session: LibrarySVSessionCatalogueRow;
  scans: ScanRow[];
  discrepancies: DiscrepancyRow[];
  mayApprove: boolean;
}) {
  if (session.status === 'open') {
    return <ScanStage session={session} scans={scans} />;
  }
  if (session.status === 'pending_approval') {
    return <ReviewStage session={session} discrepancies={discrepancies} mayApprove={mayApprove} />;
  }
  return <DecidedStage session={session} discrepancies={discrepancies} />;
}

function ScanStage({ session, scans }: { session: LibrarySVSessionCatalogueRow; scans: ScanRow[] }) {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [scanning, startScan] = useTransition();
  const [completing, startComplete] = useTransition();
  const [cancelling, startCancel] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);

  function scan() {
    if (!code.trim()) return;
    startScan(async () => {
      const result = await scanLibraryStockVerification({ session_id: session.id, code: code.trim() });
      if (!result.ok) {
        setFeedback({ ok: false, text: result.error });
      } else if (result.data.result.matched) {
        setFeedback({
          ok: true,
          text: `Found: ${result.data.result.book_title ?? 'Unknown title'}${
            result.data.result.same_library ? '' : ' — different library'
          }`,
        });
      } else {
        setFeedback({ ok: false, text: 'No copy matches that code — logged anyway.' });
      }
      setCode('');
      inputRef.current?.focus();
      router.refresh();
    });
  }

  function complete() {
    startComplete(async () => {
      const result = await completeLibraryStockVerificationScan(session.id);
      toastResult(result, result.ok ? 'Scanning complete — review the findings below.' : undefined);
      if (result.ok) router.refresh();
    });
  }

  function cancel() {
    startCancel(async () => {
      const result = await cancelLibraryStockVerificationSession({ session_id: session.id, reason: cancelReason });
      toastResult(result, result.ok ? 'Session cancelled.' : undefined);
      if (result.ok) {
        setCancelOpen(false);
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ScanLine className="size-4" aria-hidden />
            Scan copies
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex gap-2">
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="sv-code">Barcode / accession no.</Label>
              <Input
                id="sv-code"
                autoFocus
                ref={inputRef}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && scan()}
                placeholder="Scan or type…"
              />
            </div>
            <Button className="self-end" onClick={scan} disabled={scanning || !code.trim()}>
              {scanning ? <Loader2 className="size-4 animate-spin" aria-hidden /> : 'Scan'}
            </Button>
          </div>

          {feedback && (
            <p className={`text-sm ${feedback.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive'}`}>
              {feedback.text}
            </p>
          )}

          <p className="text-sm text-muted-foreground">{scans.length} scan(s) so far in this session.</p>

          <div className="flex flex-wrap justify-end gap-2">
            <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
              <DialogTrigger asChild>
                <Button variant="outline">
                  <Ban className="size-4" aria-hidden />
                  Cancel session
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Cancel this session</DialogTitle>
                  <DialogDescription>Nothing scanned so far is acted on. It simply stops here.</DialogDescription>
                </DialogHeader>
                <Textarea
                  placeholder="Reason (required)…"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  rows={2}
                />
                <DialogFooter>
                  <Button
                    variant="destructive"
                    onClick={cancel}
                    disabled={cancelling || cancelReason.trim().length < 3}
                  >
                    {cancelling ? <Loader2 className="size-4 animate-spin" aria-hidden /> : 'Confirm cancel'}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            <Button onClick={complete} disabled={completing || scans.length === 0}>
              {completing ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <CheckCircle2 className="size-4" aria-hidden />}
              Complete scanning
            </Button>
          </div>
        </CardContent>
      </Card>

      {scans.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Scan log</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {scans.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-3 rounded-lg border p-2.5 text-sm">
                <span className="font-mono text-xs text-muted-foreground">{s.scanned_code}</span>
                <span className={s.copy_id ? '' : 'text-destructive'}>{s.book_title ?? 'No match'}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function ReviewStage({
  session,
  discrepancies,
  mayApprove,
}: {
  session: LibrarySVSessionCatalogueRow;
  discrepancies: DiscrepancyRow[];
  mayApprove: boolean;
}) {
  const router = useRouter();
  const [decision, setDecision] = useState<'approved' | 'rejected' | null>(null);
  const [remark, setRemark] = useState('');
  const [pending, startDecide] = useTransition();

  function decide(next: 'approved' | 'rejected') {
    startDecide(async () => {
      const result = await decideLibraryStockVerification({ session_id: session.id, decision: next, remark });
      toastResult(result, next === 'approved' ? 'Session approved — adjustments applied.' : 'Session rejected.');
      if (result.ok) router.refresh();
    });
  }

  const actionable = discrepancies.filter((d) => ACTIONABLE.includes(d.discrepancy_type));
  const informational = discrepancies.filter((d) => !ACTIONABLE.includes(d.discrepancy_type));

  return (
    <div className="space-y-4">
      {discrepancies.length === 0 ? (
        <Card>
          <CardContent className="pt-6 text-sm text-muted-foreground">
            Nothing to report. Every stored copy in scope was found where expected.
          </CardContent>
        </Card>
      ) : (
        <>
          {actionable.length > 0 && <DiscrepancyGroup title="Will be adjusted on approval" rows={actionable} />}
          {informational.length > 0 && <DiscrepancyGroup title="For your attention (no automatic change)" rows={informational} />}
        </>
      )}

      {mayApprove ? (
        <Card>
          <CardHeader>
            <CardTitle>Decision</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {decision && (
              <Textarea
                placeholder={decision === 'rejected' ? 'Reason (required)…' : 'Remark (optional)…'}
                value={remark}
                onChange={(e) => setRemark(e.target.value)}
                rows={2}
              />
            )}
            <div className="flex justify-end gap-2">
              {decision ? (
                <>
                  <Button variant="ghost" onClick={() => setDecision(null)}>
                    <X className="size-4" aria-hidden />
                    Back
                  </Button>
                  <Button
                    onClick={() => decide(decision)}
                    disabled={pending || (decision === 'rejected' && remark.trim().length < 3)}
                  >
                    {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />}
                    Confirm {decision === 'approved' ? 'approval' : 'rejection'}
                  </Button>
                </>
              ) : (
                <>
                  <Button variant="outline" onClick={() => setDecision('rejected')}>
                    Reject
                  </Button>
                  <Button onClick={() => setDecision('approved')}>Approve</Button>
                </>
              )}
            </div>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="flex items-center gap-2 pt-6 text-sm text-muted-foreground">
            <AlertTriangle className="size-4" aria-hidden />
            Awaiting a decision from someone with approval rights.
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function DecidedStage({
  session,
  discrepancies,
}: {
  session: LibrarySVSessionCatalogueRow;
  discrepancies: DiscrepancyRow[];
}) {
  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-1 pt-6 text-sm">
          <p>
            <span className="text-muted-foreground">Decided</span> {session.decided_at ? formatDate(session.decided_at) : '—'}
          </p>
          {session.decision_remark && <p className="text-muted-foreground">&ldquo;{session.decision_remark}&rdquo;</p>}
        </CardContent>
      </Card>
      {discrepancies.length > 0 && <DiscrepancyGroup title="Findings" rows={discrepancies} />}
    </div>
  );
}

function DiscrepancyGroup({ title, rows }: { title: string; rows: DiscrepancyRow[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {rows.map((d) => (
          <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5 text-sm">
            <div className="min-w-0">
              <p className="truncate font-medium">{d.book_title ?? d.notes ?? 'Unrecognized scan'}</p>
              {d.accession_number && <p className="font-mono text-xs text-muted-foreground">{d.accession_number}</p>}
              {d.discrepancy_type === 'unexpected_location' && (
                <p className="text-xs text-muted-foreground">
                  System said {d.expected_location_name ?? 'unshelved'} — found at {d.observed_location_name ?? '—'}
                </p>
              )}
            </div>
            <Badge variant={DISCREPANCY_TONE[d.discrepancy_type]}>
              {LIBRARY_SV_DISCREPANCY_TYPE_LABELS[d.discrepancy_type]}
            </Badge>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
