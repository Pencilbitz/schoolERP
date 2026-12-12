'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  IdCard,
  Loader2,
  LogIn,
  LogOut,
  Maximize,
  PauseCircle,
  RotateCw,
  ScanFace,
  ShieldCheck,
  UserX,
  Users,
  WifiOff,
} from '@/components/icon-set';

// Types only: erased at build, so none of the pipeline reaches this page's
// first download. The modules themselves are loaded in `loadPipeline`.
import type { cropFace } from '@/features/face/pipeline/crop';
import type { Detector } from '@/features/face/pipeline/detector';
import type { Embedder } from '@/features/face/pipeline/embedder';
import type { Raster } from '@/features/face/pipeline/raster';
import type { DetectedFace, FaceCheck, judge } from '@/features/face/pipeline/rules';
import { cameraBlockedHelp } from '@/features/face/kiosk/camera-help';
import {
  pictureProblem,
  type KioskAnswer,
  type KioskInfo,
  type PictureProblem,
  type ScanDetail,
} from '@/features/face/kiosk/types';

/**
 * The face kiosk (0646 §20): a tablet at the school gate that nobody signs in
 * on. The CRM's door screen, on the ERP's pipeline and functions.
 *
 * It looks for one steady face, turns it into 192 numbers with the same
 * pipeline the phone and the desk use, and sends them to `/api/kiosk/<key>`.
 * The server decides whose face it is — or nobody's — and punches them in or
 * out; this screen only says what happened.
 *
 * ---------------------------------------------------------------------------
 * One person at a time, followed
 *
 * The screen follows the face in front of it from one look to the next. A face
 * that has been in front all along is the same person, however badly one frame
 * of it came out; nobody in front for most of a second, or a face that jumps
 * across the picture, starts a new one. Everything below hangs on that: tries,
 * hints, and who has already been answered.
 *
 * ---------------------------------------------------------------------------
 * Timing rules, because people queue at a door
 *
 * * **A face that was just answered is not asked about again** until it has
 *   stepped away from the screen, and for at least ten seconds. With the
 *   server's gap between punches at ten seconds, this is what stops somebody
 *   who lingers after a punch from being punched straight back. The next person
 *   in the queue is a different face and is scanned at once.
 * * **"Not recognised" is tried four times by itself** before it is said out
 *   loud, because most refusals are the right person a moment later — light,
 *   angle, a half-turned head. Every retry puts the frames together, and says
 *   what is wrong with the picture when it can tell.
 * * **The server follows the day.** IN and OUT take turns all day: not in → IN,
 *   in → OUT, out → IN again. Looking again within ten seconds of the last
 *   punch only says "already in" / "already out". It counts the punches from
 *   every surface — wall devices, phones, the desk — so they all agree.
 * * **An OUT well before the shift ends is asked first**, when the office has
 *   left "Ask before an early OUT" on for this kiosk.
 *
 * ---------------------------------------------------------------------------
 * Speed
 *
 * The server is warmed when somebody steps up, so the first scan after a quiet
 * spell does not also pay for a cold start and a new connection. Somebody
 * queuing behind does not stop the person in front: a face much smaller than
 * the nearest one is ignored (see `inFront`). The first try is one frame, taken
 * as soon as the face has stopped moving and looks ahead — or after two and a
 * half seconds, when any usable picture will do.
 */

const TIME_ZONE = 'Asia/Kolkata';
const TICK_MS = 140;
const STEADY_MS = 300;
/** Moving less than this share of its own height between two looks is standing still. */
const STILL = 0.08;
/** A jump this big between two looks is another face, not the same one moving. */
const JUMP = 0.9;
/** Degrees. Asked for first; a face that never gets there is taken anyway. */
const STRAIGHT = 14;
const SETTLE_MS = 2500;
const CARD_MS = 5500;
const RECENT_CARD_MS = 6500;
const QUESTION_MS = 12_000;
const RESUME_AFTER_PUNCH_MS = 1500;
const RETRY_GAP_MS = 200;
/** After the second miss somebody has read the hint and needs a moment to act on it. */
const LATE_RETRY_GAP_MS = 600;
const TRIES = 4;
const SAME_FACE = 0.75;
/** The same for a face that has not left the screen: one bad frame of it is still it. */
const SAME_FOLLOWED = 0.45;
/** Frames less alike than this are not put together: one of them came out badly. */
const FUSE_AT = 0.6;
/** The server's gap between punches. Kept locally too, so a quick return waits quietly. */
const SKIP_AFTER_PUNCH_MS = 10_000;
/** After "not recognised": as long as the card, then longer each time, until they step away. */
const MISS_WAITS_MS = [CARD_MS + 500, 12_000, 30_000];
/** Nobody close to the screen for this long counts as having stepped away. */
const AWAY_MS = 800;
/** And for this long, as having walked off from a question without answering it. */
const LEFT_QUESTION_MS = 5000;
/** How many answered faces are remembered at once — a short queue's worth. */
const MAX_HELD = 8;
const DETECT_WIDTH = 640;
const PHOTO_SIDE = 480;
const MODEL_TIMEOUT_MS = 45_000;
const RECOVER_MS = 30_000;
/** Failing this many times in a row, the page is loaded afresh. */
const RELOAD_AFTER_FAILURES = 4;
/** A picture that has not moved on for this long has frozen. */
const FROZEN_MS = 8000;
/** A scan with no answer in this long is sent once more, as the same scan. */
const SEND_TIMEOUT_MS = 9000;
/** Reporting in to the server; the office's page calls a kiosk open on the strength of it. */
const ALIVE_EVERY_MS = 2 * 60_000;
/** Warmed when somebody steps up, unless that was done this recently. */
const WARM_AGAIN_MS = 45_000;
/** Nobody in front for this long is quiet enough to load a newer version. */
const QUIET_MS = 60_000;
const RELOAD_AT_MOST_MS = 10 * 60_000;
/**
 * A second face counts only when it is at least this tall next to the nearest
 * one. Somebody waiting a step behind is about half the size; two people side
 * by side at the screen are about the same.
 */
const BACKGROUND_FACE = 0.6;
/** How many of today's punches the screen remembers, across a reload too. */
const MAX_TODAY = 200;

type Phase = 'starting' | 'models' | 'ready' | 'denied' | 'failed' | 'off';
type Problem = PictureProblem | null;

/** The face pipeline, loaded once the camera is open. */
interface Pipeline {
  detector: Detector;
  embedder: Embedder;
  crop: typeof cropFace;
  judge: typeof judge;
  guidance: Record<FaceCheck, string>;
  cosine: (a: number[], b: number[]) => number;
  l2Normalise: (v: number[]) => number[] | null;
  model: string;
}

/**
 * The pipeline, by dynamic import. Between them the detector and the embedder
 * pull in megabytes of MediaPipe, TensorFlow and WASM; none of it belongs in
 * the page's first download, and nothing outside this screen may depend on it.
 */
async function loadPipeline(): Promise<Pipeline | null> {
  const [detectorModule, embedderModule, cropModule, rulesModule] = await Promise.all([
    import('@/features/face/pipeline/detector'),
    import('@/features/face/pipeline/embedder'),
    import('@/features/face/pipeline/crop'),
    import('@/features/face/pipeline/rules'),
  ]);
  const [detector, embedder] = await Promise.all([
    detectorModule.Detector.instance(),
    embedderModule.Embedder.instance(),
  ]);
  if (!detector || !embedder) return null;
  return {
    detector,
    embedder,
    crop: cropModule.cropFace,
    judge: rulesModule.judge,
    guidance: rulesModule.CHECK_GUIDANCE,
    cosine: embedderModule.cosine,
    l2Normalise: embedderModule.l2Normalise,
    model: embedderModule.MODEL_VERSION,
  };
}

interface Shown {
  answer: KioskAnswer;
  key: number;
  /** How long it stays — the popup's countdown bar drains over this. */
  ms: number;
  /** For "not recognised": what was wrong with the picture, when that is known. */
  problem: Problem;
}

/** A face the screen has just answered, and does not ask about again yet. */
interface HeldFace {
  descriptor: number[];
  until: number;
  /** Which followed face it was: still that one is still the same person. */
  track: number;
  /** Stepped away since. Holds until then *and* `until`. */
  away: boolean;
}

interface TodayPunch {
  key: string;
  /** Whom to count once, however often they come and go. */
  who: string;
  name: string;
  punchType: string;
  at: string;
  /** The school's date it belongs to, so yesterday's leaves at midnight. */
  day: string;
}

/** What was sent, kept for "Yes, punch OUT" to send again. */
interface PendingOut {
  descriptor: number[];
  photo: Blob | null;
  detail: ScanDetail;
  track: number;
}

/** What to try next, for each thing a picture can be wrong with. */
const PROBLEM_HINT: Record<PictureProblem, string> = {
  dark: 'It is dark here — turn your face to the light',
  bright: 'Too bright — move away from the light',
  turned: 'Look straight at the camera',
  far: 'Come a little closer',
};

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

/**
 * The faces that count at a door: the nearest, and any other nearly as near.
 * `detect` sorts by size, biggest first. Without this, the next person in the
 * queue made the screen say "Only you should be in the frame".
 */
function inFront(faces: DetectedFace[]): DetectedFace[] {
  if (faces.length < 2) return faces;
  const nearest = faces[0].box.height;
  return faces.filter((face) => face.box.height >= nearest * BACKGROUND_FACE);
}

function initials(name: string | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '✓';
}

function firstName(name: string | undefined): string {
  return (name ?? '').trim().split(/\s+/)[0] || 'there';
}

/**
 * Several frames of one person as one, so a blur or a blink in any of them
 * counts for less. Only frames that agree with the newest are used: averaging
 * in one that came out badly would make things worse, not better.
 */
function fuse(
  p: Pipeline,
  frames: number[][],
  newest: number[],
): { descriptor: number[]; frames: number } {
  const agreeing = frames.filter((frame) => frame === newest || p.cosine(frame, newest) >= FUSE_AT);
  if (agreeing.length < 2) return { descriptor: newest, frames: 1 };
  const sum = newest.map((_, i) => agreeing.reduce((total, frame) => total + frame[i], 0));
  return { descriptor: p.l2Normalise(sum) ?? newest, frames: agreeing.length };
}

/** How bright and how sharp a cropped face is. For the office's log, and for the hints. */
function measure(face: Raster): { luma: number; sharp: number } {
  const { data, width, height } = face;
  const grey = new Float32Array(width * height);
  let sum = 0;
  for (let i = 0; i < grey.length; i++) {
    grey[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    sum += grey[i];
  }
  let n = 0;
  let mean = 0;
  let spread = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const c = y * width + x;
      const edge = 4 * grey[c] - grey[c - 1] - grey[c + 1] - grey[c - width] - grey[c + width];
      n += 1;
      const step = edge - mean;
      mean += step / n;
      spread += step * (edge - mean);
    }
  }
  return { luma: sum / Math.max(1, grey.length), sharp: n ? spread / n : 0 };
}

/** Today's punches at this screen, kept through a reload. Nothing but what it already showed. */
function loadToday(kioskId: string): TodayPunch[] {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(`kiosk-today:${kioskId}`) ?? '[]');
    return Array.isArray(saved) ? (saved as TodayPunch[]).slice(0, MAX_TODAY) : [];
  } catch {
    return [];
  }
}

function saveToday(kioskId: string, list: TodayPunch[]): void {
  try {
    window.localStorage.setItem(`kiosk-today:${kioskId}`, JSON.stringify(list));
  } catch {
    // Private mode, or full. The list then lasts as long as the page does.
  }
}

/** Loads the page afresh — at most once in ten minutes, so it can never loop. */
function reloadOnce(): boolean {
  try {
    const last = Number(window.sessionStorage.getItem('kiosk-reloaded') ?? 0);
    if (Date.now() - last < RELOAD_AT_MOST_MS) return false;
    window.sessionStorage.setItem('kiosk-reloaded', String(Date.now()));
  } catch {
    // Without storage there is no way to know; better stale than looping.
    return false;
  }
  window.location.reload();
  return true;
}

export function KioskScreen({ token, kiosk }: { token: string; kiosk: KioskInfo }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const smallRef = useRef<HTMLCanvasElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const cardTimerRef = useRef<number | null>(null);
  const questionTimerRef = useRef<number | null>(null);
  const audioRef = useRef<AudioContext | null>(null);
  const wakeRef = useRef<{ release: () => Promise<void> } | null>(null);
  const pendingRef = useRef<PendingOut | null>(null);
  const pipelineRef = useRef<Pipeline | null>(null);
  const failuresRef = useRef(0);
  const staleRef = useRef(false);
  const loopRef = useRef({
    busy: false,
    /** A question is on the screen: nobody is scanned until it is answered or gone. */
    asking: false,
    steadySince: null as number | null,
    okSince: null as number | null,
    lockedUntil: 0,
    /** The face being followed, and the last place it was seen. */
    track: 0,
    seen: null as { x: number; y: number; height: number; at: number } | null,
    misses: 0,
    /** This person's frames so far, for `fuse`. */
    frames: [] as number[][],
    /** How often this person has been told "not recognised", and until when to leave it. */
    refusals: 0,
    waitUntil: 0,
    held: [] as HeldFace[],
    awaySince: null as number | null,
    /** That absence has been acted on; once is enough. */
    gone: false,
  });

  const [phase, setPhase] = useState<Phase>('starting');
  /** The school's face attendance is switched off: the camera waits for it. */
  const [paused, setPaused] = useState(!kiosk.enabled);
  const [problem, setProblem] = useState<string | null>(null);
  const [check, setCheck] = useState<FaceCheck>('no_face');
  const [guide, setGuide] = useState<Record<FaceCheck, string> | null>(null);
  const [checking, setChecking] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [question, setQuestion] = useState<{ answer: KioskAnswer; key: number } | null>(null);
  const [today, setToday] = useState<TodayPunch[]>([]);
  const [online, setOnline] = useState(true);
  const [now, setNow] = useState(() => new Date());
  const [attempt, setAttempt] = useState(0);

  const clock = useMemo(
    () =>
      new Intl.DateTimeFormat('en-IN', {
        timeZone: TIME_ZONE,
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      }),
    [],
  );
  const dateLine = useMemo(
    () =>
      new Intl.DateTimeFormat('en-IN', {
        timeZone: TIME_ZONE,
        weekday: 'long',
        day: 'numeric',
        month: 'long',
      }),
    [],
  );
  const hourIn = useMemo(
    () => new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, hour: 'numeric', hourCycle: 'h23' }),
    [],
  );
  // en-CA is already YYYY-MM-DD.
  const dayIn = useMemo(() => new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }), []);

  // The clock.
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Today's list, from before a reload.
  useEffect(() => {
    const id = window.setTimeout(() => setToday(loadToday(kiosk.kioskId)), 0);
    return () => window.clearTimeout(id);
  }, [kiosk.kioskId]);

  // Keep the screen on. Lost whenever the tab is hidden, so asked again on return.
  useEffect(() => {
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    const ask = async () => {
      try {
        if (nav.wakeLock && document.visibilityState === 'visible') {
          wakeRef.current = await nav.wakeLock.request('screen');
        }
      } catch {
        // Not supported, or refused. The kiosk still works; the tablet's own
        // display settings decide when it sleeps.
      }
    };
    void ask();
    const onVisible = () => void ask();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      void wakeRef.current?.release().catch(() => undefined);
    };
  }, []);

  // A browser will not play sound until somebody has touched the page once.
  useEffect(() => {
    const unlock = () => {
      try {
        audioRef.current ??= new AudioContext();
        void audioRef.current.resume();
      } catch {
        // No audio. Silent kiosk.
      }
    };
    window.addEventListener('pointerdown', unlock, { once: true });
    return () => window.removeEventListener('pointerdown', unlock);
  }, []);

  const chime = useCallback((kind: 'ok' | 'no' | 'info') => {
    try {
      const ctx = (audioRef.current ??= new AudioContext());
      if (ctx.state === 'suspended') void ctx.resume();
      // "info" is one soft note: heard, but plainly not the punch's two.
      const notes = kind === 'ok' ? [784, 1175] : kind === 'info' ? [659] : [330, 247];
      notes.forEach((frequency, i) => {
        const t = ctx.currentTime + i * 0.14;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = frequency;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.22, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.26);
      });
    } catch {
      // No audio. Silent kiosk.
    }
  }, []);

  const show = useCallback((answer: KioskAnswer, ms = CARD_MS, why: Problem = null) => {
    if (cardTimerRef.current !== null) window.clearTimeout(cardTimerRef.current);
    setShown({ answer, key: Date.now(), ms, problem: why });
    cardTimerRef.current = window.setTimeout(() => setShown(null), ms);
  }, []);

  /**
   * Wakes the scan route without asking it anything (a GET answers 204 and
   * touches no data), so the connection is open and the function warm by the
   * time the face has been read.
   */
  const warmRef = useRef(Number.NEGATIVE_INFINITY);
  const warm = useCallback(() => {
    const at = performance.now();
    if (at - warmRef.current < WARM_AGAIN_MS) return;
    warmRef.current = at;
    void fetch(`/api/kiosk/${token}`, { cache: 'no-store' }).catch(() => undefined);
  }, [token]);

  const release = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    for (const track of streamRef.current?.getTracks() ?? []) track.stop();
    streamRef.current = null;
  }, []);

  /**
   * Reports in: the office's page shows the kiosk as open from this, and the
   * answer says whether the link still works, whether the school's face
   * attendance is on, and which build is live. Only an explicit 410 switches
   * the screen off — a network or server hiccup must not close the door.
   */
  const beat = useCallback(async () => {
    const stop = new AbortController();
    const timer = window.setTimeout(() => stop.abort(), SEND_TIMEOUT_MS);
    try {
      const response = await fetch(
        `/api/kiosk/${token}?alive=1&v=${encodeURIComponent(kiosk.build)}`,
        { cache: 'no-store', signal: stop.signal },
      );
      if (response.status === 410) {
        release();
        setPhase('off');
        return;
      }
      setOnline(response.ok);
      if (!response.ok) return;
      const body = (await response.json().catch(() => null)) as {
        build?: string;
        enabled?: boolean | null;
      } | null;
      if (body?.build && body.build !== kiosk.build) staleRef.current = true;
      if (body?.enabled === false) setPaused(true);
      else if (body?.enabled === true) setPaused(false);
    } catch {
      setOnline(false);
    } finally {
      window.clearTimeout(timer);
    }
  }, [kiosk.build, release, token]);

  useEffect(() => {
    const again = () => {
      // A hidden tab has no camera to look through: it is not an open kiosk.
      if (document.visibilityState === 'visible') void beat();
    };
    const first = window.setTimeout(again, 0);
    const id = window.setInterval(again, ALIVE_EVERY_MS);
    const lost = () => setOnline(false);
    window.addEventListener('online', again);
    window.addEventListener('offline', lost);
    document.addEventListener('visibilitychange', again);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(id);
      window.removeEventListener('online', again);
      window.removeEventListener('offline', lost);
      document.removeEventListener('visibilitychange', again);
    };
  }, [beat]);

  /**
   * A screen left open for days runs the code it was opened with, so fixes
   * never reach it. When a newer build is live it reloads itself — only with
   * nobody in front, and in full screen only at night, because a reload drops
   * out of full screen and nobody is there in the day to put it back.
   */
  useEffect(() => {
    const id = window.setInterval(() => {
      const loop = loopRef.current;
      if (!staleRef.current || !navigator.onLine || loop.busy || loop.asking) return;
      const quiet = loop.awaySince !== null && performance.now() - loop.awaySince > QUIET_MS;
      if (!quiet) return;
      const hour = Number(hourIn.format(new Date()));
      if (document.fullscreenElement && hour >= 6 && hour < 22) return;
      reloadOnce();
    }, 20_000);
    return () => window.clearInterval(id);
  }, [hourIn]);

  /** A different person from here on: nothing said to the last one applies. */
  const startTrack = useCallback(() => {
    const loop = loopRef.current;
    loop.track += 1;
    loop.misses = 0;
    loop.frames = [];
    loop.refusals = 0;
    loop.waitUntil = 0;
    loop.okSince = null;
    loop.steadySince = null;
    setHint(null);
  }, []);

  /** Not asked about again until they have stepped away, and ten seconds have passed. */
  const hold = useCallback((descriptor: number[], track: number) => {
    const loop = loopRef.current;
    const p = pipelineRef.current;
    loop.held = [
      { descriptor, until: performance.now() + SKIP_AFTER_PUNCH_MS, track, away: loop.track !== track },
      ...loop.held.filter((h) => !p || p.cosine(descriptor, h.descriptor) < SAME_FACE),
    ].slice(0, MAX_HELD);
  }, []);

  /**
   * Sends one scan. A connection that hangs or drops is tried once more with
   * the same scan id, which the server answers without punching twice.
   */
  const send = useCallback(
    async (body: FormData): Promise<KioskAnswer> => {
      for (let go = 0; ; go++) {
        const stop = new AbortController();
        const timer = window.setTimeout(() => stop.abort(), SEND_TIMEOUT_MS);
        try {
          const response = await fetch(`/api/kiosk/${token}`, {
            method: 'POST',
            body,
            cache: 'no-store',
            signal: stop.signal,
          });
          const answer = (await response.json()) as KioskAnswer;
          setOnline(true);
          return answer;
        } catch {
          if (go >= 1) {
            setOnline(false);
            return { result: 'error', message: 'No connection to the server. Check the internet.' };
          }
          await new Promise((resolve) => setTimeout(resolve, 700));
        } finally {
          window.clearTimeout(timer);
        }
      }
    },
    [token],
  );

  const form = useCallback((scan: PendingOut, facesFound: number, confirmed: boolean) => {
    const body = new FormData();
    body.set('descriptor', JSON.stringify(scan.descriptor));
    body.set('model', pipelineRef.current?.model ?? '');
    body.set('facesFound', String(facesFound));
    body.set('scanId', crypto.randomUUID());
    body.set('detail', JSON.stringify(scan.detail));
    // This screen can ask "Punch OUT now?".
    body.set('asks', '1');
    if (confirmed) body.set('confirm', '1');
    if (scan.photo) body.set('photo', scan.photo, 'scan.jpg');
    return body;
  }, []);

  const closeQuestion = useCallback(() => {
    if (questionTimerRef.current !== null) window.clearTimeout(questionTimerRef.current);
    questionTimerRef.current = null;
    pendingRef.current = null;
    loopRef.current.asking = false;
    setQuestion(null);
  }, []);

  /** What an answer means for the screen and for this person's next look. */
  const settle = useCallback(
    (answer: KioskAnswer, scan: PendingOut) => {
      const loop = loopRef.current;
      const done = performance.now();
      switch (answer.result) {
        case 'punched': {
          loop.misses = 0;
          hold(scan.descriptor, scan.track);
          loop.lockedUntil = done + RESUME_AFTER_PUNCH_MS;
          setHint(null);
          show(answer);
          chime('ok');
          const at = answer.punchedAt ?? new Date().toISOString();
          const punch: TodayPunch = {
            key: `${Date.now()}`,
            who: answer.employeeNo || answer.name || '',
            name: answer.name ?? '',
            punchType: answer.punchType ?? 'in',
            at,
            day: dayIn.format(new Date(at)),
          };
          setToday((list) => {
            const next = [punch, ...list.filter((p) => p.day === punch.day)].slice(0, MAX_TODAY);
            saveToday(kiosk.kioskId, next);
            return next;
          });
          break;
        }
        case 'recent':
          // Already in, or already out: nothing was saved, and the popup says
          // so — a little longer, as it has more to say.
          loop.misses = 0;
          hold(scan.descriptor, scan.track);
          loop.lockedUntil = done + RESUME_AFTER_PUNCH_MS;
          setHint(null);
          show(answer, RECENT_CARD_MS);
          chime('info');
          break;
        case 'ask_out':
          // Nothing is saved yet. The card asks; only a press answers it.
          loop.misses = 0;
          loop.asking = true;
          pendingRef.current = scan;
          setHint(null);
          setShown(null);
          setQuestion({ answer, key: Date.now() });
          chime('info');
          if (questionTimerRef.current !== null) window.clearTimeout(questionTimerRef.current);
          questionTimerRef.current = window.setTimeout(() => {
            hold(scan.descriptor, scan.track);
            closeQuestion();
          }, QUESTION_MS);
          break;
        case 'no_match':
        case 'unsure': {
          loop.misses += 1;
          const why = pictureProblem(scan.detail);
          if (loop.misses < TRIES) {
            setHint(
              why
                ? PROBLEM_HINT[why]
                : loop.misses === 1
                  ? 'Hold still — checking again…'
                  : 'Look straight at the camera. Glasses off if you registered without them.',
            );
            loop.lockedUntil = done + (loop.misses === 1 ? RETRY_GAP_MS : LATE_RETRY_GAP_MS);
          } else {
            loop.misses = 0;
            loop.frames = [];
            loop.waitUntil =
              done + MISS_WAITS_MS[Math.min(loop.refusals, MISS_WAITS_MS.length - 1)];
            loop.refusals += 1;
            loop.lockedUntil = done + 1000;
            setHint('Step away, then look again');
            show(answer, CARD_MS, why);
            chime('no');
          }
          break;
        }
        case 'duplicate':
          // One face approved for two people. Trying again cannot change the
          // answer — the office has to choose one — so it is said at once.
          loop.misses = 0;
          loop.waitUntil = done + 15_000;
          loop.lockedUntil = done + 2000;
          setHint(null);
          show(answer, 7000);
          chime('no');
          break;
        case 'off':
          release();
          setPhase('off');
          break;
        case 'paused':
          // The school's face attendance was switched off. The camera stops;
          // the heartbeat brings it back when the office turns it on.
          setPaused(true);
          break;
        case 'busy':
          loop.lockedUntil = done + 8000;
          show(answer, 6000);
          break;
        case 'no_face':
          loop.lockedUntil = done + 300;
          break;
        default:
          loop.lockedUntil = done + 3000;
          show(answer, 3500);
      }
    },
    [chime, closeQuestion, dayIn, hold, kiosk.kioskId, release, show],
  );

  /** "Yes, punch OUT" or "No, stay in" — or nobody answering. */
  const answerQuestion = useCallback(
    async (yes: boolean) => {
      const scan = pendingRef.current;
      closeQuestion();
      if (!scan) return;
      const loop = loopRef.current;
      if (!yes) {
        hold(scan.descriptor, scan.track);
        loop.lockedUntil = performance.now() + RESUME_AFTER_PUNCH_MS;
        setHint('You are still in — you can step away');
        return;
      }
      loop.busy = true;
      setChecking(true);
      try {
        settle(await send(form(scan, 1, true)), scan);
      } finally {
        loop.busy = false;
        setChecking(false);
      }
    },
    [closeQuestion, form, hold, send, settle],
  );

  /** One scan of the face in front of the camera, start to answer. */
  const scan = useCallback(
    async (p: Pipeline) => {
      const loop = loopRef.current;
      const video = videoRef.current;
      if (!video || loop.busy || loop.asking) return;
      loop.busy = true;

      try {
        const raster = grab(video);
        if (!raster) return;
        // The same frame's photo, started now so it is encoded while the face
        // is read rather than after.
        const photoReady = photograph(video);
        // Detected again on the full frame: the preview box was found on a
        // smaller copy, and a crop must come from the picture it was found on.
        const faces = inFront(
          p.detector.detect(
            new ImageData(raster.data, raster.width, raster.height),
            raster.width,
            raster.height,
          ),
        );
        const verdict = p.judge(faces, raster.width, raster.height);
        if (verdict !== 'ok') {
          // The full picture disagreed with the preview: say what is wrong and
          // look again, rather than "hold still" while nothing is checked.
          setHint(p.guidance[verdict]);
          loop.lockedUntil = performance.now() + 250;
          return;
        }
        const face = faces[0];
        const crop = p.crop(raster, face.box, { rollDegrees: face.roll });
        const descriptor = p.embedder.embed(crop);
        if (!descriptor) {
          loop.lockedUntil = performance.now() + 500;
          return;
        }

        // Still a face we just answered: ask nothing. One that has not stepped
        // away is told it may go; one that came straight back waits out the
        // ten seconds and is then asked about.
        const at = performance.now();
        loop.held = loop.held.filter((h) => at < h.until || !h.away);
        const held = loop.held.find((h) => {
          const alike = p.cosine(descriptor, h.descriptor);
          return alike >= SAME_FACE || (h.track === loop.track && alike >= SAME_FOLLOWED);
        });
        if (held) {
          loop.lockedUntil = at + 1200;
          setHint(held.away ? 'Just marked — one moment…' : 'Done — you can step away');
          return;
        }

        setChecking(true);
        loop.frames = [...loop.frames, descriptor].slice(-TRIES);
        const joined = fuse(p, loop.frames, descriptor);
        const shorter = Math.min(raster.width, raster.height);
        const sent: PendingOut = {
          descriptor: joined.descriptor,
          photo: await photoReady,
          detail: {
            face: Math.max(face.box.width, face.box.height) / shorter,
            yaw: face.yaw,
            pitch: face.pitch,
            ...measure(crop),
            try: loop.misses + 1,
            frames: joined.frames,
          },
          track: loop.track,
        };
        // The faces in front, which is one by now: people queuing behind are
        // in the photo but were not read.
        settle(await send(form(sent, faces.length, false)), sent);
      } catch (cause) {
        console.error('Kiosk scan failed', cause);
        loop.lockedUntil = performance.now() + 2000;
      } finally {
        loop.busy = false;
        setChecking(false);
      }
    },
    [form, send, settle],
  );

  // Camera, models, and the loop. Runs again on every Retry, and stays off
  // while the school's face attendance is switched off.
  useEffect(() => {
    if (paused) return;
    let cancelled = false;

    (async () => {
      try {
        setProblem(null);
        setPhase('starting');
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (cancelled) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }
        streamRef.current = stream;
        const cameraStopped = () => {
          if (cancelled) return;
          release();
          setProblem('The camera stopped. Trying again…');
          setPhase('failed');
        };
        // A camera unplugged or taken by another app ends its track; the kiosk
        // notices and tries again rather than showing a frozen picture all day.
        for (const t of stream.getVideoTracks()) t.addEventListener('ended', cameraStopped);
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        setPhase('models');
        let loaded: Pipeline | null = null;
        try {
          loaded = await withTimeout(loadPipeline(), MODEL_TIMEOUT_MS);
        } catch (cause) {
          console.error('Face models did not load', cause);
        }
        if (cancelled) return;
        if (!loaded) {
          release();
          setProblem('The face models could not be downloaded. Check the internet — retrying by itself.');
          setPhase('failed');
          return;
        }

        // Narrowed once, for the interval below: a closure does not keep the
        // null check above.
        const p: Pipeline = loaded;
        pipelineRef.current = p;
        setGuide(p.guidance);
        failuresRef.current = 0;
        setPhase('ready');
        warm();
        const loop = loopRef.current;
        loop.seen = null;
        loop.awaySince = null;
        loop.gone = false;
        let last: FaceCheck | null = null;
        // A camera can also freeze without ending its track: the same picture,
        // over and over, looks like somebody standing very still.
        let moment = -1;
        let movedOn = performance.now();

        timerRef.current = window.setInterval(() => {
          const video = videoRef.current;
          if (!video || cancelled) return;
          const tick = performance.now();
          if (document.visibilityState !== 'visible' || video.currentTime !== moment) {
            moment = video.currentTime;
            movedOn = tick;
          } else if (tick - movedOn > FROZEN_MS) {
            cameraStopped();
            return;
          }
          if (video.readyState < 2) return;
          // A scan is in flight: the screen already says "Checking", and the
          // processor is better left to it than to another preview frame.
          if (loop.busy) return;
          const small = grabSmall(video, (smallRef.current ??= document.createElement('canvas')));
          if (!small) return;

          let verdict: FaceCheck;
          let face: DetectedFace | undefined;
          try {
            const faces = inFront(p.detector.detect(small, small.width, small.height));
            verdict = p.judge(faces, small.width, small.height);
            face = faces[0];
          } catch (cause) {
            console.error('Face detection stopped', cause);
            release();
            setProblem('The face check stopped working. Restarting…');
            setPhase('failed');
            return;
          }
          if (verdict !== last) {
            // Somebody stepped up: wake the server while they line up.
            if (last === 'no_face' && verdict !== 'no_face') warm();
            last = verdict;
            setCheck(verdict);
          }

          const at = performance.now();
          let moved = Number.POSITIVE_INFINITY;
          if (verdict === 'no_face' || verdict === 'too_small' || !face) {
            // Stepped away: nobody close to the screen for a moment — no face,
            // or only a far one. Until then a face just answered is not asked
            // about again, so lingering cannot punch somebody out.
            loop.awaySince ??= at;
            loop.seen = null;
            const absent = at - loop.awaySince;
            // Reaching for the question's buttons takes a face out of the
            // picture too, so a question is given longer.
            if (!loop.gone && absent >= (loop.asking ? LEFT_QUESTION_MS : AWAY_MS)) {
              loop.gone = true;
              loop.held = loop.held.map((h) => (h.away ? h : { ...h, away: true }));
              if (loop.asking) closeQuestion();
              startTrack();
            }
          } else {
            loop.awaySince = null;
            loop.gone = false;
            const x = face.box.left + face.box.width / 2;
            const y = face.box.top + face.box.height / 2;
            const height = Math.max(1, face.box.height);
            if (loop.seen && at - loop.seen.at < 600) {
              moved = Math.max(
                Math.hypot(x - loop.seen.x, y - loop.seen.y) / loop.seen.height,
                Math.abs(height - loop.seen.height) / loop.seen.height,
              );
              if (moved > JUMP && !loop.asking) startTrack();
            }
            loop.seen = { x, y, height, at };
          }

          if (verdict !== 'ok' || !face) {
            loop.okSince = null;
            loop.steadySince = null;
            return;
          }
          loop.okSince ??= at;
          // Still, and looking ahead — or simply here long enough (a camera
          // mounted low or high never sees anybody quite straight).
          const still = moved <= STILL;
          const ahead = Math.abs(face.yaw) <= STRAIGHT && Math.abs(face.pitch) <= STRAIGHT;
          const settled = (still && ahead) || at - loop.okSince >= SETTLE_MS;
          if (!settled || loop.asking || at < loop.lockedUntil || at < loop.waitUntil) {
            loop.steadySince = null;
            return;
          }
          loop.steadySince ??= at;
          if (at - loop.steadySince >= STEADY_MS) {
            loop.steadySince = null;
            void scan(p);
          }
        }, TICK_MS);
      } catch (cause) {
        if (cancelled) return;
        release();
        const name = cause instanceof DOMException || cause instanceof Error ? cause.name : '';
        const denied = name === 'NotAllowedError' || name === 'SecurityError';
        setProblem(
          denied
            ? `The camera is blocked. ${cameraBlockedHelp()}`
            : 'No camera could be opened. Check that one is connected and not used by another app.',
        );
        setPhase(denied ? 'denied' : 'failed');
      }
    })();

    return () => {
      cancelled = true;
      release();
    };
  }, [attempt, closeQuestion, paused, release, scan, startTrack, warm]);

  // An unattended kiosk recovers by itself: a failure retries every half
  // minute (a blocked camera too — somebody may have allowed it since). When
  // that keeps failing the page is loaded afresh, but only once the server has
  // answered: a reload with no internet leaves a browser error page at the
  // door, and that one nothing recovers from.
  useEffect(() => {
    if (paused || (phase !== 'failed' && phase !== 'denied')) return;
    failuresRef.current += 1;
    const id = window.setTimeout(async () => {
      if (phase === 'failed' && failuresRef.current >= RELOAD_AFTER_FAILURES) {
        try {
          const answer = await fetch(`/api/kiosk/${token}`, { cache: 'no-store' });
          if (answer.ok && reloadOnce()) return;
        } catch {
          // No internet: keep trying here.
        }
      }
      setAttempt((n) => n + 1);
    }, RECOVER_MS);
    return () => window.clearTimeout(id);
  }, [paused, phase, token]);

  // Development only: lets the popups be looked at without a face in front of
  // the camera — `__kioskPreview({ result: "punched", … })` in the console.
  useEffect(() => {
    if (process.env.NODE_ENV === 'production') return;
    const w = window as Window & { __kioskPreview?: (answer: KioskAnswer, why?: Problem) => void };
    w.__kioskPreview = (answer, why = null) => {
      if (answer.result === 'ask_out') setQuestion({ answer, key: Date.now() });
      else show(answer, 60_000, why);
    };
    return () => {
      delete w.__kioskPreview;
    };
  }, [show]);

  const hour = Number(hourIn.format(now));
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const time = (iso: string | null | undefined) => (iso ? clock.format(new Date(iso)) : '');
  const day = dayIn.format(now);
  const todays = today.filter((p) => p.day === day);
  const peopleIn = new Set(todays.filter((p) => p.punchType === 'in').map((p) => p.who)).size;

  if (phase === 'off') {
    return (
      <main className="grid min-h-dvh place-items-center bg-[#03110d] p-6 text-center text-white">
        <div className="max-w-md space-y-4">
          <span className="mx-auto grid size-16 place-items-center rounded-2xl bg-white/10">
            <ShieldCheck className="size-8 text-white/80" aria-hidden />
          </span>
          <h1 className="text-2xl font-semibold">This kiosk has been switched off</h1>
          <p className="text-white/70">
            Ask the office for a new kiosk link, then open it on this screen.
          </p>
        </div>
      </main>
    );
  }

  if (paused) {
    return (
      <main className="grid min-h-dvh place-items-center bg-[#03110d] p-6 text-center text-white">
        <div className="max-w-md space-y-4">
          <p className="text-5xl font-bold tabular-nums" suppressHydrationWarning>
            {clock.format(now)}
          </p>
          <span className="mx-auto grid size-16 place-items-center rounded-2xl bg-white/10">
            <PauseCircle className="size-8 text-white/80" aria-hidden />
          </span>
          <h1 className="text-2xl font-semibold">Face attendance is switched off</h1>
          <p className="text-white/70">
            {kiosk.schoolName} has switched face attendance off for now. Leave this screen open — it
            starts by itself when the office switches it back on.
          </p>
        </div>
      </main>
    );
  }

  const ready = phase === 'ready';
  const faceOk = ready && check === 'ok';
  const ring = checking
    ? 'border-sky-300 shadow-[0_0_48px_rgba(56,189,248,0.6)]'
    : faceOk
      ? 'border-emerald-300 shadow-[0_0_48px_rgba(52,211,153,0.6)]'
      : 'border-white/45';

  const guidance = !ready
    ? phase === 'models'
      ? 'Getting the face check ready — the first time takes a moment'
      : phase === 'starting'
        ? 'Starting the camera'
        : (problem ?? '')
    : checking
      ? 'Checking…'
      : (hint ??
        (check === 'no_face' ? 'Look at the camera to punch in or out' : (guide?.[check] ?? '')));

  return (
    <main className="relative flex min-h-dvh flex-col overflow-hidden bg-[#03110d] text-white select-none">
      <style>{`
        @keyframes kiosk-sweep { 0% { transform: translateY(-100%); } 100% { transform: translateY(100%); } }
        @keyframes kiosk-pop { 0% { opacity: 0; transform: translateY(12px) scale(.96); } 100% { opacity: 1; transform: none; } }
        @keyframes kiosk-fade { 0% { opacity: 0; } 100% { opacity: 1; } }
        @keyframes kiosk-drain { 0% { transform: scaleX(1); } 100% { transform: scaleX(0); } }
        @keyframes kiosk-float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-14px); } }
      `}</style>

      {/* Colour behind everything, so the dark screen reads as designed rather than off. */}
      <div
        aria-hidden
        className="pointer-events-none absolute -top-48 -left-40 size-[38rem] animate-[kiosk-float_14s_ease-in-out_infinite] rounded-full bg-emerald-600/30 blur-3xl"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute top-1/4 -right-48 size-[34rem] animate-[kiosk-float_18s_ease-in-out_infinite] rounded-full bg-teal-400/20 blur-3xl"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-56 left-1/4 size-[36rem] animate-[kiosk-float_16s_ease-in-out_infinite] rounded-full bg-sky-500/20 blur-3xl"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.07] [background-image:radial-gradient(white_1px,transparent_1px)] [background-size:22px_22px]"
      />

      {/* The school, big: this screen stands at its gate. */}
      <header className="relative z-10 flex flex-wrap items-center justify-between gap-4 px-5 pt-5 sm:px-8 sm:pt-7">
        <div className="flex min-w-0 items-center gap-4">
          <SchoolMark name={kiosk.schoolName} logoUrl={kiosk.logoUrl} />
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-extrabold tracking-tight sm:text-4xl">
              {kiosk.schoolName}
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-white/70">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-0.5 ring-1 ring-white/15">
                <ScanFace className="size-3.5 text-emerald-300" aria-hidden />
                Face attendance
              </span>
              <span className="truncate">{kiosk.name}</span>
            </p>
          </div>
        </div>
        <div className="text-right">
          <p className="text-4xl font-bold tabular-nums sm:text-6xl" suppressHydrationWarning>
            {clock.format(now)}
          </p>
          <p className="text-sm text-white/65 sm:text-base" suppressHydrationWarning>
            {dateLine.format(now)}
          </p>
        </div>
      </header>

      <section className="relative z-10 mx-auto grid w-full max-w-7xl flex-1 items-center gap-6 px-4 py-6 sm:px-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex flex-col items-center gap-4">
          {/* A gradient frame round the camera. */}
          <div className="w-full max-w-[min(820px,calc((100dvh-16rem)*4/3))] rounded-[2.2rem] bg-gradient-to-br from-emerald-400/80 via-teal-500/60 to-sky-400/70 p-[3px] shadow-[0_30px_80px_-20px_rgba(16,185,129,0.45)]">
            <div className="relative aspect-[4/3] w-full overflow-hidden rounded-[2.05rem] bg-black/70">
              <video
                ref={videoRef}
                playsInline
                muted
                // Mirrored for the person; the capture reads the real frame.
                className="size-full scale-x-[-1] object-cover"
              />

              {!ready && (
                <div className="absolute inset-0 grid place-items-center bg-slate-950/75 p-6 text-center">
                  <div className="max-w-sm space-y-3">
                    {phase === 'denied' || phase === 'failed' ? (
                      <>
                        <AlertTriangle className="mx-auto size-10 text-amber-300" aria-hidden />
                        <p className="text-white/85">{problem}</p>
                        <button
                          type="button"
                          onClick={() => setAttempt((n) => n + 1)}
                          className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-2 text-sm font-semibold text-slate-900"
                        >
                          <RotateCw className="size-4" aria-hidden />
                          Try again
                        </button>
                      </>
                    ) : (
                      <>
                        <Loader2 className="mx-auto size-10 animate-spin text-white/80" aria-hidden />
                        <p className="text-white/80">{guidance}</p>
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* Corner brackets: the "scan here" frame. */}
              {ready && (
                <div aria-hidden className="pointer-events-none absolute inset-[7%]">
                  {[
                    'top-0 left-0 border-t-4 border-l-4 rounded-tl-3xl',
                    'top-0 right-0 border-t-4 border-r-4 rounded-tr-3xl',
                    'bottom-0 left-0 border-b-4 border-l-4 rounded-bl-3xl',
                    'bottom-0 right-0 border-b-4 border-r-4 rounded-br-3xl',
                  ].map((corner) => (
                    <span
                      key={corner}
                      className={`absolute size-12 transition-colors duration-300 ${corner} ${
                        checking ? 'border-sky-300' : faceOk ? 'border-emerald-300' : 'border-white/60'
                      }`}
                    />
                  ))}
                </div>
              )}

              {/* The oval: where to put your face. */}
              {ready && (
                <div
                  aria-hidden
                  className={`pointer-events-none absolute inset-0 m-auto h-[70%] w-[46%] rounded-[50%] border-4 transition-all duration-300 ${ring}`}
                />
              )}

              {/* A sweep while the server is deciding. */}
              {checking && (
                <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
                  <div className="h-full w-full animate-[kiosk-sweep_1.2s_ease-in-out_infinite] bg-gradient-to-b from-transparent via-sky-300/25 to-transparent" />
                </div>
              )}

              {ready && !online && (
                <div className="absolute bottom-4 left-1/2 flex w-max max-w-[92%] -translate-x-1/2 items-center gap-2 rounded-full bg-rose-600/95 px-4 py-1.5 text-sm font-semibold shadow-lg">
                  <WifiOff className="size-4 shrink-0" aria-hidden />
                  No internet — punches cannot be saved
                </div>
              )}

              {ready && (
                <div
                  className={`absolute top-4 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full px-4 py-1.5 text-sm font-semibold shadow-lg backdrop-blur ${
                    checking ? 'bg-sky-600/90' : faceOk ? 'bg-emerald-600/90' : 'bg-black/55'
                  }`}
                >
                  <span className="relative flex size-2.5">
                    <span className="absolute inline-flex size-full animate-ping rounded-full bg-white/70" />
                    <span className="relative inline-flex size-2.5 rounded-full bg-white" />
                  </span>
                  {checking ? 'Checking your face' : faceOk ? 'Face found — hold still' : 'Looking for a face'}
                </div>
              )}
            </div>
          </div>

          <p aria-live="polite" className="min-h-8 text-center text-lg font-semibold text-white/90 sm:text-2xl">
            {guidance}
          </p>
        </div>

        {/* Beside the camera on a wide screen, under it on a narrow one. */}
        <aside className="space-y-4">
          <div className="rounded-3xl bg-white/[0.06] p-5 ring-1 ring-white/10 backdrop-blur">
            <p className="text-xs font-semibold tracking-wider text-white/50 uppercase">How to punch</p>
            <ol className="mt-3 space-y-3">
              {[
                { icon: ScanFace, text: 'Stand in front and look at the camera' },
                { icon: Clock, text: 'Hold still for a second' },
                { icon: CheckCircle2, text: 'Your name appears — IN when you arrive, OUT when you leave' },
              ].map(({ icon: Icon, text }, i) => (
                <li key={text} className="flex items-center gap-3 text-sm text-white/85">
                  <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-emerald-400 to-teal-600 text-xs font-bold shadow-md shadow-teal-600/30">
                    {i + 1}
                  </span>
                  <span className="flex-1">{text}</span>
                  <Icon className="size-4 text-white/40" aria-hidden />
                </li>
              ))}
            </ol>
          </div>

          <div className="rounded-3xl bg-white/[0.06] p-5 ring-1 ring-white/10 backdrop-blur">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold tracking-wider text-white/50 uppercase">
                Today at this screen
              </p>
              {peopleIn > 0 && (
                <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 text-xs font-semibold text-emerald-300">
                  {peopleIn} came in
                </span>
              )}
            </div>
            {todays.length === 0 ? (
              <p className="mt-3 text-sm text-white/50">Nobody yet. The first scan shows here.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {todays.slice(0, 8).map((r) => {
                  const isIn = r.punchType === 'in';
                  return (
                    <li key={r.key} className="flex animate-[kiosk-fade_.4s_ease-out] items-center gap-3">
                      <span
                        className={`grid size-9 shrink-0 place-items-center rounded-full text-xs font-bold ${
                          isIn ? 'bg-emerald-400/90 text-emerald-950' : 'bg-indigo-300/90 text-indigo-950'
                        }`}
                      >
                        {initials(r.name)}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">{r.name}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                          isIn ? 'bg-emerald-400/15 text-emerald-300' : 'bg-indigo-300/15 text-indigo-200'
                        }`}
                      >
                        {isIn ? 'IN' : 'OUT'} {time(r.at)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>
      </section>

      <footer className="relative z-10 flex flex-wrap items-center justify-between gap-2 px-5 pb-5 text-xs text-white/50 sm:px-8 sm:pb-6">
        <p className="flex items-center gap-1.5">
          <ShieldCheck className="size-3.5" aria-hidden />
          Your photo is saved with your attendance.
        </p>
        <button
          type="button"
          onClick={() => void document.documentElement.requestFullscreen?.().catch(() => undefined)}
          className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 ring-1 ring-white/15 hover:bg-white/10"
        >
          <Maximize className="size-3.5" aria-hidden />
          Full screen
        </button>
      </footer>

      {shown && (
        <ResultPopup
          key={shown.key}
          answer={shown.answer}
          ms={shown.ms}
          greeting={greeting}
          time={time}
          schoolName={kiosk.schoolName}
          kioskName={kiosk.name}
          problem={shown.problem}
          onClose={() => setShown(null)}
        />
      )}

      {question && (
        <OutQuestion
          key={question.key}
          answer={question.answer}
          time={time}
          onAnswer={(yes) => void answerQuestion(yes)}
        />
      )}
    </main>
  );
}

/** The school's logo, or its initials on a gradient when it has none. */
function SchoolMark({ name, logoUrl }: { name: string; logoUrl: string | null }) {
  const [broken, setBroken] = useState(false);
  if (logoUrl && !broken) {
    return (
      <span className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-2xl bg-white p-1.5 shadow-lg shadow-black/30 sm:size-16">
        {/* The school's own logo address, as its sign-in page shows it; a
            plain img so an address the optimiser does not know still draws. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logoUrl} alt="" className="size-full object-contain" onError={() => setBroken(true)} />
      </span>
    );
  }
  return (
    <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-emerald-400 to-teal-600 text-xl font-extrabold shadow-lg shadow-teal-600/30 sm:size-16">
      {initials(name)}
    </span>
  );
}

/**
 * Who it decided you are, big enough to read from a step away: name, staff
 * number, and today's in and out times. Closes by itself; tapping closes it
 * sooner.
 */
function ResultPopup({
  answer,
  ms,
  greeting,
  time,
  schoolName,
  kioskName,
  problem,
  onClose,
}: {
  answer: KioskAnswer;
  ms: number;
  greeting: string;
  time: (iso: string | null | undefined) => string;
  schoolName: string;
  kioskName: string;
  problem: Problem;
  onClose: () => void;
}) {
  const isIn = answer.punchType === 'in';
  const person = answer.result === 'punched' || answer.result === 'recent';

  if (person) {
    const done = answer.result === 'recent';
    const band = done
      ? 'from-sky-500 to-blue-700'
      : isIn
        ? 'from-emerald-500 to-teal-700'
        : 'from-indigo-500 to-violet-700';
    const status = done
      ? isIn
        ? 'Already punched in'
        : 'Already punched out'
      : isIn
        ? 'Punched IN'
        : 'Punched OUT';
    // A clock time is worth showing only when the next punch opens minutes
    // away; with ten seconds, "after 9:02" would read as a minute's wait.
    const opensLater =
      !!answer.nextFrom &&
      !!answer.punchedAt &&
      new Date(answer.nextFrom).getTime() - new Date(answer.punchedAt).getTime() > 60_000;
    const nextStep = isIn
      ? opensLater
        ? `To punch out, look at the screen again after ${time(answer.nextFrom)}.`
        : 'To punch out, step away and look at the screen again when you leave.'
      : answer.nextFrom
        ? opensLater
          ? `To punch in again, look at the screen again after ${time(answer.nextFrom)}.`
          : 'Back to work? Step away, then look at the screen again to punch in.'
        : 'Came back to work? Punch in on the app, or ask the office.';
    const inAt = answer.firstInAt ?? (isIn ? answer.punchedAt : null);
    const outAt = isIn ? null : (answer.punchedAt ?? answer.lastOutAt);

    return (
      <div
        role="status"
        onClick={onClose}
        className="fixed inset-0 z-50 grid animate-[kiosk-fade_.2s_ease-out] place-items-center bg-slate-950/70 p-4 backdrop-blur-md"
      >
        <div className="w-full max-w-lg animate-[kiosk-pop_.3s_ease-out] overflow-hidden rounded-[2rem] bg-white text-slate-900 shadow-[0_40px_120px_-20px_rgba(0,0,0,0.7)]">
          <div className={`relative bg-gradient-to-br ${band} px-6 pt-6 pb-14 text-white`}>
            <div className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-2 rounded-full bg-white/20 px-3 py-1 text-sm font-bold tracking-wide ring-1 ring-white/30">
                {done ? (
                  <Clock className="size-4" aria-hidden />
                ) : isIn ? (
                  <LogIn className="size-4" aria-hidden />
                ) : (
                  <LogOut className="size-4" aria-hidden />
                )}
                {status}
              </span>
              <span className="text-sm font-semibold text-white/85">{time(answer.punchedAt)}</span>
            </div>
            <p className="mt-4 text-2xl font-bold sm:text-3xl">
              {done
                ? isIn
                  ? `${firstName(answer.name)}, you're already in`
                  : `${firstName(answer.name)}, you've already punched out`
                : isIn
                  ? `${greeting}, ${firstName(answer.name)}!`
                  : `Goodbye, ${firstName(answer.name)}!`}
            </p>
          </div>

          <div className="relative -mt-10 px-6 pb-6">
            <div className="flex items-end gap-4">
              <span className="grid size-20 shrink-0 place-items-center rounded-full bg-gradient-to-br from-emerald-500 to-teal-600 text-3xl font-extrabold text-white shadow-xl ring-4 ring-white">
                {initials(answer.name)}
              </span>
              {done ? (
                <span className="mb-1 grid size-9 place-items-center rounded-full bg-sky-500 text-white shadow-md">
                  <Clock className="size-5" aria-hidden />
                </span>
              ) : (
                <span className="mb-1 grid size-9 place-items-center rounded-full bg-emerald-500 text-white shadow-md">
                  <CheckCircle2 className="size-5" aria-hidden />
                </span>
              )}
            </div>

            <p className="mt-3 text-2xl font-extrabold tracking-tight">{answer.name}</p>
            {answer.employeeNo && (
              <p className="mt-2 flex items-center gap-2 text-sm">
                <IdCard className="size-4 text-emerald-600" aria-hidden />
                <span className="text-slate-500">Staff no.</span>
                <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-mono font-semibold text-emerald-700">
                  {answer.employeeNo}
                </span>
              </p>
            )}

            {done && (
              // Said in words, because the card otherwise looks like a punch:
              // nothing was saved this time, and what to do next.
              <div className="mt-4 rounded-2xl bg-sky-50 p-3 text-sm ring-1 ring-sky-200">
                <p className="font-bold text-sky-900">
                  Nothing new saved — you {isIn ? 'punched in' : 'punched out'} at {time(answer.punchedAt)}.
                </p>
                <p className="mt-0.5 text-sky-800">{nextStep}</p>
              </div>
            )}

            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="rounded-2xl bg-emerald-50 p-3 ring-1 ring-emerald-100">
                <p className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-emerald-700 uppercase">
                  <LogIn className="size-3.5" aria-hidden />
                  In
                </p>
                <p className="mt-1 text-2xl font-extrabold text-emerald-900 tabular-nums">
                  {inAt ? time(inAt) : '—'}
                </p>
              </div>
              <div className="rounded-2xl bg-indigo-50 p-3 ring-1 ring-indigo-100">
                <p className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-indigo-700 uppercase">
                  <LogOut className="size-3.5" aria-hidden />
                  Out
                </p>
                <p className="mt-1 text-2xl font-extrabold text-indigo-900 tabular-nums">
                  {outAt ? time(outAt) : '—'}
                </p>
              </div>
            </div>

            {!isIn && !done && (
              <p className="mt-3 rounded-2xl bg-amber-50 p-3 text-center text-sm font-medium text-amber-900 ring-1 ring-amber-200">
                Not leaving? Step away, then look again to punch back in.
              </p>
            )}

            <p className="mt-3 text-center text-sm text-slate-500">
              {isIn ? 'Have a great day.' : 'See you tomorrow.'}
            </p>
            <p className="mt-3 border-t border-slate-100 pt-3 text-center text-xs text-slate-400">
              {schoolName} · {kioskName}
            </p>
          </div>
          <div className="h-1.5 bg-slate-100">
            <div
              className={`h-full origin-left bg-gradient-to-r ${band}`}
              style={{ animation: `kiosk-drain ${ms}ms linear forwards` }}
            />
          </div>
        </div>
      </div>
    );
  }

  // Nobody, or not yet: a smaller card with what to do.
  let tone = 'from-slate-600 to-slate-800';
  let icon: ReactNode = <WifiOff className="size-8" aria-hidden />;
  let title = 'Not saved';
  let line = answer.message ?? 'Something went wrong. Please try again.';
  let note: string | null = null;

  switch (answer.result) {
    case 'no_match':
    case 'unsure':
      tone = 'from-rose-500 to-red-700';
      icon = <UserX className="size-8" aria-hidden />;
      title = 'Face not recognised';
      line = problem
        ? `${PROBLEM_HINT[problem]}, then try again.`
        : answer.result === 'unsure'
          ? "Couldn't tell for sure. Step a little closer and look straight at the camera."
          : 'Look straight at the camera in good light.';
      note =
        'New here, or face not approved yet? Register your face in the app or on the website, then ask the office to approve it.';
      break;
    case 'duplicate':
      tone = 'from-amber-500 to-orange-700';
      icon = <Users className="size-8" aria-hidden />;
      title = 'Your face is approved for two people';
      line = "The kiosk can't tell which one to mark.";
      note = 'Ask the office to choose who the kiosk should mark (Attendance → Face kiosks).';
      break;
    case 'busy':
      tone = 'from-amber-500 to-orange-700';
      icon = <Clock className="size-8" aria-hidden />;
      title = 'One moment';
      line = answer.message ?? 'Too many scans just now. Wait a few seconds.';
      break;
  }

  return (
    <div
      role="status"
      onClick={onClose}
      className="fixed inset-0 z-50 grid animate-[kiosk-fade_.2s_ease-out] place-items-center bg-slate-950/70 p-4 backdrop-blur-md"
    >
      <div className="w-full max-w-md animate-[kiosk-pop_.3s_ease-out] overflow-hidden rounded-[2rem] bg-white text-center text-slate-900 shadow-[0_40px_120px_-20px_rgba(0,0,0,0.7)]">
        <div className={`bg-gradient-to-br ${tone} px-6 py-7 text-white`}>
          <span className="mx-auto grid size-16 place-items-center rounded-full bg-white/20 ring-4 ring-white/30">
            {icon}
          </span>
          <p className="mt-3 text-2xl font-bold">{title}</p>
        </div>
        <div className="space-y-2 px-6 py-5">
          <p className="text-base font-medium">{line}</p>
          {note && <p className="text-sm text-slate-500">{note}</p>}
        </div>
        <div className="h-1.5 bg-slate-100">
          <div
            className={`h-full origin-left bg-gradient-to-r ${tone}`}
            style={{ animation: `kiosk-drain ${ms}ms linear forwards` }}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * "Punch OUT now?". An OUT well before the shift ends is nearly always somebody
 * who only looked at the screen, so nothing is saved until Yes is pressed;
 * walking away, or twelve seconds, is No. The buttons are big enough for a
 * thumb, and Enter / Esc answer on a computer with a keyboard.
 */
function OutQuestion({
  answer,
  time,
  onAnswer,
}: {
  answer: KioskAnswer;
  time: (iso: string | null | undefined) => string;
  onAnswer: (yes: boolean) => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat) return;
      if (event.key === 'Enter') onAnswer(true);
      else if (event.key === 'Escape') onAnswer(false);
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onAnswer]);

  return (
    <div
      role="alertdialog"
      aria-labelledby="kiosk-out-title"
      aria-describedby="kiosk-out-text"
      className="fixed inset-0 z-50 grid animate-[kiosk-fade_.2s_ease-out] place-items-center bg-slate-950/70 p-4 backdrop-blur-md"
    >
      <div className="w-full max-w-lg animate-[kiosk-pop_.3s_ease-out] overflow-hidden rounded-[2rem] bg-white text-slate-900 shadow-[0_40px_120px_-20px_rgba(0,0,0,0.7)]">
        <div className="bg-gradient-to-br from-amber-500 to-orange-600 px-6 py-6 text-white">
          <span className="inline-flex items-center gap-2 rounded-full bg-white/20 px-3 py-1 text-sm font-bold tracking-wide ring-1 ring-white/30">
            <LogOut className="size-4" aria-hidden />
            Nothing saved yet
          </span>
          <p id="kiosk-out-title" className="mt-3 text-3xl font-bold">
            {firstName(answer.name)}, punch OUT now?
          </p>
        </div>
        <div className="space-y-4 px-6 py-6">
          <p id="kiosk-out-text" className="text-lg text-slate-700">
            You are in since <strong className="tabular-nums">{time(answer.punchedAt)}</strong>
            {answer.endsAt ? (
              <>
                {' '}
                and your day ends at <strong className="tabular-nums">{time(answer.endsAt)}</strong>.
              </>
            ) : (
              '.'
            )}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => onAnswer(false)}
              className="rounded-2xl bg-emerald-600 px-5 py-5 text-xl font-bold text-white shadow-lg shadow-emerald-600/30 active:scale-[0.98]"
            >
              No, stay in
            </button>
            <button
              type="button"
              onClick={() => onAnswer(true)}
              className="rounded-2xl border-2 border-slate-300 px-5 py-5 text-xl font-bold text-slate-800 active:scale-[0.98]"
            >
              Yes, punch OUT
            </button>
          </div>
        </div>
        <div className="h-1.5 bg-slate-100">
          <div
            className="h-full origin-left bg-gradient-to-r from-amber-500 to-orange-600"
            style={{ animation: `kiosk-drain ${QUESTION_MS}ms linear forwards` }}
          />
        </div>
      </div>
    </div>
  );
}

/** The current frame, full size, as the model and the crop expect it. Not mirrored. */
function grab(video: HTMLVideoElement): Raster | null {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0);
  const data = ctx.getImageData(0, 0, width, height);
  return { data: data.data, width, height };
}

/**
 * A smaller copy for the preview loop. Framing guidance needs proportions, not
 * pixels, and detecting on 640 px several times a second all day is the
 * difference between a tablet that stays cool and one that stutters.
 */
function grabSmall(video: HTMLVideoElement, canvas: HTMLCanvasElement): ImageData | null {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) return null;
  const scale = Math.min(1, DETECT_WIDTH / width);
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

/** The photo kept with a punch: the whole frame, 480 px on its long side. */
function photograph(video: HTMLVideoElement): Promise<Blob | null> {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) return Promise.resolve(null);
  const scale = Math.min(1, PHOTO_SIDE / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.resolve(null);
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.85));
}
