
'use client';

import {
  AlertTriangle,
  Check,
  FolderOpen,
  History,
  Info,
  Loader2,
  RefreshCw,
} from '@/components/icons';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { notifyActionFailure } from '@/components/feedback/notice';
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

  function read(list: FileList | null) {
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

  return (
    <div className="space-y-4">
      {/* ------------------------------------------------- 1 — which roll */}
      <section className="surface-card overflow-hidden">
        <StepHead
          index={1}
          title="Which roll"
          hint="One class of one assessment, and the picture the card prints."
        />

        <div className="grid gap-3 px-4 py-3 sm:grid-cols-4 2xl:grid-fill-4 sm:px-5">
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
          <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground sm:px-5">
            {`${loaded.rows.length} child${loaded.rows.length === 1 ? '' : 'ren'} on this roll · ${loaded.filed} already have a picture. A new one is a new version — the one before it is kept, and the card prints the latest.`}
          </p>
        )}
        {reading && (
          <p className="flex items-center gap-1.5 border-t border-border px-4 py-2 text-xs text-muted-foreground sm:px-5">
            <Loader2 className="size-3 animate-spin" aria-hidden />
            reading this roll…
          </p>
        )}
      </section>

      {/* ------------------------------------------------- 2 — the folder */}
      <section className="surface-card overflow-hidden">
        <StepHead
          index={2}
          title="Choose the pictures"
          hint="Name each one after the child's admission number, for example ADM1041.jpg. Nothing is uploaded yet."
        />

        <div className="flex flex-wrap items-center gap-2 px-4 py-3 sm:px-5">
          <input
            ref={folder}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(event) => read(event.target.files)}
          />
          <Button
            variant="outline"
            disabled={!loaded || progress !== null}
            onClick={() => folder.current?.click()}
          >
            <FolderOpen className="mr-1.5 size-4" aria-hidden />
            {items.length > 0 ? 'Choose a different folder' : 'Choose a folder'}
          </Button>

          {items.length > 0 && (
            <span className="text-xs text-muted-foreground">
              {`${items.length} picture${items.length === 1 ? '' : 's'} read`}
            </span>
          )}
        </div>
      </section>

      {/* -------------------------------------------- 3 — what it matched */}
      {items.length > 0 && (
        <section className="surface-card overflow-hidden">
          <StepHead
            index={3}
            title="What it matched"
            hint="Each file against the child its name points at. Nothing is uploaded until you press below."
          />

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-surface/40 px-4 py-3 sm:px-5">
            <Figure n={ready} label="ready to file" tone="good" />
            <Figure n={unmatched} label="match nobody" tone={unmatched > 0 ? 'warn' : 'plain'} />
            <Figure n={duplicate} label="name one child twice" tone={duplicate > 0 ? 'warn' : 'plain'} />
            {failed > 0 && <Figure n={failed} label="failed" tone="warn" />}

            <div className="ml-auto flex flex-wrap items-center gap-2">
              {failed > 0 && (
                <Button variant="outline" size="sm" disabled={progress !== null} onClick={retry}>
                  <RefreshCw className="mr-1.5 size-4" aria-hidden />
                  Try the {failed} again
                </Button>
              )}
              <Button
                disabled={held || ready === 0 || progress !== null}
                title={held ? heldReason : undefined}
                onClick={run}
              >
                {progress ? (
                  <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden />
                ) : (
                  <Check className="mr-1.5 size-4" aria-hidden />
                )}
                {progress ? `${progress.done} of ${progress.total}…` : `File ${ready} picture${ready === 1 ? '' : 's'}`}
              </Button>
            </div>
          </div>

          {held && (
            <p className="flex items-start gap-2 border-b border-warning/40 bg-warning/5 px-4 py-2.5 text-sm text-warning-foreground sm:px-5">
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{heldReason}</span>
            </p>
          )}

          {(unmatched > 0 || duplicate > 0) && (
            <p className="flex items-start gap-2 border-b border-border bg-surface/40 px-4 py-2.5 text-xs text-muted-foreground sm:px-5">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning-foreground" aria-hidden />
              <span>
                {unmatched > 0 &&
                  `${unmatched} file${unmatched === 1 ? ' names a number' : 's name numbers'} nobody on this roll has. `}
                {duplicate > 0 &&
                  `${duplicate} name a child another file already names — both are held back, because picking either silently is how a class gets the wrong drawings. `}
                They are left out; the rest file normally.
              </span>
            </p>
          )}

          {/* The match itself — the thing a dialog had to cramp. */}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-72 pl-4 sm:pl-5">File</TableHead>
                <TableHead className="w-32">Number</TableHead>
                <TableHead>Child</TableHead>
                <TableHead className="w-44 text-right">Outcome</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item.key}>
                  <TableCell className="pl-4 sm:pl-5">
                    <span className="block max-w-72 truncate" title={item.file.name}>
                      {item.file.name}
                    </span>
                  </TableCell>
                  <TableCell className="tabular-nums text-muted-foreground">{item.number}</TableCell>
                  <TableCell>
                    {item.row ? (
                      <span className="flex flex-wrap items-baseline gap-x-2">
                        <span>{item.row.name}</span>
                        {item.row.url && (
                          <span className="text-xs text-muted-foreground">replaces one on file</span>
                        )}
                      </span>
                    ) : (
                      <span className="text-warning-foreground">nobody on this roll</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <Outcome item={item} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      )}

      {/* ---------------------------------------------------- The history */}
      <section className="surface-card overflow-hidden">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-surface/40 px-4 py-2.5 sm:px-5">
          <History className="size-4 text-muted-foreground" aria-hidden />
          <p className="text-sm font-semibold">Uploads so far</p>
          <p className="text-xs text-muted-foreground">
            One line per folder, newest first. Kept on the audit trail, which nothing can edit.
          </p>
        </div>

        {history.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground sm:px-5">
            No pictures have been filed from a folder yet.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-48 pl-4 sm:pl-5">When</TableHead>
                <TableHead className="w-40">Who</TableHead>
                <TableHead className="w-40">Roll</TableHead>
                <TableHead>What was filed</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {history.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="pl-4 whitespace-nowrap tabular-nums text-muted-foreground sm:pl-5">
                    {formatDateTime(row.at)}
                  </TableCell>
                  <TableCell>{row.who ?? '—'}</TableCell>
                  <TableCell className="text-muted-foreground">{row.roll ?? '—'}</TableCell>
                  <TableCell className="whitespace-normal">{row.summary ?? '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>
    </div>
  );
}

/** One file's state, in the words the row needs rather than a status code. */
function Outcome({ item }: { item: Candidate }) {
  if (item.status === 'saved') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-success-strong">
        <Check className="size-3.5" aria-hidden />
        Filed
      </span>
    );
  }
  if (item.status === 'failed') {
    return (
      <span className="text-xs text-destructive" title={item.error}>
        {item.error ?? 'Did not file'}
      </span>
    );
  }
  if (item.status === 'unmatched') {
    return <span className="text-xs text-warning-foreground">No match</span>;
  }
  if (item.status === 'duplicate') {
    return <span className="text-xs text-warning-foreground">Named twice</span>;
  }
  return <span className="text-xs text-muted-foreground">Ready</span>;
}

function StepHead({ index, title, hint }: { index: number; title: string; hint: string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-surface/40 px-4 py-2.5 sm:px-5">
      <span
        className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-semibold text-primary-strong tabular-nums"
        aria-hidden
      >
        {index}
      </span>
      <p className="text-sm font-semibold">{title}</p>
      <p className="min-w-0 text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

function Caption({ children }: { children: React.ReactNode }) {
  return (
    <span className="mb-1 block text-[0.6875rem] font-semibold tracking-[0.055em] text-muted-foreground uppercase">
      {children}
    </span>
  );
}

function Figure({ n, label, tone }: { n: number; label: string; tone: 'good' | 'warn' | 'plain' }) {
  return (
    <span className="inline-flex items-baseline gap-1.5">
      <span
        className={cn(
          'text-lg font-semibold tabular-nums',
          tone === 'good' && n > 0 && 'text-success-strong',
          tone === 'warn' && 'text-warning-foreground',
        )}
      >
        {n}
      </span>
      <span className="text-xs text-muted-foreground">{label}</span>
    </span>
  );
}
