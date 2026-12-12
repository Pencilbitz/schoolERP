'use client';

import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';

import {
  Check,
  Fingerprint,
  History,
  Loader2,
  Monitor,
  ScanFace,
  Settings2,
  ShieldAlert,
  ShieldOff,
  Users,
  X,
} from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState } from '@/components/shared/states';
import { decideFaceEnrolment, withdrawFaceConsent } from '@/features/face/actions';
import { FaceChecks } from '@/features/face/face-checks';
import { FaceCoverage } from '@/features/face/face-coverage';
import { FaceSettingsForm } from '@/features/face/face-settings-form';
import { ENROLMENT_STATUS_LABELS } from '@/features/face/schema';
import type {
  FaceCoverageRow,
  FaceEnrolmentWithStaff,
  FacePose,
  FaceVerificationWithStaff,
} from '@/features/face/queries';
import { useTransition } from '@/hooks/use-transition';
import type { FaceSettingsRow } from '@/types/database';
import { formatDate, formatDateTime } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * Face attendance, as four things to do rather than five cards to scroll past.
 *
 * ── What the stacked layout cost ───────────────────────────────────────────
 * Everything was on one page in a fixed order: the queue, the enrolled list,
 * the log, the settings. Which meant the settings — read twice a year — sat
 * below a log that grows forever, and the queue, which is the only part with a
 * deadline on it, shared the top of the screen with an explanation of what the
 * module is. Tabs put each job on its own surface and let the one with a
 * deadline announce itself with a count.
 *
 * ── Why approvals and enrolled people share a tab ──────────────────────────
 * They are the same list at two moments. Somebody approved this morning was in
 * the queue an hour ago, and the reviewer who wants to check what they approved
 * should not have to work out which of two tabs it moved to.
 *
 * ── What the reviewer is shown (0646) ──────────────────────────────────────
 * The three registration photos side by side, because the whole job is to
 * confirm they are one person and the person named. Beside them, how well the
 * front photo agrees with the weaker side and the bar the school holds it to —
 * `decide_face_enrolment` refuses an approval below it, so this says so before
 * Approve is pressed — and, for a waiting face, the closest approved face of
 * somebody ELSE: one person registered twice, or a twin, is found here rather
 * than at the door.
 */

const STATUS_VARIANT: Record<string, 'outline' | 'secondary' | 'success' | 'destructive'> = {
  pending: 'outline',
  approved: 'success',
  rejected: 'destructive',
  replaced: 'outline',
  withdrawn: 'secondary',
};

const POSE_LABEL: Record<string, string> = {
  front: 'Front',
  left: 'Left',
  right: 'Right',
  up: 'Up',
  down: 'Down',
};

export function FacePanel({
  enrolments,
  verifications,
  coverage,
  settings,
  myStaffId,
  canDecide,
  canEdit,
  kiosk,
}: {
  enrolments: FaceEnrolmentWithStaff[];
  verifications: FaceVerificationWithStaff[];
  coverage: FaceCoverageRow[];
  settings: FaceSettingsRow | null;
  /** The reader's own staff id — nobody is offered their own face to approve. */
  myStaffId: string | null;
  /** `attendance:approve`, which `decide_face_enrolment` asks for. */
  canDecide: boolean;
  /** `attendance:edit` — withdraw somebody's face, the per-person options, the settings. */
  canEdit: boolean;
  /** The door kiosk's own tab, when the page has one to show. */
  kiosk?: ReactNode;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [rejecting, setRejecting] = useState<FaceEnrolmentWithStaff | null>(null);
  const [note, setNote] = useState('');
  const [viewing, setViewing] = useState<{ name: string; pose: FacePose } | null>(null);

  const enabled = settings?.is_enabled ?? false;

  function run(action: () => Promise<unknown>, message: string) {
    startTransition(async () => {
      const result = (await action()) as Parameters<typeof toastResult>[0];
      if (toastResult(result, message) !== undefined) {
        setRejecting(null);
        setNote('');
        router.refresh();
      }
    });
  }

  const queue = enrolments.filter((row) => row.status === 'pending');
  const decided = enrolments.filter((row) => row.status !== 'pending');

  /**
   * Where to land, in the order somebody would be needed.
   *
   * An approval waiting on me beats everything. Failing that, a log with
   * something in it. Failing that — a school that has switched this on today
   * and has nothing at all — the coverage list, which is never empty because it
   * is built from the staff roll.
   */
  const [tab, setTab] = useState(
    queue.length > 0 ? 'people' : verifications.length > 0 ? 'checks' : 'coverage',
  );

  return (
    <div className="space-y-4">
      {/* The off state, stated once and given the way out. */}
      {!enabled && (
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-warning/40 bg-warning-subtle/50 px-4 py-3">
          <div className="min-w-0 space-y-0.5">
            <p className="flex items-center gap-2 text-sm font-medium text-warning-foreground">
              <ScanFace className="size-4 shrink-0" />
              Face attendance is switched off
            </p>
            <p className="max-w-2xl text-xs text-muted-foreground">
              Nothing accepts a face punch while this is off, and nobody can register. The wall
              devices are unaffected — they are a separate system and keep working either way.
            </p>
          </div>
          {canEdit && (
            <Button size="sm" variant="outline" onClick={() => setTab('settings')}>
              <Settings2 className="size-4" aria-hidden />
              Switch it on
            </Button>
          )}
        </div>
      )}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="flex-wrap">
          <TabsTrigger value="people">
            <Users className="size-4" /> People ({enrolments.length})
            {queue.length > 0 && (
              <span className="ml-1.5 rounded-full bg-warning-subtle px-1.5 text-[11px] font-medium text-warning-foreground">
                {queue.length}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="checks">
            <History className="size-4" /> Checks ({verifications.length})
          </TabsTrigger>
          <TabsTrigger value="coverage">
            <Fingerprint className="size-4" /> Who can be recognised
          </TabsTrigger>
          {kiosk && (
            <TabsTrigger value="kiosk">
              <Monitor className="size-4" /> Door kiosk
            </TabsTrigger>
          )}
          <TabsTrigger value="settings">
            <Settings2 className="size-4" /> Settings
          </TabsTrigger>
        </TabsList>

        {/* ------------------------------------------------------------- */}
        {/* The queue, then everybody already decided.                    */}
        {/* Approving is one click because the reviewer is looking at the */}
        {/* photographs while they do it; rejecting opens a box, because  */}
        {/* the person is going to be told and "rejected" on its own      */}
        {/* generates a phone call rather than a second attempt.          */}
        {/* ------------------------------------------------------------- */}
        <TabsContent value="people" className="mt-4 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Waiting for approval</CardTitle>
              <CardDescription>
                Somebody other than the person has to confirm the three photos are of one face, and
                that it is the person named beside them. That second pair of eyes is the whole value
                of the step. Nobody may approve their own face, whatever access they hold.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {queue.length === 0 ? (
                <EmptyState
                  icon={ScanFace}
                  title="Nothing waiting"
                  description="Registrations sent from the app or the dashboard appear here, with the three photos that were taken."
                  className="py-8"
                />
              ) : (
                <ul className="grid gap-3 lg:grid-cols-2">
                  {queue.map((row) => {
                    const own = myStaffId !== null && row.staff_id === myStaffId;
                    const disagrees = belowBar(row);
                    return (
                      <li
                        key={row.id}
                        className="space-y-3 rounded-lg border border-border bg-surface/60 p-3"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 space-y-0.5">
                            <p className="flex flex-wrap items-center gap-2 font-medium">
                              <span className="truncate">{row.staff_name}</span>
                              {row.employee_no && (
                                <span className="font-mono text-xs font-normal text-muted-foreground">
                                  {row.employee_no}
                                </span>
                              )}
                              {!row.has_reading && (
                                <Badge variant="warning" className="font-normal">
                                  <ShieldAlert aria-hidden />
                                  No face reading
                                </Badge>
                              )}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {[row.department, `sent ${formatDateTime(row.created_at)}`]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          </div>
                        </div>

                        <Poses
                          row={row}
                          onView={(pose) => setViewing({ name: row.staff_name, pose })}
                        />

                        <Agreement row={row} />

                        {!row.has_reading && (
                          <p className="text-xs text-muted-foreground">
                            This was sent before faces were measured, so it could never match
                            anybody. Reject it and ask them to register again from the app or the
                            dashboard.
                          </p>
                        )}

                        {/* Said before Approve rather than discovered at the
                            door, which cannot tell two people on one face apart. */}
                        {row.review?.lookalike && (
                          <p className="flex items-start gap-1.5 rounded-md border border-warning/40 bg-warning-subtle/60 px-2.5 py-1.5 text-xs text-warning-foreground">
                            <Users className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                            <span>
                              Looks like <strong>{row.review.lookalike.name}</strong>
                              {row.review.lookalike.score !== null &&
                                ` (${row.review.lookalike.score.toFixed(2)})`}
                              , who already has an approved face. If this is the same person on a
                              second staff record, reject it — the door kiosk cannot mark a face
                              that belongs to two people.
                            </span>
                          </p>
                        )}

                        <p className="rounded-md bg-muted/60 px-2 py-1.5 text-xs text-muted-foreground">
                          Consented {formatDateTime(row.consent_given_at)} · wording{' '}
                          {row.consent_version}
                        </p>

                        {own ? (
                          <p className="text-xs text-muted-foreground">
                            Your own face. Somebody else approves it.
                          </p>
                        ) : !canDecide ? (
                          <p className="text-xs text-muted-foreground">
                            Waiting for somebody who may approve attendance.
                          </p>
                        ) : (
                          <div className="flex gap-1.5">
                            <Button
                              size="sm"
                              className="flex-1"
                              // The server refuses both; held here so the reason
                              // above is read instead of a toast.
                              disabled={pending || disagrees || !row.has_reading}
                              title={
                                disagrees
                                  ? 'The photos do not agree well enough to approve'
                                  : !row.has_reading
                                    ? 'This registration has no face reading'
                                    : undefined
                              }
                              onClick={() =>
                                run(
                                  () =>
                                    decideFaceEnrolment({
                                      id: row.id,
                                      decision: 'approved',
                                      note: '',
                                    }),
                                  'Face approved.',
                                )
                              }
                            >
                              <Check className="size-4" aria-hidden />
                              Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={pending}
                              onClick={() => {
                                setRejecting(row);
                                setNote('');
                              }}
                            >
                              <X className="size-4" aria-hidden />
                              Reject
                            </Button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>

          {decided.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Faces already decided</CardTitle>
                <CardDescription>
                  Withdrawing consent deletes the stored face reading at once, and they can no longer
                  punch with their face. The photos are deleted within a day. They may register again
                  if they choose — a consent that cannot be withdrawn was never consent.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/60 text-left">
                      <tr>
                        <th className="px-3 py-2 font-medium">Staff</th>
                        <th className="px-3 py-2 font-medium">Status</th>
                        <th className="px-3 py-2 font-medium">Consent</th>
                        <th className="px-3 py-2 font-medium">Keep until</th>
                        <th className="px-3 py-2" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {decided.map((row) => (
                        <tr key={row.id} className="align-top">
                          <td className="px-3 py-2">
                            <div className="flex items-center gap-2.5">
                              {row.selfie_url ? (
                                <Image
                                  src={row.selfie_url}
                                  alt=""
                                  width={32}
                                  height={32}
                                  unoptimized
                                  className="size-8 shrink-0 rounded object-cover"
                                />
                              ) : (
                                <span className="flex size-8 shrink-0 items-center justify-center rounded bg-muted">
                                  <ScanFace className="size-3.5 text-muted-foreground" aria-hidden />
                                </span>
                              )}
                              <div className="min-w-0">
                                <p className="truncate font-medium">{row.staff_name}</p>
                                {row.department && (
                                  <p className="truncate text-xs text-muted-foreground">
                                    {row.department}
                                  </p>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-2">
                            <Badge variant={STATUS_VARIANT[row.status] ?? 'outline'}>
                              {ENROLMENT_STATUS_LABELS[row.status] ?? row.status}
                            </Badge>
                            {row.decision_note && (
                              <p className="mt-1 max-w-xs text-xs text-muted-foreground">
                                {row.decision_note}
                              </p>
                            )}
                            {row.status === 'approved' && row.review && (
                              <p className="mt-1 text-xs text-muted-foreground">
                                {describeLearning(row.review.looks, row.review.learned)}
                              </p>
                            )}
                            {row.status === 'approved' && belowBar(row) && (
                              <p className="mt-1 flex max-w-xs items-start gap-1 text-xs text-destructive">
                                <ShieldAlert className="mt-0.5 size-3 shrink-0" aria-hidden />
                                Photos agree below the bar. Look at them, and ask for a new
                                registration if they are not one person.
                              </p>
                            )}
                          </td>
                          <td className="px-3 py-2 text-xs text-muted-foreground">
                            {formatDate(row.consent_given_at)}
                            <br />
                            {row.consent_version}
                            {row.decided_by_name && (
                              <>
                                <br />
                                by {row.decided_by_name}
                              </>
                            )}
                          </td>
                          <td className="px-3 py-2 text-xs text-muted-foreground">
                            {row.retain_until ? formatDate(row.retain_until) : 'Until they leave'}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {row.status === 'approved' && canEdit && (
                              <ConfirmDialog
                                trigger={
                                  <Button size="sm" variant="ghost" disabled={pending}>
                                    <ShieldOff className="size-4" aria-hidden />
                                    Withdraw
                                  </Button>
                                }
                                title="Withdraw this face consent?"
                                description="The stored face reading is deleted immediately and they can no longer punch with their face. Anything already recorded is unchanged, and they may register again if they wish."
                                confirmLabel="Withdraw consent"
                                destructive
                                onConfirm={async () =>
                                  run(
                                    () =>
                                      withdrawFaceConsent(row.staff_id, 'Withdrawn by the office'),
                                    'Consent withdrawn and the face reading deleted.',
                                  )
                                }
                              />
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="checks" className="mt-4">
          <FaceChecks verifications={verifications} />
        </TabsContent>

        <TabsContent value="coverage" className="mt-4">
          <FaceCoverage rows={coverage} canEdit={canEdit} webPunchAllowed={settings?.web_punch_allowed ?? false} />
        </TabsContent>

        {kiosk && (
          <TabsContent value="kiosk" className="mt-4">
            {kiosk}
          </TabsContent>
        )}

        <TabsContent value="settings" className="mt-4">
          <FaceSettingsForm settings={settings} canEdit={canEdit} />
        </TabsContent>
      </Tabs>

      <Dialog open={rejecting !== null} onOpenChange={(next) => !next && setRejecting(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Reject this face?</DialogTitle>
            <DialogDescription>
              {rejecting?.staff_name} will be asked to register again and will be shown the reason
              you give — a bare refusal produces a phone call rather than better photos.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 py-2">
            <Label htmlFor="face-note">Reason</Label>
            <Textarea
              id="face-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              rows={3}
              maxLength={300}
              placeholder="Too dark to see clearly. Please take them again facing a window."
              autoFocus
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRejecting(null)} disabled={pending}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={pending || note.trim() === ''}
              onClick={() =>
                rejecting &&
                run(
                  () =>
                    decideFaceEnrolment({
                      id: rejecting.id,
                      decision: 'rejected',
                      note: note.trim(),
                    }),
                  'Registration rejected.',
                )
              }
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Reject
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={viewing !== null} onOpenChange={(open) => !open && setViewing(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{viewing?.name}</DialogTitle>
            <DialogDescription>
              {viewing && (
                <>
                  {POSE_LABEL[viewing.pose.angle] ?? viewing.pose.angle} photo
                  {viewing.pose.quality !== null && ` · clarity ${viewing.pose.quality.toFixed(2)}`}
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          {viewing?.pose.url && (
            <Image
              src={viewing.pose.url}
              alt=""
              width={640}
              height={640}
              unoptimized
              className="w-full rounded-lg object-contain"
            />
          )}
          <p className="text-xs text-muted-foreground">
            Held in a private bucket. The link this photo is loaded from expires in a few minutes.
          </p>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Below the school's enrolment bar — `decide_face_enrolment` will refuse it. */
function belowBar(row: FaceEnrolmentWithStaff): boolean {
  const review = row.review;
  return (
    review !== null && review.agreement !== null && review.bar !== null && review.agreement < review.bar
  );
}

function describeLearning(looks: number, learned: number): string {
  const parts: string[] = [];
  if (looks > 0) parts.push(`${looks} added look${looks === 1 ? '' : 's'}`);
  if (learned > 0) parts.push(`learned from ${learned} recent check${learned === 1 ? '' : 's'}`);
  return parts.length > 0 ? parts.join(' · ') : 'Registration photos only';
}

/** The three registration photos, side by side — the reviewer's whole job. */
function Poses({ row, onView }: { row: FaceEnrolmentWithStaff; onView: (pose: FacePose) => void }) {
  // A registration from before 0646 has one photograph and no poses.
  const poses: FacePose[] =
    row.poses.length > 0
      ? row.poses
      : [{ angle: row.angle ?? 'front', quality: row.quality_score, url: row.selfie_url }];

  return (
    <div className="grid grid-cols-3 gap-2">
      {poses.slice(0, 3).map((pose, index) => (
        <button
          key={`${pose.angle}-${index}`}
          type="button"
          onClick={() => pose.url && onView(pose)}
          disabled={!pose.url}
          className="group space-y-1 text-left disabled:cursor-default"
          title={pose.url ? 'Look at this photo' : 'No photo kept'}
        >
          <span className="relative block aspect-square overflow-hidden rounded-md bg-muted">
            {pose.url ? (
              <Image
                src={pose.url}
                alt={`${row.staff_name}, ${pose.angle}`}
                fill
                sizes="160px"
                unoptimized
                className="object-cover transition-opacity group-hover:opacity-85"
              />
            ) : (
              <span className="flex size-full items-center justify-center">
                <ScanFace className="size-5 text-muted-foreground" aria-hidden />
              </span>
            )}
          </span>
          <span className="flex items-baseline justify-between gap-1 text-[11px] text-muted-foreground">
            <span className="font-medium text-foreground">{POSE_LABEL[pose.angle] ?? pose.angle}</span>
            {pose.quality !== null && <span className="tabular-nums">{pose.quality.toFixed(2)}</span>}
          </span>
        </button>
      ))}
    </div>
  );
}

/**
 * The front photo against the weaker side, drawn against the school's bar.
 *
 * Two numbers side by side make the reader do the comparison; one bar with a
 * notch at the pass mark is the comparison.
 */
function Agreement({ row }: { row: FaceEnrolmentWithStaff }) {
  const review = row.review;
  if (!review || review.agreement === null) return null;

  const { agreement, bar } = review;
  const pass = bar === null || agreement >= bar;
  const which = review.weakestAngle ? `the ${review.weakestAngle} one` : 'the others';

  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="text-muted-foreground">Front photo agrees with {which}</span>
        <span className={cn('font-mono tabular-nums', pass ? 'text-success-strong' : 'text-destructive')}>
          {agreement.toFixed(2)}
          {bar !== null && <span className="text-muted-foreground"> / {bar.toFixed(2)}</span>}
        </span>
      </div>
      <div className="relative h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className={cn('h-full rounded-full', pass ? 'bg-success' : 'bg-destructive')}
          style={{ width: `${Math.min(100, Math.max(0, agreement * 100))}%` }}
        />
        {bar !== null && (
          <span
            className="absolute inset-y-0 w-px bg-foreground/60"
            style={{ left: `${Math.min(100, Math.max(0, bar * 100))}%` }}
            aria-hidden
          />
        )}
      </div>
      {!pass && (
        <p className="flex items-start gap-1.5 rounded-md border border-destructive/30 bg-destructive-subtle px-2.5 py-1.5 text-xs text-destructive">
          <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            The photos do not agree well enough to approve: usually two different people, or one
            unusable photo. Reject it and ask them to register again, looking straight at the
            camera first.
          </span>
        </p>
      )}
    </div>
  );
}
