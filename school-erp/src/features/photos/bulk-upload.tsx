'use client';

import {
  AlertTriangle,
  Check,
  CheckCircle2,
  FileArchive,
  FolderUp,
  Gauge,
  Images,
  ImageOff,
  Loader2,
  RefreshCw,
  TriangleAlert,
  Upload,
  UserRound,
  Users,
} from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { StatCard } from '@/components/shared/stat-card';
import {
  UPLOAD_FRAME,
  UPLOAD_HEAD,
  UPLOAD_ROW,
  UploadNotice,
  UploadPanel,
  UploadPanelFooter,
} from '@/components/shared/upload-kit';
import { UploadSteps } from '@/components/shared/upload-kit-client';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { notifyActionFailure } from '@/components/feedback/notice';
import { lookupPhotoTargets, savePhotos, type PhotoTargetMatch } from '@/features/photos/actions';
import {
  ACCEPTED_EXTENSIONS,
  SUBJECT_KEY_LABELS,
  TARGET_LABELS,
  foldKey,
  readPhotoName,
  type PhotoSubject,
  type PhotoTarget,
} from '@/features/photos/naming';
import { readZip } from '@/lib/archive/zip';
import { COMPRESSION_PRESETS, compressImage, formatBytes } from '@/lib/images/compress';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

/**
 * A folder of photographs, onto a register, in one press.
 *
 * ── Why this is not a column in the spreadsheet importer ────────────────────
 * Every other bulk load in this product is a workbook, and the obvious move
 * would have been a `photo_url` column beside the rest. It would not work: a
 * school does not have URLs, it has files — three hundred of them, straight
 * off a camera, named by the studio. Putting a column in the sheet would ask
 * the office to first upload three hundred images somewhere else and paste
 * three hundred addresses back, which is the whole task with an extra step.
 *
 * ── Why the filename is the key ─────────────────────────────────────────────
 * Because it already is. The photographer is handed the admission list, or the
 * staff list, and shoots to it; the files come back as `ADM1041.jpg` and
 * `EMP014.jpg`. Anything this screen invented instead — a manifest, a matching
 * table, a per-person upload — would be a second convention on top of the one
 * the school is already using. See `naming.ts` for the readings that are
 * accepted and why the ambiguous ones are asked about rather than guessed.
 *
 * ── Why nothing is written until the review is on screen ────────────────────
 * The failure this screen exists to prevent is a face on the wrong record, and
 * it is silent: nobody re-checks three hundred ID cards. So the match is shown
 * first — which file, which person, whose face, and whether it replaces one
 * already there — and the upload is a second, deliberate press. It is the same
 * bargain the workbook importer makes, for a stronger reason.
 *
 * ── Why compression is on by default ────────────────────────────────────────
 * A studio's JPEG is 6 MB of a face that prints at 25 mm. Three hundred of
 * them is a two-gigabyte upload over a school's connection and a list that
 * takes a minute to paint. The default caps the long edge at 900 px and the
 * file at 180 KB, which is more than an ID card can print. It can be turned
 * off, and the screen says what it cost.
 */

/** Each register keeps its photographs in the bucket its own files live in. */
const BUCKETS: Record<PhotoSubject, string> = {
  student: 'student-docs',
  staff: 'staff-docs',
};

/** How many photographs are compressed, uploaded and filed at a time. */
const BATCH = 6;

/** The ceiling for an uncompressed upload, matching the single-photo form. */
const MAX_RAW_BYTES = 5 * 1024 * 1024;

/** What a file can weigh before this screen refuses to decode it at all. */
const MAX_SOURCE_BYTES = 30 * 1024 * 1024;

type PresetKey = 'balanced' | 'high' | 'off';

const PRESETS: { key: PresetKey; label: string; detail: string }[] = [
  { key: 'balanced', label: 'Balanced', detail: '900 px · about 180 KB' },
  { key: 'high', label: 'High quality', detail: '1400 px · about 450 KB' },
  { key: 'off', label: 'Original', detail: 'Uploaded untouched · 5 MB limit' },
];

/** The words that differ between the two registers, in one place. */
const COPY: Record<
  PhotoSubject,
  {
    noun: string;
    plural: string;
    column: string;
    keyLabel: string;
    examples: { name: string; means: string }[];
    footnote: string;
  }
> = {
  student: {
    noun: 'child',
    plural: 'children',
    column: 'Student',
    keyLabel: 'admission number',
    examples: [
      { name: 'ADM1041.jpg', means: 'The child with admission number ADM1041' },
      { name: 'ADM1041_f.jpg', means: 'That child’s father' },
      { name: 'ADM1041_m.jpg', means: 'That child’s mother' },
    ],
    footnote:
      'A hyphen, a space or a dot works as well as the underscore, and capital letters are accepted. Sub-folders inside a zip file are ignored, because only the filename is read.',
  },
  staff: {
    noun: 'employee',
    plural: 'employees',
    column: 'Staff member',
    keyLabel: 'employee number',
    examples: [{ name: 'EMP014.jpg', means: 'The employee with employee number EMP014' }],
    footnote:
      'The whole filename is the employee number. There is no suffix to add, so EMP014F.jpg is employee EMP014F and not anyone\'s father. Sub-folders inside a zip file are ignored.',
  },
};

type ItemStatus = 'ready' | 'unmatched' | 'ambiguous' | 'duplicate' | 'unreadable';

interface PhotoItem {
  key: string;
  fileName: string;
  file: File;
  status: ItemStatus;
  /** Why it will be skipped. Unset on a ready item. */
  detail?: string;
  target?: PhotoTarget;
  match?: PhotoTargetMatch;
  /** True when the record already holds a photograph for this face. */
  replaces?: boolean;
  outcome?: 'saved' | 'failed';
  error?: string;
}

interface RunSummary {
  saved: number;
  failed: number;
  sourceBytes: number;
  uploadedBytes: number;
}

/** How many rows the review table paints before it stops. */
const TABLE_LIMIT = 300;

export function PhotoBulkUpload({
  subject,
  schoolId,
  canEdit,
  readOnlyReason,
}: {
  subject: PhotoSubject;
  schoolId: string;
  canEdit: boolean;
  readOnlyReason?: string;
}) {
  const router = useRouter();
  const filesRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);

  const [items, setItems] = useState<PhotoItem[]>([]);
  const [preset, setPreset] = useState<PresetKey>('balanced');
  const [reading, setReading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [summary, setSummary] = useState<RunSummary | null>(null);

  const copy = COPY[subject];

  const counts = useMemo(() => {
    const tally = { ready: 0, replaces: 0, unmatched: 0, ambiguous: 0, duplicate: 0, unreadable: 0 };
    for (const item of items) {
      tally[item.status] += 1;
      if (item.status === 'ready' && item.replaces) tally.replaces += 1;
    }
    return tally;
  }, [items]);

  const problems = counts.unmatched + counts.ambiguous + counts.duplicate + counts.unreadable;
  const busy = reading || progress !== null;
  const blocked = Boolean(readOnlyReason) || !canEdit;

  /* ---------------------------------------------------------------------- */
  /* Picking and matching                                                    */
  /* ---------------------------------------------------------------------- */

  /** A drop may be files, a folder, or both. `analyse` only wants files. */
  async function analyseDrop(entries: (FileSystemEntry | null)[], fallback: File[]) {
    if (entries.every((entry) => entry === null)) {
      if (fallback.length > 0) await analyse(fallback);
      return;
    }

    setReading(true);
    let walked: File[] = [];
    try {
      walked = await collect(entries);
    } catch {
      walked = fallback;
    } finally {
      setReading(false);
    }

    if (walked.length > 0) await analyse(walked);
    else toast.error('No image files were found in what you dropped.');
  }

  async function analyse(picked: File[]) {
    setReading(true);
    setSummary(null);
    try {
      const expanded = await expand(picked);
      if (expanded.length === 0) {
        toast.error('No image files were found in what you chose.');
        setItems([]);
        return;
      }

      // Every reading of every filename, asked about in one go. A child's file
      // with an ambiguous name contributes both of its candidate numbers, and
      // the answer decides which one it was.
      const drafts = expanded.map((file) => ({ file, readings: readPhotoName(file.name, subject) }));
      const keys = [...new Set(drafts.flatMap((draft) => draft.readings.map((entry) => entry.key)))];

      const byKey = new Map<string, PhotoTargetMatch>();
      if (keys.length > 0) {
        const result = await lookupPhotoTargets({ subject, keys });
        if (!result.ok) {
          notifyActionFailure(result);
          return;
        }
        for (const match of result.data) byKey.set(foldKey(match.key), match);
      }

      // Two files claiming one face is the case that silently overwrites, so
      // the first is kept and the second is reported by the name of the file
      // it collides with.
      const claimed = new Map<string, string>();
      const next: PhotoItem[] = [];

      drafts.forEach((draft, index) => {
        const itemKey = `${index}-${draft.file.name}`;
        const base: PhotoItem = {
          key: itemKey,
          fileName: draft.file.name,
          file: draft.file,
          status: 'ready',
        };

        if (draft.readings.length === 0) {
          next.push({
            ...base,
            status: 'unreadable',
            detail: `Not one of ${ACCEPTED_EXTENSIONS.join(', ')}.`,
          });
          return;
        }

        if (draft.file.size > MAX_SOURCE_BYTES) {
          next.push({
            ...base,
            status: 'unreadable',
            detail: `${formatBytes(draft.file.size)} is too large to process.`,
          });
          return;
        }

        const hits = draft.readings.filter((entry) => byKey.has(foldKey(entry.key)));

        if (hits.length === 0) {
          next.push({
            ...base,
            status: 'unmatched',
            detail: `No ${copy.noun} with ${SUBJECT_KEY_LABELS[subject]} ${draft.readings[0].key}${
              subject === 'student' ? ' in this year' : ''
            }.`,
          });
          return;
        }

        if (hits.length > 1) {
          next.push({
            ...base,
            status: 'ambiguous',
            detail: `Could be ${hits
              .map((hit) => `${TARGET_LABELS[hit.target].toLowerCase()} of ${hit.key}`)
              .join(' or ')}. Rename it with an underscore — ${hits[1].key}_${
              hits[1].target === 'father' ? 'f' : 'm'
            }.`,
          });
          return;
        }

        const hit = hits[0];
        const match = byKey.get(foldKey(hit.key))!;
        const slot = `${match.id}:${hit.target}`;
        const taken = claimed.get(slot);

        if (taken) {
          next.push({
            ...base,
            status: 'duplicate',
            detail: `${taken} is already loading this photograph.`,
          });
          return;
        }

        claimed.set(slot, draft.file.name);
        const existing =
          hit.target === 'father'
            ? match.father_photo_url
            : hit.target === 'mother'
              ? match.mother_photo_url
              : match.photo_url;

        next.push({ ...base, target: hit.target, match, replaces: Boolean(existing) });
      });

      setItems(next);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Those files could not be read.');
    } finally {
      setReading(false);
      if (filesRef.current) filesRef.current.value = '';
      if (folderRef.current) folderRef.current.value = '';
    }
  }

  /* ---------------------------------------------------------------------- */
  /* The run                                                                 */
  /* ---------------------------------------------------------------------- */

  async function run() {
    const queue = items.filter((item) => item.status === 'ready');
    if (queue.length === 0) return;

    const supabase = createClient();
    const bucket = BUCKETS[subject];
    const outcomes = new Map<string, { outcome: 'saved' | 'failed'; error?: string }>();
    const totals: RunSummary = { saved: 0, failed: 0, sourceBytes: 0, uploadedBytes: 0 };

    setProgress({ done: 0, total: queue.length });

    for (let index = 0; index < queue.length; index += BATCH) {
      const slice = queue.slice(index, index + BATCH);

      const uploaded = await Promise.all(
        slice.map(async (item) => {
          try {
            const body = await prepare(item.file, preset);
            const path = `${schoolId}/${item.match!.id}/${item.target}-${stamp()}.${body.extension}`;

            const { error } = await supabase.storage
              .from(bucket)
              .upload(path, body.blob, { contentType: body.blob.type || 'image/jpeg' });

            if (error) throw new Error(error.message);

            // The PATH, not a public URL: these buckets are private since 0394
            // and a public link to them no longer resolves. Whoever renders the
            // photograph signs it — see `lib/storage/signed`.
            totals.sourceBytes += item.file.size;
            totals.uploadedBytes += body.blob.size;
            return { item, storedPath: path };
          } catch (error) {
            return { item, error: error instanceof Error ? error.message : 'The upload failed.' };
          }
        }),
      );

      const stored = uploaded.filter(
        (row): row is { item: PhotoItem; storedPath: string } => 'storedPath' in row,
      );

      for (const row of uploaded) {
        if ('error' in row) {
          outcomes.set(row.item.key, { outcome: 'failed', error: row.error });
          totals.failed += 1;
        }
      }

      if (stored.length > 0) {
        const saved = await savePhotos({
          subject,
          entries: stored.map((row) => ({
            person_id: row.item.match!.id,
            target: row.item.target!,
            photo_url: row.storedPath,
          })),
        });

        if (!saved.ok) {
          // The whole batch was refused — a closed year, a lost session. The
          // files are in the bucket and unreferenced, which is the harmless
          // half of the failure; what matters is that no record claims a
          // photograph that was not filed. The run stops rather than sending
          // the next batch into the same refusal five hundred times.
          for (const row of stored) {
            outcomes.set(row.item.key, { outcome: 'failed', error: saved.error });
            totals.failed += 1;
          }
          notifyActionFailure(saved);
          setItems((current) => merge(current, outcomes));
          setProgress(null);
          setSummary(totals);
          return;
        }

        // A refusal is per record, and a record may be carrying two faces in
        // this batch — both are reported, because both were refused.
        const refused = new Map(saved.data.failed.map((row) => [row.person_id, row.error]));
        for (const row of stored) {
          const problem = refused.get(row.item.match!.id);
          if (problem) {
            outcomes.set(row.item.key, { outcome: 'failed', error: problem });
            totals.failed += 1;
          } else {
            outcomes.set(row.item.key, { outcome: 'saved' });
            totals.saved += 1;
          }
        }
      }

      setProgress({ done: Math.min(index + BATCH, queue.length), total: queue.length });
    }

    setItems((current) => merge(current, outcomes));
    setProgress(null);
    setSummary(totals);

    if (totals.saved > 0) {
      toast.success(`${totals.saved} photograph${totals.saved === 1 ? '' : 's'} filed.`);
      router.refresh();
    }
  }

  function reset() {
    setItems([]);
    setSummary(null);
    setProgress(null);
  }

  /* ---------------------------------------------------------------------- */

  const directoryProps = { webkitdirectory: '', directory: '' } as unknown as Record<string, string>;

  // Where the run has got to, read off the state already on screen — nothing
  // chosen, a list to check, an upload under way, the run's result. The track
  // only reports: the way back is still the Start again button, as it was.
  const step = summary ? 4 : progress ? 3 : items.length > 0 ? 2 : 1;
  const steps = [
    {
      label: 'Choose the photographs',
      caption: reading
        ? 'Reading the names…'
        : items.length > 0
          ? `${items.length.toLocaleString()} file${items.length === 1 ? '' : 's'}`
          : 'A folder, some files or a .zip',
    },
    {
      label: 'Check the matches',
      caption:
        items.length === 0
          ? `Matched by ${copy.keyLabel}`
          : problems > 0
            ? `${counts.ready.toLocaleString()} ready, ${problems.toLocaleString()} skipped`
            : `All ${counts.ready.toLocaleString()} matched`,
    },
    {
      label: 'Upload',
      caption: summary
        ? `${summary.saved.toLocaleString()} filed${
            summary.failed > 0 ? `, ${summary.failed.toLocaleString()} refused` : ''
          }`
        : progress
          ? `${progress.done} of ${progress.total} uploaded`
          : 'Nothing is written until you press it',
    },
  ];

  return (
    <div className="space-y-5">
      <section className={UPLOAD_FRAME}>
        <UploadSteps steps={steps} current={step} />
      </section>

      {readOnlyReason && (
        <UploadNotice tone="warning" icon={AlertTriangle}>
          {readOnlyReason}
        </UploadNotice>
      )}

      {!canEdit && !readOnlyReason && (
        <UploadNotice tone="warning" icon={AlertTriangle}>
          You can see what would happen, but filing photographs needs edit access to{' '}
          {subject === 'student' ? 'students' : 'staff'}.
        </UploadNotice>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
        <UploadPanel
          title="Choose the photographs"
          description={
            <>
              Named after the {copy.keyLabel}. Nothing is written until you have seen the matches.
            </>
          }
          className="flex flex-col"
        >
          <div className="flex flex-1 flex-col p-4 sm:p-5">
            {/* The kit's dropzone, drawn here rather than used: its drop hands
                over `dataTransfer.files` only, and a dropped FOLDER has to be
                read from `dataTransfer.items` before the handler yields. */}
            <label
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                // Read synchronously: a `DataTransferItemList` is emptied the
                // moment the handler yields, so a dropped FOLDER has to be
                // claimed here and walked afterwards.
                const entries = [...event.dataTransfer.items].map(
                  (item) => item.webkitGetAsEntry?.() ?? null,
                );
                const files = [...event.dataTransfer.files];
                void analyseDrop(entries, files);
              }}
              className={cn(
                'flex min-h-56 flex-1 flex-col items-center justify-center gap-2 border-2 border-dashed border-primary/30 bg-surface/50 px-6 py-10 text-center transition-colors has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-ring has-[input:focus-visible]:ring-offset-2 has-[input:focus-visible]:ring-offset-paper',
                busy
                  ? 'pointer-events-none cursor-not-allowed opacity-70'
                  : 'cursor-pointer hover:border-primary/60 hover:bg-primary-subtle/35',
                dragging && 'border-primary bg-primary-subtle/50',
              )}
            >
              <input
                ref={filesRef}
                type="file"
                multiple
                accept={`${ACCEPTED_EXTENSIONS.map((entry) => `.${entry}`).join(',')},.zip`}
                className="sr-only"
                onChange={(event) => {
                  const chosen = [...(event.target.files ?? [])];
                  if (chosen.length > 0) void analyse(chosen);
                }}
              />
              {reading ? (
                <>
                  <Loader2 className="size-6 animate-spin text-primary-strong" aria-hidden />
                  <span className="text-sm font-medium text-primary-strong">Reading the names…</span>
                </>
              ) : (
                <>
                  <span className="mb-1 flex size-12 items-center justify-center bg-primary text-primary-foreground shadow-[0_6px_16px_-8px_var(--primary)]">
                    <Images className="size-5" aria-hidden />
                  </span>
                  <span className="text-[0.9375rem] font-semibold text-foreground">
                    Drop the photographs here
                  </span>
                  <span className="text-sm text-muted-foreground">
                    or{' '}
                    <span className="font-medium text-primary-strong underline underline-offset-4">
                      choose them
                    </span>
                  </span>
                  <span className="mt-2 inline-flex items-center gap-1.5 border border-border bg-paper px-2.5 py-1 text-xs text-muted-foreground">
                    <FileArchive className="size-3.5 shrink-0" aria-hidden />
                    A folder, a selection of files, or the studio&rsquo;s .zip file
                  </span>
                </>
              )}
            </label>
          </div>

          <UploadPanelFooter>
            {/* A separate control because a folder picker and a file picker
                are the same element with one attribute between them, and a
                browser will not let one input be both. */}
            <input
              ref={folderRef}
              type="file"
              multiple
              className="sr-only"
              {...directoryProps}
              onChange={(event) => {
                const chosen = [...(event.target.files ?? [])];
                if (chosen.length > 0) void analyse(chosen);
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => folderRef.current?.click()}
            >
              <FolderUp className="size-4" aria-hidden />
              Choose a whole folder
            </Button>
            {items.length > 0 && (
              <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={reset}>
                <RefreshCw className="size-4" aria-hidden />
                Start again
              </Button>
            )}
          </UploadPanelFooter>
        </UploadPanel>

        <UploadPanel
          title="Compress automatically"
          description="Applied to every photograph before it is uploaded."
          className="flex flex-col"
        >
          <div role="group" aria-label="Compression" className="flex-1 space-y-2 p-4 sm:p-5">
            {PRESETS.map((entry) => {
              const chosen = preset === entry.key;
              return (
                <button
                  key={entry.key}
                  type="button"
                  disabled={busy}
                  onClick={() => setPreset(entry.key)}
                  aria-pressed={chosen}
                  className={cn(
                    'flex w-full items-center gap-3 border px-3 py-2.5 text-left transition-[border-color,box-shadow,background-color] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-paper focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60',
                    chosen
                      ? 'border-primary bg-primary-subtle/35 shadow-[inset_3px_0_0_0_var(--primary)]'
                      : 'border-border bg-paper hover:border-primary/45 hover:bg-surface',
                  )}
                >
                  {/* The radio, drawn: one of three, the chosen one filled. */}
                  <span
                    aria-hidden
                    className={cn(
                      'flex size-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors',
                      chosen
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-paper',
                    )}
                  >
                    {chosen && <Check className="size-3" />}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-foreground">{entry.label}</span>
                    <span className="block text-xs text-muted-foreground">{entry.detail}</span>
                  </span>
                </button>
              );
            })}
          </div>

          <p className="flex items-start gap-2 border-t border-border/70 bg-surface/60 px-4 py-3 text-xs text-pretty text-muted-foreground sm:px-5">
            <Gauge className="mt-0.5 size-3.5 shrink-0 text-primary-strong" aria-hidden />
            <span>
              An ID card prints a face at about 300 pixels. Anything larger is carried by the
              school&rsquo;s connection and never seen.
            </span>
          </p>
        </UploadPanel>
      </div>

      <NamingGuide copy={copy} />

      {items.length > 0 && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Ready to file" value={counts.ready} icon={CheckCircle2} tone="success" />
            <StatCard
              label="Replacing a photograph"
              value={counts.replaces}
              hint={counts.replaces > 0 ? 'These records already have one on file.' : undefined}
              icon={Images}
              tone={counts.replaces > 0 ? 'warning' : 'neutral'}
              index={1}
            />
            <StatCard
              label="Not matched"
              value={counts.unmatched + counts.unreadable}
              hint={`No ${copy.noun} of that ${copy.keyLabel}.`}
              icon={ImageOff}
              tone={counts.unmatched + counts.unreadable > 0 ? 'destructive' : 'neutral'}
              index={2}
            />
            <StatCard
              label="Needs a decision"
              value={counts.ambiguous + counts.duplicate}
              hint="Ambiguous names and two files for one face."
              icon={TriangleAlert}
              tone={counts.ambiguous + counts.duplicate > 0 ? 'warning' : 'neutral'}
              index={3}
            />
          </div>

          <ReviewTable items={items} subject={subject} copy={copy} />

          {summary && (
            <UploadNotice
              tone={summary.failed > 0 ? 'warning' : 'success'}
              icon={summary.failed > 0 ? TriangleAlert : CheckCircle2}
            >
              {summary.saved} photograph{summary.saved === 1 ? '' : 's'} filed
              {summary.failed > 0 ? `, ${summary.failed} refused` : ''}.
              {preset !== 'off' && summary.sourceBytes > 0 && (
                <>
                  {' '}
                  {formatBytes(summary.sourceBytes)} of originals uploaded as{' '}
                  {formatBytes(summary.uploadedBytes)}.
                </>
              )}
            </UploadNotice>
          )}

          {/* The decision travels with the scroll, as on the workbook importer:
              on a roll of three hundred the button is otherwise a long way
              below the numbers it follows from. `bottom` clears the dock. */}
          <div className="sticky bottom-[var(--app-dock-inset,0px)] z-20 -mx-4 space-y-3 border-t-2 border-gold bg-paper px-4 py-3 shadow-[0_-8px_16px_-12px_rgb(0_0_0/0.25)] sm:-mx-6 sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {problems > 0 && !progress && (
                <p className="min-w-0 flex-[1_1_18rem] text-sm text-pretty text-muted-foreground">
                  {problems} file{problems === 1 ? '' : 's'} will be skipped. Rename and drop them in
                  again — the ones already filed are not touched twice.
                </p>
              )}

              <Button
                type="button"
                className="ml-auto max-sm:w-full"
                disabled={blocked || busy || counts.ready === 0}
                onClick={() => void run()}
              >
                {progress ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Upload className="size-4" aria-hidden />
                )}
                {progress
                  ? `Uploading ${progress.done} of ${progress.total}…`
                  : `Upload ${counts.ready} photograph${counts.ready === 1 ? '' : 's'}`}
              </Button>
            </div>

            {progress && (
              <Progress
                value={Math.round((progress.done / progress.total) * 100)}
                className="h-1.5"
                aria-label={`${progress.done} of ${progress.total} photographs uploaded`}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The review table                                                            */
/* -------------------------------------------------------------------------- */

const STATUS_ORDER: Record<ItemStatus, number> = {
  ambiguous: 0,
  duplicate: 1,
  unmatched: 2,
  unreadable: 3,
  ready: 4,
};

type Copy = (typeof COPY)[PhotoSubject];

function ReviewTable({
  items,
  subject,
  copy,
}: {
  items: PhotoItem[];
  subject: PhotoSubject;
  copy: Copy;
}) {
  // Problems first. A folder of three hundred files that matched cleanly puts
  // the two that did not at the top, where scrolling is not required to find
  // out that anything is wrong at all.
  const sorted = useMemo(
    () => [...items].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]),
    [items],
  );
  const shown = sorted.slice(0, TABLE_LIMIT);

  // Staff have one face each, so a column saying "Staff" three hundred times
  // is a column that carries no information. It is only drawn where the answer
  // varies.
  const showFace = subject === 'student';
  const grid = showFace
    ? 'grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_6rem_minmax(0,1fr)]'
    : 'grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)]';

  return (
    <UploadPanel
      title="What each file will do"
      description={
        showFace
          ? 'The child the filename names, and whose face it is.'
          : 'The employee the filename names.'
      }
      badge={`${items.length} file${items.length === 1 ? '' : 's'}`}
    >
      <div className="max-h-[30rem] overflow-y-auto scrollbar-thin">
        <div className={cn('sticky top-0 z-10 grid gap-3 px-4 py-2.5 sm:px-5', UPLOAD_HEAD, grid)}>
          <span>File</span>
          <span>{copy.column}</span>
          {showFace && <span className="hidden sm:block">Whose face</span>}
          <span className="hidden sm:block">What happens</span>
        </div>

        {shown.map((item) => (
          <div
            key={item.key}
            className={cn('grid gap-x-3 gap-y-1 px-4 py-2.5 text-sm sm:px-5', UPLOAD_ROW, grid)}
          >
            <span className="min-w-0 truncate font-medium text-foreground" title={item.fileName}>
              {item.fileName}
            </span>

            <span className="min-w-0 truncate text-foreground">
              {item.match ? (
                <>
                  {item.match.name}
                  <span className="ml-1.5 text-muted-foreground">
                    ({item.match.key}
                    {item.match.detail ? ` · ${item.match.detail}` : ''})
                  </span>
                </>
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </span>

            {showFace && (
              <span className="hidden items-center gap-1.5 text-muted-foreground sm:flex">
                {item.target && (
                  <>
                    {item.target === 'student' ? (
                      <Users className="size-3.5 shrink-0" aria-hidden />
                    ) : (
                      <UserRound className="size-3.5 shrink-0" aria-hidden />
                    )}
                    {TARGET_LABELS[item.target]}
                  </>
                )}
              </span>
            )}

            <span className="col-span-2 min-w-0 sm:col-span-1">
              <Outcome item={item} />
            </span>
          </div>
        ))}
      </div>

      {sorted.length > shown.length && (
        <p className="border-t border-border/70 bg-surface/70 px-4 py-2.5 text-xs text-muted-foreground sm:px-5">
          Showing the first {TABLE_LIMIT} of {sorted.length}. All of them are uploaded — only the
          list is trimmed.
        </p>
      )}
    </UploadPanel>
  );
}

function Outcome({ item }: { item: PhotoItem }) {
  if (item.outcome === 'saved') {
    return (
      <span className="flex items-start gap-1.5 font-medium text-success-strong">
        <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        Filed
      </span>
    );
  }

  if (item.outcome === 'failed') {
    return (
      <span className="flex items-start gap-1.5 text-destructive">
        <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span className="min-w-0">{item.error ?? 'Refused'}</span>
      </span>
    );
  }

  if (item.status === 'ready') {
    return item.replaces ? (
      <span className="flex items-start gap-1.5 text-warning-strong">
        <RefreshCw className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        Replaces the photograph on file
      </span>
    ) : (
      <span className="flex items-start gap-1.5 text-muted-foreground">
        <Upload className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        Will be filed
      </span>
    );
  }

  // A skipped file: the glyph carries the tone of the figure it is counted
  // under above — amber where a rename settles it, red where nobody matched.
  const decision = item.status === 'ambiguous' || item.status === 'duplicate';
  return (
    <span className="flex items-start gap-1.5 text-muted-foreground">
      {decision ? (
        <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning-strong" aria-hidden />
      ) : (
        <ImageOff className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden />
      )}
      <span className="min-w-0">{item.detail}</span>
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* The convention, said once, where it is needed                               */
/* -------------------------------------------------------------------------- */

function NamingGuide({ copy }: { copy: Copy }) {
  return (
    <UploadPanel title="How to name the files">
      <div
        className={cn(
          'grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-3 px-4 py-2.5 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)] sm:px-5',
          UPLOAD_HEAD,
        )}
      >
        <span>File name</span>
        <span>Whose photograph</span>
      </div>
      <ul>
        {copy.examples.map((row) => (
          <li
            key={row.name}
            className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] items-baseline gap-3 border-b border-border/70 px-4 py-2.5 text-sm last:border-b-0 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)] sm:px-5"
          >
            <code className="max-w-full justify-self-start truncate border border-border bg-surface px-1.5 py-0.5 font-mono text-xs text-foreground">
              {row.name}
            </code>
            <span className="min-w-0 text-muted-foreground">{row.means}</span>
          </li>
        ))}
      </ul>
      <p className="flex items-start gap-2 border-t border-border/70 bg-surface/60 px-4 py-3 text-xs text-pretty text-muted-foreground sm:px-5">
        <FileArchive className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span>{copy.footnote}</span>
      </p>
    </UploadPanel>
  );
}

/* -------------------------------------------------------------------------- */
/* Plumbing                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Every file under a dropped folder, however deep.
 *
 * `readEntries` returns at most a hundred children per call and signals the
 * end with an empty batch — a directory of three hundred photographs read once
 * gives a hundred of them and no error, which is exactly the bug that makes a
 * drop look like it worked and lose two thirds of the roll.
 */
async function collect(entries: (FileSystemEntry | null)[]): Promise<File[]> {
  const out: File[] = [];
  for (const entry of entries) {
    if (entry) await walk(entry, out);
  }
  return out;
}

async function walk(entry: FileSystemEntry, out: File[]): Promise<void> {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => {
      (entry as FileSystemFileEntry).file(resolve, reject);
    });
    out.push(file);
    return;
  }

  if (!entry.isDirectory) return;

  const reader = (entry as FileSystemDirectoryEntry).createReader();
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (batch.length === 0) return;
    for (const child of batch) await walk(child, out);
  }
}

/** Zips become their members; everything else passes straight through. */
async function expand(picked: File[]): Promise<File[]> {
  const out: File[] = [];

  for (const file of picked) {
    if (!/\.zip$/i.test(file.name)) {
      out.push(file);
      continue;
    }

    try {
      const entries = await readZip(file);
      out.push(...entries.map((entry) => entry.file));
    } catch (error) {
      // Named, not swallowed: a school that dropped one bad zip among three
      // needs to know which one, and the other two still load.
      toast.error(`${file.name}: ${error instanceof Error ? error.message : 'could not be opened.'}`);
    }
  }

  return out;
}

async function prepare(file: File, preset: PresetKey): Promise<{ blob: Blob; extension: string }> {
  if (preset === 'off') {
    if (file.size > MAX_RAW_BYTES) {
      throw new Error(`${formatBytes(file.size)} — too large to upload uncompressed.`);
    }
    const extension = file.name.split('.').pop()?.toLowerCase() ?? 'jpg';
    return { blob: file, extension };
  }

  const compressed = await compressImage(file, COMPRESSION_PRESETS[preset]);
  return { blob: compressed.blob, extension: 'jpg' };
}

/**
 * A fresh path for every upload.
 *
 * The buckets are public and CDN-cached, so overwriting one key would leave
 * yesterday's face on the ID card until the cache expired — 0102's reasoning,
 * and the random half is because a batch of six can share a millisecond.
 */
function stamp(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function merge(
  items: PhotoItem[],
  outcomes: Map<string, { outcome: 'saved' | 'failed'; error?: string }>,
): PhotoItem[] {
  return items.map((item) => {
    const outcome = outcomes.get(item.key);
    return outcome ? { ...item, ...outcome } : item;
  });
}
