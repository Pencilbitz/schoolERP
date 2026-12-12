/**
 * A picture in a PUBLIC bucket is stored as its path, and addressed at read time.
 *
 * ── Why not the URL ────────────────────────────────────────────────────────
 * `schools.logo_url` used to hold what `getPublicUrl()` returned — the whole
 * address, project host included. When the database moved from Sydney to
 * Mumbai the files were copied across at the same paths, but every stored URL
 * still named the Sydney host, and once that project was deleted its hostname
 * stopped resolving at all. Demo's crest broke everywhere — the rail, the
 * dashboard, sign-in — while the file sat intact one host over. A browser with
 * the old image still cached kept showing it, so it looked intermittent.
 *
 * A path does not know which project it lives in, so it survives the next move.
 * The address is built here from `NEXT_PUBLIC_SUPABASE_URL`, the same variable
 * every client in the app is built from.
 *
 * ── Rows written before the change ─────────────────────────────────────────
 * 0625 rewrites the stored URLs to paths, but nothing here depends on it having
 * run: a stored public-object URL for the same bucket — this project or any
 * earlier one — is reduced to its path and re-addressed. That is what lets the
 * code ship ahead of the migration, and what keeps a row restored from an old
 * backup working. A URL that is NOT a Supabase public object of this bucket (a
 * school that pasted a CDN link) is handed back exactly as stored.
 *
 * The private buckets are `signed.ts`; this is only for buckets that are
 * public by design, where an unsigned address is the right answer.
 */

/** The public buckets whose paths are stored in table columns. */
export type PublicBucket = 'logos';

const PUBLIC_OBJECT = '/storage/v1/object/public/';

const isAbsolute = (value: string) => /^https?:\/\//i.test(value);

/**
 * The path inside `bucket` that a stored value names, or null.
 *
 * Accepts a bare path (what is written now) or a public-object URL for the
 * same bucket on any host (what used to be written). Null for an empty value
 * and for a URL that is not one of this bucket's objects.
 */
export function storagePathOf(bucket: PublicBucket, stored: string | null | undefined): string | null {
  const value = stored?.trim();
  if (!value) return null;
  if (!isAbsolute(value)) return value.replace(/^\/+/, '') || null;

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const prefix = `${PUBLIC_OBJECT}${bucket}/`;
  if (!url.pathname.startsWith(prefix)) return null;
  try {
    return decodeURIComponent(url.pathname.slice(prefix.length)) || null;
  } catch {
    return null;
  }
}

/**
 * The address a browser — or the PDF renderer, which carries no cookies —
 * fetches the stored picture from. Null when nothing is stored.
 *
 * `base` defaults to this deployment's Supabase project and is a parameter
 * only so a test can pin it.
 */
export function publicStorageUrl(
  bucket: PublicBucket,
  stored: string | null | undefined,
  base: string | undefined = process.env.NEXT_PUBLIC_SUPABASE_URL,
): string | null {
  const value = stored?.trim();
  if (!value) return null;

  const path = storagePathOf(bucket, value);
  if (!path || !base) return isAbsolute(value) ? value : null;

  const encoded = path.split('/').map(encodeURIComponent).join('/');
  return `${base.replace(/\/+$/, '')}${PUBLIC_OBJECT}${bucket}/${encoded}`;
}
