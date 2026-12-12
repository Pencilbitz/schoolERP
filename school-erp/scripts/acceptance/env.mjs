/** `.env.local` without a loader dependency, plus the two clients. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const ENV_PATH = fileURLToPath(new URL('../../.env.local', import.meta.url));

export const E = Object.fromEntries(
  readFileSync(ENV_PATH, 'utf8')
    .split('\n')
    .filter((line) => line.includes('=') && !line.trimStart().startsWith('#'))
    .map((line) => {
      const i = line.indexOf('=');
      return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
    }),
);

// The app's own modules read these off `process.env` through `@/lib/env`.
for (const [key, value] of Object.entries(E)) process.env[key] ??= value;

export const SUPABASE_URL = E.NEXT_PUBLIC_SUPABASE_URL;
export const PROJECT_REF = new URL(SUPABASE_URL).hostname.split('.')[0];

export const admin = createClient(SUPABASE_URL, E.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

/** A fresh anon client — one per simulated person, never shared. */
export const anonClient = () =>
  createClient(SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
