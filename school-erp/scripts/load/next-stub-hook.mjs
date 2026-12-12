/**
 * Lets a load test import application modules that live inside Next.
 *
 * `scripts/ci/alias-hook.mjs` already answers `@/…` and the `server-only`
 * marker. What it does not answer is `next/headers`, which resolves only inside
 * Next's own bundler — and `lib/supabase/server.ts` imports it at the top of the
 * file for `createClient`, the request-scoped client. The load test uses
 * `createAdminClient` from the same file, which touches no cookies at all, so
 * the import is the entire obstacle.
 *
 * So it is answered with a stub whose functions THROW. Not with a fake cookie
 * jar: a stub that quietly returned an empty one would let a module that really
 * did need a request run against a session that does not exist, and the failure
 * would surface as "RLS returned nothing" three layers away.
 */
const STUBS = new Map([
  [
    'next/headers',
    'data:text/javascript,' +
      encodeURIComponent(
        "const outside = (name) => () => { throw new Error(`${name}() was called outside a request — this process is a worker, not a server.`); };" +
          'export const cookies = outside("cookies");' +
          'export const headers = outside("headers");' +
          'export const draftMode = outside("draftMode");',
      ),
  ],
  [
    'next/navigation',
    'data:text/javascript,' +
      encodeURIComponent(
        "export const redirect = (to) => { throw new Error(`redirect(${to}) outside a request — this process is a worker, not a server.`); };" +
          'export const notFound = () => { throw new Error("notFound() outside a request."); };' +
          'export const permanentRedirect = redirect;' +
          'export const RedirectType = { push: "push", replace: "replace" };',
      ),
  ],
  [
    'next/server',
    'data:text/javascript,' +
      encodeURIComponent(
        'export const after = (fn) => { void fn(); };' +
          'export class NextResponse {};',
      ),
  ],
]);

export function resolve(specifier, context, next) {
  const stub = STUBS.get(specifier);
  if (stub) return { url: stub, shortCircuit: true };
  return next(specifier, context);
}
