/**
 * The handset's image library, ported — rotate, crop and resize, pixel for
 * pixel.
 *
 * ---------------------------------------------------------------------------
 * Why this file exists at all
 *
 * The obvious way to resize an image in a browser is `canvas.drawImage` into a
 * smaller canvas. That is the wrong tool here, and quietly so. Canvas
 * resampling is implementation-defined: Chrome, Safari and Firefox do not agree
 * with each other, none of them agrees with Dart's `image` package, and
 * `imageSmoothingQuality` is a hint rather than a specification. The handset's
 * descriptors — every one already stored in `face_enrollment_samples` — were
 * produced by `img.copyResize(..., interpolation: cubic)` over
 * `img.copyRotate(...)`, and a descriptor is only comparable with descriptors
 * made the same way.
 *
 * So the resampling is done here in JavaScript, against the same arithmetic,
 * rather than handed to the browser. It is slower (a 112x112 bicubic over a
 * ~1MP crop is a few milliseconds, which nobody will notice beside a 5 MB
 * model download) and it is reproducible, which is the whole point.
 *
 * ---------------------------------------------------------------------------
 * What was ported, and from where
 *
 * `image` 4.9.1 — the version mCRM's pubspec pins — read out of the pub cache
 * rather than from memory:
 *
 *   * `lib/src/image/image.dart`            getPixelCubic, getPixelLinear
 *   * `lib/src/transform/copy_resize.dart`  copyResize
 *   * `lib/src/transform/copy_rotate.dart`  copyRotate
 *
 * Four details in there are load-bearing, and each one is the kind of thing
 * that produces a descriptor that looks fine and matches nobody:
 *
 *   1. **copyResize uses no half-pixel offset.** Destination pixel x samples
 *      source coordinate `x * srcWidth / dstWidth`, not `(x + 0.5) * … - 0.5`.
 *      Every sane image library does the latter. This one does not, so neither
 *      does this file.
 *   2. **The cubic is Catmull-Rom**, written out in the form the Dart source
 *      uses, including that it is applied to all four channels and then
 *      **truncated** toward zero with `.toInt()` — not rounded — before being
 *      clamped into a byte.
 *   3. **copyRotate interpolates with `nearest`**, because that is its default
 *      and `face_embedder.dart` calls it without saying otherwise. A bilinear
 *      rotation here would be better-looking and wrong.
 *   4. **Dart's `%` is Euclidean.** `-10 % 360` is `350` in Dart and `-10` in
 *      JavaScript. `copyRotate` is called with a negative angle every time a
 *      head is tilted clockwise, so getting this wrong rotates the face the
 *      other way — for exactly the people whose heads are not straight.
 */

/**
 * An RGBA raster, in the shape `ImageData` already has.
 *
 * `data` is pinned to an `ArrayBuffer` rather than left as the default
 * `ArrayBufferLike`, so one of these can be handed straight to the `ImageData`
 * constructor — which rejects a possibly-shared buffer. Without the parameter
 * every call site needs a defensive copy of a multi-megabyte frame, several
 * times a second.
 */
export interface Raster {
  data: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
}

export function createRaster(width: number, height: number): Raster {
  return { data: new Uint8ClampedArray(width * height * 4), width, height };
}

/** Dart's `num.toInt()` — truncation toward zero, not `Math.floor`. */
function truncate(v: number): number {
  return v < 0 ? Math.ceil(v) : Math.floor(v);
}

/** Dart's `%` on a `num`, which is Euclidean and never returns a negative. */
function dartMod(a: number, b: number): number {
  const r = a % b;
  return r < 0 ? r + b : r;
}

/**
 * One channel of one pixel — `getPixelSafe`, including what it does at the edge.
 *
 * **Out of bounds is zero, not the nearest edge pixel.** Dart's `getPixelSafe`
 * returns `Pixel.undefined`, whose every channel is 0. This is not the usual
 * convention and it is not cosmetic: see [pixelCubic], where it darkens the top
 * row of every crop this pipeline has ever made.
 */
function at(src: Raster, x: number, y: number, c: number): number {
  if (x < 0 || x >= src.width || y < 0 || y >= src.height) return 0;
  return src.data[(y * src.width + x) * 4 + c];
}

/**
 * Catmull-Rom along one axis, in the Dart source's own arrangement.
 *
 * Kept in this shape deliberately: the algebraically equivalent "tidier" form
 * accumulates floating-point error differently, and the whole value of this
 * file is that it does not differ.
 */
function cubic(d: number, ipp: number, icp: number, inp: number, iap: number): number {
  return (
    icp +
    0.5 *
      (d * (-ipp + inp) +
        d * d * (2 * ipp - 5 * icp + 4 * inp - iap) +
        d * d * d * (-ipp + 3 * icp - 3 * inp + iap))
  );
}

/**
 * `Image.getPixelCubic` — bicubic sample at a fractional coordinate.
 *
 * ---------------------------------------------------------------------------
 * The guard that tests the wrong axis
 *
 * The sixteen reads below are written out one at a time rather than looped,
 * because the Dart original's bounds guards are **not symmetric** and a loop
 * would quietly tidy that away. Specifically, in the `py` row:
 *
 *     final icp = px < 0 ? icc : getPixelSafe(x, py);
 *
 * `icp` sits directly above the centre pixel, so its guard should be on `py`.
 * It is on `px`. When `py < 0` — which is true for the whole **top row of every
 * destination image**, since destination y=0 maps to source y=0 and `py` is
 * `y - 1` — this reads `getPixelSafe(x, -1)`, and that returns zero rather than
 * the centre pixel the other three substitute. The top row of every 112x112
 * crop is therefore pulled slightly toward black.
 *
 * That is a defect in `image` 4.9.1. It is also, unavoidably, part of the
 * definition of every descriptor already sitting in `face_enrollment_samples`,
 * so it is reproduced here deliberately. Correcting it would be correct and
 * would make this pipeline disagree with the handset — which is the one thing
 * it must not do.
 */
function pixelCubic(src: Raster, fx: number, fy: number, c: number): number {
  const x = truncate(fx) - (fx >= 0 ? 0 : 1);
  const px = x - 1;
  const nx = x + 1;
  const ax = x + 2;
  const y = truncate(fy) - (fy >= 0 ? 0 : 1);
  const py = y - 1;
  const ny = y + 1;
  const ay = y + 2;

  const dx = fx - x;
  const dy = fy - y;

  const { width: w, height: h } = src;
  const icc = at(src, x, y, c);

  // The py row. Note `icp`'s guard, and see the header.
  const ipp = px < 0 || py < 0 ? icc : at(src, px, py, c);
  const icp = px < 0 ? icc : at(src, x, py, c);
  const inp = py < 0 || nx >= w ? icc : at(src, nx, py, c);
  const iap = ax >= w || py < 0 ? icc : at(src, ax, py, c);
  const ip = cubic(dx, ipp, icp, inp, iap);

  // The centre row.
  const ipc = px < 0 ? icc : at(src, px, y, c);
  const inc = nx >= w ? icc : at(src, nx, y, c);
  const iac = ax >= w ? icc : at(src, ax, y, c);
  const ic = cubic(dx, ipc, icc, inc, iac);

  // The ny row, whose guards are symmetric.
  const ipn = px < 0 || ny >= h ? icc : at(src, px, ny, c);
  const icn = ny >= h ? icc : at(src, x, ny, c);
  const inn = nx >= w || ny >= h ? icc : at(src, nx, ny, c);
  const ian = ax >= w || ny >= h ? icc : at(src, ax, ny, c);
  const inr = cubic(dx, ipn, icn, inn, ian);

  // The ay row, likewise.
  const ipa = px < 0 || ay >= h ? icc : at(src, px, ay, c);
  const ica = ay >= h ? icc : at(src, x, ay, c);
  const ina = nx >= w || ay >= h ? icc : at(src, nx, ay, c);
  const iaa = ax >= w || ay >= h ? icc : at(src, ax, ay, c);
  const ia = cubic(dx, ipa, ica, ina, iaa);

  return cubic(dy, ip, ic, inr, ia);
}

/** `Image.getPixelLinear`. Here for the harness to compare against, not for use. */
function pixelLinear(src: Raster, fx: number, fy: number, c: number): number {
  const x = truncate(fx) - (fx >= 0 ? 0 : 1);
  const nx = x + 1;
  const y = truncate(fy) - (fy >= 0 ? 0 : 1);
  const ny = y + 1;
  const dx = fx - x;
  const dy = fy - y;

  const icc = at(src, x, y, c);
  const icn = ny >= src.height ? icc : at(src, x, ny, c);
  const inc = nx >= src.width ? icc : at(src, nx, y, c);
  const inn = nx >= src.width || ny >= src.height ? icc : at(src, nx, ny, c);

  return icc + dx * (inc - icc + dy * (icc + inn - icn - inc)) + dy * (icn - icc);
}

export type Interpolation = "cubic" | "linear" | "nearest";

/**
 * `copyResize`.
 *
 * Note the coordinate mapping — `x * src.width / dstWidth`, with no half-pixel
 * offset. See the header; this is not a mistake being copied carelessly, it is
 * the mapping that produced every descriptor in the table.
 */
export function copyResize(
  src: Raster,
  width: number,
  height: number,
  interpolation: Interpolation = "cubic",
): Raster {
  if (src.width === width && src.height === height) {
    return { data: new Uint8ClampedArray(src.data), width, height };
  }

  const dst = createRaster(width, height);
  const dx = src.width / width;
  const dy = src.height / height;

  for (let y = 0; y < height; y++) {
    const fy = y * dy;
    for (let x = 0; x < width; x++) {
      const fx = x * dx;
      const o = (y * width + x) * 4;
      for (let c = 0; c < 4; c++) {
        const v =
          interpolation === "cubic"
            ? pixelCubic(src, fx, fy, c)
            : interpolation === "linear"
              ? pixelLinear(src, fx, fy, c)
              : at(src, truncate(fx), truncate(fy), c);
        // `.toInt()` then a byte store: truncate, then clamp. Uint8ClampedArray
        // would round, so the truncation has to happen before the assignment.
        dst.data[o + c] = truncate(v);
      }
    }
  }
  return dst;
}

/** `copyCrop`, with the same edge behaviour. */
export function copyCrop(
  src: Raster,
  x0: number,
  y0: number,
  width: number,
  height: number,
): Raster {
  const dst = createRaster(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      for (let c = 0; c < 4; c++) dst.data[o + c] = at(src, x0 + x, y0 + y, c);
    }
  }
  return dst;
}

/**
 * `copyRotate` with its default `nearest` interpolation.
 *
 * The canvas grows to hold the rotated image, exactly as the Dart version's
 * `(ux + vx).toInt()` by `(uy + vy).toInt()` does, and pixels that fall outside
 * the source are left transparent-black rather than clamped — `isBoundsSafe`
 * simply skips them.
 */
export function copyRotate(src: Raster, angleDegrees: number): Raster {
  const nAngle = dartMod(angleDegrees, 360);

  if (nAngle % 90 === 0) {
    const i = Math.trunc(nAngle / 90);
    if (i === 0) return { data: new Uint8ClampedArray(src.data), width: src.width, height: src.height };
    return rotateOrthogonal(src, i);
  }

  const rad = (nAngle * Math.PI) / 180;
  const ca = Math.cos(rad);
  const sa = Math.sin(rad);
  const ux = Math.abs(src.width * ca);
  const uy = Math.abs(src.width * sa);
  const vx = Math.abs(src.height * sa);
  const vy = Math.abs(src.height * ca);
  const w2 = 0.5 * src.width;
  const h2 = 0.5 * src.height;
  const dw2 = 0.5 * (ux + vx);
  const dh2 = 0.5 * (uy + vy);

  const dst = createRaster(truncate(ux + vx), truncate(uy + vy));

  for (let y = 0; y < dst.height; y++) {
    for (let x = 0; x < dst.width; x++) {
      const x2 = w2 + (x - dw2) * ca + (y - dh2) * sa;
      const y2 = h2 - (x - dw2) * sa + (y - dh2) * ca;
      if (x2 < 0 || x2 >= src.width || y2 < 0 || y2 >= src.height) continue;
      const sx = truncate(x2);
      const sy = truncate(y2);
      const o = (y * dst.width + x) * 4;
      const s = (sy * src.width + sx) * 4;
      dst.data[o] = src.data[s];
      dst.data[o + 1] = src.data[s + 1];
      dst.data[o + 2] = src.data[s + 2];
      dst.data[o + 3] = src.data[s + 3];
    }
  }
  return dst;
}

/** The 90/180/270 shortcuts, which `copyRotate` takes before interpolating. */
function rotateOrthogonal(src: Raster, quarters: number): Raster {
  const swap = quarters === 1 || quarters === 3;
  const dst = createRaster(swap ? src.height : src.width, swap ? src.width : src.height);
  for (let y = 0; y < dst.height; y++) {
    for (let x = 0; x < dst.width; x++) {
      let sx: number;
      let sy: number;
      if (quarters === 1) {
        sx = y;
        sy = src.height - 1 - x;
      } else if (quarters === 2) {
        sx = src.width - 1 - x;
        sy = src.height - 1 - y;
      } else {
        sx = src.width - 1 - y;
        sy = x;
      }
      const o = (y * dst.width + x) * 4;
      const s = (sy * src.width + sx) * 4;
      dst.data[o] = src.data[s];
      dst.data[o + 1] = src.data[s + 1];
      dst.data[o + 2] = src.data[s + 2];
      dst.data[o + 3] = src.data[s + 3];
    }
  }
  return dst;
}
