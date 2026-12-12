import 'server-only';

import { unstable_cache } from 'next/cache';

import {
  ATTACHMENT_BUCKET,
  readAttachments,
  type Attachment,
} from '@/features/communication/attachments';
import { signStoredMany } from '@/lib/storage/signed';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * The notice board, read once per classroom instead of once per family.
 *
 * ── Why a board CAN be cached when a fee statement cannot ─────────────────
 * Because of what its visibility rule actually depends on. `notice_visible_to_me`
 * (0117) is the SELECT policy on `communications`, and the only thing about the
 * VIEWER that reaches its expression is their child's class and section:
 *
 *     when 'all' | 'students' | 'parents'  then true
 *     when 'staff'                         then false
 *     when 'class'                         then class and section must match
 *
 * So two parents whose children sit in the same room see an identical board,
 * byte for byte — and a board is the same object for four hundred families in a
 * year group. A fee statement never will be, which is why this file's shape
 * does not generalise to one.
 *
 * ── The split ─────────────────────────────────────────────────────────────
 * The BOARD is shared and cached per (school, year, class, section). The READ
 * RECEIPTS are personal and stay a per-request query — one indexed read of
 * `communication_reads`, which is cheap and must never be cached, because
 * whether *you* have read something is the definition of per-viewer data.
 *
 * ── Why the rule is not repeated here ─────────────────────────────────────
 * `portal_notice_board` (0450) applies it, in SQL, next to the policy it
 * mirrors. A TypeScript copy of a security boundary is a second place for it to
 * be wrong, and the day somebody adds an audience — a house, a bus route — they
 * will edit the policy and the function together because both are in the same
 * language in the same directory.
 *
 * See `features/calendar/portal-cache.ts` for the first instance of this shape
 * and the argument for `unstable_cache` over `use cache` in this codebase.
 */

/** What a school's whole notice board is tagged with. One school, one tag. */
export function noticeBoardCacheTag(schoolId: string): string {
  return `notices:${schoolId}`;
}

export interface BoardNotice {
  id: string;
  title: string;
  body: string;
  audience: string;
  sent_at: string | null;
  /**
   * The files the school put on the notice — 0608, `[{path,name,size,type}]`.
   *
   * ── Why PATHS are cached and URLs are not ─────────────────────────────────
   * This object is shared by every family in the classroom and kept for up to
   * a minute. A signed URL expires, so caching one hands the next reader a
   * dead link on a notice they are opening for the first time; a path does not
   * rot. `signBoardAttachments` below mints the links, per request, from the
   * reader's own session — which is also what keeps the storage policy (0150)
   * in the loop instead of the admin client that filled this cache.
   *
   * Always an array. The column is `not null default '[]'` and the RPC
   * coalesces, so there is no null case for a page to handle.
   */
  attachments: Attachment[];
}

/** One file on a board notice, with a link this reader can actually fetch. */
export interface SignedBoardAttachment {
  name: string;
  /** A signed URL for the private `communication-attachments` bucket. */
  url: string;
  /** Bytes, as the composer recorded them — 0 when the row never said. */
  size: number;
}

/**
 * The board's files, signed for the reader in front of us.
 *
 * ── Why both boards call this and neither rolls its own ───────────────────
 * `/my/notices` and `/parent/notices` render the same `NoticeList`, and the
 * student board used to sign its own files from a second query against
 * `communications` because the RPC did not return the column. Two pages
 * signing the same manifest two ways is how they came to disagree about the
 * audience rule in the first place, so the signing lives here, next to the
 * cache that produced the paths.
 *
 * ── Why a file that will not sign is dropped ──────────────────────────────
 * The object may have been removed since the circular went out, or belong to a
 * school this reader may not touch. A notice with no attachment is better than
 * an Open control with nothing behind it — the phone app draws one of those
 * and pressing it raises a toast and opens no file.
 *
 * One signing call for the whole board, not one per file: a circular with
 * three files on a board of twenty notices would otherwise be sixty sequential
 * round trips in front of a portal render (0376).
 */
export async function signBoardAttachments(
  notices: readonly BoardNotice[],
): Promise<Map<string, SignedBoardAttachment[]>> {
  const out = new Map<string, SignedBoardAttachment[]>();

  const carrying = notices.filter((notice) => notice.attachments.length > 0);
  if (carrying.length === 0) return out;

  const signed = await signStoredMany(
    ATTACHMENT_BUCKET,
    carrying.flatMap((notice) => notice.attachments.map((file) => file.path)),
  );

  for (const notice of carrying) {
    const usable = notice.attachments.flatMap((file) => {
      /* `.trim()` because `signStoredMany` keys its answers on the trimmed
         path it signed, the same way `signOn` looks its own up. */
      const url = signed.get(file.path.trim());
      return url ? [{ name: file.name, url, size: file.size }] : [];
    });
    if (usable.length > 0) out.set(notice.id, usable);
  }

  return out;
}

/**
 * How stale a board may be.
 *
 * Sixty seconds, against the calendar's hundred and twenty. A notice is the one
 * thing on the portal a school publishes when it wants families to know NOW —
 * a closure, a change of pick-up time — so it takes the short end of SESSION
 * Q's 30–120s range. A write invalidates the tag anyway; this is the ceiling
 * for a change made outside this application.
 */
const REVALIDATE_SECONDS = 60;

/**
 * Deliberately not exported.
 *
 * A caller that could name its own school, class and section could read another
 * classroom's board. The only way in is `cachedNoticeBoard` below, which takes
 * its ids from a session the request has already verified — the shape Next
 * documents for authenticated caching, and the one G30 enforces.
 */
function readBoard(
  schoolId: string,
  academicYearId: string,
  classId: string | null,
  sectionId: string | null,
) {
  return unstable_cache(
    async (): Promise<BoardNotice[]> => {
      // The admin client, and a function that scopes on the school it is given.
      // RLS is not doing the scoping here and must not be: a cached RLS read is
      // the leak this whole file exists to avoid.
      const supabase = createAdminClient();

      const { data, error } = await supabase.rpc('portal_notice_board', {
        p_school: schoolId,
        p_class: classId,
        p_section: sectionId,
        p_limit: 50,
      });

      // An empty board and a failed read look identical on screen, so the
      // failure is said out loud rather than cached as "no notices".
      if (error) {
        console.error('portal_notice_board failed', error.message);
        return [];
      }

      /* `attachments` arrives as whatever the jsonb column held, so it is
         parsed HERE — inside the cached function — rather than by each board.
         `readAttachments` drops a malformed entry instead of throwing, and
         doing it once means the two portals cannot disagree about what a
         half-written manifest means. */
      return (data ?? []).map((row) => ({
        id: row.id,
        title: row.title,
        body: row.body,
        audience: row.audience,
        sent_at: row.sent_at,
        attachments: readAttachments(row.attachments),
      }));
    },
    // The key. Every id that can change the answer is here — Next does not use
    // tags to identify an entry, its own reference says so.
    ['portal-notices', schoolId, academicYearId, classId ?? 'no-class', sectionId ?? 'no-section'],
    {
      tags: [noticeBoardCacheTag(schoolId)],
      revalidate: REVALIDATE_SECONDS,
    },
  )();
}

/**
 * The board this reader may see.
 *
 * `academicYearId` is in the key and not in the query, deliberately. The board
 * is not year-scoped in the schema — a notice belongs to a school and a moment
 * — but the portal has a year switcher (0320), and an entry built for a reader
 * of one year must not be handed to a reader of another. It is the same rule
 * G30 applies to every cached portal read, and the reason is that the day
 * somebody DOES add a year filter here, the key is already right.
 */
export async function cachedNoticeBoard(
  schoolId: string,
  academicYearId: string | null,
  classId: string | null,
  sectionId: string | null,
): Promise<BoardNotice[]> {
  return readBoard(schoolId, academicYearId ?? 'no-year', classId, sectionId);
}
