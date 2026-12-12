/**
 * What the model sees — `FaceEmbedder.cropFace`, ported.
 *
 * Three choices here change the answer, and `face_embedder.dart` names all
 * three in its own header:
 *
 *   * **a 15% margin**, because ML Kit's box is tight to the face and
 *     MobileFaceNet was trained on crops with a little room around them. The
 *     margin is a fraction of the box's **width**, and it is added to all four
 *     sides — including top and bottom, where the box's height would be the
 *     more obvious choice. It is not what this code does, so it is not what
 *     this file does;
 *   * **the head roll undone**, because the model was trained on eye-aligned
 *     faces. Only past 2 degrees, and only roll — yaw and pitch cannot be
 *     corrected from one photograph, which is why [judge] refuses a frame
 *     beyond 22 and 18 degrees instead;
 *   * **112x112, bicubic**, through the ported kernels in `./raster`.
 *
 * The box and the roll come from a face detector, and the browser's detector is
 * not ML Kit. That difference — not the model, not the arithmetic — is the real
 * risk in this pipeline, and it is what `scripts/verify-web-face-parity.mjs`
 * exists to measure. See `docs/hr/WEB-FACE-ATTENDANCE.md` §2.
 */

import { copyCrop, copyResize, copyRotate, type Raster } from "./raster";

/** The model's input side. Read out of the FlatBuffer, not from a README. */
export const INPUT_SIZE = 112;

/** How much room to leave around the detector's box, as a fraction of its width. */
export const CROP_MARGIN = 0.15;

/** A face's box in image pixels, in the shape a detector reports it. */
export interface FaceBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export const boxCentre = (b: FaceBox) => ({
  x: b.left + b.width / 2,
  y: b.top + b.height / 2,
});

/**
 * Rotates, crops and resizes.
 *
 * `rollDegrees` is the detector's equivalent of ML Kit's `headEulerAngleZ`.
 * `margin` is exposed only so the parity harness can sweep it; product code
 * must leave it at [CROP_MARGIN].
 */
export function cropFace(
  source: Raster,
  box: FaceBox,
  { rollDegrees = 0, margin = CROP_MARGIN }: { rollDegrees?: number; margin?: number } = {},
): Raster {
  let image = source;
  let rect = box;

  if (Math.abs(rollDegrees) > 2) {
    // Undo the tilt around the centre of the *image*, then follow the face's
    // centre through the same rotation so the crop still lands on it. The
    // canvas grows, so the new centre is measured against the new half-size.
    const radians = (-rollDegrees * Math.PI) / 180;
    const cx = source.width / 2;
    const cy = source.height / 2;
    image = copyRotate(source, -rollDegrees);

    const centre = boxCentre(box);
    const dx = centre.x - cx;
    const dy = centre.y - cy;
    const rx = dx * Math.cos(radians) - dy * Math.sin(radians);
    const ry = dx * Math.sin(radians) + dy * Math.cos(radians);

    rect = {
      left: rx + image.width / 2 - box.width / 2,
      top: ry + image.height / 2 - box.height / 2,
      width: box.width,
      height: box.height,
    };
  }

  // The margin is a fraction of the width, on every side. Rounded then clamped,
  // in that order, exactly as the Dart does — the two are not interchangeable
  // at the edge of a frame.
  const pad = rect.width * margin;
  const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

  // Dart's `num.round()` rounds half **away from zero**; JavaScript's rounds
  // half toward +infinity. They disagree on exactly the negative half-integers
  // that `rect.left - pad` produces when a face sits against the left or top
  // edge of the frame — so this cannot be `Math.round`.
  const round = (v: number) => (v < 0 ? -Math.round(-v) : Math.round(v));

  const left = clamp(round(rect.left - pad), 0, image.width - 1);
  const top = clamp(round(rect.top - pad), 0, image.height - 1);
  const right = clamp(round(rect.left + rect.width + pad), left + 1, image.width);
  const bottom = clamp(round(rect.top + rect.height + pad), top + 1, image.height);

  const cropped = copyCrop(image, left, top, right - left, bottom - top);
  return copyResize(cropped, INPUT_SIZE, INPUT_SIZE, "cubic");
}
