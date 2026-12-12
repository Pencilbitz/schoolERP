'use client';

import { createClient } from '@/lib/supabase/client';

/**
 * Putting a picture into a template from the editor itself.
 *
 * ── What was missing ───────────────────────────────────────────────────────
 * The surface loads CKEditor's `ImageUpload` plugin and never gave it an
 * adapter. CKEditor treats that as "uploads are configured" — the toolbar
 * offers Insert image, drag-and-drop is accepted, a paste of a screenshot is
 * accepted — and then every one of them fails, because `FileRepository` has no
 * `createUploadAdapter` to hand the file to. So the only way a crest or a
 * signature ever reached a design was to upload it somewhere else first and
 * paste the URL, and the three affordances that look like they do it for you
 * did nothing.
 *
 * ── Why the browser uploads directly ───────────────────────────────────────
 * The same path the block designer's picture field has always used: the
 * `logos` bucket, with the browser's own session, so RLS decides. Routing the
 * bytes through a server action instead would mean base64 through a form post
 * and a function memory limit measured against a photograph.
 *
 * ── Why the path is tenant-prefixed and timestamped ────────────────────────
 * `logos` is PUBLIC. The prefix keeps one school's uploads out of another's
 * listing, and the timestamp is what defeats the CDN cache — `upsert` alone
 * replaces the object and leaves every rendered card pointing at the old one.
 */
export interface UploadedImage {
  url: string;
}

const BUCKET = 'logos';

/** The shape CKEditor's `FileRepository` expects of an adapter. */
export interface CkUploadAdapter {
  upload: () => Promise<{ default: string }>;
  abort?: () => void;
}

export interface CkFileLoader {
  file: Promise<File | null>;
}

/**
 * An adapter factory bound to one school.
 *
 * Returns the public URL under `default`, which is the key CKEditor reads for
 * the `src` it writes into the document.
 */
export function makeUploadAdapter(schoolId: string, folder = 'template') {
  return (loader: CkFileLoader): CkUploadAdapter => ({
    async upload() {
      const file = await loader.file;
      if (!file) throw new Error('No file to upload.');

      /*
        Refused here rather than by the bucket, so the message names the limit
        instead of being a 413 with no sentence in it. Eight megabytes is well
        past any crest or scanned signature and still inside the request cap.
      */
      if (file.size > 8 * 1024 * 1024) {
        throw new Error('That picture is larger than 8 MB. Save it smaller and try again.');
      }
      if (!file.type.startsWith('image/')) {
        throw new Error('That file is not a picture.');
      }

      const supabase = createClient();
      const extension = (file.name.split('.').pop() || 'png').toLowerCase().slice(0, 8);
      const path = `${schoolId}/${folder}-${Date.now()}.${extension}`;

      const { error } = await supabase.storage
        .from(BUCKET)
        .upload(path, file, { upsert: true, cacheControl: '3600', contentType: file.type });

      // CKEditor shows the message of whatever this throws, so it has to be a
      // sentence rather than a provider code.
      if (error) throw new Error(`The picture could not be uploaded. ${error.message}`);

      const {
        data: { publicUrl },
      } = supabase.storage.from(BUCKET).getPublicUrl(path);

      return { default: publicUrl };
    },
  });
}
