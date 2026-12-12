/**
 * Whether a frame is worth capturing — `FaceCheck` and `FaceRules`, ported.
 *
 * Deliberately not "is this the right person". This decides that we are looking
 * at a live, well-lit, single face pointed at the camera; who that face belongs
 * to is `verify_face`'s decision, because a client that could answer it could
 * also lie about it.
 *
 * ---------------------------------------------------------------------------
 * The one input that is not the same number
 *
 * ML Kit reports `left/rightEyeOpenProbability` directly. MediaPipe reports
 * blendshapes, from which eye openness is `1 - eyeBlink`. These are different
 * models answering a similar question on a similar scale, and they are **not
 * calibrated against each other** — a squint that ML Kit calls 0.3 is not
 * guaranteed to be 0.3 here.
 *
 * That has a consequence worth being explicit about, because it is not
 * obvious: [quality] feeds `submit_face_enrolment`, which refuses a capture
 * under `face_capture_min_quality` (0.40) or a front capture under
 * `face_front_min_quality` (0.70). So a browser quality figure is checked
 * against a floor calibrated on handset numbers. If web enrolments start
 * failing those floors while looking fine on screen, this is the first place to
 * look, and the fix is a measured browser-side eye constant — not a lower
 * floor, which would weaken enrolment for the handsets too.
 */

import type { FaceBox } from "./crop";

export type FaceCheck =
  | "ok"
  | "no_face"
  | "many_faces"
  | "too_small"
  | "off_centre"
  | "eyes_closed"
  | "turned_away";

/** The value `record_face_check` expects for each outcome. */
export const CHECK_WIRE: Record<FaceCheck, string> = {
  ok: "match",
  no_face: "no_face",
  many_faces: "many_faces",
  too_small: "poor_quality",
  off_centre: "poor_quality",
  eyes_closed: "liveness_failed",
  turned_away: "liveness_failed",
};

/**
 * What to put on screen while somebody is lining themselves up.
 *
 * Second person, present tense, and never blaming the person for the light.
 * Copied word for word from the handset so the two surfaces do not develop
 * their own dialects.
 */
export const CHECK_GUIDANCE: Record<FaceCheck, string> = {
  ok: "Hold still",
  no_face: "Bring your face into the circle",
  many_faces: "Only you should be in the frame",
  too_small: "Move a little closer",
  off_centre: "Centre your face in the circle",
  eyes_closed: "Open your eyes and look at the camera",
  turned_away: "Look straight at the camera",
};

/** The face must fill at least this much of the shorter side of the frame. */
export const MIN_FACE_RATIO = 0.22;
/** How far the face's centre may sit from the frame's, as a fraction of the shorter side. */
export const MAX_OFF_CENTRE = 0.22;
/** Eyes at least this open. A blink lands near zero, a squint in daylight around 0.3. */
export const MIN_EYE_OPEN = 0.25;
/** Degrees of head rotation tolerated in each axis. */
export const MAX_YAW = 22;
export const MAX_PITCH = 18;

/** One detected face, in the terms these rules are written against. */
export interface DetectedFace {
  box: FaceBox;
  /** Degrees. ML Kit's headEulerAngleY / X / Z. */
  yaw: number;
  pitch: number;
  roll: number;
  /** 0..1, or null when the detector could not say. */
  leftEyeOpen: number | null;
  rightEyeOpen: number | null;
}

/** Judges one frame. */
export function judge(faces: DetectedFace[], width: number, height: number): FaceCheck {
  if (faces.length === 0) return "no_face";
  if (faces.length > 1) return "many_faces";

  const face = faces[0];
  const shorter = Math.min(width, height);
  if (shorter <= 0) return "no_face";

  if (Math.max(face.box.width, face.box.height) / shorter < MIN_FACE_RATIO) {
    return "too_small";
  }

  const dx = Math.abs(face.box.left + face.box.width / 2 - width / 2) / shorter;
  const dy = Math.abs(face.box.top + face.box.height / 2 - height / 2) / shorter;
  if (dx > MAX_OFF_CENTRE || dy > MAX_OFF_CENTRE) return "off_centre";

  if (Math.abs(face.yaw) > MAX_YAW || Math.abs(face.pitch) > MAX_PITCH) {
    return "turned_away";
  }

  // Null is treated as open rather than closed. Refusing a punch because a
  // probability was unavailable would be a refusal nobody can act on. Note the
  // `&&`: the handset refuses only when *both* eyes read shut, so somebody
  // winking, or with one eye the detector cannot see, is not turned away.
  const l = face.leftEyeOpen;
  const r = face.rightEyeOpen;
  if (l !== null && r !== null && l < MIN_EYE_OPEN && r < MIN_EYE_OPEN) {
    return "eyes_closed";
  }

  return "ok";
}

/**
 * A rough 0..1 quality figure, stored with the enrolment so a poor one can be
 * found later and redone rather than quietly producing bad matches.
 *
 * Evenly weighted, because there is no evidence for a cleverer formula and a
 * number that pretends to more precision than it has is worse than one that
 * does not.
 */
export function quality(face: DetectedFace, width: number, height: number): number {
  const shorter = Math.min(width, height);
  if (shorter <= 0) return 0;

  const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

  const size = clamp(Math.max(face.box.width, face.box.height) / shorter, 0, 0.6) / 0.6;
  const yaw = 1 - clamp(Math.abs(face.yaw), 0, MAX_YAW) / MAX_YAW;
  const pitch = 1 - clamp(Math.abs(face.pitch), 0, MAX_PITCH) / MAX_PITCH;
  const eyes = ((face.leftEyeOpen ?? 1) + (face.rightEyeOpen ?? 1)) / 2;

  return clamp((size + yaw + pitch + eyes) / 4, 0, 1);
}
