'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { Camera, Loader2, RefreshCw } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { cropFace } from '@/features/face/pipeline/crop';
import { Detector } from '@/features/face/pipeline/detector';
import { Embedder, MODEL_VERSION } from '@/features/face/pipeline/embedder';
import type { Raster } from '@/features/face/pipeline/raster';
import {
  CHECK_GUIDANCE,
  CHECK_WIRE,
  judge,
  quality,
  type DetectedFace,
  type FaceCheck,
} from '@/features/face/pipeline/rules';
import { cameraBlockedHelp } from '@/features/face/components/permission-help';
import { cn } from '@/lib/utils';

/**
 * The camera, the oval, and the line of guidance under it.
 *
 * ── Load this lazily ───────────────────────────────────────────────────────
 * This is the one module that imports the face pipeline, and the cards that
 * use it load it with `next/dynamic` only once somebody presses a button that
 * opens the camera. The models themselves (about 9 MB of MobileFaceNet,
 * FaceLandmarker and WASM) are fetched on first use from `public/models/` and
 * then cached by the browser — nothing about the dashboard waits on them.
 *
 * ── What this is not ───────────────────────────────────────────────────────
 * It does not decide who anybody is. It establishes that the frame holds one
 * live, well-lit face pointed at the camera, turns that face into 192 numbers,
 * and hands them up. `verify_face` decides identity, on the server, and never
 * returns the score or the threshold — a client that could answer "is this the
 * right person" could also lie about it.
 *
 * ── The parity contract ────────────────────────────────────────────────────
 * Detection is re-run on the still rather than reused from the preview, the
 * crop is `cropFace` (15% margin, roll undone, 112×112) and the pixels are the
 * raw frame, not the mirrored preview. Any of those done differently gives a
 * plausible vector that matches nobody, and the failure arrives looking like
 * the person's fault. `pipeline/` is a byte-for-byte copy of the phone's.
 *
 * ── Auto-capture only where a tap has already consented ────────────────────
 * A laptop camera is pointed at whoever sits there all day, so by default the
 * shutter is a button, disabled until the frame would pass. A punch passes
 * `auto`: the camera only opened because somebody pressed "Punch in" a moment
 * ago, which IS the consent. Registration keeps the shutter — there a person
 * is choosing poses.
 *
 * ── The camera must be released ────────────────────────────────────────────
 * A stream that outlives the component leaves the webcam light on, which on a
 * shared desk reads as the school watching the room. Every exit stops the
 * tracks.
 */

export interface Capture {
  /** The 192 numbers, unit length. Null when no face was in the still. */
  descriptor: number[] | null;
  /** The model that made them — recorded beside every descriptor. */
  model: string;
  /** 0..1, by `FaceRules.quality`, for the registration floors. */
  quality: number | null;
  /** The frame, as a JPEG, for the private `face-captures` bucket. */
  jpeg: Blob;
  /** What the detector actually saw. Sent as-is, never as an assumed pass. */
  check: FaceCheck;
  /** Open eyes, facing forward — what this browser can vouch for. */
  livenessPassed: boolean;
  facesFound: number;
  capturedAt: string;
}

/**
 * What the caller wants after a capture. `retry` re-arms the automatic capture
 * on a fresh frame, with `hint` under the guidance — the punch asks for this
 * when the server says "not a match", because most refusals are the right
 * person passing a moment later (light, angle, glasses).
 */
export interface CaptureOutcome {
  retry?: boolean;
  hint?: string;
}

export interface FaceCaptureProps {
  /** What the shutter says — "Capture front", "Check". */
  actionLabel: string;
  /** The pose asked for during registration; null for a live check. */
  poseHint?: string | null;
  /** A standing instruction above the guidance — "Take your glasses off". */
  instruction?: string | null;
  /** Nothing is taken for this long after the camera is ready. */
  holdOffMs?: number;
  onCapture: (capture: Capture) => void | CaptureOutcome | Promise<void | CaptureOutcome>;
  onCancel: () => void;
  /** Holds the shutter while the caller is busy with the previous capture. */
  busy?: boolean;
  /** Capture by itself once the face has held steady. See the header. */
  auto?: boolean;
}

/** How long the frame must stay good before an auto-capture fires. */
const STEADY_MS = 700;

/**
 * How long the model download may take before the screen says so. Without it
 * a stalled connection leaves the camera light on and nothing to press.
 */
const MODEL_TIMEOUT_MS = 25_000;

type Phase = 'loading' | 'ready' | 'capturing' | 'denied' | 'failed';

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timed out')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (cause) => {
        clearTimeout(timer);
        reject(cause);
      },
    );
  });
}

export function FaceCapture({
  actionLabel,
  poseHint = null,
  instruction = null,
  holdOffMs = 0,
  onCapture,
  onCancel,
  busy = false,
  auto = false,
}: FaceCaptureProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const frameRef = useRef<number | null>(null);

  const [phase, setPhase] = useState<Phase>('loading');
  const [progress, setProgress] = useState('Starting the camera');
  const [check, setCheck] = useState<FaceCheck>('no_face');
  const [error, setError] = useState<string | null>(null);
  // Bumped by Try again so the acquisition effect runs afresh.
  const [attempt, setAttempt] = useState(0);
  // A line under the guidance after a refused check, from the caller.
  const [hint, setHint] = useState<string | null>(null);
  // Glasses going on: true until `holdOffMs` has passed since the camera was ready.
  const [holding, setHolding] = useState(holdOffMs > 0);
  // Auto-capture is armed until it fires; see the effect further down.
  const [armed, setArmed] = useState(true);

  /** Stops the webcam. Called from every exit, including the error paths. */
  const release = useCallback(() => {
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    for (const track of streamRef.current?.getTracks() ?? []) track.stop();
    streamRef.current = null;
  }, []);

  useEffect(() => {
    let cancelled = false;
    let holdTimer: ReturnType<typeof setTimeout> | null = null;

    const acquire = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (cancelled) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        setProgress('Loading the face models. This happens once.');
        let detector: Detector | null = null;
        let embedder: Embedder | null = null;
        try {
          [detector, embedder] = await withTimeout(
            Promise.all([Detector.instance(), Embedder.instance()]),
            MODEL_TIMEOUT_MS,
          );
        } catch {
          if (cancelled) return;
          release();
          setError('The face models are taking too long to download. Check your connection and try again.');
          setPhase('failed');
          return;
        }
        if (cancelled) return;

        // Without either model there are no 192 numbers, and a capture without
        // them can only be refused — so this is a failure with a Try again,
        // never a degraded mode that photographs somebody for nothing.
        if (!detector || !embedder) {
          release();
          setError(
            detector
              ? 'The face model could not be downloaded. Check your connection and try again.'
              : 'This browser cannot check a face. Try another browser, or ask the office to mark you.',
          );
          setPhase('failed');
          return;
        }

        setPhase('ready');
        if (holdOffMs > 0) {
          setHolding(true);
          holdTimer = setTimeout(() => {
            if (!cancelled) setHolding(false);
          }, holdOffMs);
        }

        // Detection a few times a second, not on every frame: on a laptop CPU
        // per-frame detection makes the preview stutter, which reads as the
        // page hanging.
        let last = 0;
        const live = detector;
        const tick = (now: number) => {
          frameRef.current = requestAnimationFrame(tick);
          if (now - last < 150) return;
          last = now;

          const video = videoRef.current;
          if (!video || video.readyState < 2 || cancelled) return;

          const raster = grab(video);
          if (!raster) return;
          try {
            const faces = live.detect(
              new ImageData(raster.data, raster.width, raster.height),
              raster.width,
              raster.height,
            );
            setCheck(judge(faces, raster.width, raster.height));
          } catch (cause) {
            // A WASM abort or a lost GL context would otherwise throw here on
            // every frame while the guidance froze on its last hint.
            console.error('[face] detection stopped mid-preview', cause);
            release();
            setError('The face check stopped working. Try again, or reload the page.');
            setPhase('failed');
          }
        };
        frameRef.current = requestAnimationFrame(tick);
      } catch (cause) {
        if (cancelled) return;
        // First, whatever went wrong: a failure after `getUserMedia` succeeded
        // would otherwise leave the webcam light on behind the error.
        release();
        // "You said no", "another app has it" and "there is no camera" need
        // three different things from the person.
        const name = cause instanceof DOMException || cause instanceof Error ? cause.name : '';
        const denied = name === 'NotAllowedError' || name === 'SecurityError';
        const held =
          name === 'NotReadableError' || name === 'TrackStartError' || name === 'OverconstrainedError';
        setError(
          denied
            ? `The camera is blocked. ${cameraBlockedHelp()}`
            : held
              ? 'Your camera is in use by another app. Close it and try again.'
              : 'No camera was found. Try a device with one, or ask the office to mark you.',
        );
        setPhase(denied ? 'denied' : 'failed');
      }
    };

    void acquire();

    return () => {
      cancelled = true;
      if (holdTimer) clearTimeout(holdTimer);
      release();
    };
  }, [attempt, release, holdOffMs]);

  /** The shutter. */
  const take = useCallback(async () => {
    const video = videoRef.current;
    if (!video) return;
    setError(null);
    setPhase('capturing');

    try {
      const raster = grab(video);
      if (!raster) throw new Error('the frame could not be read');

      // Both were up when the shutter lit, so null here means they were torn
      // down underneath us. Fail to Try again rather than re-downloading
      // megabytes inside the shutter.
      const [detector, embedder] = await Promise.all([Detector.instance(), Embedder.instance()]);
      if (!detector || !embedder) {
        release();
        setError('The face models are no longer loaded. Try again, then capture again.');
        setPhase('failed');
        return;
      }

      // Re-run on the still: the preview's box belongs to a different frame,
      // and a crop that lands on an ear makes a vector that matches nothing.
      const faces = detector.detect(
        new ImageData(raster.data, raster.width, raster.height),
        raster.width,
        raster.height,
      );
      const verdict = judge(faces, raster.width, raster.height);
      const face: DetectedFace | null = faces[0] ?? null;

      const descriptor =
        face && faces.length === 1
          ? embedder.embed(cropFace(raster, face.box, { rollDegrees: face.roll }))
          : null;

      const jpeg = await toJpeg(raster);

      const outcome = await onCapture({
        descriptor,
        model: MODEL_VERSION,
        quality: face ? quality(face, raster.width, raster.height) : null,
        jpeg,
        // The judgement as it actually was, not an assumed pass.
        check: verdict,
        livenessPassed: CHECK_WIRE[verdict] !== 'liveness_failed' && faces.length > 0,
        facesFound: faces.length,
        capturedAt: new Date().toISOString(),
      });
      setPhase('ready');
      if (outcome && outcome.retry) {
        setHint(outcome.hint ?? null);
        // A beat, so the next capture is not the same instant.
        setTimeout(() => setArmed(true), 500);
      }
    } catch (cause) {
      setError(
        cause instanceof Error
          ? `The photograph could not be taken: ${cause.message}`
          : 'The photograph could not be taken. Try again.',
      );
      setPhase('ready');
    }
  }, [onCapture, release]);

  const cancel = useCallback(() => {
    release();
    onCancel();
  }, [onCancel, release]);

  /** Runs the whole acquisition again — camera first, then models. */
  const retry = useCallback(() => {
    release();
    setError(null);
    setCheck('no_face');
    setProgress('Starting the camera');
    setPhase('loading');
    setAttempt((n) => n + 1);
  }, [release]);

  const shutterReady = phase === 'ready' && check === 'ok' && !busy && !holding;

  // Auto-capture: once per arming, after the frame has held good for
  // STEADY_MS. A failed attempt does not re-arm by itself — a loop of
  // automatic retries would spend a face check a second against the rate limit.
  useEffect(() => {
    if (!auto || !armed || !shutterReady) return;
    const timer = setTimeout(() => {
      setArmed(false);
      void take();
    }, STEADY_MS);
    return () => clearTimeout(timer);
  }, [auto, armed, shutterReady, take]);

  const verifying = phase === 'capturing' || busy;
  const status = verifying
    ? { text: 'Checking your face…', tone: 'bg-info' }
    : phase !== 'ready'
      ? null
      : holding
        ? { text: 'Put your glasses on', tone: 'bg-primary' }
        : check === 'ok'
          ? { text: auto && armed ? 'Face found, hold still' : 'Face found', tone: 'bg-success' }
          : { text: 'Looking for your face', tone: 'bg-black/60' };

  return (
    <div className="space-y-3">
      <div className="relative mx-auto aspect-[4/3] w-full max-w-sm overflow-hidden rounded-lg bg-muted">
        <video
          ref={videoRef}
          playsInline
          muted
          // Mirrored, because an unmirrored preview makes people lean the wrong
          // way. The CAPTURE is not mirrored — see `grab`.
          className="size-full -scale-x-100 object-cover"
        />
        {phase === 'loading' && (
          <div className="absolute inset-0 grid place-items-center bg-muted/70">
            <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden />
          </div>
        )}
        {/* The oval tells somebody where to put their face, which is most of
            what makes "off centre" rare. */}
        <div
          aria-hidden
          className={cn(
            'pointer-events-none absolute inset-0 m-auto h-[70%] w-[55%] rounded-[50%] border-2 transition-colors',
            verifying
              ? 'animate-pulse border-info'
              : check === 'ok'
                ? 'border-success'
                : 'border-white/60',
          )}
        />
        {status && (
          <div
            className={cn(
              'absolute top-2 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium text-white',
              status.tone,
            )}
          >
            <span className="relative flex size-2">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-white/70" />
              <span className="relative inline-flex size-2 rounded-full bg-white" />
            </span>
            {status.text}
          </div>
        )}
      </div>

      {instruction && <p className="text-center text-sm font-semibold">{instruction}</p>}
      <p aria-live="polite" className={cn('text-center text-sm', error && 'text-destructive')}>
        {phase === 'loading'
          ? progress
          : error
            ? error
            : poseHint && check === 'ok'
              ? poseHint
              : CHECK_GUIDANCE[check]}
      </p>
      {hint && !error && phase !== 'loading' && (
        <p className="text-center text-xs text-muted-foreground">{hint}</p>
      )}

      <div className="flex justify-center gap-2">
        {/* A dead end must still have a live button. */}
        {phase === 'denied' || phase === 'failed' ? (
          <Button type="button" onClick={retry}>
            <RefreshCw className="size-4" aria-hidden />
            Try again
          </Button>
        ) : auto ? (
          // No shutter while armed — the capture is automatic. After an attempt
          // this re-arms it, which is the only way a second one starts.
          !armed && (
            <Button type="button" onClick={() => setArmed(true)} disabled={verifying}>
              {verifying ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <RefreshCw className="size-4" aria-hidden />
              )}
              {verifying ? 'Checking…' : 'Try again'}
            </Button>
          )
        ) : (
          <Button type="button" onClick={() => void take()} disabled={!shutterReady}>
            {verifying ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Camera className="size-4" aria-hidden />
            )}
            {verifying ? 'Working…' : actionLabel}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={cancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** The current video frame as a raster, through the browser's own decoder. */
function grab(video: HTMLVideoElement): Raster | null {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) return null;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  // Deliberately not mirrored. The preview is flipped for the person's sake;
  // the pixels the model and the stored photograph see are the real ones, so a
  // capture here is comparable with one taken on a phone.
  ctx.drawImage(video, 0, 0);

  const data = ctx.getImageData(0, 0, width, height);
  return { data: data.data, width: data.width, height: data.height };
}

/** A raster as a JPEG, for the private bucket. */
async function toJpeg(raster: Raster): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = raster.width;
  canvas.height = raster.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2d context');
  ctx.putImageData(new ImageData(raster.data, raster.width, raster.height), 0, 0);

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('the image would not encode'))),
      'image/jpeg',
      0.9,
    );
  });
}
