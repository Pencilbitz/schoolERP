/**
 * Where a ticket's files live, and how a path is built.
 *
 * A PLAIN module — no `'use client'`, no `server-only` — because both sides read
 * it: the browser builds the path it uploads to, and the server action builds the
 * same path to write the `ticket_attachments` row. It exports constants and
 * string functions and nothing else, so it can be imported from either.
 *
 * ── The third segment is an access rule, not a tidy-up ─────────────────────
 * `internal/` versus `f/` is what migration 0548's storage policy reads to
 * decide whether the person asking may have the bytes. A file attached to an
 * internal note must not be reachable by the family who raised the ticket, and
 * the row-level policy on `ticket_attachments` only hides the ROW. Putting the
 * two kinds in two folders is what makes storage itself enforce it.
 *
 * Change either segment name here and 0548's policy stops matching, which fails
 * closed — an upload is refused rather than quietly becoming readable.
 */

export const HELPDESK_BUCKET = 'helpdesk-attachments';

/** 25 MB, matching the bucket's own `file_size_limit` (0657). */
export const MAX_TICKET_FILE_BYTES = 25 * 1024 * 1024;

/**
 * What the bucket accepts, as an `accept` attribute.
 *
 * Any kind of file since 0657 lifted the bucket's `allowed_mime_types`. An
 * empty `accept` lets the browser's picker show every file; the size ceiling
 * above is the only guard left, and the bucket's `file_size_limit` is the rule
 * behind it.
 */
export const TICKET_FILE_ACCEPT = '';

/**
 * A filename storage will accept, and a person can still read.
 *
 * Supabase rejects a key with a control character or a leading dot, and a path
 * separator inside the name would silently create a folder. The extension is
 * preserved because it is what the browser uses to pick an icon and what a clerk
 * reads to know whether it is the PDF or the photograph.
 */
export function safeFileName(name: string): string {
  const cleaned = name
    .normalize('NFKD')
    .replace(/[^\w.\- ]+/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s_]+/, '')
    .trim();
  return (cleaned || 'file').slice(-120);
}

/**
 * `<school>/<ticket>/f/<random>-<name>` — or `internal/` for an agent-only file.
 *
 * The random prefix is not security; it stops two people uploading `photo.jpg`
 * on the same ticket from overwriting each other, which `upsert: false` would
 * otherwise turn into a failed upload with a confusing message.
 */
export function ticketFilePath(opts: {
  schoolId: string;
  ticketId: string;
  fileName: string;
  internal?: boolean;
}): string {
  const folder = opts.internal ? 'internal' : 'f';
  const token = Math.random().toString(36).slice(2, 10);
  return `${opts.schoolId}/${opts.ticketId}/${folder}/${token}-${safeFileName(opts.fileName)}`;
}

/** "184 KB", "2.3 MB" — for a row in the attachment list. */
export function fileSizeLabel(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Why an upload was refused, in the words the person who picked the file needs. */
export function fileProblem(file: { name: string; size: number; type: string }): string | null {
  if (file.size === 0) return `${file.name} is empty.`;
  if (file.size > MAX_TICKET_FILE_BYTES) {
    return `${file.name} is larger than 25 MB. Please attach a smaller copy.`;
  }
  return null;
}
