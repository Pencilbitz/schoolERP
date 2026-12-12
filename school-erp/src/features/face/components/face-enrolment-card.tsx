'use client';

import { useCallback, useId, useState } from 'react';

import { Camera, Check, Clock, Loader2, RotateCcw, ScanFace, TriangleAlert } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  removeSelfies,
  submitEnrolment,
  uploadSelfie,
  type EnrolmentCapture,
} from '@/features/face/client';
import { LazyFaceCapture, type Capture } from '@/features/face/components/lazy-face-capture';
import type { FaceStatus } from '@/features/face/status';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * Registering a face from a browser — three poses, consent, one submit.
 *
 * ── The states, and the one that is easy to forget ─────────────────────────
 * Nothing yet, waiting for approval, or rejected WITH the reason. The third is
 * the one that gets dropped: a rejection with its note hidden is somebody
 * re-submitting the same unusable photograph until they give up.
 *
 * ── Why all three are submitted at once ────────────────────────────────────
 * `submit_face_enrolment` takes front, left and right in one call or refuses.
 * The three are held here and uploaded at submit time, so somebody who closes
 * the tab halfway leaves no half-registration and no orphan photographs.
 *
 * ── The floors are applied the moment a pose is taken ──────────────────────
 * The server refuses the whole submit for one pose under its floor, so the
 * same floors (`my_face_status` says what they are) mark the tile at once —
 * "retake the left one" instead of "start again".
 *
 * ── Approval is somebody else's ────────────────────────────────────────────
 * Nothing here can approve. The office confirms the photographs are of the
 * person named beside them, and 0646 refuses anybody approving their own.
 */

type Angle = 'front' | 'left' | 'right';

const ANGLES: Angle[] = ['front', 'left', 'right'];

const POSE_HINT: Record<Angle, string> = {
  front: 'Look straight at the camera and hold still',
  left: 'Turn your head a little to the left and hold still',
  right: 'Turn your head a little to the right and hold still',
};

const POSE_LABEL: Record<Angle, string> = {
  front: 'Front',
  left: 'Left',
  right: 'Right',
};

interface Props {
  schoolId: string;
  status: FaceStatus;
  /** Called after a successful submit so the panel can read the status again. */
  onSubmitted: () => void;
  /**
   * Registering again while an approved face keeps working. Offered from the
   * punch card; the new face replaces the old one only once it is approved.
   */
  again?: boolean;
  onCancelAgain?: () => void;
}

export function FaceEnrolmentCard({ schoolId, status, onSubmitted, again = false, onCancelAgain }: Props) {
  const consentId = useId();
  const [capturing, setCapturing] = useState(false);
  const [consented, setConsented] = useState(false);
  const [showConsent, setShowConsent] = useState(false);
  const [taken, setTaken] = useState<Partial<Record<Angle, Capture>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The next pose not yet taken, which is also what the camera asks for.
  const nextAngle = ANGLES.find((angle) => !taken[angle]) ?? null;

  const floorFor = (angle: Angle) =>
    angle === 'front' ? status.frontQualityFloor : status.captureQualityFloor;
  const tooUnclear = (angle: Angle, capture: Capture) =>
    capture.quality === null || capture.quality < floorFor(angle);
  const anyTooUnclear = ANGLES.some((angle) => {
    const capture = taken[angle];
    return capture !== undefined && tooUnclear(angle, capture);
  });

  const onCapture = useCallback(
    (capture: Capture) => {
      if (!nextAngle) return;
      // A capture without its 192 numbers can never be approved into a face
      // that matches anybody, and 0646 refuses it. Said now, with the camera
      // still open, rather than at submit time.
      if (!capture.descriptor || capture.facesFound !== 1) {
        setError(`The ${nextAngle} photo could not be measured. Take it again with only you in the frame.`);
        return;
      }
      setError(null);
      setTaken((previous) => ({ ...previous, [nextAngle]: capture }));
      setCapturing(false);
    },
    [nextAngle],
  );

  /** Clears one pose so the camera asks for it again. The other two stay. */
  const retake = useCallback((angle: Angle) => {
    setError(null);
    setTaken((previous) => {
      const next = { ...previous };
      delete next[angle];
      return next;
    });
  }, []);

  const submit = useCallback(async () => {
    const staffId = status.staffId;
    if (!staffId) return;
    setBusy(true);
    setError(null);

    // Tracked so a refused submit can try to sweep its own uploads.
    const uploaded: string[] = [];
    try {
      const captures: EnrolmentCapture[] = [];
      let model: string | null = null;
      for (const angle of ANGLES) {
        const capture = taken[angle];
        if (!capture?.descriptor) throw new Error(`The ${angle} photo is missing. Take it again.`);
        model ??= capture.model;

        const { path, error: uploadFailed } = await uploadSelfie(schoolId, staffId, capture.jpeg);
        // Without a stored image the office would be approving a photograph
        // that does not exist, so a failed upload stops the submit.
        if (uploadFailed || !path) {
          throw new Error(
            `The ${angle} photo could not be uploaded. Check your connection and try again.`,
          );
        }
        uploaded.push(path);
        captures.push({
          angle,
          descriptor: capture.descriptor,
          quality: capture.quality,
          selfiePath: path,
          capturedAt: capture.capturedAt,
        });
      }

      const { error: refused } = await submitEnrolment(status.consentVersion, model ?? '', captures);
      if (refused) {
        // The server's refusals name the pose to retake — shown as written.
        setError(refused);
        void removeSelfies(uploaded);
        return;
      }

      setTaken({});
      setConsented(false);
      onSubmitted();
    } catch (cause) {
      if (uploaded.length > 0) void removeSelfies(uploaded);
      setError(cause instanceof Error ? cause.message : 'The registration could not be sent.');
    } finally {
      setBusy(false);
    }
  }, [onSubmitted, schoolId, status.consentVersion, status.staffId, taken]);

  /* -------------------------------------------------------------------- */
  /* Waiting for the office                                                */
  /* -------------------------------------------------------------------- */
  if (status.state === 'pending' && !again) {
    return (
      <div className="flex items-start gap-3 rounded-lg border border-border bg-surface/60 p-4">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-warning-subtle text-warning-foreground">
          <Clock className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-medium text-foreground">Your face is waiting for approval</p>
          <p className="text-sm text-muted-foreground">
            {status.hasApproved
              ? 'Your new photos are with the office. Until somebody approves them, your current face keeps working.'
              : 'The office will look at your photos and approve them. You can mark your attendance with your face after that.'}
          </p>
          {status.submittedAt && (
            <p className="text-xs text-muted-foreground">Sent {formatDateTime(status.submittedAt)}</p>
          )}
        </div>
      </div>
    );
  }

  /* -------------------------------------------------------------------- */
  /* Register — the first time, after a rejection, or again                */
  /* -------------------------------------------------------------------- */
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <p className="flex items-center gap-2 text-sm font-medium text-foreground">
          <ScanFace className="size-4 text-primary-strong" aria-hidden />
          {again ? 'Register your face again' : 'Register your face'}
        </p>
        <p className="text-sm text-muted-foreground">
          Three photos: looking straight at the camera, then turned a little to each side. Your face
          is used only to confirm it is you when you punch in or out.
        </p>
        {again && (
          <p className="text-xs text-muted-foreground">
            Your current face keeps working until the office approves the new photos.
          </p>
        )}
        {/* A rejection with the reason hidden is somebody re-sending the same
            unusable photo — and one with no reason still has to say it
            happened, or this reads as a first registration. */}
        {status.state === 'rejected' && !again && (
          <p className="flex items-start gap-1.5 rounded-md border border-destructive/30 bg-destructive-subtle px-2.5 py-2 text-sm text-destructive">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              {status.decisionNote
                ? `Your last photos were not approved: ${status.decisionNote}`
                : 'Your last photos were not approved. Ask the office what to change.'}
            </span>
          </p>
        )}
      </div>

      {/* The wording lives here; the version it is recorded under comes from
          the school's settings, so "who agreed to what" stays answerable. */}
      <div className="space-y-2 rounded-lg border border-border bg-surface/60 p-3">
        <button
          type="button"
          onClick={() => setShowConsent((open) => !open)}
          className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
          aria-expanded={showConsent}
        >
          {showConsent ? 'Hide' : 'Read'} what is stored
        </button>
        {showConsent && (
          <p className="rounded-md bg-muted/50 p-3 text-xs leading-relaxed text-muted-foreground">
            Three photos of your face are taken and turned into a set of numbers that can only
            identify you against your own registration. They are used to confirm it is you when you
            punch in or out, and for nothing else. Somebody in the office looks at the photos once, to
            approve them, and nobody may approve their own. You can ask the office to withdraw your
            registration at any time: your face data is then deleted and your attendance is marked
            another way. The photos are deleted after the school&apos;s retention period.
            <span className="mt-2 block opacity-70">Consent wording {status.consentVersion}</span>
          </p>
        )}
        <div className="flex items-start gap-2">
          <Checkbox
            id={consentId}
            checked={consented}
            onCheckedChange={(next) => setConsented(next === true)}
            className="mt-0.5"
            disabled={busy}
          />
          <label htmlFor={consentId} className="cursor-pointer text-sm text-foreground">
            I agree to my face being registered, as described above.
          </label>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2">
        {ANGLES.map((angle) => {
          const capture = taken[angle] ?? null;
          const failed = capture !== null && tooUnclear(angle, capture);
          return (
            <div
              key={angle}
              className={cn(
                'rounded-lg border p-2.5 text-center text-xs',
                failed
                  ? 'border-destructive/50 bg-destructive-subtle/40'
                  : capture
                    ? 'border-success/50 bg-success-subtle/40'
                    : nextAngle === angle && capturing
                      ? 'border-primary/50'
                      : 'border-border',
              )}
            >
              <div className="flex items-center justify-center gap-1 font-medium text-foreground">
                {capture && !failed && <Check className="size-3.5 text-success-strong" aria-hidden />}
                {POSE_LABEL[angle]}
              </div>
              <div className={cn('mt-0.5', failed ? 'text-destructive' : 'text-muted-foreground')}>
                {capture
                  ? failed
                    ? 'Too unclear, take it again'
                    : capture.quality !== null
                      ? `Clarity ${capture.quality.toFixed(2)}`
                      : 'Taken'
                  : 'Not taken'}
              </div>
              {capture && !capturing && (
                <button
                  type="button"
                  onClick={() => retake(angle)}
                  disabled={busy}
                  className="mt-1 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground disabled:opacity-50"
                >
                  Retake
                </button>
              )}
            </div>
          );
        })}
      </div>

      {capturing && nextAngle ? (
        <LazyFaceCapture
          actionLabel={`Take ${nextAngle} photo`}
          poseHint={POSE_HINT[nextAngle]}
          onCapture={onCapture}
          onCancel={() => setCapturing(false)}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {nextAngle && (
            <Button type="button" onClick={() => setCapturing(true)} disabled={!consented || busy}>
              <Camera className="size-4" aria-hidden />
              Take {nextAngle} photo
            </Button>
          )}
          {/* Held while any pose sits under its floor: the server would refuse
              the lot, and the failing tile already names the fix. */}
          {!nextAngle && (
            <Button type="button" onClick={() => void submit()} disabled={busy || anyTooUnclear || !consented}>
              {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />}
              {busy ? 'Sending…' : 'Send for approval'}
            </Button>
          )}
          {Object.keys(taken).length > 0 && (
            <Button type="button" variant="outline" onClick={() => setTaken({})} disabled={busy}>
              <RotateCcw className="size-4" aria-hidden />
              Start again
            </Button>
          )}
          {again && onCancelAgain && (
            <Button type="button" variant="ghost" onClick={onCancelAgain} disabled={busy}>
              Cancel
            </Button>
          )}
        </div>
      )}

      {!consented && !capturing && (
        <p className="text-xs text-muted-foreground">Agree to the consent above to begin.</p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
