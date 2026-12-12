import 'server-only';

import JSZip from 'jszip';

import { createClient } from '@/lib/supabase/server';
import type { ParentFormUpload } from '@/types/database';
import { buildDownloadName, extensionOf, type FileOwner } from './naming';

/**
 * Reading the uploaded files back out — signing one, or zipping all of them.
 *
 * The NAMING lives next door in `naming.ts`, which is a plain module because
 * the client table and the Excel writer need the same answer this does. See its
 * header for why a file is named at download rather than at upload.
 */

export const UPLOAD_BUCKET = 'parent-form-uploads';

/** Short, because a signed link here is followed immediately by a download. */
const LINK_TTL_SECONDS = 60 * 5;

export { buildDownloadName, extensionOf, safeSegment } from './naming';
export type { FileOwner, NameParts } from './naming';

/* -------------------------------------------------------------------------- */
/* One file                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * A short-lived link that downloads under the child's name.
 *
 * Supabase's `download` option sets `Content-Disposition: attachment` with this
 * filename, so the rename happens in the browser without the bytes passing
 * through the Next server at all.
 */
export async function signedDownloadUrl(
  path: string,
  downloadName: string,
): Promise<string | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.storage
    .from(UPLOAD_BUCKET)
    .createSignedUrl(path, LINK_TTL_SECONDS, { download: downloadName });
  if (error || !data) return null;
  return data.signedUrl;
}

/* -------------------------------------------------------------------------- */
/* All of them at once                                                        */
/* -------------------------------------------------------------------------- */

export interface ZipEntry {
  upload: ParentFormUpload;
  owner: FileOwner;
  questionLabel: string | null;
}

export interface ZipResult {
  buffer: Buffer;
  /** How many files made it in. */
  included: number;
  /**
   * The ones that did not, by download name.
   *
   * Reported rather than thrown. A single unreadable object — an upload that
   * was interrupted, an object an administrator removed from the bucket by hand
   * — must not cost the office the other three hundred and ninety-nine files.
   * The same rule `communication/attachments.ts` sends campaigns under.
   */
  skipped: string[];
}

/**
 * Every uploaded file on a form, in one ZIP, each named after its child.
 *
 * ── Why files are grouped per child before naming ──────────────────────────
 * The suffix rules in `buildDownloadName` need to know whether a child has one
 * file in this download or four. That is a property of the SET, not of the
 * file, so the set is grouped first and named second.
 *
 * ── Why it is built in memory ──────────────────────────────────────────────
 * The bucket caps an object at 10 MB and a form is answered by one school. A
 * streaming archiver would be the right call at a hundred times this size and
 * is a great deal more machinery than a school of four hundred needs; if a form
 * ever produces a ZIP too large to hold, the honest fix is to offer it per
 * class rather than to stream a two-gigabyte download to somebody's laptop.
 */
export async function zipFormUploads(entries: ZipEntry[]): Promise<ZipResult> {
  const supabase = await createClient();
  const zip = new JSZip();
  const skipped: string[] = [];
  let included = 0;

  // Group by child, so a child with several files gets disambiguated names and
  // a child with one gets the clean three-part name.
  const byOwner = new Map<string, ZipEntry[]>();
  for (const entry of entries) {
    const key = `${entry.owner.admissionNo ?? ''}|${entry.owner.studentName}`;
    const bucket = byOwner.get(key);
    if (bucket) bucket.push(entry);
    else byOwner.set(key, [entry]);
  }

  // Guards against two different children reducing to the same safe name —
  // transliteration collapses more than most people expect.
  const used = new Set<string>();

  for (const group of byOwner.values()) {
    const disambiguate = group.length > 1;

    for (const [i, entry] of group.entries()) {
      let name = buildDownloadName({
        owner: entry.owner,
        questionLabel: entry.questionLabel,
        originalName: entry.upload.name,
        index: i + 1,
        disambiguate,
      });

      if (used.has(name)) {
        const ext = extensionOf(name);
        const stem = ext ? name.slice(0, -ext.length) : name;
        let n = 2;
        while (used.has(`${stem}_${n}${ext}`)) n += 1;
        name = `${stem}_${n}${ext}`;
      }
      used.add(name);

      const { data, error } = await supabase.storage.from(UPLOAD_BUCKET).download(entry.upload.path);
      if (error || !data) {
        skipped.push(name);
        continue;
      }

      zip.file(name, Buffer.from(await data.arrayBuffer()));
      included += 1;
    }
  }

  const buffer = await zip.generateAsync({
    type: 'nodebuffer',
    // A ZIP of JPEGs and PDFs is already compressed; level 9 would spend real
    // CPU to save almost nothing. This is a container, not a compressor.
    compression: 'DEFLATE',
    compressionOptions: { level: 1 },
  });

  return { buffer: buffer as Buffer, included, skipped };
}
