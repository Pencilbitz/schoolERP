'use client';

import { AlertTriangle, Loader2 } from '@/components/icons';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';

import { Tickable } from '@/components/shared/board-atoms';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { notifyActionFailure } from '@/components/feedback/notice';
import type { ApproverCandidate } from '@/features/access/approval-actions';
import { saveStudentSettings } from '@/features/students/settings-actions';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

/**
 * Whether leaving needs two people — and, when it does, which people.
 *
 * ── Why this is a school's choice and not a rule ───────────────────────────
 * 0069 made approval mandatory, which is right where the head decides who may
 * leave and wrong in the one-office school where the same person raises the
 * request, approves it and prints the certificate — three clicks that record
 * three acts by one person and mean one.
 *
 * ── Why the approver is chosen here as well ────────────────────────────────
 * "Approval is on" is half an answer; the other half is "on for whom". A school
 * switching this on almost always means a particular person — the principal —
 * and making them find a second screen to say so left most schools with the
 * switch on and anyone holding the grant able to decide. The list writes the
 * same `approval_routes` row Settings → Approvals does, so the two screens can
 * never disagree, and the database guard from 0087 is what actually holds a
 * named route: nobody else's Approve is accepted.
 *
 * ── What switching it off does NOT do ──────────────────────────────────────
 * It does not remove the rule that a certificate is only issued against an
 * approved exit. The request approves itself, in the same write, recorded
 * against whoever made it — so the trail still names a person and says why
 * there is only one name on it. The named approvers are kept, not cleared, so
 * switching it back on restores the route the school had.
 */
export function ExitApprovalCard({
  required,
  named,
  candidates,
  stranded,
  canEdit,
  canEditRoute,
}: {
  required: boolean;
  /** Ids on the `student_exit` route today. */
  named: string[];
  /** Everybody who holds the approve grant on students, and so may be named. */
  candidates: ApproverCandidate[];
  /** Named people who no longer hold the grant — the route still waits on them. */
  stranded: { id: string; name: string }[];
  canEdit: boolean;
  /** The route is written under the settings grant; a students-only clerk sees it read-only. */
  canEditRoute: boolean;
}) {
  const [value, setValue] = useState(required);
  const [approvers, setApprovers] = useState<string[]>(named);
  const [pending, startTransition] = useTransition();

  const routeDirty =
    approvers.length !== named.length || approvers.some((id) => !named.includes(id));
  // Approver changes only count while the list is showing: ticks made and then
  // hidden by switching approval off are not saved behind the user's back.
  const sendRoute = value && canEditRoute && routeDirty;
  const dirty = value !== required || sendRoute;

  const everyone = [
    ...candidates,
    ...stranded.map((person) => ({ ...person, isAdmin: false, stranded: true })),
  ];
  const chosen = everyone.filter((person) => approvers.includes(person.id));
  const chosenNames = chosen.map((person) => person.name);

  function toggle(id: string) {
    setApprovers((current) =>
      current.includes(id) ? current.filter((each) => each !== id) : [...current, id],
    );
  }

  function save() {
    startTransition(async () => {
      const result = await saveStudentSettings({
        exit_approval_required: value,
        ...(sendRoute ? { exit_approver_ids: approvers } : {}),
      });
      if (result.ok) {
        toast.success(
          !value
            ? 'Saved. An exit is approved as it is raised, by whoever raises it.'
            : chosenNames.length > 0
              ? `Saved. Only ${chosenNames.join(' or ')} can approve an exit.`
              : 'Saved. An exit now waits for anyone with the approve permission.',
        );
        return;
      }
      // Put it back: a control left moved next to an error saying it was not
      // saved is the screen disagreeing with the school's own setup.
      setValue(required);
      setApprovers(named);
      notifyActionFailure(result, { title: 'That could not be saved.' });
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Approving an exit</CardTitle>
        <CardDescription>
          A child stays on the roll — in every class list, and billable — until a transfer
          certificate is actually issued. This decides whether somebody has to agree first, and
          who.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="flex items-start gap-4 rounded-lg border border-border p-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">Someone has to approve an exit</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {value
                ? 'A request waits in the register until it is approved. Nothing can be issued before that.'
                : 'A request is approved as it is raised, recorded against whoever raised it. The certificate still cannot be issued without an approved exit; there is simply only one person on the trail.'}
            </p>
          </div>
          <Switch
            checked={value}
            disabled={!canEdit || pending}
            onCheckedChange={setValue}
            aria-label="Someone has to approve an exit"
          />
        </div>

        {value && (
          <div className="space-y-3 rounded-lg border border-border p-3">
            <div>
              <p className="text-sm font-medium">Who approves</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Tick the people who decide. Once anyone is ticked, only they can approve or
                reject a transfer certificate request — everyone else sees it waiting for them.
              </p>
            </div>

            <p
              className={cn(
                'rounded-md border p-2.5 text-sm',
                chosenNames.length > 0
                  ? 'border-primary/40 bg-primary/5'
                  : 'border-border bg-surface/60 text-muted-foreground',
              )}
            >
              {chosenNames.length > 0 ? (
                <>
                  Only <strong>{chosenNames.join(' or ')}</strong> can approve.
                </>
              ) : (
                'Nobody ticked — anyone holding the approve permission on Students may decide.'
              )}
            </p>

            {everyone.length === 0 ? (
              <p className="rounded-md border border-warning/40 bg-warning-subtle p-2.5 text-xs">
                No one in this school holds the approve permission on <strong>Students</strong>,
                so there is nobody to name — only an administrator could decide an exit today.
                Give somebody that permission under{' '}
                <Link href="/settings/roles" className="font-medium underline underline-offset-4">
                  Settings → Roles
                </Link>{' '}
                and they will appear here.
              </p>
            ) : (
              <ul className="divide-y divide-border rounded-md border border-border">
                {everyone.map((person) => (
                  <li key={person.id}>
                    <Tickable
                      on={approvers.includes(person.id)}
                      // A stranded name can only be taken off, never added back.
                      disabled={
                        !canEditRoute ||
                        pending ||
                        ('stranded' in person && !approvers.includes(person.id))
                      }
                      className="rounded-none px-2.5 py-2.5"
                      onToggle={() => toggle(person.id)}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{person.name}</span>
                        {'stranded' in person ? (
                          <span className="flex items-center gap-1 text-xs text-warning-foreground">
                            <AlertTriangle className="size-3" aria-hidden />
                            No longer holds the approve permission — requests will wait on them.
                            Untick to remove.
                          </span>
                        ) : (
                          person.isAdmin && (
                            <span className="block text-xs text-muted-foreground">
                              Administrator
                            </span>
                          )
                        )}
                      </span>
                    </Tickable>
                  </li>
                ))}
              </ul>
            )}

            {canEdit && !canEditRoute && (
              <p className="text-xs text-muted-foreground">
                Choosing who approves needs the edit permission on Settings. Ask an administrator,
                or see{' '}
                <Link
                  href="/settings/approvals#student_exit"
                  className="font-medium underline underline-offset-4"
                >
                  Who approves what
                </Link>
                .
              </p>
            )}
          </div>
        )}

        <p className="rounded-lg border border-warning/40 bg-warning-subtle p-3 text-xs">
          Whichever way this is set, a certificate issued over an unpaid balance still needs a
          reason recorded, and that reason still prints on the certificate. That one is not a
          setting.
        </p>

        {canEdit && (
          <Button onClick={save} disabled={!dirty || pending}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Save
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
