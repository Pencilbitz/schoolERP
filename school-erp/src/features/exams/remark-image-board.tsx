'use client';

import { Image as ImageIcon, Loader2, Upload } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { REMARK_IMAGE_BUCKET } from '@/features/exams/marks-schema';
import { saveRemarkImage } from '@/features/exams/remarks-actions';
import { compressImage } from '@/lib/images/compress';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

/**
 * The board for a commentary field whose answer is a picture — 0367's fourth
 * type, which had nowhere to be filled at all.
 *
 * ── What was missing ──────────────────────────────────────────────────────
 * A school could DEFINE "A glimpse of my family" as an `image` field on
 * Settings → Report card commentary, and the card could print it as
 * `$!cs_myfamily`, and the designer would put an `<img>` in a ruled frame for
 * it. But every path that filled a remark excluded image fields —
 * `.neq('field_type', 'image')` on the editor, and again on the importer — so
 * the only thing a school could do with one was create it. The card printed a
 * frame that could never hold anything.
 *
 * ── Why this is a board of cards and not a table row per child ────────────
 * The thing being reviewed is a picture. A teacher filling forty of these is
 * checking that the right drawing is against the right child, and that check
 * is made by looking — a 40-row table with a thumbnail in a cell makes it by
 * scrolling. So the roll is a grid of faces-sized frames with the name under
 * each, which is also what the printed page will look like.
 *
 * ── Why it compresses before uploading ────────────────────────────────────
 * A phone photograph of a child's drawing is 4 MB and prints at 45 mm. Forty
 * of them is a 160 MB upload over a school's connection for something a report
 * card renders at a few hundred pixels. `photos/bulk-upload` made the same
 * bargain for the same reason; the long edge is capped at 1400 here rather
 * than 900, because a drawing carries detail a face does not.
 */

/** More generous than an ID photo: a drawing has detail a face does not. */
export const REMARK_IMAGE_COMPRESSION = { maxEdge: 1400, maxBytes: 320 * 1024, quality: 0.86 };

/** What this screen refuses to even decode. */
const MAX_SOURCE_BYTES = 30 * 1024 * 1024;

export interface RemarkImageRow {
  studentId: string;
  name: string;
  rollNo: number | null;
  admissionNo: string | null;
  /** The current picture, or null when nothing has been filed. */
  url: string | null;
  version: number | null;
}

/**
 * Compress, upload to the child's own bucket, and file the address.
 *
 * Exported because the bulk dialog does exactly this for every matched file,
 * and two implementations would be two answers to what a commentary picture is
 * named and where it lives.
 */
export async function uploadRemarkImage(input: {
  file: File;
  schoolId: string;
  studentId: string;
  examId: string;
  remarkKey: string;
}): Promise<{ url: string } | { error: string }> {
  const { file, schoolId, studentId, examId, remarkKey } = input;

  if (file.size > MAX_SOURCE_BYTES) {
    return { error: `${(file.size / 1024 / 1024).toFixed(1)} MB — too large to read.` };
  }

  try {
    const compressed = await compressImage(file, REMARK_IMAGE_COMPRESSION);
    const supabase = createClient();

    /*
      A fresh path every time. The bucket is public and CDN-cached, so
      overwriting one key would leave yesterday's drawing on the card until the
      cache expired — and the previous version of the remark still points at
      the old address, which is the whole point of keeping versions.
    */
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const path = `${schoolId}/${studentId}/commentary-${remarkKey}-${stamp}.jpg`;

    const { error } = await supabase.storage
      .from(REMARK_IMAGE_BUCKET)
      .upload(path, compressed.blob, { contentType: 'image/jpeg' });

    /*
      Named for the step, because the two failures below read identically and
      mean opposite things: "row-level security" from the bucket is a session
      that cannot upload, and the same words from the save are a remark the
      assessment will not accept. A school reading one sentence has no way to
      tell them apart, and neither did this screen.
    */
    if (error) return { error: `the picture could not be stored — ${error.message}` };

    const saved = await saveRemarkImage({
      exam_id: examId,
      student_id: studentId,
      remark_type: remarkKey,
      // The path — `student-docs` is private since 0394.
      image_url: path,
    });

    // The file is in the bucket and nothing points at it. Harmless — an
    // unreferenced object costs storage and nothing else — and far better than
    // deleting it and then failing to say why the upload did not stick.
    if (!saved.ok) return { error: `the picture uploaded but was not filed — ${saved.error}` };

    /*
      The board shows the picture the moment it lands, so it needs something a
      browser can fetch — and the bucket is private. Signed here, client-side,
      under the uploader's own session: the policy that just accepted the write
      is the policy that grants the read.
    */
    const { data: signed } = await supabase.storage
      .from(REMARK_IMAGE_BUCKET)
      .createSignedUrl(path, 60 * 60);

    return { url: signed?.signedUrl ?? '' };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'That picture could not be read.' };
  }
}

export function RemarkImageBoard({
  examId,
  remarkKey,
  remarkLabel,
  schoolId,
  rows,
  canEdit,
}: {
  examId: string;
  remarkKey: string;
  remarkLabel: string;
  schoolId: string;
  rows: RemarkImageRow[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  /*
    The picture just uploaded, shown immediately.

    A server refresh takes seconds and the bucket is CDN-backed, so waiting for
    one means a teacher presses Upload and watches the old frame — which reads
    as a failure and invites a second upload of the same file.
  */
  const [local, setLocal] = useState<Record<string, string>>({});

  const filled = rows.filter((row) => local[row.studentId] ?? row.url).length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface/60 p-3 text-sm">
        <span className="font-medium">{remarkLabel}</span>
        <span className="text-muted-foreground">
          {filled} of {rows.length} filed
        </span>
        <span className="text-xs text-muted-foreground">
          A new picture is a new version — the one before it is kept, and the card prints the
          latest.
        </span>
      </div>

      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-fill-5">
        {rows.map((row) => (
          <Tile
            key={row.studentId}
            row={row}
            url={local[row.studentId] ?? row.url}
            busy={busy === row.studentId}
            disabled={!canEdit || (busy !== null && busy !== row.studentId)}
            onPick={async (file) => {
              setBusy(row.studentId);
              const result = await uploadRemarkImage({
                file,
                schoolId,
                studentId: row.studentId,
                examId,
                remarkKey,
              });
              setBusy(null);

              if ('error' in result) {
                toast.error(`${row.name}: ${result.error}`);
                return;
              }
              setLocal((current) => ({ ...current, [row.studentId]: result.url }));
              toast.success(`${row.name}'s picture saved.`);
              router.refresh();
            }}
          />
        ))}
      </ul>
    </div>
  );
}

function Tile({
  row,
  url,
  busy,
  disabled,
  onPick,
}: {
  row: RemarkImageRow;
  url: string | null;
  busy: boolean;
  disabled: boolean;
  onPick: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);

  return (
    <li className="overflow-hidden rounded-none border border-border bg-card">
      <div className="relative flex aspect-4/3 items-center justify-center bg-muted/40">
        {url ? (
          /* A bucket URL whose host is not in the image config, and a thumbnail
             of a child's drawing gains nothing from the optimiser. */
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt={`${row.name}'s picture`} className="size-full object-cover" />
        ) : (
          <ImageIcon className="size-7 text-muted-foreground/40" aria-hidden />
        )}

        {busy && (
          <span className="absolute inset-0 flex items-center justify-center bg-background/70">
            <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden />
          </span>
        )}
      </div>

      <div className="space-y-1.5 p-2.5">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{row.name}</p>
          <p className="truncate text-xs text-muted-foreground">
            {row.rollNo !== null ? `Roll ${row.rollNo}` : (row.admissionNo ?? '—')}
            {row.version !== null && ` · version ${row.version}`}
          </p>
        </div>

        <input
          ref={input}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            // Cleared so choosing the SAME file again still fires a change —
            // which is exactly what somebody does after a failed upload.
            event.target.value = '';
            if (file) onPick(file);
          }}
        />
        <Button
          variant={url ? 'ghost' : 'outline'}
          size="sm"
          className={cn('w-full', url && 'text-muted-foreground')}
          disabled={disabled || busy}
          onClick={() => input.current?.click()}
        >
          <Upload className="mr-1.5 size-3.5" aria-hidden />
          {url ? 'Replace' : 'Upload'}
        </Button>
      </div>
    </li>
  );
}
