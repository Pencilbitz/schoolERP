/**
 * Where a leave application's documents live, and how a path is built.
 *
 * A PLAIN module — no `'use client'`, no `server-only` — because both sides
 * read it: the browser builds the path it uploads to, and the server action
 * builds the same path to write the `leave_attachments` row. It exports
 * constants and string functions and nothing else, so either may import it.
 *
 * ── The second segment is an access rule, not a tidy-up ────────────────────
 * `staff/` versus `student/` is what migration 0593's storage policy reads to
 * decide WHICH predicate answers for the bytes. A staff request id must never
 * be judged by the student rule, and the row-level policy on
 * `leave_attachments` only protects the ROW. Putting the two kinds in two
 * folders is what makes storage itself enforce it.
 *
 * Change either segment name here and 0593's policy stops matching, which
 * fails closed — the upload is refused rather than quietly becoming readable.
 */

export const LEAVE_BUCKET = 'leave-docs';

/** 10 MB, matching the bucket's own `file_size_limit`. */
export const MAX_LEAVE_FILE_BYTES = 10 * 1024 * 1024;

/**
 * How many documents one application may carry.
 *
 * Not a database rule — nothing refuses the eleventh — but a form that lets
 * somebody queue forty scans is a form that times out on a school's uplink and
 * loses the application with it. The cap is on the picker, where it can be
 * explained.
 */
export const MAX_LEAVE_FILES = 10;

/**
 * What the bucket accepts, as an `accept` attribute and as a guard.
 *
 * Stated in both places on purpose. The browser list is a courtesy — it stops
 * somebody picking a 40 MB video and waiting for it to fail — and the bucket's
 * `allowed_mime_types` is the rule, because a signed-in caller holds the anon
 * key and can reach the Storage API without going through any screen of ours.
 *
 * Narrower than the help desk's: a certificate is a PDF, a photograph or a
 * letter. Spreadsheets and plain text are not proof of anything.
 */
export const LEAVE_FILE_ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.heic,.doc,.docx';

export const LEAVE_FILE_MIME = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  // A certificate photographed on an iPhone is a HEIC. Refusing it produces a
  // phone call to the office, not a JPEG.
  'image/heic',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

/** Which half of the module a document belongs to — and the path segment. */
export type LeaveKindFolder = 'staff' | 'student';

/**
 * A filename storage will accept, and a person can still read.
 *
 * Supabase rejects a key with a control character or a leading dot, and a path
 * separator inside the name would silently create a folder. The extension is
 * preserved because it is what the browser uses to pick an icon and what a
 * clerk reads to know whether it is the PDF or the photograph.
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
 * `<school>/<staff|student>/<request>/<random>-<name>`.
 *
 * The random prefix is not security; it stops two documents called `scan.pdf`
 * on the same application from overwriting each other, which `upsert: false`
 * would otherwise turn into a failed upload with a confusing message.
 */
export function leaveFilePath(opts: {
  schoolId: string;
  kind: LeaveKindFolder;
  requestId: string;
  fileName: string;
}): string {
  const token = Math.random().toString(36).slice(2, 10);
  return `${opts.schoolId}/${opts.kind}/${opts.requestId}/${token}-${safeFileName(opts.fileName)}`;
}

/** "184 KB", "2.3 MB" — for a row in the document list. */
export function fileSizeLabel(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Why a document was refused, in the words the person who picked it needs. */
export function fileProblem(file: { name: string; size: number; type: string }): string | null {
  if (file.size === 0) return `${file.name} is empty.`;
  if (file.size > MAX_LEAVE_FILE_BYTES) {
    return `${file.name} is larger than 10 MB. Please attach a smaller copy.`;
  }
  // An empty `type` happens with some Android file pickers; the bucket is the
  // authority, so a blank one is allowed through rather than refused here.
  if (file.type && !LEAVE_FILE_MIME.has(file.type)) {
    return `${file.name} is not a kind of file this accepts — attach a PDF, a photograph or a document.`;
  }
  return null;
}
