/**
 * Answers `./thing` with `./thing.ts`, the way TypeScript and Next do.
 *
 * ── Why this was needed ─────────────────────────────────────────────────────
 * `scripts/ci/alias-hook.mjs` resolves `@/…` specifiers and adds the extension.
 * It does not touch RELATIVE ones, because nothing had needed it: the guards
 * import a module by its alias and the modules they reach happened to do the
 * same. `features/fees/student-fee-data.ts` does not — it reaches its
 * neighbours as `./year-scope`, which is legal TypeScript and is not legal
 * Node ESM, so the fee register could not be imported by any script at all.
 *
 * The failure reads as `ERR_MODULE_NOT_FOUND` naming a file that plainly
 * exists, which is the same misleading shape the space in this checkout's path
 * used to produce — and the reason this is a named hook with a comment rather
 * than a line somebody adds twice.
 *
 * Only fires when the specifier has no extension and the `.ts`/`.tsx` beside it
 * is a real file, so it cannot shadow a genuine `.js` or a package.
 */
import { statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL, URL } from 'node:url';

export function resolve(specifier, context, next) {
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) {
    return next(specifier, context);
  }
  if (/\.[cm]?[jt]sx?$/.test(specifier) || !context.parentURL) {
    return next(specifier, context);
  }

  // `fileURLToPath`, never `new URL(...).pathname` — the latter percent-encodes
  // and this checkout lives under a directory with a space in its name.
  const base = fileURLToPath(new URL(specifier, context.parentURL));

  for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
    if (statSync(candidate, { throwIfNoEntry: false })?.isFile()) {
      return next(pathToFileURL(candidate).href, context);
    }
  }
  return next(specifier, context);
}
