import { permanentRedirect } from 'next/navigation';

/**
 * Houses moved to `/settings/houses` when they grew a screen of their own.
 *
 * The old address stays because it was the Settings link for the whole of this
 * project's life, and it is in browser histories, bookmarks and at least one
 * printed handover note. `permanentRedirect` rather than a deleted route: a 404
 * on a path that worked yesterday reads as a broken product, and a redirect
 * costs one hop exactly once per bookmark.
 */
export default function AcademicStructurePage() {
  permanentRedirect('/settings/houses');
}
