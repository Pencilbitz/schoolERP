/**
 * Which file set a message carries, as one string.
 *
 * ── Why this is its own module ──────────────────────────────────────────────
 * The same reason `routing-policy.ts` is separate from `routing.ts`: this reads
 * nothing and can therefore be tested on its own, while both of its callers —
 * the drain and `attachments.ts` — pull in a storage client and `server-only`.
 * A rule worth pinning should not need the world imported to pin it.
 *
 * ── What it is for ─────────────────────────────────────────────────────────
 * The outbox turns one campaign into one row per recipient (0480), so four
 * hundred parents are four hundred rows naming the SAME 2 MB circular. The drain
 * downloads a set once per pass and attaches it from memory; this is the key it
 * remembers it under. Get the key wrong and the saving disappears silently —
 * nothing breaks, the queue just downloads eight hundred megabytes.
 */

/** Only the path matters: name, size and type are labels on the same object. */
export interface Keyed {
  path: string;
}

export function attachmentKey(attachments: Keyed[]): string {
  return (
    attachments
      .map((file) => file.path)
      /**
       * Sorted, so two rows of one campaign share an entry even when their lists
       * were built in a different order — `readAttachments` preserves whatever
       * order the composer wrote, and a re-queued row need not match it.
       */
      .sort()
      /**
       * Joined on a newline rather than a comma. A storage path may contain a
       * comma, and `['a,b'].join(',')` and `['a','b'].join(',')` are the same
       * string — two different campaigns sharing one cache entry, which is the
       * one failure here that would send the wrong file to a parent.
       *
       * Supabase Storage keys cannot contain a newline, so this separator cannot
       * be forged from inside a path.
       */
      .join('\n')
  );
}
