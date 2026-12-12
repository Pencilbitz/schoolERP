import 'server-only';

import { createClient } from '@/lib/supabase/server';

/**
 * Turning a stored document reference into something a browser can fetch.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * The document buckets were `public` (0394), which in Supabase means served to
 * anybody at all with no session and no policy evaluation. They now hold
 * children's birth certificates behind row-level security instead, and a
 * private object is reached through a signed URL.
 *
 * So the database stores the PATH — `<school_id>/<student_id>/photo-…jpg` —
 * and this signs it at the moment a page or a document is built. Storing the
 * signed URL instead would be the obvious shortcut and the wrong one: a signed
 * URL expires, and a child's photograph would turn into a broken image an hour
 * after somebody uploaded it.
 *
 * ── Why signed URLs and not a proxy route ──────────────────────────────────
 * An authenticating `/api/files/…` proxy is the other standard answer and it
 * cannot be used here. Identity cards and report cards are rendered by handing
 * HTML to headless Chrome through `page.setContent()`, which carries no
 * cookies — every `<img>` in that document is fetched anonymously. A signed URL
 * carries its own authority in the query string and works; a proxy demanding a
 * session would render every card with a broken photograph.
 */

/** Only the corner of a Supabase client this module touches. */
type StorageCapableClient = {
  storage: {
    from: (bucket: string) => {
      createSignedUrl: (
        path: string,
        expiresIn: number,
      ) => Promise<{ data: { signedUrl: string } | null; error: unknown }>;
      createSignedUrls: (
        paths: string[],
        expiresIn: number,
      ) => Promise<{
        // `signedUrl` is nullable in the client's own types: the call reports a
        // per-object failure in the row rather than throwing, and that row
        // carries no link. The loop below checks it.
        data: { path: string | null; signedUrl: string | null }[] | null;
        error: unknown;
      }>;
    };
  };
};

/** An hour. Longer than any page lives, shorter than a link is worth stealing. */
const DEFAULT_TTL_SECONDS = 60 * 60;

/**
 * A value that is already a URL is handed back untouched.
 *
 * Nothing in the database holds one — the columns were empty when 0394 ran, and
 * it was checked across every text and jsonb column before the buckets were
 * flipped. This is here so that a row written by an older client, or restored
 * from a backup taken before the change, degrades to "the old link" rather than
 * to a signing call that fails and renders nothing.
 */
function isAlreadyUrl(value: string): boolean {
  return value.startsWith('http://') || value.startsWith('https://') || value.startsWith('data:');
}

/** One reference. Null in, null out — every caller has optional photographs. */
export async function signStored(
  bucket: string,
  value: string | null | undefined,
  ttlSeconds = DEFAULT_TTL_SECONDS,
): Promise<string | null> {
  const path = value?.trim();
  if (!path) return null;
  if (isAlreadyUrl(path)) return path;

  const supabase = await createClient();
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, ttlSeconds);
  // A refusal is not an error worth throwing: the object may have been removed,
  // or belong to a school this caller may not read. A missing photograph is a
  // blank avatar, not a broken page.
  return error ? null : (data?.signedUrl ?? null);
}

/**
 * Many references, in ONE round trip.
 *
 * The roll, the fee counter and the identity-card picker each render a list of
 * people with a photograph apiece. Signing those one at a time would put
 * seventy-odd sequential calls in front of a page that used to do none — which
 * is exactly the round-trip problem 0376 was written to remove. `createSignedUrls`
 * takes the whole list.
 *
 * Returns a map keyed by the ORIGINAL stored value, so a caller can look up
 * whatever it already holds without tracking indexes.
 */
export async function signStoredMany(
  bucket: string,
  values: readonly (string | null | undefined)[],
  ttlSeconds = DEFAULT_TTL_SECONDS,
): Promise<Map<string, string>> {
  return signStoredManyOn(await createClient(), bucket, values, ttlSeconds);
}

/**
 * The same, against a client the caller already holds.
 *
 * The publication sweep runs on a service-role client with no request behind it
 * — there are no cookies to build a session client from, and the whole point of
 * that path is that it acts for a school nobody is signed into. It signs with
 * the client it was handed.
 */
export async function signStoredManyOn(
  client: StorageCapableClient,
  bucket: string,
  values: readonly (string | null | undefined)[],
  ttlSeconds = DEFAULT_TTL_SECONDS,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();

  const paths: string[] = [];
  for (const value of values) {
    const path = value?.trim();
    if (!path) continue;
    if (isAlreadyUrl(path)) {
      out.set(path, path);
      continue;
    }
    if (!paths.includes(path)) paths.push(path);
  }
  if (paths.length === 0) return out;

  const { data, error } = await client.storage.from(bucket).createSignedUrls(paths, ttlSeconds);
  if (error || !data) return out;

  for (const row of data) {
    // `createSignedUrls` answers positionally and reports per-object failures
    // in the row rather than throwing, so a single removed file does not cost
    // the rest of the list its photographs.
    if (row.signedUrl && row.path) out.set(row.path, row.signedUrl);
  }
  return out;
}

/**
 * The common shape: a list of records carrying a stored reference, each of
 * which should come out holding a usable URL instead.
 *
 * ```ts
 * const students = await signOn('student-docs', rows, 'photo_url');
 * ```
 */
export async function signOn<T extends Record<string, unknown>, K extends keyof T & string>(
  bucket: string,
  rows: readonly T[],
  key: K,
  ttlSeconds = DEFAULT_TTL_SECONDS,
): Promise<T[]> {
  const signed = await signStoredMany(
    bucket,
    rows.map((row) => row[key] as string | null | undefined),
    ttlSeconds,
  );
  return rows.map((row) => {
    const stored = (row[key] as string | null | undefined)?.trim();
    if (!stored) return { ...row };
    return { ...row, [key]: signed.get(stored) ?? null };
  });
}
