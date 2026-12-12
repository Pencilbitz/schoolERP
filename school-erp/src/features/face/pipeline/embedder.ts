/**
 * The 192 numbers `verify_face` compares — `FaceEmbedder`, ported.
 *
 * ---------------------------------------------------------------------------
 * Where the decision still is not
 *
 * The browser produces a *descriptor*. Postgres holds the approved descriptors,
 * does the cosine comparison, applies `face_match_threshold` and returns yes or
 * no without ever saying the score. That is option A in ATTENDANCE.md §11.1,
 * and it is why shipping this model to a browser gives nothing away: the model
 * is generic and open-source, and the only secret — the bar — never leaves the
 * server.
 *
 * ---------------------------------------------------------------------------
 * The runtime, and a liability worth stating plainly
 *
 * `@tensorflow/tfjs-tflite` runs the **same `mobilefacenet.tflite` the handset
 * ships** — byte for byte, same SHA-256 — with no conversion step, and
 * therefore no conversion risk. That is the reason to prefer it.
 *
 * It is imported by the explicit path `dist/tf-tflite.fesm.js` rather than by
 * package name, and that is not cosmetic: the package's `module` field points
 * at a file importing a module that does not exist, so Turbopack fails to
 * resolve it while Node silently succeeds via a different entry point. See
 * `tfjs-tflite.d.ts`.
 *
 * The reason to be uneasy about it: the package is pinned at `0.0.1-alpha.10`
 * and has not been published since November 2023. It is an abandoned alpha
 * holding up a control that decides whether somebody is marked present. Two
 * things make that tolerable rather than reckless — the WASM is self-hosted
 * from `public/models/tflite/` so it cannot be pulled out from under us, and
 * `scripts/verify-web-face-parity.mjs` will fail loudly if it ever stops
 * agreeing with the handset. If it has to be replaced, the fallback is
 * `onnxruntime-web` over a converted model, and the parity harness is what
 * turns that conversion from a leap into a measurement.
 */

import type { Raster } from "./raster";
import { INPUT_SIZE } from "./crop";

/** Recorded against every descriptor. Must match the handset's `FaceModel.version`. */
export const MODEL_VERSION = "mobilefacenet-192@1";
export const DESCRIPTOR_LENGTH = 192;

let modelUrl = "/models/mobilefacenet.tflite";
let wasmPath = "/models/tflite/";

/**
 * Point the loader somewhere else.
 *
 * Exists for `scripts/verify-web-face-parity.mjs`, which runs this exact module
 * under Node against a throwaway local file server — the parity gate has to
 * exercise the shipped pipeline, not a copy of it that can drift. Product code
 * never calls this.
 */
export function configureEmbedder(options: { modelUrl?: string; wasmPath?: string }): void {
  if (options.modelUrl) modelUrl = options.modelUrl;
  if (options.wasmPath) wasmPath = options.wasmPath;
  loading = null;
}

type TFLiteModel = {
  predict: (input: unknown) => unknown;
};

let loading: Promise<Embedder | null> | null = null;

export class Embedder {
  // Declared rather than written as constructor parameter properties, which
  // Node's strip-only TypeScript cannot parse — and `verify-web-face-parity`
  // imports this module directly under Node so the gate tests the real thing.
  private readonly model: TFLiteModel;
  private readonly tf: typeof import("@tensorflow/tfjs-core");

  private constructor(model: TFLiteModel, tf: typeof import("@tensorflow/tfjs-core")) {
    this.model = model;
    this.tf = tf;
  }

  /**
   * The shared instance, loaded on first use.
   *
   * Returns null when the interpreter will not start. Null is handled by every
   * caller: the capture still uploads and the server records `pending`, which
   * `record_punch` refuses with "this app version cannot perform a face check"
   * — the same place the handset was before its model existed. Failing silently
   * into a punch that looks accepted would be a worse answer.
   */
  static instance(): Promise<Embedder | null> {
    loading ??= Embedder.load();
    return loading;
  }

  private static async load(): Promise<Embedder | null> {
    try {
      // Dynamically imported, always. Between them these packages are
      // megabytes, and nothing about the app shell may depend on a face check.
      const [tflite, tf] = await Promise.all([
        import("@tensorflow/tfjs-tflite/dist/tf-tflite.fesm.js"),
        import("@tensorflow/tfjs-core"),
        import("@tensorflow/tfjs-backend-cpu"),
      ]);

      // tfjs-core will not so much as hold a tensor without a registered
      // backend, and the error it gives — "No backend found in registry" —
      // arrives from `tensor4d`, nowhere near the import that was missing.
      // CPU is the right one: the only tensor here is a 112x112x3 staging
      // buffer handed straight to WASM, so WebGL would upload it to the GPU
      // and read it back for nothing.
      await tf.setBackend("cpu");
      await tf.ready();

      tflite.setWasmPath(wasmPath);
      const model = (await tflite.loadTFLiteModel(modelUrl)) as unknown as TFLiteModel;

      return new Embedder(model, tf);
    } catch (error) {
      console.error("Face model would not load", error);
      loading = null;
      return null;
    }
  }

  /**
   * Inference on an already-cropped 112x112 face.
   *
   * Separate from the cropping so the tensor arithmetic can be tested against a
   * synthetic image without a camera — which is how the parity harness runs
   * headless.
   */
  embed(face: Raster): number[] | null {
    if (face.width !== INPUT_SIZE || face.height !== INPUT_SIZE) return null;

    // (x - 127.5) / 128, RGB, NHWC. Feeding this model 0..1 instead produces a
    // plausible-looking vector that matches nothing — it is the single most
    // common way to get this wrong, and it never looks broken.
    const input = new Float32Array(INPUT_SIZE * INPUT_SIZE * 3);
    for (let i = 0, o = 0; i < INPUT_SIZE * INPUT_SIZE; i++) {
      const p = i * 4;
      input[o++] = (face.data[p] - 127.5) / 128;
      input[o++] = (face.data[p + 1] - 127.5) / 128;
      input[o++] = (face.data[p + 2] - 127.5) / 128;
    }

    try {
      const tensor = this.tf.tensor4d(input, [1, INPUT_SIZE, INPUT_SIZE, 3]);
      try {
        const output = this.model.predict(tensor) as {
          dataSync: () => Float32Array;
          dispose?: () => void;
        };
        // Copied out and let go at once: the face kiosk embeds all day long
        // in one page, and every undisposed output stayed in memory.
        const values = output.dataSync();
        output.dispose?.();
        const raw = Array.from(values);
        if (raw.length !== DESCRIPTOR_LENGTH) {
          console.error(`Face model returned ${raw.length} numbers, expected ${DESCRIPTOR_LENGTH}`);
          return null;
        }
        return l2Normalise(raw);
      } finally {
        tensor.dispose();
      }
    } catch (error) {
      console.error("Face inference failed", error);
      return null;
    }
  }
}

/**
 * Scales a vector to unit length.
 *
 * Cosine does not require it — `face_cosine` divides by both norms itself — but
 * sending unit vectors means every descriptor in the table is on one scale, so
 * a threshold means the same thing for everybody.
 *
 * A zero vector comes back as null rather than as zeros: that is what a failed
 * inference looks like, and storing it would be storing a face that matches
 * nothing at exactly the same distance.
 */
export function l2Normalise(v: number[]): number[] | null {
  let sum = 0;
  for (const x of v) sum += x * x;
  const norm = Math.sqrt(sum);
  if (!Number.isFinite(norm) || norm < 1e-6) return null;
  return v.map((x) => x / norm);
}

/** Cosine similarity, matching the server's `face_cosine`. */
export function cosine(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}
