import type { MetadataRoute } from 'next';

import { SITE_URL } from '@/lib/seo';

/**
 * The four addresses on this deployment a stranger is meant to find.
 *
 * ── Why it is hand-written and not generated from the route tree ───────────
 * Because the route tree is about four hundred addresses and all but these
 * four are one school's data. A generated sitemap here would not be a bigger
 * sitemap; it would be a list of URLs that answer 307, which is the fastest way
 * to teach a crawler that this site's sitemap is not worth reading.
 *
 * ── `lastModified` is the document date, not `new Date()` ──────────────────
 * A sitemap whose every entry claims to have changed at the moment it was
 * fetched is a sitemap that has said nothing. These are the dates printed on
 * the pages themselves ("Last updated 18 September 2026" on both documents), so
 * the file agrees with what a reader sees. Change them WITH the page — that is
 * the whole contract this field has.
 */
const LEGAL_UPDATED = new Date('2026-09-18');

/**
 * The day `/founders` was published, and the day the bios on it were supplied.
 *
 * Its own date rather than `LEGAL_UPDATED`, because it is not one of the legal
 * documents and will not change when they are next revised. The contract on
 * this field is the one stated above: move it WITH the page.
 */
const FOUNDERS_UPDATED = new Date('2026-11-30');

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      url: `${SITE_URL}/`,
      lastModified: LEGAL_UPDATED,
      changeFrequency: 'monthly',
      priority: 1,
    },
    {
      /**
       * `monthly` like the landing page rather than `yearly` like the
       * documents: this is the page that changes when a founder's title,
       * portrait or wording does, which is a different cadence from a privacy
       * policy. Priority sits above the legal pages and below the front door —
       * it is a page a stranger is meant to read, not one they are meant to
       * land on.
       */
      url: `${SITE_URL}/founders`,
      lastModified: FOUNDERS_UPDATED,
      changeFrequency: 'monthly',
      priority: 0.6,
    },
    {
      url: `${SITE_URL}/privacy`,
      lastModified: LEGAL_UPDATED,
      changeFrequency: 'yearly',
      priority: 0.5,
    },
    {
      url: `${SITE_URL}/terms`,
      lastModified: LEGAL_UPDATED,
      changeFrequency: 'yearly',
      priority: 0.5,
    },
  ];
}
