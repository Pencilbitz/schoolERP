import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';

import { SITE_HOST, SITE_URL } from '@/lib/seo';

/**
 * What a crawler is allowed to ask for.
 *
 * ── Why there was none, and what that cost ─────────────────────────────────
 * `https://www.schoolradar.in/robots.txt` answered **307 to /login** — the
 * middleware's public list had never heard of it, so the one file every crawler
 * fetches first was a redirect to a sign-in form. A robots.txt that redirects
 * is not a permissive robots.txt; the well-behaved crawlers treat the fetch as
 * failed and fall back to guessing. `/robots.txt` and `/sitemap.xml` are in
 * `PUBLIC_PREFIXES` in `lib/supabase/middleware.ts` now, and that line is load-
 * bearing for this file existing at all.
 *
 * ── Why it reads the Host header ───────────────────────────────────────────
 * Because the same application answers on every school's subdomain, and each
 * one of them serves this exact landing page to a signed-out visitor. Left
 * alone, `greenwood.schoolradar.in/` is a byte-identical copy of
 * `www.schoolradar.in/` — and a crawler that finds twenty copies of one page
 * across twenty hosts does not pick the one you wanted; it picks one, or it
 * discounts them all. The canonical URL on the page is the polite half of the
 * answer. This is the half that keeps a school's own address out of the index
 * altogether, which is what a school expects of its subdomain.
 *
 * The cost is that this route is dynamic rather than baked at build. For a file
 * fetched a handful of times a day by robots, that is not a cost worth
 * optimising, and the alternative — one static answer for every host — is the
 * bug above.
 */
export default async function robots(): Promise<MetadataRoute.Robots> {
  const requestHeaders = await headers();
  // Behind the CDN the public host is the forwarded one; `host` is whatever
  // terminated the connection. Same precedence `proxy.ts` uses.
  const host = requestHeaders.get('x-forwarded-host') ?? requestHeaders.get('host') ?? '';

  if (host.toLowerCase() !== SITE_HOST.toLowerCase()) {
    /**
     * A school's subdomain, the apex before its redirect, or a preview deploy.
     * None of them is a place to be indexed from. No sitemap either: naming one
     * here would invite exactly the crawl this is refusing.
     */
    return { rules: { userAgent: '*', disallow: '/' } };
  }

  return {
    rules: [
      {
        userAgent: '*',
        allow: ['/', '/founders', '/privacy', '/terms'],
        /**
         * Everything else is one school's data behind a login. A crawler can
         * never reach it — it has no session, and the middleware answers 307 —
         * but a 307 to `/login` is still a URL a crawler will record, retry and
         * report. Naming the doors here keeps them out of the crawl budget and
         * out of Search Console's "Page with redirect" pile, which is where a
         * small site's real pages get lost.
         *
         * `/login` itself is listed: it is reachable and it renders, so without
         * this line it is the page most likely to rank for the brand name — a
         * sign-in form as the first result for your own product.
         */
        disallow: [
          '/api/',
          '/login',
          '/forgot-password',
          '/activate',
          '/reset-password',
          '/auth/',
          '/dashboard',
          '/master',
          '/parent',
          '/my',
          '/setup',
          '/choose-school',
          '/apply',
          '/admission-login',
          '/pay',
          '/verify-sender',
        ],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
