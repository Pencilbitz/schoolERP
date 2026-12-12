/**
 * Stands in for `@/lib/supabase/server` in fixture scripts.
 *
 * The real one binds to a request's cookies, which a seed does not have. This
 * hands back the signed-in DEMO client instead, so application modules that
 * `await createClient()` run against the tenant under exactly the RLS the app
 * runs under.
 */
import { demoClient, parentClient } from './demo-session.mjs';

/*
  `FIXTURE_PARENT` switches the whole script to a family session — the portal's
  own print paths (`my-report-card.ts`) are gated on `parent_results` and a
  guardian link, which the staff login does not carry. Set it to a login email,
  or to `1` for the showcase parent.
*/
export async function createClient() {
  const asParent = process.env.FIXTURE_PARENT;
  if (!asParent) return demoClient();
  return asParent === '1' ? parentClient() : parentClient(asParent);
}

export function createAdminClient() {
  throw new Error(
    'fixture: the service role bypasses RLS, which is the only tenant scope on half the fee reads',
  );
}
