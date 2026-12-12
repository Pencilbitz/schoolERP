/**
 * Environment validation, without a schema library.
 *
 * ── Why zod is not imported here ───────────────────────────────────────────
 * This module is reached from `lib/supabase/client.ts`, which the chat presence
 * provider in the dashboard layout imports — so whatever it depends on lands in
 * the CLIENT chunk shared by every route in the product.
 *
 * `import { z } from 'zod'` resolves to `zod/v4/classic/external.js`, and line
 * 14 of that file is `export * as locales from '../locales/index.js'`: the
 * error messages for some forty languages, plus the JSON-Schema converter.
 * Turbopack did not shake the namespace re-export out, so 277KB of German,
 * Finnish, Croatian and Uzbek validation strings were downloaded on every page
 * load — to check that two environment variables are present.
 *
 * The checks below are the same three assertions written out. They are worth
 * keeping (a missing Supabase URL should break the boot, not surface later as an
 * opaque fetch error) and they are not worth a dependency: three `if`s, the same
 * messages, and nothing to tree-shake.
 *
 * If a genuinely schema-shaped need appears here later, put it behind a
 * server-only module rather than reaching for zod in this file — the import
 * graph above is the constraint, not the library.
 */

/** Throws with `message` unless `value` is a non-empty string. */
function required(value: string | undefined, message: string): string {
  if (typeof value !== 'string' || value.length === 0) throw new Error(message);
  return value;
}

/**
 * Read as literal `process.env.X` lookups — Next.js inlines these at build time
 * only when they are written out statically.
 */
const supabaseUrl = required(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  'NEXT_PUBLIC_SUPABASE_URL must be a valid URL',
);

try {
  // Parsed rather than pattern-matched: the one thing that matters is that the
  // Supabase client can build request URLs from it, and that is exactly what
  // `new URL` tests.
  new URL(supabaseUrl);
} catch {
  throw new Error('NEXT_PUBLIC_SUPABASE_URL must be a valid URL');
}

export const publicEnv = {
  NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: required(
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    'NEXT_PUBLIC_SUPABASE_ANON_KEY is required',
  ),
};

/** Server-only secrets. Never import this from a client component. */
export function serverEnv() {
  return {
    SUPABASE_SERVICE_ROLE_KEY: required(
      process.env.SUPABASE_SERVICE_ROLE_KEY,
      'SUPABASE_SERVICE_ROLE_KEY is required',
    ),
  };
}

/** Firebase Cloud Messaging — optional; push is simply disabled when unset. */
export function firebaseWebConfig() {
  const cfg = {
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
    authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
  };
  const vapidKey = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY;
  const complete = Object.values(cfg).every(Boolean) && Boolean(vapidKey);
  return complete
    ? { enabled: true as const, config: cfg as Required<typeof cfg>, vapidKey: vapidKey! }
    : { enabled: false as const };
}
