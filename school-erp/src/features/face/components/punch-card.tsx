'use client';

import { useCallback, useRef, useState } from 'react';

import {
  ChevronRight,
  CircleCheck,
  Eye,
  Loader2,
  LogIn,
  LogOut,
  MapPin,
  RotateCcw,
  ScanFace,
} from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  facePunch,
  uploadSelfie,
  verifyFace,
  type Fix,
  type PunchRecorded,
} from '@/features/face/client';
import { GlassesLook } from '@/features/face/components/glasses-look';
import {
  LazyFaceCapture,
  type Capture,
  type CaptureOutcome,
} from '@/features/face/components/lazy-face-capture';
import {
  approximateLocationHelp,
  locationBlockedHelp,
} from '@/features/face/components/permission-help';
import type { FaceStatus, PunchType } from '@/features/face/status';
import { formatDate } from '@/lib/format';

/**
 * Punching in or out from a browser, behind a face check.
 *
 * ── The order of operations, and why the clock is tight ────────────────────
 *
 *   location (when the school asks) -> capture -> upload the photo
 *     -> verify_face -> face_punch
 *
 * A check is spent by exactly one punch and **expires 120 seconds** after it
 * is made, on the surface that made it. The upload sits before the check
 * because `verify_face` wants the path of the photograph it is judging. If the
 * punch is then refused the check is simply never spent, and the next attempt
 * captures afresh — a matched photo that could be replayed across a day would
 * be the bug.
 *
 * ── In or out, and nothing else ────────────────────────────────────────────
 * The school's day is first in and last out (0085's trigger rolls every punch
 * into it). One button, for whichever comes next by the server's own reading
 * of today's punches from any surface — a wall terminal's included — so the
 * card never offers "Punch in" to somebody a terminal already let in.
 *
 * ── Refusals are shown as the server words them ────────────────────────────
 * `face_punch` refuses with "Punch refused: …" and each names its own fix: the
 * campus, a vague location, an expired check, the desk switch. They go on
 * screen verbatim rather than flattened into "could not punch", because the
 * whole value of writing them separately is that a person can act on each.
 */

/**
 * A fix this vague is the browser's "approximate location", not a poor GPS
 * reading — Android reports it as 2000 m. Sending it on only spends a face
 * check to be refused as too vague, so it is caught before the camera opens.
 */
const APPROXIMATE_M = 1000;

type LocationProblem = 'denied' | 'unavailable' | 'approximate';

const LABEL: Record<PunchType, string> = { in: 'Punch in', out: 'Punch out' };

function locationRefusal(problem: LocationProblem): string {
  if (problem === 'denied') {
    return `This school checks your location with every punch, and it is blocked. ${locationBlockedHelp()}`;
  }
  if (problem === 'approximate') {
    return (
      'This browser is only allowed your approximate location, which can be off by about 2 km, ' +
      `so it cannot tell whether you are at school. ${approximateLocationHelp()}`
    );
  }
  return (
    'Your location could not be read, so the punch was not recorded. ' +
    'Check that location is switched on for this device, then try again.'
  );
}

/** Where this browser says it is — or, by name, why it cannot say. */
async function locate(): Promise<{ problem: LocationProblem | null; fix: Fix | null }> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return { problem: 'unavailable', fix: null };
  }
  try {
    const position = await new Promise<GeolocationPosition>((resolve, reject) =>
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: true,
        timeout: 10_000,
        maximumAge: 0,
      }),
    );
    // Reported honestly. On a laptop it is usually tens or hundreds of metres,
    // and rounding it down to look better would be lying to the campus check.
    const fix: Fix = {
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
      accuracy: position.coords.accuracy,
    };
    return { problem: position.coords.accuracy >= APPROXIMATE_M ? 'approximate' : null, fix };
  } catch (cause) {
    const denied =
      typeof cause === 'object' &&
      cause !== null &&
      'code' in cause &&
      (cause as GeolocationPositionError).code === 1; // PERMISSION_DENIED
    return { problem: denied ? 'denied' : 'unavailable', fix: null };
  }
}

/** "9:42 AM", on the school's clock. */
const clock = (iso: string | null) => (iso ? formatDate(iso, 'h:mm a') : '—');

interface Props {
  schoolId: string;
  status: FaceStatus;
  /** A punch was recorded; the panel updates the day and reads it again. */
  onPunched: (punch: PunchRecorded) => void;
  /** Opens the registration card to take new photos. */
  onRegisterAgain: () => void;
}

interface Success {
  type: PunchType;
  at: string;
  located: boolean;
  replayed: boolean;
  /** Refused checks before the one that matched — glasses are worth asking about. */
  misses: number;
  matchId: string | null;
}

export function PunchCard({ schoolId, status, onPunched, onRegisterAgain }: Props) {
  const [pending, setPending] = useState<PunchType | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<Success | null>(null);
  const [glasses, setGlasses] = useState<{ open: boolean; matchId: string | null }>({
    open: false,
    matchId: null,
  });
  // Refused checks in the current attempt, for the automatic retries and the
  // glasses offer afterwards.
  const missesRef = useRef(0);

  const staffId = status.staffId ?? '';
  const today = status.today;
  const action = status.nextPunch;

  /** Everything after the shutter: location, upload, check, punch. */
  const complete = useCallback(
    async (type: PunchType, capture: Capture): Promise<CaptureOutcome | void> => {
      setBusy(true);
      setError(null);
      setSuccess(null);

      try {
        // A fresh fix with the punch, when the school asks for one. Stopped
        // here rather than sent on: a check is spent by one punch and expires
        // in 120 seconds, so burning it to be refused on location would make
        // somebody capture twice for one failure.
        let fix: Fix | null = null;
        if (status.locationRequired) {
          const where = await locate();
          if (where.problem) {
            setError(locationRefusal(where.problem));
            setPending(null);
            return;
          }
          fix = where.fix;
        }

        // A null descriptor means the model never measured the face. Sending
        // it on would spend a check the server can only refuse.
        if (!capture.descriptor) {
          if (capture.facesFound > 1) {
            return { retry: true, hint: 'Only you should be in the frame.' };
          }
          setError('Your face could not be measured. Reload the page and try again.');
          return;
        }

        const { path, error: uploadFailed } = await uploadSelfie(schoolId, staffId, capture.jpeg);
        // A check with no photograph behind it is one nobody can review when
        // the day is disputed.
        if (uploadFailed || !path) {
          setError(
            'The photo could not be uploaded, so the punch was not recorded. Check your connection and try again.',
          );
          return;
        }

        const { verification, error: checkFailed } = await verifyFace({
          descriptor: capture.descriptor,
          model: capture.model,
          selfiePath: path,
          livenessPassed: capture.livenessPassed,
          facesFound: capture.facesFound,
          fix,
        });
        if (checkFailed) {
          setError(checkFailed);
          return;
        }
        if (!verification?.id) {
          setError('The face check could not be recorded. Try again.');
          return;
        }

        if (!verification.matched) {
          missesRef.current += 1;
          const tries = missesRef.current;
          switch (verification.result) {
            case 'not_enrolled':
              // Trying again cannot change this answer, so say what will.
              setError(
                'There is no approved face for you, so a face punch cannot pass. Register your face again and wait for the office to approve it.',
              );
              return;
            case 'pending':
              setError(
                'Your face could not be compared with the registered one. Reload the page and try again; if it keeps happening, register your face again.',
              );
              return;
            case 'many_faces':
              return { retry: true, hint: 'Only you should be in the frame.' };
            case 'no_face':
              return { retry: true, hint: 'Bring your face into the circle and hold still.' };
            case 'liveness_failed':
              if (tries < 3) {
                return { retry: true, hint: 'Open your eyes and look straight at the camera.' };
              }
              setError('The camera could not confirm a live face. Face the light, look straight at the camera and press Try again.');
              return;
            default:
              // Not a match: try again on a fresh frame by itself. Most refusals
              // are the right person a moment later — light, angle, glasses.
              // This decides only whether to ASK again; the server still
              // refuses any punch whose check did not match.
              if (tries < 3) {
                return {
                  retry: true,
                  hint:
                    tries === 1
                      ? 'Not quite. Hold still and look straight at the camera.'
                      : 'Still not sure. Wearing glasses? Take them off for this check.',
                };
              }
              setError(
                'That did not look like your registered face. If you are wearing glasses, take them off and press Try again. Once it works you can add your glasses look, so next time they can stay on. Good light helps.',
              );
              return;
          }
        }

        const { punch, error: refused } = await facePunch({
          verificationId: verification.id,
          punchType: type,
          fix,
        });
        if (refused || !punch) {
          setError(refused ?? 'The punch could not be recorded. Try again.');
          setPending(null);
          return;
        }

        setSuccess({
          type: punch.punchType,
          at: punch.punchedAt,
          located: fix !== null,
          replayed: punch.replayed,
          misses: missesRef.current,
          matchId: verification.id,
        });
        missesRef.current = 0;
        setPending(null);
        onPunched(punch);
      } catch (cause) {
        console.error('[face] the punch attempt failed', cause);
        setError('The punch could not be recorded. Check your connection and try again.');
      } finally {
        setBusy(false);
      }
    },
    [onPunched, schoolId, staffId, status.locationRequired],
  );

  const start = useCallback(
    async (type: PunchType) => {
      setError(null);
      setSuccess(null);
      // Location is asked for before the camera opens, not after the shutter:
      // otherwise somebody whose location is blocked frames a selfie, waits
      // for the face model, and only then is told the punch cannot happen.
      // `complete` reads it again, so the punch carries a fresh fix.
      if (status.locationRequired) {
        setBusy(true);
        const where = await locate();
        setBusy(false);
        if (where.problem) {
          setError(locationRefusal(where.problem));
          return;
        }
      }
      missesRef.current = 0;
      setPending(type);
    },
    [status.locationRequired],
  );

  const headline =
    today.lastType === 'in'
      ? `You are in since ${clock(today.lastAt)}`
      : today.lastType === 'out'
        ? `Punched out at ${clock(today.lastAt)}`
        : 'Not punched in yet';

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-surface/60 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            {today.date && (
              <p className="text-xs text-muted-foreground">{formatDate(today.date, 'EEEE, d MMMM')}</p>
            )}
            <p className="text-lg font-semibold tracking-tight text-foreground">{headline}</p>
            <div className="flex flex-wrap gap-1.5 pt-1">
              <Badge variant="secondary" className="font-normal">
                <ScanFace aria-hidden />
                Face check
              </Badge>
              {status.locationRequired && (
                <Badge variant="secondary" className="font-normal">
                  <MapPin aria-hidden />
                  Location checked
                </Badge>
              )}
            </div>
          </div>

          {!pending && (
            <Button
              type="button"
              size="lg"
              onClick={() => void start(action)}
              disabled={busy}
              className="min-w-40"
            >
              {busy ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : action === 'in' ? (
                <LogIn className="size-4" aria-hidden />
              ) : (
                <LogOut className="size-4" aria-hidden />
              )}
              {busy ? 'Working…' : LABEL[action]}
            </Button>
          )}
        </div>

        {/* The day so far: the first in, and once there is more than one
            punch, the last out — the two figures the register keeps. */}
        <dl className="mt-4 grid grid-cols-2 gap-2 text-sm">
          <div className="rounded-lg bg-muted/50 px-3 py-2">
            <dt className="text-xs text-muted-foreground">First in</dt>
            <dd className="font-semibold tabular-nums">{clock(today.firstIn)}</dd>
          </div>
          <div className="rounded-lg bg-muted/50 px-3 py-2">
            <dt className="text-xs text-muted-foreground">Last out</dt>
            <dd className="font-semibold tabular-nums">{clock(today.lastOut)}</dd>
          </div>
        </dl>

        {pending && (
          <div className="mt-4 rounded-none border border-border bg-card p-3">
            <p className="mb-2 text-center text-sm font-medium">{LABEL[pending]}</p>
            <LazyFaceCapture
              actionLabel={LABEL[pending]}
              onCapture={(capture) => complete(pending, capture)}
              onCancel={() => setPending(null)}
              busy={busy}
              // The tap on "Punch in" was the consent; the camera takes it from
              // there. See FaceCapture's header.
              auto
            />
          </div>
        )}

        {error && (
          <p
            role="alert"
            className="mt-4 rounded-md border border-destructive/30 bg-destructive-subtle px-3 py-2 text-sm text-destructive"
          >
            {error}
          </p>
        )}

        {/* Said before the refusal rather than after it: a laptop's location
            comes from wifi, and "too vague" on its own reads as a bug. */}
        {status.locationRequired && (
          <details className="mt-3 text-xs text-muted-foreground">
            <summary className="w-fit cursor-pointer hover:text-foreground">Punching from a laptop?</summary>
            <p className="mt-1.5 max-w-2xl leading-relaxed">
              This school checks that you are on campus. A laptop works out where it is from wifi, which
              is often not precise enough. If you are refused for that, punch from your phone or ask the
              office to mark the day.
            </p>
          </details>
        )}
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {/* The way to add a glasses look without waiting for a check to fail. */}
        <button
          type="button"
          onClick={() => setGlasses({ open: true, matchId: null })}
          className="flex w-full items-center gap-3 rounded-none border border-border bg-card p-3 text-left transition-colors hover:bg-accent/40"
        >
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary-subtle text-primary-strong">
            <Eye className="size-4" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">Wear glasses?</span>
            <span className="block text-xs text-muted-foreground">
              {status.looks > 0
                ? 'Your glasses look is saved. Take it again if the check still struggles.'
                : 'Add your glasses look so the face check works with them on.'}
            </span>
          </span>
          <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
        </button>

        <button
          type="button"
          onClick={onRegisterAgain}
          className="flex w-full items-center gap-3 rounded-none border border-border bg-card p-3 text-left transition-colors hover:bg-accent/40"
        >
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <RotateCcw className="size-4" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">Register your face again</span>
            <span className="block text-xs text-muted-foreground">
              If your face has changed. The current one keeps working until the new one is approved.
            </span>
          </span>
          <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
        </button>
      </div>

      <GlassesLook
        key={glasses.matchId ?? 'fresh'}
        open={glasses.open}
        onOpenChange={(open) => setGlasses((current) => ({ ...current, open }))}
        schoolId={schoolId}
        staffId={staffId}
        priorMatchId={glasses.matchId}
      />

      <Dialog open={success !== null} onOpenChange={(open) => !open && setSuccess(null)}>
        {success && (
          <DialogContent className="text-center sm:max-w-sm">
            <DialogHeader className="items-center">
              <CircleCheck className="size-14 text-success" aria-hidden />
              <DialogTitle className="text-lg">
                {success.type === 'in' ? 'Punched in' : 'Punched out'} at {clock(success.at)}
              </DialogTitle>
              <DialogDescription>
                {success.replayed
                  ? 'This punch had already been recorded. Nothing was added twice.'
                  : 'Your attendance has been recorded.'}
              </DialogDescription>
            </DialogHeader>
            <ul className="mx-auto space-y-1.5 text-left text-sm">
              <li className="flex items-center gap-2">
                <ScanFace className="size-4 text-success" aria-hidden />
                Face checked
              </li>
              {success.located && (
                <li className="flex items-center gap-2">
                  <MapPin className="size-4 text-success" aria-hidden />
                  Location recorded
                </li>
              )}
            </ul>
            {/* It took more than one try: often glasses. Offered while the
                match that makes it safe is still fresh. */}
            {success.misses > 0 && success.matchId && (
              <div className="mx-auto flex w-full items-start gap-3 rounded-lg bg-muted/50 p-3 text-left text-sm">
                <Eye className="mt-0.5 size-4 shrink-0 text-primary-strong" aria-hidden />
                <div className="space-y-2">
                  <p>
                    The face check took more than one try. If you usually wear glasses, add your
                    glasses look now, so next time they can stay on.
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const matchId = success.matchId;
                      setSuccess(null);
                      setGlasses({ open: true, matchId });
                    }}
                  >
                    <Eye className="size-4" aria-hidden />
                    Add my glasses look
                  </Button>
                </div>
              </div>
            )}
            <DialogFooter>
              <Button type="button" className="w-full" onClick={() => setSuccess(null)}>
                Done
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
