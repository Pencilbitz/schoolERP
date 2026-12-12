'use client';

import { ShieldCheck, ShieldOff, Users } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { setApprovalGrant } from '@/features/access/actions';
import { LedgerNote, LedgerSheet } from '@/features/fees/ui';
import { useTransition } from '@/hooks/use-transition';
import { formatNumber } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/** The audit wrapper's floor, restated so the form can mark the field. */
const MIN_REASON = 10;

export interface ApproverRole {
  id: string;
  name: string;
  description: string | null;
  /** How many people hold this role today. A grant on an empty role signs nothing. */
  people: number;
  /**
   * How many of those holders are administrators.
   *
   * They approve whatever this row says, because `can()` lets the coarse admin
   * role past the matrix — so a school reading "Administrator · cannot
   * approve" beside a person who plainly can would rightly stop trusting the
   * panel.
   */
  adminHolders: number;
  /** Whether the role holds the fees approve grant. */
  approves: boolean;
  /** A system role cannot be edited away, and admins bypass the matrix anyway. */
  isSystem: boolean;
}

/**
 * Who may sign for money the school gives away.
 *
 * ── Why this is on the queue and not only in Settings ──────────────────────
 * The question this screen raises — "why is there no Approve button?" — had its
 * answer four screens away, in a matrix of sixty pages by five checkboxes that
 * nobody opens twice a year. So a school could run a whole term with one person
 * able to approve, discover it when that person was on leave, and have no way to
 * see it from here.
 *
 * The panel states the rule in the place it bites: who can approve today, how
 * many people that actually is, and — for somebody holding the roles grant — a
 * switch to change it, with the reason the permission trail requires.
 *
 * It is deliberately not a shortcut around the permission model. The write
 * still needs `roles` edit, so the bursar reading this cannot promote
 * themselves; what they get instead is the name of somebody who can.
 */
export function ConcessionApprovers({
  roles,
  admins,
  canManage,
}: {
  roles: ApproverRole[];
  /** Administrators bypass the matrix entirely, so they are counted, not listed. */
  admins: number;
  canManage: boolean;
}) {
  const router = useRouter();
  const [target, setTarget] = useState<{ role: ApproverRole; grant: boolean } | null>(null);
  const [reason, setReason] = useState('');
  const [pending, startTransition] = useTransition();

  const short = reason.trim().length < MIN_REASON;
  const approvers = roles.filter((role) => role.approves);
  // A grant nobody holds is the failure this panel exists to make visible: the
  // school believes two people can sign, and both of them left in April.
  const staffed =
    approvers.reduce((total, role) => total + (role.people - role.adminHolders), 0) + admins;

  function open(role: ApproverRole, grant: boolean) {
    setTarget({ role, grant });
    setReason('');
  }

  function submit() {
    if (!target || short) return;
    startTransition(async () => {
      const result = await setApprovalGrant({
        roleId: target.role.id,
        pageKey: 'fees',
        canApprove: target.grant,
        reason: reason.trim(),
      });
      const done = toastResult(
        result,
        target.grant
          ? `${target.role.name} can now approve fee decisions.`
          : `${target.role.name} can no longer approve fee decisions.`,
      );
      if (done !== undefined) {
        setTarget(null);
        router.refresh();
      }
    });
  }

  return (
    <>
      <LedgerSheet
        caption="Roles in this school"
        note="Administrators approve regardless. Every other role can sign only while it holds the approve permission on Fees."
        aside={
          // Only when nobody can sign. The headcount is already in the page's
          // own figures, and printing it twice on one screen invites the reader
          // to check whether the two agree.
          staffed === 0 ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-destructive-subtle px-2.5 py-1 text-xs font-medium text-destructive">
              <Users className="size-3.5" aria-hidden />
              Nobody can sign
            </span>
          ) : null
        }
      >
        <div className="flex items-center justify-between gap-3 px-5 py-3">
          <div className="min-w-0">
            <p className="text-sm font-medium">Administrators</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              This bypasses the permission matrix completely, and there is no switch to turn it off.
            </p>
          </div>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {formatNumber(admins)} {admins === 1 ? 'person' : 'people'}
          </span>
        </div>

        {roles.length === 0 ? (
          <p className="px-5 py-6 text-center text-sm text-muted-foreground">
            This school has no roles beyond its administrators.
          </p>
        ) : (
          roles.map((role) => (
            <div
              key={role.id}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3"
            >
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  {role.name}
                  <span
                    className={cn(
                      'rounded-full px-2 py-0.5 text-[11px] font-medium',
                      role.approves
                        ? 'bg-success-subtle text-success-strong'
                        : 'bg-muted text-muted-foreground',
                    )}
                  >
                    {role.approves ? 'May approve' : 'Cannot approve'}
                  </span>
                  {/* A grant on a role nobody holds signs nothing, and reads
                      from the matrix exactly like one that covers half the
                      office. */}
                  {role.approves && role.people === 0 && (
                    <span className="rounded-full bg-warning-subtle px-2 py-0.5 text-[11px] font-medium text-warning-strong">
                      Nobody holds this role
                    </span>
                  )}
                  {role.adminHolders > 0 && (
                    <span className="rounded-full bg-info-subtle px-2 py-0.5 text-[11px] font-medium text-info-strong">
                      {role.adminHolders === role.people
                        ? role.people === 1
                          ? 'Its holder is an administrator'
                          : 'Its holders are administrators'
                        : `${formatNumber(role.adminHolders)} of them administrators`}
                    </span>
                  )}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {role.description ? `${role.description} · ` : ''}
                  <span className="tabular-nums">{formatNumber(role.people)}</span>{' '}
                  {role.people === 1 ? 'person' : 'people'}
                </p>
              </div>

              {canManage && (
                <Button
                  size="sm"
                  variant={role.approves ? 'outline' : 'default'}
                  onClick={() => open(role, !role.approves)}
                  disabled={pending}
                >
                  {role.approves ? (
                    <>
                      <ShieldOff className="size-4" aria-hidden />
                      Revoke
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="size-4" aria-hidden />
                      Allow
                    </>
                  )}
                </Button>
              )}
            </div>
          ))
        )}

        {approvers.length === 0 && admins === 0 && (
          <LedgerNote tone="danger">
            Nobody in this school can approve a concession. Every request raised here will
            sit unanswered, and every family will be billed in full.
          </LedgerNote>
        )}

        <LedgerNote tone="info">
          {canManage ? (
            <>
              This switch moves one flag — <strong>approve on Fees</strong> — and covers every fee
              decision that needs a second signature, waivers and refunds included, not concessions
              alone. The full matrix is in{' '}
              <Link href="/settings/roles" className="underline">
                Roles &amp; permissions
              </Link>
              .
            </>
          ) : (
            <>
              Changing this needs the Roles grant. Ask an administrator, or somebody who holds it,
              to set it in{' '}
              <Link href="/settings/roles" className="underline">
                Roles &amp; permissions
              </Link>
              .
            </>
          )}
        </LedgerNote>
      </LedgerSheet>

      <Dialog open={target !== null} onOpenChange={(next) => !next && setTarget(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {target?.grant
                ? `Let ${target.role.name} approve fee decisions`
                : `Stop ${target?.role.name} approving fee decisions`}
            </DialogTitle>
            <DialogDescription>
              {target?.grant
                ? 'Everybody holding this role can sign for money the school gives away — concessions, waivers and refunds.'
                : 'Anything this role has already approved stands. It will not be able to decide anything new.'}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-2 py-1">
            <Label htmlFor="grant-reason">Reason</Label>
            <Textarea
              id="grant-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={3}
              maxLength={300}
              placeholder={
                target?.grant
                  ? 'Bursar covering approvals while the principal is on leave.'
                  : 'Front desk no longer handles fee decisions after the April reshuffle.'
              }
            />
            <p
              className={cn(
                'flex items-center justify-between gap-3 text-xs',
                short ? 'text-muted-foreground' : 'text-success-strong',
              )}
            >
              <span>Recorded permanently against this change of access.</span>
              <span className="shrink-0 tabular-nums">
                {short ? `${MIN_REASON - reason.trim().length} more` : `${reason.trim().length}/300`}
              </span>
            </p>
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setTarget(null)} disabled={pending}>
              Cancel
            </Button>
            <Button
              onClick={submit}
              disabled={pending || short}
              variant={target?.grant ? 'default' : 'destructive'}
            >
              {pending ? 'Saving…' : target?.grant ? 'Allow' : 'Revoke'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
