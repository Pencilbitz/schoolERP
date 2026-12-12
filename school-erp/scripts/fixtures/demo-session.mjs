/**
 * A genuinely signed-in Supabase client for the DEMO tenant.
 *
 * ── Why not the service role ────────────────────────────────────────────────
 * Half the fee module's reads carry no `school_id` filter — `fee_settings`,
 * `fee_types`, `fee_type_categories` and a dozen more are scoped by RLS and
 * nothing else. A service-role client bypasses RLS, so it would read those
 * across every tenant in the project and a seeded fee card would quietly carry
 * another school's heads. A fixture that lies about the figures is worse than
 * no fixture.
 *
 * ── Why a magic link ────────────────────────────────────────────────────────
 * DEMO's admin password is not recorded anywhere. The service role can mint a
 * one-time token for the account without touching it: no password is set, no
 * password is reset, and nothing about the account changes. Note `type: 'email'`
 * on `verifyOtp` — `'magiclink'` is rejected there, which is not obvious.
 *
 * Needs the environment loaded first:  set -a; . ./.env.local; set +a
 */
import { createClient } from '@supabase/supabase-js';

/*
  `admin@gmail.com` belongs to more than one tenant and its session resolves to
  the DEV school, not DEMO (0343 — the school is a claim on the session now, not
  a column on the profile). `FIXTURE_STAFF` names a different login where a
  script needs a session inside a particular tenant; DEMO's own staff are
  teachers, e.g. `demo@gmail.com`.
*/
const EMAIL = process.env.FIXTURE_STAFF || 'admin@gmail.com';

/** `schools.code = 'DEMO'` — the tenant the team actually browses. */
export const DEMO_SCHOOL_ID = '823f00d4-8f79-40c7-bcf2-837285bd0b6e';

let client = null;

export async function demoClient() {
  if (client) return client;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !anon || !service) {
    throw new Error('fixture: source .env.local first (set -a; . ./.env.local; set +a)');
  }

  const admin = createClient(url, service, { auth: { persistSession: false } });
  const { data: link, error: linkError } = await admin.auth.admin.generateLink({
    type: 'magiclink',
    email: EMAIL,
  });
  if (linkError) throw new Error(`fixture: generateLink — ${linkError.message}`);

  const signedIn = createClient(url, anon, { auth: { persistSession: false } });
  const { data, error } = await signedIn.auth.verifyOtp({
    email: EMAIL,
    token: link.properties.email_otp,
    type: 'email',
  });
  if (error) throw new Error(`fixture: verifyOtp — ${error.message}`);

  client = signedIn;
  client.userId = data.user.id;
  return client;
}

/**
 * A signed-in PARENT client, for the portal's own print paths.
 *
 * ── Why the harness needed a second login ───────────────────────────────────
 * The family's report card (`my-report-card.ts`) reads through doors gated on
 * `guardian_student_ids()` and `parent_results` — 0358, 0567 — and a staff
 * session holds neither, so `demoClient()` cannot exercise a single line of it.
 * The portal is where that document is handed over, and until 0567 it was five
 * axes short of the office's copy with nothing able to prove it either way.
 *
 * A password rather than a magic link: DEMO's four parent logins are `.local`
 * addresses that take `Parent@12345`, so no token has to be minted and nothing
 * about the account changes.
 */
const PARENTS = {
  /** Deepak Agarwal — two children, the only fixture that renders the switcher. */
  'adm0001f@demo.parent.local': 'Parent@12345',
  '9000000045@demo.parent.local': 'Parent@12345',
  '9000000068@demo.parent.local': 'Parent@12345',
  'fam006m@demo.parent.local': 'Parent@12345',
};

let parent = null;

export async function parentClient(email = 'adm0001f@demo.parent.local') {
  if (parent) return parent;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) {
    throw new Error('fixture: source .env.local first (set -a; . ./.env.local; set +a)');
  }

  const password = PARENTS[email];
  if (!password) throw new Error(`fixture: no parent login on file for ${email}`);

  const signedIn = createClient(url, anon, { auth: { persistSession: false } });
  const { data, error } = await signedIn.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`fixture: parent signIn — ${error.message}`);

  parent = signedIn;
  parent.userId = data.user.id;
  return parent;
}
