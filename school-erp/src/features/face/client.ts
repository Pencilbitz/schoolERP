'use client';

import { createClient } from '@/lib/supabase/client';
import { parseFaceStatus, type FaceStatus, type PunchType } from '@/features/face/status';

/**
 * The calls a browser makes for face attendance, exactly as the phone makes
 * them (0646).
 *
 * ── Why these are not Server Actions ───────────────────────────────────────
 * Every function here is security-definer and granted to `authenticated`, so
 * the browser calls it under the reader's own session — which is what the
 * phone does, through the same functions with the same arguments. Routing them
 * through a Server Action would add a hop and spend part of a budget that is
 * already tight: a face check expires **120 seconds** after it is made, and
 * the descriptor it carries was derived from a camera frame in this tab.
 *
 * The one thing that must never reach a browser is the threshold, and it does
 * not: `verify_face` answers `{verification_id, matched, result}` and refuses
 * to say either the score or the bar it was measured against.
 *
 * ── `surface` is not a security claim ──────────────────────────────────────
 * Every call says `p_surface: 'web'`, honestly, and a modified client could
 * say `'handset'` instead. 0646's `face_punch` is explicit that the desk gate
 * is a configuration control, not a boundary: it decides whether the
 * dashboard offers a punch and refuses one that arrives when it should not
 * have. Said here too, because this file is where somebody would come looking.
 *
 * ── Nothing from `pipeline/` is imported here ──────────────────────────────
 * The model name and the liveness verdict travel on each capture instead
 * (see `Capture` in `face-capture.tsx`). That keeps this module — and the
 * dashboard that imports the cards — free of the face pipeline, which loads
 * only when somebody presses a button that opens the camera.
 */

/** 'web', everywhere. Named once so it cannot drift between the calls. */
const SURFACE = 'web';

/** The private bucket. Reading it back is the office's, not the subject's. */
const BUCKET = 'face-captures';

/**
 * The session errors every face function can raise, in words somebody at the
 * screen can act on. Null for anything else, so each caller decides what its
 * own authored refusals look like.
 */
export function contextError(message: string): string | null {
  if (message.includes('No school in context')) {
    return 'Your sign-in has lost its school. Reload the page and sign in again.';
  }
  if (message.includes('not linked to a staff record')) {
    return 'Your login is not linked to a staff record, so it cannot use face attendance. Ask the office to link it.';
  }
  if (message.includes('staff record is not active')) {
    return 'Your staff record is not active, so face attendance is not available to you. Ask the office.';
  }
  if (message.includes('not switched on for this school')) {
    return 'Face attendance has been switched off for this school.';
  }
  return null;
}

/**
 * Where this browser's captures go: `<school>/<staff>/<uuid>.jpg`.
 *
 * 0646's storage policy admits an upload only into the caller's own folder —
 * the first segment the current school, the second the caller's staff id — and
 * every face function refuses a path outside it. The same layout as the phone.
 */
export function selfiePath(schoolId: string, staffId: string): string {
  return `${schoolId}/${staffId}/${crypto.randomUUID()}.jpg`;
}

/** The person's face status, read again in the browser. */
export async function myFaceStatus(): Promise<{
  status: FaceStatus | null;
  error: string | null;
}> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc('my_face_status');
  if (error) {
    // A failed read is not "not registered". Folding the two together shows a
    // permanent-sounding answer to a transient failure, with nothing to press.
    return {
      status: null,
      error:
        contextError(error.message) ??
        'Your face registration could not be checked. Check your connection and try again.',
    };
  }
  return { status: parseFaceStatus(data), error: null };
}

/**
 * Uploads one capture and returns its object path.
 *
 * The error is surfaced rather than swallowed: a registration filed with no
 * photograph is one the office approves blind, and a check with none behind
 * it is one nobody can review when the day is disputed.
 */
export async function uploadSelfie(
  schoolId: string,
  staffId: string,
  jpeg: Blob,
): Promise<{ path: string | null; error: string | null }> {
  const supabase = createClient();
  const path = selfiePath(schoolId, staffId);
  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(path, jpeg, { contentType: 'image/jpeg', upsert: false });
  if (error) {
    console.error('[face] capture upload failed', error);
    return { path: null, error: error.message };
  }
  return { path, error: null };
}

/**
 * Best-effort removal of captures whose submit was refused.
 *
 * Not awaited by its callers: the refusal on screen must never wait for
 * housekeeping. 0646 gives the subject an insert policy only, so this is
 * refused unless the reader also holds the office's grant. What is left
 * behind names no record, so the retention purge never sees it; the nightly
 * sweep (0649, /api/attendance/face-photo-sweep) deletes it a day later.
 */
export async function removeSelfies(paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  const supabase = createClient();
  const { error } = await supabase.storage.from(BUCKET).remove(paths);
  if (error) console.warn('[face] refused captures were left for the nightly sweep', error.message);
}

export interface EnrolmentCapture {
  angle: 'front' | 'left' | 'right';
  descriptor: number[];
  quality: number | null;
  selfiePath: string | null;
  capturedAt: string;
}

/**
 * Submits the three poses of one face for approval.
 *
 * One call rather than three, because `submit_face_enrolment` takes three or
 * refuses — and somebody who closes the tab between the second and the third
 * would otherwise leave a half-registration nothing on screen can explain.
 *
 * Returns the `face_enrolments` ROW, not jsonb — unlike `verify_face` beside
 * it. Reading `.id` works either way.
 */
export async function submitEnrolment(
  consentVersion: string,
  model: string,
  captures: EnrolmentCapture[],
): Promise<{ id: string | null; error: string | null }> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc('submit_face_enrolment', {
    p_consent_version: consentVersion,
    // The same model name the phone records. A capture filed under any other
    // name is one nothing will ever match against.
    p_model: model,
    // `descriptor` and `selfie_path`, the names 0646 reads. A sample without
    // its 192 numbers is refused there rather than stored unmatchable.
    p_samples: captures.map((capture) => ({
      angle: capture.angle,
      descriptor: capture.descriptor,
      selfie_path: capture.selfiePath,
      quality: capture.quality,
      captured_at: capture.capturedAt,
    })),
  });

  if (error) {
    // The quality refusals are authored — "the right capture is too unclear to
    // use: it scored 0.32 and needs at least 0.40" names the pose to retake —
    // and `P0001` is how `raise exception` arrives, so those are kept verbatim.
    return {
      id: null,
      error:
        contextError(error.message) ??
        (error.code === 'P0001' || error.code === '42501'
          ? error.message
          : 'The registration could not be sent. Check your connection and try again.'),
    };
  }
  const row = (data ?? null) as { id?: unknown } | null;
  return { id: typeof row?.id === 'string' ? row.id : null, error: null };
}

export type FaceCheckResult =
  | 'match'
  | 'no_match'
  | 'no_face'
  | 'many_faces'
  | 'liveness_failed'
  | 'not_enrolled'
  | 'pending'
  | (string & {});

export interface Verification {
  id: string | null;
  matched: boolean;
  result: FaceCheckResult;
}

export interface Fix {
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
}

/**
 * The live check. The server decides; this only carries what the camera saw.
 *
 * Returns the verification id to spend on the punch, and whether it matched —
 * never the score and never the threshold, because the server does not send
 * them.
 */
export async function verifyFace(input: {
  descriptor: number[];
  model: string;
  selfiePath: string | null;
  livenessPassed: boolean;
  facesFound: number;
  fix?: Fix | null;
}): Promise<{ verification: Verification | null; error: string | null }> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc('verify_face', {
    p_descriptor: input.descriptor,
    p_model: input.model,
    p_selfie_path: input.selfiePath,
    // What this browser established — open eyes, facing forward. Not "is this
    // the right person", which is the server's to decide.
    p_liveness_passed: input.livenessPassed,
    p_faces_found: input.facesFound,
    p_latitude: input.fix?.latitude ?? null,
    p_longitude: input.fix?.longitude ?? null,
    p_accuracy_m: input.fix?.accuracy ?? null,
    p_device_hash: browserHash(),
    p_device_label: browserLabel(),
    p_surface: SURFACE,
  });

  if (error) {
    // The rate limit is passed on in the server's own words — "wait a moment"
    // is its advice, and a generic "try again" would contradict it.
    return {
      verification: null,
      error: error.message.includes('Too many face checks')
        ? error.message
        : (contextError(error.message) ??
          (error.code === 'P0001'
            ? error.message
            : 'The face check could not be completed. Check your connection and try again.')),
    };
  }
  const row = (data ?? null) as Record<string, unknown> | null;
  if (!row || typeof row !== 'object') {
    return { verification: null, error: 'The face check could not be recorded. Try again.' };
  }
  return {
    verification: {
      id: typeof row.verification_id === 'string' ? row.verification_id : null,
      matched: row.matched === true,
      result: String(row.result ?? 'pending'),
    },
    error: null,
  };
}

export interface PunchRecorded {
  punchId: string | null;
  punchType: PunchType;
  punchedAt: string;
  /** A retry of a punch already made, answered rather than re-judged. */
  replayed: boolean;
  firstIn: string | null;
  lastOut: string | null;
  punches: number;
  distanceM: number | null;
}

/**
 * One matched check, spent on one punch.
 *
 * Within 120 seconds of the check, on the same surface it was taken on. The
 * refusals all begin "Punch refused:" and each names its own fix — the
 * location, the expiry, the switch — so they go on screen as written.
 */
export async function facePunch(input: {
  verificationId: string;
  punchType: PunchType;
  fix?: Fix | null;
}): Promise<{ punch: PunchRecorded | null; error: string | null }> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc('face_punch', {
    p_verification: input.verificationId,
    p_punch_type: input.punchType,
    p_latitude: input.fix?.latitude ?? null,
    p_longitude: input.fix?.longitude ?? null,
    p_accuracy_m: input.fix?.accuracy ?? null,
    p_surface: SURFACE,
  });

  if (error) {
    return {
      punch: null,
      error: error.message.startsWith('Punch refused:')
        ? error.message
        : (contextError(error.message) ??
          'The punch could not be recorded. Check your connection and try again.'),
    };
  }

  const row = (data ?? null) as Record<string, unknown> | null;
  if (!row || typeof row !== 'object') {
    return { punch: null, error: 'The punch could not be confirmed. Reload the page to see whether it was recorded.' };
  }
  const str = (value: unknown) => (typeof value === 'string' && value ? value : null);
  return {
    punch: {
      punchId: str(row.punch_id),
      punchType: row.punch_type === 'out' ? 'out' : 'in',
      punchedAt: str(row.punched_at) ?? new Date().toISOString(),
      replayed: row.replayed === true,
      firstIn: str(row.first_in),
      lastOut: str(row.last_out),
      punches: typeof row.punches === 'number' ? row.punches : 0,
      distanceM: typeof row.distance_m === 'number' ? row.distance_m : null,
    },
    error: null,
  };
}

/**
 * A look on the caller's approved face — glasses, usually.
 *
 * Somebody registered without glasses is refused with them on, correctly: the
 * score drops. The cure is a photograph of them WITH glasses on file, and
 * `add_face_look` takes one only on the strength of a match from moments ago
 * (under three minutes, same registration) and only if it still looks like the
 * registered face. `verify_face` then compares against it like any other pose.
 */
export async function addFaceLook(input: {
  verificationId: string;
  descriptor: number[];
  model: string;
  selfiePath: string | null;
  quality: number | null;
}): Promise<{ looks: number | null; error: string | null }> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc('add_face_look', {
    p_verification: input.verificationId,
    p_descriptor: input.descriptor,
    p_model: input.model,
    p_selfie_path: input.selfiePath,
    p_quality: input.quality,
  });
  if (error) {
    return {
      looks: null,
      error:
        contextError(error.message) ??
        (error.code === 'P0001'
          ? error.message
          : 'The look could not be saved. Check your connection and try again.'),
    };
  }
  const row = (data ?? null) as { looks?: unknown } | null;
  return { looks: typeof row?.looks === 'number' ? row.looks : 1, error: null };
}

/**
 * A stable-ish id for this browser.
 *
 * Honest about what it is: it survives a reload and nothing else — not a
 * cleared cache, not a private window. It is recorded so a run of refusals can
 * be traced to one machine, and it is NOT a control.
 */
export function browserHash(): string {
  const key = 'sr.face.browser-id';
  try {
    const existing = window.localStorage.getItem(key);
    if (existing) return existing;
    const fresh = crypto.randomUUID();
    window.localStorage.setItem(key, fresh);
    return fresh;
  } catch {
    // Storage blocked. A fresh id per call still records something.
    return crypto.randomUUID();
  }
}

/** A short description of this browser, for the device label. */
export function browserLabel(): string {
  const ua = navigator.userAgent;
  const name = /Edg(A|iOS)?\//.test(ua)
    ? 'Edge'
    : /Chrome\/|CriOS\//.test(ua)
      ? 'Chrome'
      : /Firefox\/|FxiOS\//.test(ua)
        ? 'Firefox'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Browser';
  // Android and iPhone before Linux and Mac: an Android phone's user agent
  // also says "Linux".
  const platform = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPod/.test(ua)
      ? 'iPhone'
      : /iPad/.test(ua)
        ? 'iPad'
        : /Macintosh/.test(ua)
          ? 'Mac'
          : /Windows/.test(ua)
            ? 'Windows'
            : /Linux/.test(ua)
              ? 'Linux'
              : '';
  return platform ? `${name} on ${platform}` : name;
}
