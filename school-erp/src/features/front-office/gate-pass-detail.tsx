'use client';

import { CheckCircle2, XCircle, Printer, LogOut, Loader2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardFooter } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { GatePassStatusBadge } from '@/features/front-office/status';
import { decideGatePassApproval, verifyGatePassExit } from '@/features/front-office/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { formatDateTime } from '@/lib/format';

export function GatePassDetail({
  pass,
  approvals,
  canEdit,
  canApprove,
  userId,
  userRole,
}: {
  pass: any;
  approvals: any[];
  canEdit: boolean;
  canApprove: boolean;
  userId: string;
  userRole: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const handleApprove = (approvalId: string, decision: 'approved' | 'rejected') => {
    startTransition(async () => {
      const result = await decideGatePassApproval({ approvalId, decision });
      if (!toastResult(result, `Gate pass ${decision}.`)) return;
      router.refresh();
    });
  };

  const handleExit = () => {
    startTransition(async () => {
      const result = await verifyGatePassExit({ passId: pass.id });
      if (!toastResult(result, 'Exit recorded.')) return;
      router.refresh();
    });
  };

  const currentPendingApproval = approvals.find(a => a.decision === 'pending');
  const canApproveCurrentStep = canApprove && currentPendingApproval && currentPendingApproval.approver_role === userRole;

  return (
    <div className="grid gap-6 md:grid-cols-3">
      <div className="md:col-span-2 space-y-6">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Pass Details</CardTitle>
            <GatePassStatusBadge status={pass.status} />
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <div className="text-sm text-muted-foreground">Person Name</div>
                <div className="font-medium">{pass.personName}</div>
                <div className="text-xs text-muted-foreground capitalize">{pass.person_type}</div>
              </div>
              <div>
                <div className="text-sm text-muted-foreground">Reason</div>
                <div className="font-medium">{pass.reason}</div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 pt-4 border-t">
              <div>
                <div className="text-sm text-muted-foreground">Valid From</div>
                <div className="font-medium tabular-nums">{formatDateTime(pass.valid_from)}</div>
              </div>
              <div>
                <div className="text-sm text-muted-foreground">Valid Until</div>
                <div className="font-medium tabular-nums">{formatDateTime(pass.valid_to)}</div>
              </div>
            </div>

            {pass.is_emergency && (
              <div className="pt-4 border-t">
                <Badge variant="destructive" className="mb-2">Emergency Override</Badge>
                <div className="text-sm text-muted-foreground">Emergency Reason</div>
                <div className="font-medium">{pass.emergency_reason}</div>
              </div>
            )}
          </CardContent>
          <CardFooter className="flex gap-4 border-t pt-6">
            <Button variant="outline" className="flex-1" onClick={() => window.print()}>
              <Printer className="mr-2 size-4" /> Print Pass
            </Button>
            {pass.status === 'approved' && canEdit && (
              <Button className="flex-1" onClick={handleExit} disabled={pending}>
                {pending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <LogOut className="mr-2 size-4" />}
                Verify Exit
              </Button>
            )}
          </CardFooter>
        </Card>
      </div>

      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Approval steps</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {approvals.length === 0 ? (
              <div className="text-sm text-muted-foreground">No approval steps required.</div>
            ) : (
              approvals.map((approval) => (
                <div key={approval.id} className="flex items-start gap-3 rounded-lg border p-3">
                  {approval.decision === 'approved' ? (
                    <CheckCircle2 className="size-5 text-green-500 shrink-0 mt-0.5" />
                  ) : approval.decision === 'rejected' ? (
                    <XCircle className="size-5 text-red-500 shrink-0 mt-0.5" />
                  ) : (
                    <div className="size-5 rounded-full border-2 shrink-0 mt-0.5" />
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium capitalize">{approval.approver_role}</div>
                    {approval.decision === 'pending' ? (
                      <div className="text-xs text-muted-foreground">Pending Approval</div>
                    ) : (
                      <>
                        <div className="text-xs text-muted-foreground">
                          {approval.decision === 'approved' ? 'Approved by' : 'Rejected by'} {approval.approver?.full_name ?? 'Unknown'}
                        </div>
                        <div className="text-[10px] text-muted-foreground mt-0.5">{formatDateTime(approval.decided_at)}</div>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}

            {canApproveCurrentStep && (
              <div className="pt-4 border-t flex gap-2">
                <Button 
                  className="flex-1 bg-green-600 hover:bg-green-700 text-white" 
                  onClick={() => handleApprove(currentPendingApproval.id, 'approved')}
                  disabled={pending}
                >
                  Approve
                </Button>
                <Button 
                  variant="destructive" 
                  className="flex-1" 
                  onClick={() => handleApprove(currentPendingApproval.id, 'rejected')}
                  disabled={pending}
                >
                  Reject
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
