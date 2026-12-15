
'use client';

import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  FileImage,
  History,
  ImageUp,
  Info,
  Loader2,
  RefreshCw,
  UserX,
  Users,
  XCircle,
} from '@/components/icons';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { notifyActionFailure } from '@/components/feedback/notice';
import { StatCard } from '@/components/shared/stat-card';
import {
  UPLOAD_FRAME,
  UploadEmpty,
  UploadNotice,
  UploadPanel,
  UploadPanelFooter,
} from '@/components/shared/upload-kit';
import { UploadDropzone, UploadSteps } from '@/components/shared/upload-kit-client';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { ImportRecord } from '@/features/exams/marks-upload';
import { loadPhotoRoll, recordPhotoImport } from '@/features/exams/photo-roll-actions';
import type { PhotoRoll } from '@/features/exams/photo-roll-schema';
import { uploadRemarkImage, type RemarkImageRow } from '@/features/exams/remark-image-board';
import { useTransition } from '@/hooks/use-transition';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * A folder of pictures, matched to the children before anything is uploaded.
 *
 * The match is the whole point of the screen. Filing a drawing against the
 * wrong child is silent — nobody re-checks forty report cards — so this says
 * which file, which child, and whether it replaces one already there, as a
 * table, and the upload is a second deliberate press.
 *
 * ── The shape (2026-12-15) ─────────────────────────────────────────────────
 * Drawn from the upload kit, like every other upload screen: the step track
 * on top, then the roll and the pictures side by side — chosen in that order,
 * read left to right — then the match with its figures, and the decision in a
 * bar that stays in reach however long the table runs. All three steps stay
 * on screen at once, so the track is a summary of them rather than a wizard.
 */

interface Candidate {
  key: string;
  file: File;
  /** The number read off the filename. */
  number: string;
  row: RemarkImageRow | null;
  status: 'ready' | 'unmatched' | 'duplicate' | 'saved' | 'failed';
  error?: string;
}

/**
 * The number a filename names.
 *
 * Everything up to the first separator or the extension — `ADM1041.jpg`,
 * `ADM1041 (1).jpg` from a second download, `ADM1041_family.jpg` when whoever
 * scanned them added a word.
 */
function numberFrom(filename: string): string {
  const base = filename.replace(/\.[^.]+$/, '').trim();
  const cut = base.split(/[\s_\-.(]/)[0];
  return (cut || base).trim();
}

const CONTROL =
  'h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-50';

export function PhotoUpload({
  exams,
  classes,
  imageKinds,
  schoolId,
  seedExamId,
  seedClassId,
  seedKind,
  yearLocked,
  yearLockedReason,
  history,
}: {
  exams: { id: string; name: string; status: string }[];
  classes: { id: string; name: string }[];
  imageKinds: { key: string; label: string }[];
  schoolId: string;
  seedExamId: string | null;
  seedClassId: string | null;
  seedKind: string | null;
  yearLocked: boolean;
  yearLockedReason?: string;
  history: ImportRecord[];
}) {
  const [examId, setExamId] = useState(seedExamId ?? '');
  const [classId, setClassId] = useState(seedClassId ?? '');
  const [sectionId, setSectionId] = useState('');
  const [kind, setKind] = useState(seedKind ?? imageKinds[0]?.key ?? '');
  const [roll, setRoll] = useState<{ key: string; data: PhotoRoll } | null>(null);
  const [reading, startReading] = useTransition();

  const [items, setItems] = useState<Candidate[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const folder = useRef<HTMLInputElement>(null);

  const rollKey = `${examId}:${classId}:${sectionId}:${kind}`;
  const loaded = roll?.key === rollKey ? roll.data : null;

  useEffect(() => {
    if (!examId || !classId || !kind) return;
    startReading(async () => {
      const result = await loadPhotoRoll({
        examId,
        classId,
        sectionId: sectionId || undefined,
        remarkKey: kind,
      });
      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }
      setRoll({ key: `${examId}:${classId}:${sectionId}:${kind}`, data: result.data });
      /* A roll that changed invalidates a match taken against the old one —
         the one way this screen could file a drawing under the wrong child. */
      setItems([]);
      setProgress(null);
    });
  }, [examId, classId, sectionId, kind]);

  const stage = loaded?.status ?? exams.find((row) => row.id === examId)?.status;
  const stageHeld = stage !== undefined && stage !== 'open';
  const held = yearLocked || stageHeld;
  const heldReason = yearLocked
    ? yearLockedReason
    : stage === 'draft'
      ? 'That assessment is still a draft. Open it for mark entry and the upload runs.'
      : 'Entry is closed for that assessment — re-open it to change its remarks.';

  /* A picked list or a dropped one: the dropzone hands both over as an array,
     and everything below only counts the list and walks it. */
  function read(list: FileList | File[] | null) {
    if (!list || list.length === 0 || !loaded) return;

    /* Matched case-insensitively: a filename is typed by whoever held the
       scanner, and ADM1041, adm1041 and Adm1041 are the same child. */
    const byNumber = new Map<string, RemarkImageRow>();
    for (const row of loaded.rows) {
      if (!row.admissionNo) continue;
      byNumber.set(row.admissionNo.trim().toLowerCase(), row);
    }

    const seen = new Map<string, number>();
    const next: Candidate[] = [];

    for (const file of Array.from(list)) {
      if (!file.type.startsWith('image/')) continue;
      const number = numberFrom(file.name);
      const row = byNumber.get(number.toLowerCase()) ?? null;
      seen.set(number.toLowerCase(), (seen.get(number.toLowerCase()) ?? 0) + 1);
      next.push({
        key: `${file.name}:${file.size}:${file.lastModified}`,
        file,
        number,
        row,
        status: !row ? 'unmatched' : 'ready',
      });
    }

    if (next.length === 0) {
      toast.error('No pictures in that selection.');
      return;
    }

    /* BOTH copies, not just the second. Two files naming one child is not
       something to guess at — one is the drawing and one is a rescan of it,
       and picking either silently means some of the class gets whichever the
       browser happened to hand over first. */
    for (const item of next) {
      if (item.status !== 'ready') continue;
      if ((seen.get(item.number.toLowerCase()) ?? 0) > 1) item.status = 'duplicate';
    }

    setItems(next);
    setProgress(null);
  }

  async function run() {
    const queue = items.filter((item) => item.status === 'ready');
    if (queue.length === 0 || !loaded) return;

    setProgress({ done: 0, total: queue.length });
    let saved = 0;
    let failures = 0;

    /* Three at a time. A whole class at once is forty simultaneous uploads on
       a school's connection — slower than three, and failing in a way nobody
       can read. */
    const BATCH = 3;
    for (let index = 0; index < queue.length; index += BATCH) {
      const slice = queue.slice(index, index + BATCH);
      const done = await Promise.all(
        slice.map(async (item) => ({
          item,
          result: await uploadRemarkImage({
            file: item.file,
            schoolId,
            studentId: item.row!.studentId,
            examId,
            remarkKey: kind,
          }),
        })),
      );

      setItems((current) =>
        current.map((entry) => {
          const outcome = done.find((row) => row.item.key === entry.key);
          if (!outcome) return entry;
          return 'error' in outcome.result
            ? { ...entry, status: 'failed' as const, error: outcome.result.error }
            : { ...entry, status: 'saved' as const };
        }),
      );

      for (const row of done) {
        if ('error' in row.result) failures += 1;
        else saved += 1;
      }
      setProgress({ done: Math.min(index + BATCH, queue.length), total: queue.length });
    }

    if (saved > 0) {
      toast.success(
        `${saved} picture${saved === 1 ? '' : 's'} filed` + (failures ? `, ${failures} failed` : ''),
      );
      /* The trail, so "who put these here" has an answer — the same record
         the two workbooks keep, and what this page reads back as history. */
      await recordPhotoImport({
        examId,
        classId,
        sectionId: sectionId || undefined,
        voiceLabel: loaded.voiceLabel,
        saved,
        failed: failures,
      });
    } else {
      toast.error('None of those pictures could be filed.');
    }
  }

  const ready = items.filter((item) => item.status === 'ready').length;
  const failed = items.filter((item) => item.status === 'failed').length;
  const unmatched = items.filter((item) => item.status === 'unmatched').length;
  const duplicate = items.filter((item) => item.status === 'duplicate').length;

  /* Failures back in the queue. The files are still in memory, so a folder of
     forty where three dropped out on a flaky connection does not have to be
     picked again — and the thirty-seven that DID file are not sent twice. */
  const retry = () =>
    setItems((current) =>
      current.map((item) =>
        item.status === 'failed' ? { ...item, status: 'ready' as const, error: undefined } : item,
      ),
    );

  /* What the track and the action bar say. Read off the state above, never
     kept: the run's progress is the only clock this screen has. */
  const filing = progress !== null && progress.done < progress.total;
  const finished = progress !== null && progress.done >= progress.total;
  const step = !loaded ? 1 : items.length === 0 ? 2 : finished ? 4 : 3;
  const status = progress
    ? filing
      ? `Filing ${progress.done} of ${progress.total}…`
      : failed > 0
        ? `${progress.total - failed} filed, ${failed} did not`
        : `${progress.total} filed`
    : `${ready} of ${items.length} ready to file`;

  const steps = [
    {
      label: 'Pick the roll',
      caption: loaded
        ? `${loaded.rows.length} child${loaded.rows.length === 1 ? '' : 'ren'} · ${loaded.filed} with a picture`
        : reading
          ? 'Reading the roll…'
          : 'Assessment, class and picture',
    },
    {
      label: 'Choose the pictures',
      caption:
        items.length > 0
          ? `${items.length} picture${items.length === 1 ? '' : 's'} read`
          : 'Named by admission number',
    },
    {
      label: 'Check and file',
      caption: items.length > 0 ? status : 'Nothing uploads until you press File',
    },
  ];

  return (
    <div className="space-y-5">
      {/* ------------------------------------------------ where the run is */}
      <section className={UPLOAD_FRAME}>
        <UploadSteps steps={steps} current={step} />
      </section>

      {/* The roll on the left, the pictures on the right: they are chosen in
          that order, and the folder means nothing until the roll is read. */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        {/* ----------------------------------------------- 1 — which roll */}
        <UploadPanel
          title="Pick the roll"
          description="One class of one assessment, and the picture the card prints."
          className="flex flex-col"
        >
          <div className="grid flex-1 content-start gap-3 p-4 sm:grid-cols-2 sm:p-5">
            <label className="block">
              <Caption>Assessment</Caption>
              <select value={examId} onChange={(e) => setExamId(e.target.value)} className={CONTROL}>
                <option value="">Pick an assessment…</option>
                {exams.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                    {row.status === 'open' ? '' : ` · ${row.status}`}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <Caption>Class</Caption>
              <select value={classId} onChange={(e) => setClassId(e.target.value)} className={CONTROL}>
                <option value="">Pick a class…</option>
                {classes.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <Caption>Section</Caption>
              <select
                value={sectionId}
                disabled={!loaded || loaded.sections.length === 0}
                onChange={(e) => setSectionId(e.target.value)}
                className={CONTROL}
              >
                <option value="">Every section together</option>
                {(loaded?.sections ?? []).map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <Caption>Picture</Caption>
              <select value={kind} onChange={(e) => setKind(e.target.value)} className={CONTROL}>
                {imageKinds.map((row) => (
                  <option key={row.key} value={row.key}>
                    {row.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {loaded && (
            <UploadPanelFooter className="justify-start">
              <p className="flex min-w-0 items-start gap-2 text-xs text-muted-foreground">
                <Users className="mt-px size-3.5 shrink-0 text-primary-strong" aria-hidden />
                <span className="text-pretty">
                  {`${loaded.rows.length} child${loaded.rows.length === 1 ? '' : 'ren'} on this roll · ${loaded.filed} already have a picture. A new one is a new version — the one before it is kept, and the card prints the latest.`}
                </span>
              </p>
            </UploadPanelFooter>
          )}
          {reading && (
            <UploadPanelFooter className="justify-start">
              <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
                reading this roll…
              </p>
            </UploadPanelFooter>
          )}
          {!loaded && !reading && (
            <UploadPanelFooter className="justify-start">
              <p className="text-xs text-pretty text-muted-foreground">
                The roll is read as soon as an assessment and a class are chosen.
              </p>
            </UploadPanelFooter>
          )}
        </UploadPanel>

        {/* ------------------------------------------------- 2 — the folder */}
        <UploadPanel
          title="Choose the pictures"
          description="Name each one after the child's admission number, for example ADM1041.jpg. Nothing is uploaded yet."
          badge={items.length > 0 ? `${items.length} read` : undefined}
          className="flex flex-col"
        >
          <div className="flex flex-1 flex-col p-4 sm:p-5">
            <UploadDropzone
              compact
              inputRef={folder}
              accept="image/*"
              multiple
              disabled={!loaded || progress !== null}
              busy={reading || filing}
              busyLabel={
                reading
                  ? 'Reading this roll…'
                  : `Filing ${progress?.done ?? 0} of ${progress?.total ?? 0}…`
              }
              onFiles={read}
              icon={ImageUp}
              title={
                !loaded
                  ? 'Pick the roll first'
                  : progress !== null
                    ? 'These pictures have been sent'
                    : items.length > 0
                      ? 'Drop a different set of pictures here'
                      : 'Drop the pictures here'
              }
              browseLabel={
                !loaded || progress !== null
                  ? null
                  : items.length > 0
                    ? 'choose a different folder'
                    : 'choose a folder'
              }
              meta="Images named by admission number · nothing is uploaded yet"
              metaIcon={FileImage}
            />
          </div>
        </UploadPanel>
      </div>

      {/* -------------------------------------------- 3 — what it matched */}
      {items.length > 0 && (
        <div className="space-y-4">
          <div
            className={cn(
              'grid grid-cols-2 gap-3',
              failed > 0 ? 'lg:grid-cols-4' : 'sm:grid-cols-3',
            )}
          >
            <StatCard
              label="Ready to file"
              value={ready}
              hint={progress ? undefined : 'Nothing is uploaded yet'}
              icon={CheckCircle2}
              tone={ready > 0 ? 'success' : 'neutral'}
              index={0}
            />
            <StatCard
              label="Match nobody"
              value={unmatched}
              hint={unmatched > 0 ? 'Left out of the upload' : undefined}
              icon={UserX}
              tone={unmatched > 0 ? 'warning' : 'neutral'}
              index={1}
            />
            <StatCard
              label="Name one child twice"
              value={duplicate}
              hint={duplicate > 0 ? 'Both copies held back' : undefined}
              icon={Copy}
              tone={duplicate > 0 ? 'warning' : 'neutral'}
              index={2}
            />
            {failed > 0 && (
              <StatCard
                label="Failed"
                value={failed}
                hint="The reason is on each row"
                icon={XCircle}
                tone="destructive"
                index={3}
              />
            )}
          </div>

          {held && (
            <UploadNotice tone="warning" icon={Info}>
              {heldReason}
            </UploadNotice>
          )}

          {(unmatched > 0 || duplicate > 0) && (
            <UploadNotice tone="warning" icon={AlertTriangle}>
              {unmatched > 0 &&
                `${unmatched} file${unmatched === 1 ? ' names a number' : 's name numbers'} nobody on this roll has. `}
              {duplicate > 0 &&
                `${duplicate} name a child another file already names — both are held back, because picking either silently is how a class gets the wrong drawings. `}
              They are left out; the rest file normally.
            </UploadNotice>
          )}

          {/* The match itself — the thing a dialog had to cramp. */}
          <UploadPanel
            title="What it matched"
            description="Each file against the child its name points at. Nothing is uploaded until you press File."
            badge={`${items.length} file${items.length === 1 ? '' : 's'}`}
          >
            <Table scrollLabel="Each picture and the child it matched">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-72 pl-4 sm:pl-5">File</TableHead>
                  <TableHead className="w-32">Number</TableHead>
                  <TableHead>Child</TableHead>
                  <TableHead className="w-44 pr-4 text-right sm:pr-5">Outcome</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => (
                  <TableRow key={item.key}>
                    <TableCell className="pl-4 sm:pl-5">
                      <span className="flex min-w-0 items-center gap-2">
                        <FileImage className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                        <span className="block max-w-72 truncate text-foreground" title={item.file.name}>
                          {item.file.name}
                        </span>
                      </span>
                    </TableCell>
                    <TableCell className="tabular-nums text-muted-foreground">{item.number}</TableCell>
                    <TableCell>
                      {item.row ? (
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="text-foreground">{item.row.name}</span>
                          {item.row.url && (
                            <span className="rounded-full bg-info-subtle px-2 py-0.5 text-xs font-medium text-info-strong">
                              replaces one on file
                            </span>
                          )}
                        </span>
                      ) : (
                        <span className="text-warning-strong">nobody on this roll</span>
                      )}
                    </TableCell>
                    <TableCell className="pr-4 text-right sm:pr-5">
                      <Outcome item={item} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </UploadPanel>

          {/* The decision travels with the scroll: on a folder of forty the
              button is otherwise a screen below the figures it follows from.
              `bottom` comes from `--app-dock-inset` so the bar clears the dock
              navigation rather than hiding under it. */}
          <div className="sticky bottom-[var(--app-dock-inset,0px)] z-20 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t-2 border-gold bg-paper px-4 py-3 shadow-[0_-8px_16px_-12px_rgb(0_0_0/0.25)] sm:-mx-6 sm:px-6">
            <p
              className="min-w-0 flex-[1_1_14rem] text-sm text-muted-foreground"
              aria-live="polite"
            >
              <span className="font-semibold text-foreground">{status}</span>
              {!progress && ' · nothing is uploaded until you press File.'}
            </p>

            <div className="flex flex-wrap gap-2 max-sm:w-full">
              {failed > 0 && (
                <Button
                  variant="outline"
                  disabled={progress !== null}
                  onClick={retry}
                  className="max-sm:flex-1"
                >
                  <RefreshCw className="size-4" aria-hidden />
                  Try the {failed} again
                </Button>
              )}
              <Button
                disabled={held || ready === 0 || progress !== null}
                title={held ? heldReason : undefined}
                onClick={run}
                className="max-sm:flex-1"
              >
                {progress ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Check className="size-4" aria-hidden />
                )}
                {progress ? `${progress.done} of ${progress.total}…` : `File ${ready} picture${ready === 1 ? '' : 's'}`}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* ---------------------------------------------------- The history */}
      <UploadPanel
        title="Uploads so far"
        description="One line per folder, newest first. Kept on the audit trail, which nothing can edit."
        badge={history.length > 0 ? `${history.length} shown` : undefined}
      >
        {history.length === 0 ? (
          <UploadEmpty icon={History} title="No uploads yet">
            No pictures have been filed from a folder yet.
          </UploadEmpty>
        ) : (
          <Table scrollLabel="Uploads so far">
            <TableHeader>
              <TableRow>
                <TableHead className="w-48 pl-4 sm:pl-5">When</TableHead>
                <TableHead className="w-40">Who</TableHead>
                <TableHead className="w-40">Roll</TableHead>
                <TableHead className="pr-4 sm:pr-5">What was filed</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {history.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="pl-4 whitespace-nowrap tabular-nums text-muted-foreground sm:pl-5">
                    {formatDateTime(row.at)}
                  </TableCell>
                  <TableCell className="text-foreground">{row.who ?? '—'}</TableCell>
                  <TableCell className="text-muted-foreground">{row.roll ?? '—'}</TableCell>
                  <TableCell className="pr-4 whitespace-normal text-foreground sm:pr-5">
                    {row.summary ?? '—'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </UploadPanel>
    </div>
  );
}

/** One file's state, in the words the row needs rather than a status code. */
function Outcome({ item }: { item: Candidate }) {
  if (item.status === 'saved') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-success-subtle px-2 py-0.5 text-xs font-medium text-success-strong">
        <Check className="size-3.5" aria-hidden />
        Filed
      </span>
    );
  }
  if (item.status === 'failed') {
    return (
      <span
        className="inline-flex max-w-64 items-start gap-1 text-left text-xs font-medium whitespace-normal text-destructive"
        title={item.error}
      >
        <XCircle className="mt-px size-3.5 shrink-0" aria-hidden />
        <span className="min-w-0">{item.error ?? 'Did not file'}</span>
      </span>
    );
  }
  if (item.status === 'unmatched') {
    return (
      <span className="rounded-full bg-warning-subtle px-2 py-0.5 text-xs font-medium text-warning-strong">
        No match
      </span>
    );
  }
  if (item.status === 'duplicate') {
    return (
      <span className="rounded-full bg-warning-subtle px-2 py-0.5 text-xs font-medium text-warning-strong">
        Named twice
      </span>
    );
  }
  return (
    <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
      Ready
    </span>
  );
}

function Caption({ children }: { children: React.ReactNode }) {
  return (
    <span className="mb-1 block text-[0.6875rem] font-semibold tracking-[0.055em] text-muted-foreground uppercase">
      {children}
    </span>
  );
}
