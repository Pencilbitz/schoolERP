/**
 * Finding the face — the browser's stand-in for ML Kit.
 *
 * ---------------------------------------------------------------------------
 * This is the risky half, and the risk is geometry
 *
 * `scripts/verify-web-face-parity.mjs` established that the browser can
 * reproduce the handset's descriptors to 0.9998 **when the crop is right**
 * (WEB-FACE-ATTENDANCE.md §2.3). What it could not establish is whether a real
 * detector lands on that crop, because the stored enrolment rows do not keep ML
 * Kit's bounding box.
 *
 * So everything below is written to be *measured* rather than trusted:
 * `BOX_RULES` holds several candidate ways of turning MediaPipe's output into a
 * box, `deriveBox` takes which one to use, and
 * `/dev/face-detector` runs each over real captures and reports the cosine each
 * achieves — a page rather than a script, because MediaPipe needs `document`
 * and a GL context and cannot be driven from Node. The default is what won that
 * measurement; the numbers are in WEB-FACE-ATTENDANCE.md §2.4.
 *
 * ---------------------------------------------------------------------------
 * Why FaceLandmarker and not FaceDetector
 *
 * `FaceRules` needs four things ML Kit hands over in one object: a box, head
 * yaw and pitch, and per-eye openness. MediaPipe splits them up. `FaceDetector`
 * (BlazeFace) gives a box and six keypoints and nothing about angles or eyes;
 * `FaceLandmarker` gives 478 landmarks, a 4x4 facial transformation matrix and
 * the 52 ARKit blendshapes, which between them answer all four. One model, one
 * download, one inference per frame.
 */

import type { FaceBox } from "./crop";
import type { DetectedFace } from "./rules";

const WASM_PATH = "/models/mediapipe";
const MODEL_URL = "/models/face_landmarker.task";

/**
 * How to turn the landmark mesh into the box `cropFace` pads and crops.
 *
 * ML Kit's box is not the landmark extent. It is a detector's idea of "the
 * face", which runs from somewhere above the brows to below the chin and is
 * usually a little wider than the mesh. Each rule here inflates the mesh
 * extent differently; which one matches is an empirical question, answered by
 * `/dev/face-detector` and not by reasoning about it.
 */
export const BOX_RULES = {
  /**
   * What ML Kit's box actually looks like, fitted to real captures.
   *
   * Measured at `/dev/face-detector` against the descriptors the handset
   * stored: a compass search over all three numbers, per capture, then the
   * median over all nine. The spread across captures was narrow — scale
   * 1.03-1.15, lift 0.06-0.10, aspect 1.08-1.26 — which is what makes one
   * fixed rule defensible rather than wishful.
   */
  fitted: { scale: 1.066, lift: 0.087, aspect: 1.218 },

  /**
   * The six hand-guessed rules this started with, kept so the probe can show
   * what guessing cost. The lift ones reached 0.80-0.90; the un-lifted ones
   * 0.22-0.46, because the landmark mesh stops at the brow line and ML Kit's
   * box takes in a good deal of forehead. **All of them force `aspect: 1`**,
   * which is why none could get near the fit: the box is about 18% wider than
   * the mesh's own aspect ratio, and that was invisible until it was searched
   * for. The same oversight — a square-only search — capped phase 1 at 0.967
   * (WEB-FACE-ATTENDANCE.md §2.3).
   */
  mesh: { scale: 1, lift: 0, aspect: 1 },
  mesh110: { scale: 1.1, lift: 0, aspect: 1 },
  mesh120: { scale: 1.2, lift: 0, aspect: 1 },
  mesh130: { scale: 1.3, lift: 0, aspect: 1 },
  mesh120up: { scale: 1.2, lift: 0.06, aspect: 1 },
  mesh130up: { scale: 1.3, lift: 0.08, aspect: 1 },
} as const;

export type BoxRule = keyof typeof BOX_RULES;

/**
 * The rule the product uses.
 *
 * Set from measurement — §2.4 of the doc. Changing it changes every descriptor
 * this pipeline produces and therefore whether anybody can punch, so it is a
 * decision with a number behind it, not a preference. Re-measure at
 * `/dev/face-detector` before touching it.
 */
export const DEFAULT_BOX_RULE: BoxRule = "fitted";

export interface Landmark {
  x: number;
  y: number;
  z: number;
}

/** What the detector found, before `FaceRules` has an opinion about it. */
export interface RawFace {
  landmarks: Landmark[];
  /** Column-major 4x4, or null when the model did not produce one. */
  matrix: number[] | null;
  blendshapes: Map<string, number>;
}

/** Turns one face's landmarks into a box, in image pixels. */
export function deriveBox(
  face: RawFace,
  width: number,
  height: number,
  rule: BoxRule = DEFAULT_BOX_RULE,
): FaceBox {
  const { scale, lift, aspect } = BOX_RULES[rule];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of face.landmarks) {
    // MediaPipe reports landmarks normalised to 0..1 of the image.
    const x = p.x * width;
    const y = p.y * height;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }

  const h = (maxY - minY) * scale;
  // Aspect is applied to the width only, so `scale` stays the one number that
  // means "how much bigger than the mesh" and `aspect` the one that means "and
  // wider than it in proportion".
  const w = (maxX - minX) * scale * aspect;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2 - h * lift;

  return { left: cx - w / 2, top: cy - h / 2, width: w, height: h };
}

/**
 * Head rotation in degrees, in ML Kit's terms.
 *
 * MediaPipe gives a rigid transform of the canonical face into the camera
 * frame; ML Kit gives three Euler angles. Converting one to the other is
 * arithmetic, but the **sign conventions are a guess until measured** — which
 * is the whole reason `cropFace` only corrects roll past 2 degrees and
 * `FaceRules` only ever compares absolute values. A sign error in yaw or pitch
 * costs nothing but a mis-worded hint on screen; a sign error in **roll**
 * rotates the crop the wrong way and halves the match for anybody whose head is
 * tilted, so that one is checked by the detector suite against the roll the
 * parity search independently found.
 */
export function eulerFromMatrix(matrix: number[] | null): {
  yaw: number;
  pitch: number;
  roll: number;
} {
  if (!matrix || matrix.length < 16) return { yaw: 0, pitch: 0, roll: 0 };

  // Column-major: element (row, col) is matrix[col * 4 + row].
  const m = (row: number, col: number) => matrix[col * 4 + row];
  const deg = (r: number) => (r * 180) / Math.PI;

  const sy = Math.hypot(m(0, 0), m(1, 0));
  if (sy < 1e-6) {
    // Gimbal lock. Rare, and a frame this extreme is refused by `judge` anyway.
    return { yaw: deg(Math.atan2(-m(2, 0), sy)), pitch: deg(Math.atan2(-m(1, 2), m(1, 1))), roll: 0 };
  }

  return {
    pitch: deg(Math.atan2(m(2, 1), m(2, 2))),
    yaw: deg(Math.atan2(-m(2, 0), sy)),
    roll: deg(Math.atan2(m(1, 0), m(0, 0))),
  };
}

/**
 * Roll from the eye line, which is the other way to ask.
 *
 * [eulerFromMatrix] decomposes MediaPipe's rigid transform, and on most
 * captures it agrees with ML Kit closely enough that nothing shows. On the one
 * capture in nine with a real head tilt it did not: MediaPipe reported -14.8
 * degrees where phase 1's independent search found the crop was actually
 * rotated about -10.5, and `cropFace` duly over-rotated by four degrees. That
 * capture could not be matched better than 0.885 by *any* box, while its
 * neighbours reached 0.99 — the geometry was fine and the rotation was wrong.
 *
 * ML Kit's `headEulerAngleZ` is, for a face pointed at the camera, the tilt of
 * the line between the eyes. So measuring exactly that is closer to the
 * definition than decomposing a 3-D pose and hoping the conventions line up.
 * Landmarks 33 and 263 are the outer corners of the two eyes in MediaPipe's
 * 478-point mesh.
 *
 * Which of the two is used is [DEFAULT_ROLL_SOURCE], set from measurement.
 */
export function rollFromEyes(landmarks: Landmark[], width: number, height: number): number {
  const right = landmarks[33];
  const left = landmarks[263];
  if (!right || !left) return 0;
  const dx = (left.x - right.x) * width;
  const dy = (left.y - right.y) * height;
  if (dx === 0 && dy === 0) return 0;
  // Negated. Measured both ways: the raw `atan2` comes out with the **opposite
  // sign** to ML Kit's convention — matrix roll -14.8 against an eye line of
  // +15.7 on the same capture — and feeding the unnegated value to `cropFace`
  // rotated the crop the wrong way and took that capture from 0.83 to 0.54.
  // Image y grows downward, which is where the inversion comes from.
  return (-Math.atan2(dy, dx) * 180) / Math.PI;
}

export type RollSource = "matrix" | "eyes";

/**
 * Which way of measuring roll the product uses. Measured, not assumed.
 *
 * `matrix` wins, or rather `eyes` does not win: with the sign fixed the two
 * agree to about a degree on every capture in the fixture, and the one capture
 * that is hard stays hard under both. The eye line was worth trying because it
 * is closer to ML Kit's definition, and worth keeping in the file because it is
 * the obvious thing to reach for next time the roll looks wrong — with the
 * measurement recorded so it is not re-derived from scratch.
 */
export const DEFAULT_ROLL_SOURCE: RollSource = "matrix";

/** The roll `cropFace` should undo, by whichever rule is in force. */
export function rollOf(
  face: RawFace,
  width: number,
  height: number,
  source: RollSource = DEFAULT_ROLL_SOURCE,
): number {
  return source === "eyes"
    ? rollFromEyes(face.landmarks, width, height)
    : eulerFromMatrix(face.matrix).roll;
}

/** Eye openness as ML Kit reports it: 1 is wide open, 0 is shut. */
export function eyeOpenness(blendshapes: Map<string, number>): {
  left: number | null;
  right: number | null;
} {
  const blink = (name: string) => {
    const v = blendshapes.get(name);
    return v === undefined ? null : Math.max(0, Math.min(1, 1 - v));
  };
  // ARKit names are from the subject's point of view, which is also ML Kit's
  // convention. `judge` only refuses when *both* eyes read shut, so even if
  // these were the other way round the verdict would not change — only a hint.
  return { left: blink("eyeBlinkLeft"), right: blink("eyeBlinkRight") };
}

/** A loaded landmarker, kept for the life of the page. */
export class Detector {
  private readonly landmarker: {
    detect: (image: unknown) => {
      faceLandmarks: Landmark[][];
      facialTransformationMatrixes?: { data: number[] }[];
      faceBlendshapes?: { categories: { categoryName: string; score: number }[] }[];
    };
    close?: () => void;
  };

  private constructor(landmarker: Detector["landmarker"]) {
    this.landmarker = landmarker;
  }

  private static loading: Promise<Detector | null> | null = null;

  static instance(): Promise<Detector | null> {
    Detector.loading ??= Detector.load();
    return Detector.loading;
  }

  private static async load(): Promise<Detector | null> {
    try {
      const vision = await import("@mediapipe/tasks-vision");
      const fileset = await vision.FilesetResolver.forVisionTasks(WASM_PATH);
      const landmarker = await vision.FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate: "CPU" },
        runningMode: "IMAGE",
        numFaces: 2, // Two, so `judge` can say "only you should be in the frame".
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      });
      return new Detector(landmarker as unknown as Detector["landmarker"]);
    } catch (error) {
      console.error("Face detector would not load", error);
      Detector.loading = null;
      return null;
    }
  }

  /**
   * What MediaPipe actually returned, before any box rule is applied.
   *
   * Exposed because the box rule is still being measured: the probe at
   * `/dev/face-detector` has to try several rules against one inference rather
   * than paying for an inference per rule. Product code wants [detect].
   */
  raw(image: unknown): RawFace[] {
    const result = this.landmarker.detect(image);
    const faces: RawFace[] = [];

    for (let i = 0; i < result.faceLandmarks.length; i++) {
      const blendshapes = new Map<string, number>();
      for (const c of result.faceBlendshapes?.[i]?.categories ?? []) {
        blendshapes.set(c.categoryName, c.score);
      }
      faces.push({
        landmarks: result.faceLandmarks[i],
        matrix: result.facialTransformationMatrixes?.[i]?.data ?? null,
        blendshapes,
      });
    }
    return faces;
  }

  /** Every face in one frame, in the terms `FaceRules` is written against. */
  detect(image: unknown, width: number, height: number, rule?: BoxRule): DetectedFace[] {
    return (
      this.raw(image)
        .map((raw) => {
          const { yaw, pitch } = eulerFromMatrix(raw.matrix);
          const eyes = eyeOpenness(raw.blendshapes);
          return {
            box: deriveBox(raw, width, height, rule),
            yaw,
            pitch,
            roll: rollOf(raw, width, height),
            leftEyeOpen: eyes.left,
            rightEyeOpen: eyes.right,
          };
        })
        // Largest first, on the assumption that the person at the keyboard is
        // nearer than anybody behind them — the same tie-break the handset
        // makes when `judge` has already allowed more than one face through.
        .sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height)
    );
  }
}
