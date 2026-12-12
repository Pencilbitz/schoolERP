/**
 * Types for the one build of tfjs-tflite that a bundler can actually load.
 *
 * The package's `module` field points at `dist/index.js`, which does
 * `import * as tfliteWebAPIClient from '../tflite_web_api_client'` — a module
 * that does not exist on disk, because in the shipped bundles that code is
 * inlined. Node ignores the problem by resolving `main` instead
 * (`dist/tf-tflite.node.js`, bundled and self-contained), which is why the
 * headless parity gate worked from day one and the first browser build failed
 * with `Module not found: Can't resolve '../tflite_web_api_client'`.
 *
 * So `embedder.ts` imports `dist/tf-tflite.fesm.js` by path — the bundled ESM
 * build, self-contained, and the one the package's own `jsdelivr`/`unpkg`
 * fields point browsers at. It ships no `.d.ts`, hence this file.
 *
 * Only the two functions this pipeline uses are declared. The rest of the
 * surface is task-library helpers for image classification and question
 * answering, which have no business here.
 */
declare module "@tensorflow/tfjs-tflite/dist/tf-tflite.fesm.js" {
  /** Where the self-hosted WASM lives. Must be set before the first load. */
  export function setWasmPath(path: string): void;

  export interface TFLiteModel {
    predict(input: unknown): unknown;
  }

  export function loadTFLiteModel(
    model: string | ArrayBuffer,
    options?: { numThreads?: number },
  ): Promise<TFLiteModel>;
}
