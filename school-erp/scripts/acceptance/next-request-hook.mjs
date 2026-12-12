/**
 * Makes the real server actions runnable under plain Node, INSIDE a request.
 *
 * `scripts/load/next-stub-hook.mjs` already stubs `next/headers` — but with
 * functions that throw, because a worker has no request. This harness is the
 * opposite case: it wants to call `promoteStudents`, `saveClassWithSections`
 * and `collectFee` exactly as a browser would, so that the Zod schema, the
 * `requirePage()` grant check, RLS under the caller's own JWT and the RPC all
 * run. That needs a request scope, not the absence of one.
 *
 * So `cookies()` resolves to a real jar from `request-context.mjs`, scoped per
 * async task. Everything else Next owns is answered with the narrowest honest
 * stub:
 *
 *   * `revalidatePath` / `revalidateTag` — recorded, not performed. There is no
 *     render cache here. Recording them is not decoration: an action that
 *     forgets to revalidate is a real bug class, and the harness can assert on
 *     the list.
 *   * `redirect()` — throws a tagged error, which is what Next itself does. An
 *     action that redirects on success is not a failure, so callers unwrap it.
 *   * `after()` — runs the callback inline and awaits it, so work an action
 *     defers is still exercised rather than silently dropped.
 *
 * The `@/…` alias and the `server-only` marker are left to
 * `scripts/ci/alias-hook.mjs`, which already does both.
 */
import { statSync } from 'node:fs';
import { extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const CONTEXT = new URL('./request-context.mjs', import.meta.url).href;

const mod = (source) => 'data:text/javascript,' + encodeURIComponent(source);

const STUBS = new Map([
  [
    'next/headers',
    mod(`
      import { currentRequest } from ${JSON.stringify(CONTEXT)};
      export const cookies = async () => currentRequest().cookies;
      export const headers = async () => ({
        get: (name) => currentRequest().headers.get(String(name).toLowerCase()) ?? null,
        has: (name) => currentRequest().headers.has(String(name).toLowerCase()),
        entries: () => currentRequest().headers.entries(),
        forEach: (fn) => currentRequest().headers.forEach(fn),
      });
      export const draftMode = async () => ({ isEnabled: false });
    `),
  ],
  [
    'next/cache',
    mod(`
      import { requestStore } from ${JSON.stringify(CONTEXT)};
      const record = (kind) => (...args) => {
        const store = requestStore.getStore();
        if (store) store.revalidated.push(kind + ':' + args.join(','));
      };
      export const revalidatePath = record('path');
      export const revalidateTag = record('tag');
      export const unstable_cache = (fn) => fn;
      export const unstable_noStore = () => {};
      export const cacheLife = () => {};
      export const cacheTag = () => {};
      export const expirePath = record('path');
      export const expireTag = record('tag');
      // Next 16 additions. Absent here, the IMPORT fails — which reads as a
      // broken feature module rather than as the missing stub it is.
      export const updateTag = record('tag');
      export const refresh = record('refresh');
      export const cacheComponents = () => {};
    `),
  ],
  [
    'next/navigation',
    mod(`
      export const redirect = (to) => {
        const error = new Error('NEXT_REDIRECT:' + to);
        error.digest = 'NEXT_REDIRECT;push;' + to + ';307;';
        error.redirectTo = to;
        throw error;
      };
      export const permanentRedirect = redirect;
      export const notFound = () => {
        const error = new Error('NEXT_NOT_FOUND');
        error.digest = 'NEXT_HTTP_ERROR_FALLBACK;404';
        throw error;
      };
      export const RedirectType = { push: 'push', replace: 'replace' };
      export const useRouter = () => { throw new Error('useRouter() is client-only.'); };
      export const usePathname = () => '/';
      export const useSearchParams = () => new URLSearchParams();
    `),
  ],
  [
    'next/server',
    mod(`
      export const after = (fn) => Promise.resolve().then(() => (typeof fn === 'function' ? fn() : fn));
      export class NextResponse {
        constructor(body, init) { this.body = body; this.init = init; }
        static json(data, init) { const r = new NextResponse(data, init); r.status = init?.status ?? 200; return r; }
      }
      export class NextRequest extends Request {}
      export const connection = async () => {};
    `),
  ],
]);

/**
 * Relative TypeScript imports, which Node's ESM resolver will not complete.
 *
 * `scripts/ci/alias-hook.mjs` adds the extension for `@/…` specifiers only.
 * Application modules import their neighbours relatively — `./year-scope`,
 * `../fees/arrears` — and under plain Node those are ERR_MODULE_NOT_FOUND,
 * because ESM has no extension search. TypeScript lets the author omit it, so
 * every file in the tree does.
 *
 * Without this, the harness can only reach modules whose entire import graph
 * happens to be alias-qualified, which is almost none of them: one relative
 * import eight files deep takes the whole stage out, and it reads as a broken
 * application rather than as the resolver gap it is.
 */
function relativeCandidate(specifier, context) {
  if (!specifier.startsWith('.') || extname(specifier)) return null;
  if (!context.parentURL?.startsWith('file:')) return null;

  const base = fileURLToPath(new URL(specifier, context.parentURL));
  for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}.js`]) {
    if (statSync(candidate, { throwIfNoEntry: false })?.isFile()) return pathToFileURL(candidate).href;
  }
  return null;
}

export function resolve(specifier, context, next) {
  const stub = STUBS.get(specifier);
  if (stub) return { url: stub, shortCircuit: true };

  const relative = relativeCandidate(specifier, context);
  if (relative) return next(relative, context);

  return next(specifier, context);
}
