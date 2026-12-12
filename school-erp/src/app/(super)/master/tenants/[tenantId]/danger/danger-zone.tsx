'use client';

import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';

import { Ban, CircleCheck, Loader2, Trash2 } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { setTenantActive } from '@/features/platform/tenants/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

interface DangerZoneProps {
  tenantId: string;
  tenantName: string;
  tenantCode: string;
  isActive: boolean;
  studentCount: number;
  canEdit: boolean;
  canDelete: boolean;
}

export function DangerZone({
  tenantId,
  tenantName,
  tenantCode,
  isActive,
  studentCount,
  canEdit,
  canDelete,
}: DangerZoneProps) {
  const router = useRouter();
  const [reason, setReason] = useState('');
  const [confirmCode, setConfirmCode] = useState('');
  const [pending, startTransition] = useTransition();

  function toggle(nextActive: boolean) {
    startTransition(async () => {
      const result = await setTenantActive({ tenantId, isActive: nextActive, reason });
      const done = toastResult(
        result,
        nextActive ? `${tenantName} reinstated.` : `${tenantName} suspended.`,
      );
      if (done) {
        setReason('');
        router.refresh();
      }
    });
  }

  return (
    <div className="max-w-3xl space-y-4">
      {isActive ? (
        <DangerCard
          title="Suspend this school"
          description="Staff can still sign in and see records. They cannot make changes. They can see the reason you enter. All records are kept. Select Restore when they can make changes again."
          action={
            <Button
              variant="destructive"
              disabled={!canEdit || pending || reason.trim().length < 10}
              onClick={() => toggle(false)}
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              <Ban className="size-4" aria-hidden />
              Pause school access
            </Button>
          }
        >
          <label htmlFor="suspend-reason" className="text-sm font-medium">
            Reason <span className="text-destructive">*</span>
          </label>
          <Textarea
            id="suspend-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Invoice 21 days overdue, fifth reminder sent."
            rows={2}
            disabled={!canEdit}
          />
          <p className="text-xs text-muted-foreground">
            At least 10 characters — the next operator reads this before deciding whether to
            reinstate.
          </p>
        </DangerCard>
      ) : (
        <DangerCard
          tone="warning"
          title="Reinstate this school"
          description="Full access is restored immediately for every user in the school."
          action={
            <Button
              disabled={!canEdit || pending || reason.trim().length < 10}
              onClick={() => toggle(true)}
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              <CircleCheck className="size-4" aria-hidden />
              Restore school access
            </Button>
          }
        >
          <label htmlFor="resume-reason" className="text-sm font-medium">
            Reason <span className="text-destructive">*</span>
          </label>
          <Textarea
            id="resume-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Payment received on 12 Sep, invoice INV/2026-27/000482 settled."
            rows={2}
            disabled={!canEdit}
          />
        </DangerCard>
      )}

      <DangerCard
        title="Schedule deletion"
        description={`This starts a 30-day wait. The school can see its records but cannot edit them. A final copy is made for download. You can cancel before the 30 days end. After that, the data is deleted.`}
        action={
          <Button variant="destructive" disabled title="Available with migration P3">
            <Trash2 className="size-4" aria-hidden />
            Schedule deletion
          </Button>
        }
      >
        <div className="space-y-2">
          <label htmlFor="confirm-code" className="text-sm font-medium">
            Type <code className="rounded bg-muted px-1 py-0.5 font-mono">{tenantCode}</code> to
            confirm
          </label>
          <Input
            id="confirm-code"
            value={confirmCode}
            onChange={(event) => setConfirmCode(event.target.value)}
            placeholder={tenantCode}
            className={cn(
              'max-w-xs font-mono',
              confirmCode && confirmCode !== tenantCode && 'border-destructive',
            )}
            disabled
          />
          <p className="text-xs text-muted-foreground">
            {formatNumber(studentCount)} student records would be affected. Deletion requires the
            owner role and a second approver.
          </p>
          <p className="text-xs font-medium text-muted-foreground">
            Not yet available — the delayed-job pipeline arrives with migration P3, and until then
            no destructive path exists at all. {canDelete ? '' : 'Your role could not run it in any case.'}
          </p>
        </div>
      </DangerCard>
    </div>
  );
}

function DangerCard({
  title,
  description,
  children,
  action,
  tone = 'destructive',
}: {
  title: string;
  description: string;
  children?: ReactNode;
  action: ReactNode;
  tone?: 'destructive' | 'warning';
}) {
  return (
    <section
      className={cn(
        'space-y-3 rounded-lg border p-5',
        tone === 'destructive' ? 'border-destructive/30 bg-destructive/[0.03]' : 'border-warning/30 bg-warning/[0.04]',
      )}
    >
      <div className="space-y-1">
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {children && <div className="space-y-2">{children}</div>}
      <div className="flex justify-end pt-1">{action}</div>
    </section>
  );
}
