/**
 * What a downloaded file is CALLED.
 *
 * ── The whole point of this module ─────────────────────────────────────────
 * A parent uploads `IMG_20260902_114233.jpg`. Four hundred parents upload four
 * hundred files with names like that, a third of them identical, and the office
 * is then supposed to work out whose birth certificate is whose. That is the
 * job this feature exists to remove — so every file that leaves here is named
 * after the CHILD it belongs to:
 *
 *     Arjun_Kumar_ADM1042_VI-A.pdf
 *
 * ── Why the name is built here and not written into storage ────────────────
 * Because it is not a property of the bytes. The child moves from VI-A to VI-B
 * in January; a name baked into the object at upload would then assert a class
 * the child is not in, and there is no moment at which anything would notice.
 * The name is a property of the child AT THE MOMENT OF DOWNLOAD, so it is
 * derived at the moment of download.
 *
 * ── Why this is a PLAIN module ─────────────────────────────────────────────
 * No `'server-only'`, because three sides need the identical answer: the ZIP
 * builder names its entries with it, the Excel export writes those same names
 * into the file column, and the responses table on screen shows them so a clerk
 * can match the sheet to the folder by eye. If any two of those disagreed, the
 * feature's whole promise would quietly stop holding.
 *
 * The server-side half — signing, downloading, zipping — lives in `files.ts`.
 */

export interface FileOwner {
  studentName: string;
  admissionNo: string | null;
  /** The class AS ISSUED — `parent_form_recipients.class_at_issue`. */
  className: string | null;
}

/**
 * Make one path segment safe on every filesystem the office might use.
 *
 * Windows refuses `\ / : * ? " < > |`, macOS dislikes a leading dot, and a
 * comma in a filename breaks the one thing a clerk will inevitably do with a
 * folder of these — paste the list into a spreadsheet. Anything outside
 * `A-Za-z0-9` and a couple of safe separators becomes an underscore.
 *
 * Non-Latin names survive as best they can: a name written entirely in Tamil
 * reduces to nothing here, which is why `buildDownloadName` falls back to the
 * admission number rather than producing a file called `_.pdf`.
 */
export function safeSegment(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .normalize('NFKD')
    // Strip combining marks, so "José" becomes "Jose" rather than "Jos_".
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_.-]+|[_.-]+$/g, '');
}

/** `.pdf` from `scan.final.pdf`; empty when the name carries no extension. */
export function extensionOf(name: string): string {
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(name.trim());
  return match ? `.${match[1].toLowerCase()}` : '';
}

export interface NameParts {
  owner: FileOwner;
  /** The question the file was uploaded against — only used to disambiguate. */
  questionLabel?: string | null;
  /** The name the parent's device gave it; supplies the extension. */
  originalName: string;
  /** 1-based, and only appended when the same child sent more than one file. */
  index?: number;
  /** True when this child has several files in this download. */
  disambiguate?: boolean;
}

/**
 * `Arjun_Kumar_ADM1042_VI-A.pdf`, and what to do when that is not enough.
 *
 * The three-part name is unique per child per form — which is exactly right for
 * a form with ONE upload question, and the common case. It stops being unique
 * the moment a form asks for two documents, or lets a parent attach three
 * photographs to one question. Rather than always carrying a suffix nobody
 * needs, the suffix appears only when the download actually contains a
 * collision: `_Birth_Certificate`, then `_2` if even that repeats.
 */
export function buildDownloadName(parts: NameParts): string {
  const { owner, questionLabel, originalName, index, disambiguate } = parts;

  const pieces = [
    safeSegment(owner.studentName),
    safeSegment(owner.admissionNo),
    safeSegment(owner.className),
  ].filter(Boolean);

  if (disambiguate) {
    // Trimmed hard: a question label is a sentence ("Please upload the child's
    // birth certificate"), and a 90-character filename inside a ZIP is its own
    // kind of unusable.
    const label = safeSegment(questionLabel).slice(0, 40).replace(/_+$/, '');
    if (label) pieces.push(label);
    if (index && index > 1) pieces.push(String(index));
  }

  // Every part was non-Latin or missing. The admission number is the last thing
  // that identifies the child; failing that, the parent's own filename.
  const stem = pieces.join('_') || safeSegment(owner.admissionNo) || safeSegment(originalName) || 'attachment';
  return `${stem}${extensionOf(originalName)}`;
}
