/**
 * Resolves this project's `@/…` import alias for scripts run under plain Node.
 *
 * The CI guards call application modules directly — that is the point of them,
 * since a rule proven against a copy of the code proves nothing about the code.
 * `tsconfig`'s path alias is a compiler fiction that Node knows nothing about,
 * so anything importing `@/lib/format` fails to resolve outside Next's bundler.
 * This is the smallest possible bridge: rewrite the prefix, add the extension
 * TypeScript lets authors omit, and hand back to the default resolver.
 */
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * A filesystem PATH, not a URL pathname.
 *
 * `new URL(...).pathname` percent-encodes, so a checkout under a directory with
 * a space in it — `/Users/…/Deepak Personal/SchoolRadar` — yields
 * `/Users/…/Deepak%20Personal/src/`, every `statSync` below misses, and the
 * specifier falls through to the default resolver as `Cannot find package
 * '@/lib'`. That reads as a broken guard rather than as the encoding it is, and
 * it took out every `--import ./scripts/ci/alias-register.mjs` guard at once.
 */
const SRC = fileURLToPath(new URL('../../src/', import.meta.url));

/**
 * `server-only` is not a package here — Next resolves it internally, and its
 * whole job is to fail a build that pulls a server module into a client bundle.
 * A CI guard is neither, so the import is answered with an empty module rather
 * than left to fail resolution. Without this, the marker at the top of a file is
 * enough to make that file untestable, which would push every guard back onto
 * the copies this hook exists to avoid.
 */
const MARKERS = new Set(['server-only', 'client-only']);

export function resolve(specifier, context, next) {
  if (MARKERS.has(specifier)) return { url: 'data:text/javascript,', shortCircuit: true };
  if (!specifier.startsWith('@/')) return next(specifier, context);

  const base = join(SRC, specifier.slice(2));
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
    // A FILE, not merely something at that path. `@/lib/audit` is a directory
    // with an `index.ts` in it, and answering with the directory is an
    // `ERR_UNSUPPORTED_DIR_IMPORT` under Node's ESM resolver — which reads as
    // "this module cannot be tested" rather than as the missing extension it
    // actually is. The `/index.ts` candidate below is what such a specifier
    // wants, and it is never reached while the bare path counts as a hit.
    if (statSync(candidate, { throwIfNoEntry: false })?.isFile()) {
      return next(pathToFileURL(candidate).href, context);
    }
  }
  return next(specifier, context);
}
