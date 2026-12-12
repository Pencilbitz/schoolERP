import { redirect } from 'next/navigation';

/**
 * The repeat-offender report and the repeat-offender list ran the same query and differed only in chrome; both are now the Repeat Offenders tab.
 *
 * A redirect rather than a deletion: this address is in bookmarks, in the
 * sidebar of anyone still holding a stale bundle, and in whatever emails a head
 * of discipline has already sent. The query string is carried across intact, so
 * a link to a filtered view still arrives filtered.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const next = new URLSearchParams({ tab: 'offenders' });

  for (const [key, value] of Object.entries(params)) {
    const first = Array.isArray(value) ? value[0] : value;
    // The destination's own tab wins — a stale `?tab=` on an old address must
    // not send the reader somewhere this route does not mean.
    if (first && !next.has(key)) next.set(key, first);
  }

  redirect(`/discipline?${next.toString()}`);
}
