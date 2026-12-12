/**
 * The request scope a server action believes it is running inside.
 *
 * Kept in its own module, with no Next imports, so both the loader hook
 * (`next-request-hook.mjs`) and the test scripts can reach the SAME
 * AsyncLocalStorage instance. Two copies of it would defeat the whole point:
 * the hook would write into one store and the caller would read the other.
 *
 * It is AsyncLocalStorage and not a module-level variable because the point of
 * this harness is CONCURRENCY — several simulated staff, in two tenants, with
 * different cookies, in flight at the same time. A shared mutable jar would
 * hand one teacher another school's session halfway through an await, which is
 * the exact class of bug the harness exists to look for.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

export const requestStore = new AsyncLocalStorage();

/** A cookie jar with the `next/headers` surface the app actually uses. */
export function makeCookieJar(initial = {}) {
  const jar = new Map(Object.entries(initial));
  return {
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    get: (name) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    has: (name) => jar.has(name),
    set: (name, value) => {
      if (typeof name === 'object') jar.set(name.name, name.value);
      else jar.set(name, value);
    },
    delete: (name) => jar.delete(name),
    toString: () => [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
  };
}

/** Run `fn` as if inside one HTTP request carrying `cookies`. */
export function withRequest(cookies, fn) {
  return requestStore.run({ cookies, headers: new Map(), revalidated: [] }, fn);
}

export function currentRequest() {
  const store = requestStore.getStore();
  if (!store) {
    throw new Error(
      'A server-only module asked for the request scope outside withRequest() — ' +
        'wrap the call, or the action will run with no session at all.',
    );
  }
  return store;
}
