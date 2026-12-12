import 'server-only';

import { unstable_cache } from 'next/cache';

import { createAdminClient } from '@/lib/supabase/server';
import type { PortalCatalogueRow } from '@/features/library/portal/portal-book-search';
import type { LibraryDigitalResourceType } from '@/types/database';

/**
 * The library shelf, read once for a whole school instead of once per family.
 *
 * ── Which half of this page is shared ─────────────────────────────────────
 * `/parent/library` makes three reads, and only one of them is about the child:
 *
 *     library_portal_summary(student_id)   what THIS child has borrowed — personal
 *     vw_library_book_catalogue            the school's shelf — identical for all
 *     library_digital_resources            the school's uploads — identical for all
 *
 * The catalogue is the expensive one: up to two thousand rows out of a view
 * that joins books to their copies to count what is available, fetched again
 * for every parent who opens the page. Two families in the same school get
 * byte-identical rows. That is the shape SESSION Q settled on with the calendar
 * — cache the school's half, apply the child's half per request — and this is
 * the same pattern with a bigger payload behind it.
 *
 * ── What is NOT cached, deliberately ──────────────────────────────────────
 * The child's summary, because it is the child's. And the signed URLs for the
 * digital files: they expire, and a cached entry outliving its URLs would hand
 * every later reader a set of dead links. The paths are cached; the signatures
 * are minted per request by the caller, which is where they already were.
 *
 * ── How the leak is prevented ─────────────────────────────────────────────
 * The shape Next documents for authenticated caching, and the one G30
 * (`npm run ci:cachekeys`) enforces: identity resolved OUTSIDE the cache, ids
 * passed IN so they become the key, and the read done with the ADMIN client
 * scoping explicitly on `school_id` — never the cookie client, whose rows are
 * whatever the first caller's JWT happened to allow.
 *
 * Note that `library_digital_resources` was read WITHOUT a school filter before
 * this file, relying on RLS to scope it. Under the admin client RLS does not
 * apply, so the filter here is not optional — it is the scoping.
 */

/** Everything a school's shelf is tagged with. One school, one tag. */
export function libraryCacheTag(schoolId: string): string {
  return `library:${schoolId}`;
}

/*
 * The catalogue row type belongs to the screen that renders it — a type-only
 * import, so nothing crosses the client boundary at runtime (G2).
 */
export type { PortalCatalogueRow } from '@/features/library/portal/portal-book-search';

export interface PortalDigitalResource {
  id: string;
  title: string;
  description: string | null;
  /** The schema's own enum — the screen uses it as a map key. */
  resource_type: LibraryDigitalResourceType;
  file_path: string | null;
  file_name: string | null;
  external_url: string | null;
  created_at: string;
}

/**
 * How stale a shelf may be.
 *
 * Ninety seconds. A librarian adds a title and every family sees it inside a
 * minute and a half; a loan changes `available_copies`, which is the only
 * fast-moving number here, and being one copy out for that long is a smaller
 * fault than the page being slow for everybody. A write can invalidate the tag
 * to close the window entirely.
 */
const REVALIDATE_SECONDS = 90;

/**
 * The school's shelf and its uploads, cached together.
 *
 * Deliberately NOT exported: a caller that could name its own school id could
 * read another school's shelf. The only way in is `cachedSchoolLibrary`, which
 * takes its ids from a session it has already verified.
 */
function readSchoolLibrary(schoolId: string, academicYearId: string) {
  return unstable_cache(
    async (): Promise<{ catalogue: PortalCatalogueRow[]; resources: PortalDigitalResource[] }> => {
      // The admin client, scoped by hand. RLS is not doing the scoping here and
      // must not be: a cached RLS read is the leak this file exists to avoid.
      const supabase = createAdminClient();

      const [{ data: catalogue }, { data: resources }] = await Promise.all([
        supabase
          .from('vw_library_book_catalogue')
          .select('id, title, authors, book_code, category_name, total_copies, available_copies')
          .eq('school_id', schoolId)
          .eq('status', 'active')
          .is('archived_at', null)
          .order('title')
          .limit(2000),
        supabase
          .from('library_digital_resources')
          .select(
            'id, title, description, resource_type, file_path, file_name, external_url, created_at',
          )
          .eq('school_id', schoolId)
          .order('created_at', { ascending: false }),
      ]);

      return {
        catalogue: (catalogue ?? []) as PortalCatalogueRow[],
        resources: (resources ?? []) as PortalDigitalResource[],
      };
    },
    // The key. Both ids belong here rather than only in `tags`, because Next
    // does not use tags to identify an entry — its own reference says so.
    ['portal-library', schoolId, academicYearId],
    {
      tags: [libraryCacheTag(schoolId)],
      revalidate: REVALIDATE_SECONDS,
    },
  )();
}

/**
 * The shelf for a school, for a reader whose session has already been checked.
 *
 * The year is in the key for the same reason the calendar's is: the portal has
 * a year switcher (0320), and an entry built for one year's reader must not be
 * served to another's. The shelf does not vary by year today; the key is what
 * stops that being an accident waiting for the first person to make it vary.
 */
export async function cachedSchoolLibrary(
  schoolId: string,
  academicYearId: string | null,
): Promise<{ catalogue: PortalCatalogueRow[]; resources: PortalDigitalResource[] }> {
  return readSchoolLibrary(schoolId, academicYearId ?? 'no-year');
}
