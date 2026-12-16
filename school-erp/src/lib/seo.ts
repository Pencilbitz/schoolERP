/**
 * What a search engine and a link preview are told about this product.
 *
 * ── Why this is a module and not three copies of the same object ───────────
 * Only four addresses on this deployment are meant to be found by a stranger:
 * `/`, `/privacy`, `/terms`, and the sitemap that lists them. Everything else
 * is somebody's school. Those four have to agree with each other about the
 * canonical host, the site name and the preview card, because the two readers
 * that matter check exactly that: a crawler compares the canonical it was given
 * with the address it fetched, and a scraper compares `og:url` with the link it
 * was handed. Two files disagreeing by a `www.` is how a page gets dropped from
 * an index for duplicating itself.
 */

import type { Metadata } from 'next';

import { BRAND_COMPANY } from '@/lib/brand';
import { TENANT_DOMAIN } from '@/lib/tenant-host';

/**
 * The one address these pages are canonically at.
 *
 * ── Why `www.` and not the apex ────────────────────────────────────────────
 * Because the deployment answers on `www.` and redirects the apex to it:
 *
 *   $ curl -sI https://<domain>
 *   HTTP/2 308
 *   location: https://www.<domain>/
 *
 * A canonical URL that points at a 308 is a canonical pointing somewhere other
 * than where the content is, and a sitemap full of redirects is the most
 * common reason a small site's pages sit in "Discovered – currently not
 * indexed" for months. The host named here must be the host that answers 200.
 *
 * ── Why it is not derived from `TENANT_DOMAIN` ─────────────────────────────
 * `TENANT_DOMAIN` is the apex that schools' subdomains hang off — a routing
 * fact. Which of the apex and `www.` the CDN actually serves is a DNS fact, and
 * pasting a `www.` in front of the other one is a guess that is wrong the day a
 * deployment stops redirecting. So this is its own setting, with today's
 * production value as the default. If the redirect above ever changes
 * direction, change `NEXT_PUBLIC_SITE_URL` — nothing else on this page moves.
 */
export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL?.trim() || `https://www.${TENANT_DOMAIN}`
).replace(/\/+$/, '');

/** The same value as a `URL`, which is what `metadataBase` wants. */
export const SITE_ORIGIN = new URL(SITE_URL);

/** The host a crawler must have asked for to be reading the canonical copy. */
export const SITE_HOST = SITE_ORIGIN.host;

export const SITE_NAME = BRAND_COMPANY;

/** The company, which structured data asks for by name. See `BRAND_COMPANY`. */
export const SITE_PUBLISHER = BRAND_COMPANY;

/**
 * The preview card.
 *
 * A committed PNG under `public/` rather than a generated `opengraph-image`
 * route, for two reasons that are both about who fetches it. A generated route
 * lives at `/opengraph-image`, which has no file extension — so it is inside
 * `proxy.ts`'s matcher and would have to be added to the middleware's public
 * list or be answered with a 307 to `/login`, which is how a link preview
 * silently becomes a login page. And the scrapers that fetch it (Slack,
 * WhatsApp, X) give up quickly; a static file off the CDN is the one thing
 * certain to be there in time. Regenerate with
 * `node scripts/icons/generate-brand-icons.mjs`.
 */
export const OG_IMAGE = {
  url: '/og.png',
  width: 1200,
  height: 630,
  alt: 'VisionBitz — smarter schools, one intelligent ecosystem.',
} as const;

/**
 * Everything a public page needs beyond its own title and description.
 *
 * ── Why this returns a whole object instead of being set once in the layout ─
 * Next merges metadata between segments **shallowly**: a page that declares its
 * own `openGraph` REPLACES the layout's rather than adding to it. So a layout
 * that carries the card and pages that each add `openGraph.title` would publish
 * three cards with no image on them — and nothing would report it, because a
 * card is only wrong on somebody else's website. Each page therefore builds its
 * whole card, from here, in one call.
 *
 * `path` is the page's address, and it does double duty: it is the canonical
 * link AND `og:url`. They are the same fact and a scraper penalises them
 * disagreeing.
 */
export function publicPageMetadata({
  path,
  title,
  description,
  keywords,
}: {
  path: string;
  title: string;
  description: string;
  /**
   * Search terms this page is answering.
   *
   * Google has ignored `<meta name="keywords">` since 2009 and this will not
   * move a ranking on its own — it is here because Bing and several Indian
   * ad/discovery crawlers still read it, and because writing the list down
   * forces the title and the body copy to be checked against the words people
   * actually type. Those two DO decide the ranking.
   *
   * Keep it to terms the page genuinely answers. A keyword the content does
   * not support is the oldest way to look like spam.
   */
  keywords?: readonly string[];
}): Metadata {
  const url = new URL(path, SITE_URL).toString();

  return {
    /**
     * `absolute` because the root layout sets `template: '%s · SchoolDemo'`,
     * and these titles already end in the product's name. Without it the
     * landing page went out as "SchoolDemo — school administration for Indian
     * schools · SchoolDemo", which is the whole brand twice inside Google's
     * ~60-character cut.
     */
    title: { absolute: title },
    description,
    ...(keywords?.length ? { keywords: [...keywords] } : {}),
    alternates: { canonical: url },
    /**
     * The public pages are the only indexable ones on the deployment, and they
     * say so here rather than inheriting: the root layout's `noindex` is the
     * correct default for every other address in this application, and it is
     * deliberately not weakened to let these three through.
     */
    robots: {
      index: true,
      follow: true,
      googleBot: {
        index: true,
        follow: true,
        'max-image-preview': 'large',
        'max-snippet': -1,
      },
    },
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      locale: 'en_IN',
      url,
      title,
      description,
      images: [OG_IMAGE],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [OG_IMAGE.url],
    },
  };
}
