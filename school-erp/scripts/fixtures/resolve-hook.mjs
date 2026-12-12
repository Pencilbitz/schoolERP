/**
 * Swaps the request-bound modules a fixture script cannot satisfy.
 *
 * Chained ahead of `scripts/ci/alias-hook.mjs`, which would otherwise resolve
 * `@/lib/supabase/server` to the real cookie-bound module. See `register.mjs`
 * for why the registration order reads backwards.
 */
const HERE = new URL('.', import.meta.url);

const SWAPS = new Map([
  ['@/lib/supabase/server', new URL('supabase-server-stub.mjs', HERE).href],
  ['next/headers', new URL('next-stub.mjs', HERE).href],
  ['next/cache', new URL('next-stub.mjs', HERE).href],
  ['next/navigation', new URL('next-stub.mjs', HERE).href],
  ['next/server', new URL('next-stub.mjs', HERE).href],
]);

export function resolve(specifier, context, next) {
  const swap = SWAPS.get(specifier);
  if (swap) return { url: swap, shortCircuit: true };
  return next(specifier, context);
}
