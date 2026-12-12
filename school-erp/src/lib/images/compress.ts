/**
 * Shrinking a photograph in the browser, before it is ever uploaded.
 *
 * ── Why this happens on the client ──────────────────────────────────────────
 * The file a school actually has is whatever came off the photographer's
 * camera: 4 to 12 MB, 6000 pixels across, of a face that will be printed at
 * 25 mm on an ID card and shown at 56 px on the roll. Uploading three hundred
 * of those is four gigabytes across the office's connection, four gigabytes in
 * the bucket, and a roll that takes a minute to paint because every avatar is
 * a 9 MB download. Compressing on the server would not save the upload, which
 * is the slow half.
 *
 * ── Why JPEG, always ────────────────────────────────────────────────────────
 * The output format is not the input's. A PNG photograph is three to five
 * times the size of the same picture as JPEG and buys nothing — the alpha
 * channel a PNG carries is exactly what an ID card cannot use, so it is
 * flattened onto white here rather than rendered as black by whatever reads it
 * later. WebP would be smaller again and is refused by half the print drivers
 * a school owns.
 *
 * ── Why the quality is searched rather than fixed ───────────────────────────
 * A fixed quality gives a fixed *ratio*, not a fixed size, and the point of
 * this is a predictable ceiling per photograph so that a roll of 3,000 has a
 * predictable weight. So the long edge is capped first — which is where nearly
 * all of the saving is — and then quality steps down only if that was not
 * enough. A photograph already under the ceiling is left at the top quality.
 */

export interface CompressOptions {
  /** Cap on the longer side, in pixels. The picture is never enlarged. */
  maxEdge: number;
  /** Ceiling for the encoded file. Quality steps down until it is met. */
  maxBytes: number;
  /** Where the search starts. Lowered in steps, never raised. */
  quality?: number;
}

export interface CompressedImage {
  blob: Blob;
  width: number;
  height: number;
  /** What it weighed before, so the screen can say what was saved. */
  originalBytes: number;
}

/** The two presets the photo loader offers, plus the one that does nothing. */
export const COMPRESSION_PRESETS = {
  balanced: { maxEdge: 900, maxBytes: 180 * 1024, quality: 0.85 },
  high: { maxEdge: 1400, maxBytes: 450 * 1024, quality: 0.9 },
} as const satisfies Record<string, CompressOptions>;

export type CompressionPreset = keyof typeof COMPRESSION_PRESETS;

const QUALITY_FLOOR = 0.45;
const QUALITY_STEP = 0.1;

/**
 * Decode, cap, re-encode.
 *
 * Throws when the browser cannot decode the file at all — a HEIC off an
 * iPhone outside Safari, most often — so the caller can name that file rather
 * than uploading something no reader will render.
 */
export async function compressImage(file: File, options: CompressOptions): Promise<CompressedImage> {
  const source = await decode(file);
  const scale = Math.min(1, options.maxEdge / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot process images.');

  // A photograph with transparency — a PNG cut-out, which is what a studio
  // sends when it has removed the background — becomes black on a JPEG unless
  // something is painted underneath it first.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.drawImage(source.image, 0, 0, width, height);
  close(source.image);

  let quality = options.quality ?? 0.85;
  let blob = await encode(canvas, quality);

  while (blob.size > options.maxBytes && quality > QUALITY_FLOOR) {
    quality = Math.max(QUALITY_FLOOR, quality - QUALITY_STEP);
    blob = await encode(canvas, quality);
  }

  return { blob, width, height, originalBytes: file.size };
}

/** Bytes as a school reads them — "1.4 MB", not "1468006". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/* -------------------------------------------------------------------------- */
/* Decoding                                                                    */
/* -------------------------------------------------------------------------- */

interface Decoded {
  image: CanvasImageSource;
  width: number;
  height: number;
}

/**
 * `createImageBitmap` first, an `<img>` second.
 *
 * The bitmap path is the only one that honours the EXIF orientation flag,
 * which is not a detail: a portrait photograph taken on a phone is stored
 * landscape with a "rotate me" tag, and every face on the sheet comes out on
 * its side without it. The element path is the fallback for browsers that
 * refuse the options argument, and it is only reached where that flag is
 * already applied by the decoder.
 */
async function decode(file: File): Promise<Decoded> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { image: bitmap, width: bitmap.width, height: bitmap.height };
    } catch {
      // Falls through — an option-less browser, or a format it cannot read.
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return { image, width: image.naturalWidth, height: image.naturalHeight };
  } catch {
    throw new Error('This file could not be read as an image.');
  } finally {
    // Safe immediately after `decode()`: the pixels are already in memory, and
    // `drawImage` on a revoked object URL still works because the element
    // holds them.
    URL.revokeObjectURL(url);
  }
}

function close(image: CanvasImageSource) {
  if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) image.close();
}

function encode(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('This image could not be re-encoded.'))),
      'image/jpeg',
      quality,
    );
  });
}
