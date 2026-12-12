import { permanentRedirect } from 'next/navigation';

/**
 * The panel's previous address.
 *
 * Every operator screen lived under `/console` until the prefix became
 * `/master`. This catch-all forwards the whole tail rather than dumping every
 * old link on the overview page: a ticket that says "see
 * /console/tenants/<id>/subscription" still opens that tenant's subscription,
 * which is the only version of this redirect worth having.
 *
 * `permanentRedirect` (308) so browsers and crawlers stop asking. The route is
 * allowed through the middleware's super-admin gate for the same reason — see
 * `inLegacyPanel` in `lib/supabase/middleware.ts`.
 */
export default async function ConsoleRedirect({
  params,
}: {
  params: Promise<{ rest?: string[] }>;
}): Promise<never> {
  const { rest } = await params;
  const tail = rest?.length ? `/${rest.map(encodeURIComponent).join('/')}` : '';
  permanentRedirect(`/master${tail}`);
}
