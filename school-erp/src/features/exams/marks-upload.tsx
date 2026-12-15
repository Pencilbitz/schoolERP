'use client';

import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  History,
  Loader2,
  Upload,
  UserX,
} from '@/components/icons';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { notifyActionFailure } from '@/components/feedback/notice';
import { StatCard } from '@/components/shared/stat-card';
import {
  UPLOAD_FRAME,
  UPLOAD_HEAD,
  UPLOAD_ROW,
  UploadEmpty,
  UploadFigure,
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
import { loadWorkbookScope } from '@/features/exams/workbook-scope-actions';
import type { WorkbookScope } from '@/features/exams/workbook-scope-schema';
import { useTransition } from '@/hooks/use-transition';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The workbook, with room to read what went wrong.
 *
 * ── What this has that the dialog could not ───────────────────────────────
 * The dialog does the same four steps and does them well when the file is
 * right. When it is not, it has to report forty messages — each naming a
 * sheet, a row and a reason — inside 768px of modal, and a school's response
 * to that is to close it and guess. Here they are a table, with the sheet a
 * column of its own, and the error report is still downloadable for somebody
 * who wants to fix the file beside it.
 *
 * ── Why the history is here and not on the board ──────────────────────────
 * "Who uploaded these?" is asked at the moment somebody doubts a mark, and the
 * answer is a different shape from the board's job. Each row is one workbook —
 * one act by one person on one file — read off `audit_logs`, which is
 * append-only, so this cannot be tidied by the person who wants it tidied.
 */

interface SubjectVerdict {
  label: string;
  sheet: string | null;
  missing: boolean;
  ready: number;
  issues: number;
}

interface Preview {
  ready: number;
  issues: number;
  unknown: number;
  subjects: SubjectVerdict[];
  skipped: { label: string; why: string }[];
  messages: { row: number; sheet: string; message: string }[];
}

export interface ImportRecord {
  id: string;
  who: string | null;
  roll: string | null;
  summary: string | null;
  at: string;
}

const CONTROL =
  'h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-50';

export function MarksUpload({
  exams,
  classes,
  seedExamId,
  seedClassId,
  yearLocked,
  yearLockedReason,
  history,
}: {
  exams: { id: string; name: string; status: string }[];
  classes: { id: string; name: string }[];
  /** What the board was showing, so arriving from it asks nothing again. */
  seedExamId: string | null;
  seedClassId: string | null;
  yearLocked: boolean;
  yearLockedReason?: string;
  history: ImportRecord[];
}) {
  const [examId, setExamId] = useState(seedExamId ?? '');
  const [classId, setClassId] = useState(seedClassId ?? '');
  const [sectionId, setSectionId] = useState('');
  const [maps, setMaps] = useState<string[]>([]);
  /**
   * The roll's subjects, stamped with the roll they were read for.
   *
   * Held as a pair rather than reset when the pickers move: resetting means a
   * synchronous `setState` in an effect, and — more to the point — there is a
   * window between changing the class and the read landing in which the old
   * roll's subject ids are still in `maps`. Stamping makes that window
   * express itself as "not loaded yet" instead of as another class's subjects
   * sitting under this one's name.
   */
  const [scope, setScope] = useState<{ roll: string; data: WorkbookScope } | null>(null);
  const [reading, startReading] = useTransition();

  const [busy, setBusy] = useState<'template' | 'validate' | 'errors' | 'commit' | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const roll = `${examId}:${classId}`;
  /** Only the answer that belongs to the roll on screen — see the state. */
  const loaded = scope?.roll === roll ? scope.data : null;

  /* Re-read when the assessment or the class changes, and only then — the
     section and the subjects are chosen FROM the answer. */
  useEffect(() => {
    if (!examId || !classId) return;
    startReading(async () => {
      const result = await loadWorkbookScope({ examId, classId });
      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }
      setScope({ roll: `${examId}:${classId}`, data: result.data });
      setMaps(
        result.data.options
          .filter((option) => option.kind === 'mapped')
          .map((option) => option.value.replace(/^map:/, '')),
      );
      setSectionId((was) =>
        result.data.sections.some((section) => section.id === was) ? was : '',
      );
      /* A new roll invalidates a preview taken against the old one — a count
         reported for a file this screen is no longer about to write is the
         one lie it could tell. */
      setPreview(null);
    });
  }, [examId, classId]);

  const stage = loaded?.status ?? exams.find((row) => row.id === examId)?.status;
  const stageHeld = stage !== undefined && stage !== 'open';
  const held = yearLocked || stageHeld;
  const heldReason = yearLocked
    ? yearLockedReason
    : stage === 'draft'
      ? 'That assessment is still a draft. Open it for mark entry and the import runs.'
      : 'Entry is closed for that assessment — re-open it to change its marks.';

  const ready = loaded !== null && maps.length > 0;

  const url = (action: string) => {
    const params = new URLSearchParams({ maps: maps.join(',') });
    if (sectionId) params.set('section', sectionId);
    return `/api/exams/marks/${action}?${params.toString()}`;
  };

  async function download(action: 'template' | 'errors') {
    setBusy(action);
    try {
      const body = new FormData();
      if (action === 'errors' && file) body.append('file', file);
      const response = await fetch(url(action), { method: 'POST', body });
      if (!response.ok) {
        const detail = await response.json().catch(() => ({ error: 'That did not work.' }));
        notifyActionFailure({ error: detail.error ?? 'That did not work.' });
        return;
      }
      const blob = await response.blob();
      const href = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = href;
      link.download =
        action === 'template' ? 'marks-workbook.xlsx' : 'marks-workbook-errors.xlsx';
      link.click();
      URL.revokeObjectURL(href);
    } finally {
      setBusy(null);
    }
  }

  async function post(action: 'validate' | 'commit') {
    if (!file) return;
    setBusy(action);
    try {
      const body = new FormData();
      body.append('file', file);
      const response = await fetch(url(action), { method: 'POST', body });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        notifyActionFailure({ error: data?.error ?? 'That did not work.' });
        return;
      }
      if (action === 'validate') {
        setPreview(data as Preview);
        return;
      }
      toast.success(
        `${data.saved} mark${data.saved === 1 ? '' : 's'} written${
          data.cleared > 0 ? `, ${data.cleared} cleared` : ''
        }.`,
      );
      /* The file is spent: it has been written, and pressing Import again
         would write it a second time against a preview taken before. */
      setFile(null);
      setPreview(null);
      if (input.current) input.current.value = '';
    } finally {
      setBusy(null);
    }
  }

  const mapped = (loaded?.options ?? []).filter((option) => option.kind === 'mapped');

  /*
    Where the run has got to, for the track at the top. Read off the state
    above rather than kept as state of its own, so it cannot disagree with the
    panels under it: a preview means the file has been checked, a file means it
    is waiting to be, a ready roll means the workbook can be downloaded.
  */
  const examName = exams.find((row) => row.id === examId)?.name;
  const classLabel = classes.find((row) => row.id === classId)?.name;
  const step = preview ? 4 : file ? 3 : ready ? 2 : 1;
  const steps = [
    {
      label: 'Choose the roll',
      caption:
        examName && classLabel ? `${examName} · ${classLabel}` : 'An assessment and a class',
    },
    {
      label: 'Fill the workbook',
      caption: loaded
        ? `${maps.length} of ${mapped.length} subject${mapped.length === 1 ? '' : 's'}`
        : 'A sheet per subject',
    },
    { label: 'Check the file', caption: file ? file.name : 'The filled-in .xlsx' },
    {
      label: 'Import',
      caption: preview
        ? preview.issues > 0
          ? `${preview.ready} ready, ${preview.issues} to fix`
          : `${preview.ready} ready`
        : 'Nothing is written until you say so',
    },
  ];

  return (
    <div className="space-y-5">
      <div className={UPLOAD_FRAME}>
        <UploadSteps steps={steps} current={step} />
      </div>

      {/* ------------------------------------------------- 1 — which roll */}
      <UploadPanel
        title="Which roll"
        description="The workbook is built for one class of one assessment, one sheet per subject."
      >
        <div className="grid gap-3 px-4 py-4 sm:grid-cols-3 sm:px-5 2xl:grid-fill-3">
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
        </div>

        {/* The subjects, narrowed by the three above — a sheet each. */}
        <div className="border-t border-border/70 px-4 py-4 sm:px-5">
          <span className="mb-2 flex flex-wrap items-baseline gap-x-2">
            <Caption>Subjects</Caption>
            {reading ? (
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <Loader2 className="size-3 animate-spin" aria-hidden />
                reading this roll…
              </span>
            ) : (
              <span className="text-xs text-muted-foreground">
                {!loaded
                  ? 'pick an assessment and a class'
                  : mapped.length === 0
                    ? 'nothing on this roll is built from columns, so there is no workbook to make'
                    : `${maps.length} of ${mapped.length} on the workbook`}
              </span>
            )}
            {mapped.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setMaps((was) =>
                    was.length === mapped.length
                      ? []
                      : mapped.map((option) => option.value.replace(/^map:/, '')),
                  )
                }
                className="ml-auto cursor-pointer text-xs underline"
              >
                {maps.length === mapped.length ? 'Clear' : 'All of them'}
              </button>
            )}
          </span>

          <div className="flex flex-wrap gap-1.5">
            {mapped.map((option) => {
              const id = option.value.replace(/^map:/, '');
              const on = maps.includes(id);
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    setMaps((was) =>
                      was.includes(id) ? was.filter((x) => x !== id) : [...was, id],
                    )
                  }
                  className={cn(
                    'inline-flex cursor-pointer items-center gap-1 rounded-full border px-3 py-1.5 text-sm transition-colors',
                    on
                      ? 'border-primary bg-primary/10 font-medium text-primary-strong'
                      : 'border-border text-muted-foreground hover:bg-surface',
                  )}
                >
                  {on && <Check className="size-3.5" aria-hidden />}
                  {option.subjectName}
                  {option.columns === 0 && <span className="opacity-60">· no columns</span>}
                </button>
              );
            })}
          </div>
        </div>
      </UploadPanel>

      {/* ------------------------------------------------ 2 — the workbook
          Download on the left, the filled file on the right: the two halves
          of the step read in the order they happen, and on a phone they stack
          in that order. */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
        <section className={cn('flex flex-col', UPLOAD_FRAME)}>
          <header className="flex items-center gap-3 border-b border-border/70 px-4 py-3.5 sm:px-5">
            <span className="flex size-9 shrink-0 items-center justify-center bg-success-subtle text-success-strong">
              <FileSpreadsheet className="size-4.5" aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 className="text-[0.9375rem] leading-snug font-semibold text-foreground">
                Download it, fill it in
              </h2>
              <p className="text-xs text-muted-foreground">Excel workbook (.xlsx), a sheet per subject</p>
            </div>
          </header>

          <div className="flex flex-1 flex-col gap-4 p-4 sm:p-5">
            {loaded && mapped.length > 0 && (
              <UploadFigure
                value={maps.length}
                total={mapped.length}
                unit={mapped.length === 1 ? 'subject' : 'subjects'}
              />
            )}

            <p className="text-sm text-pretty text-muted-foreground">
              Type a mark, or AB, or EX. A blank cell is left exactly as it is, and re-uploading a
              corrected file updates the marks rather than duplicating them.
            </p>

            <Button
              variant="outline"
              className="mt-auto w-full"
              disabled={!ready || busy !== null}
              onClick={() => download('template')}
            >
              {busy === 'template' ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Download className="size-4" aria-hidden />
              )}
              Download the workbook
            </Button>
          </div>
        </section>

        <UploadPanel
          title="Bring it back"
          description="Checked row by row against the enrolled students before anything is written."
          className="flex flex-col"
        >
          <div className="flex flex-1 flex-col p-4 sm:p-5">
            <UploadDropzone
              inputRef={input}
              accept=".xlsx"
              compact
              busy={busy === 'validate'}
              disabled={busy !== null && busy !== 'validate'}
              icon={file ? FileSpreadsheet : Upload}
              title={
                file ? <span className="break-all">{file.name}</span> : 'Drop the filled-in workbook here'
              }
              browseLabel={file ? 'choose a different file' : 'choose the filled file'}
              meta="Excel .xlsx · nothing is saved yet"
              onFiles={(files) => {
                setFile(files[0] ?? null);
                setPreview(null);
              }}
              /* A pick that comes back empty clears the file, as the bare
                 input always did; the dropzone itself only reports a pick
                 that holds something. */
              inputProps={{
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                  if (!event.target.files?.length) {
                    setFile(null);
                    setPreview(null);
                  }
                },
              }}
            />
          </div>

          <UploadPanelFooter>
            {file ? (
              <span className="inline-flex min-w-0 flex-[1_1_12rem] items-center gap-1.5 text-xs text-muted-foreground">
                <FileSpreadsheet className="size-3.5 shrink-0" aria-hidden />
                <span className="truncate">{file.name}</span>
              </span>
            ) : (
              <span className="text-xs text-muted-foreground">No file chosen yet</span>
            )}
            <Button
              className="max-sm:w-full"
              disabled={!file || busy !== null}
              onClick={() => post('validate')}
            >
              {busy === 'validate' && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Check it
            </Button>
          </UploadPanelFooter>
        </UploadPanel>
      </div>

      {/* ---------------------------------------------- 3 — what it found */}
      {preview && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <StatCard
              label="Ready to write"
              value={preview.ready.toLocaleString()}
              hint="Nothing has been saved yet"
              icon={CheckCircle2}
              tone={preview.ready > 0 ? 'success' : 'neutral'}
              index={0}
            />
            <StatCard
              label="Rows with a problem"
              value={preview.issues.toLocaleString()}
              hint={preview.messages.length > 0 ? 'Listed below, and in the error report' : undefined}
              icon={AlertTriangle}
              tone={preview.issues > 0 ? 'destructive' : 'neutral'}
              index={1}
            />
            <StatCard
              label="Rows for nobody on this roll"
              value={preview.unknown.toLocaleString()}
              icon={UserX}
              tone={preview.unknown > 0 ? 'warning' : 'neutral'}
              index={2}
            />
          </div>

          {held && (
            <UploadNotice tone="warning" icon={AlertTriangle}>
              {heldReason}
            </UploadNotice>
          )}

          {/* One row per sheet — which were found, and what each holds. */}
          <UploadPanel
            title="What the file says"
            description="Checked row by row against the enrolled students. Nothing has been saved yet."
            badge={`${preview.subjects.length} subject${preview.subjects.length === 1 ? '' : 's'}`}
          >
            <div
              className={cn(
                'grid grid-cols-[minmax(0,1fr)_auto] gap-3 px-4 py-2.5 sm:px-5',
                UPLOAD_HEAD,
              )}
            >
              <span>Subject</span>
              <span className="text-right">In the file</span>
            </div>
            <ul>
              {preview.subjects.map((subject) => (
                <li
                  key={subject.label}
                  className={cn(
                    'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-2.5 text-sm sm:px-5',
                    UPLOAD_ROW,
                  )}
                >
                  <span className="min-w-0 break-words">
                    <span className="block font-medium text-foreground">{subject.label}</span>
                    {subject.sheet && (
                      <span className="block text-xs text-muted-foreground">
                        sheet “{subject.sheet}”
                      </span>
                    )}
                  </span>
                  {subject.missing ? (
                    <span className="max-w-[12rem] text-right text-xs text-muted-foreground">
                      not in the file — left alone
                    </span>
                  ) : (
                    <span className="flex flex-wrap justify-end gap-1.5 text-xs font-medium tabular-nums">
                      <span
                        className={cn(
                          'rounded-full px-2 py-0.5 whitespace-nowrap',
                          subject.ready > 0
                            ? 'bg-success-subtle text-success-strong'
                            : 'bg-muted text-muted-foreground',
                        )}
                      >
                        {subject.ready} ready
                      </span>
                      {subject.issues > 0 && (
                        <span className="rounded-full bg-destructive-subtle px-2 py-0.5 whitespace-nowrap text-destructive">
                          {subject.issues} to fix
                        </span>
                      )}
                    </span>
                  )}
                </li>
              ))}
            </ul>

            {preview.skipped.length > 0 && (
              <ul className="space-y-0.5 border-t border-border/70 bg-surface/60 px-4 py-2.5 text-xs text-muted-foreground sm:px-5">
                {preview.skipped.map((entry) => (
                  <li key={entry.label}>
                    <span className="font-medium text-foreground">{entry.label}</span> — {entry.why}
                  </li>
                ))}
              </ul>
            )}
          </UploadPanel>

          {/*
            ── The part a dialog had no room for ─────────────────────────────
            A sheet, a row and a sentence. It was a cramped scrolling list in
            768px of modal; forty of them is the state in which somebody gives
            up and guesses, which is exactly when they most need to read it.
          */}
          {preview.messages.length > 0 && (
            <UploadPanel
              title="Rows that will not be written"
              badge={`${preview.messages.length} row${preview.messages.length === 1 ? '' : 's'}`}
              tone="danger"
            >
              <Table className="min-w-[36rem]" scrollLabel="Rows that will not be written">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-24 pl-4 sm:pl-5">Row</TableHead>
                    <TableHead className="w-56">Sheet</TableHead>
                    <TableHead>What is wrong</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {preview.messages.map((message, index) => (
                    <TableRow key={`${message.sheet}:${message.row}:${index}`}>
                      <TableCell className="pl-4 tabular-nums sm:pl-5">{message.row}</TableCell>
                      <TableCell className="text-muted-foreground">{message.sheet}</TableCell>
                      <TableCell className="whitespace-normal">{message.message}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </UploadPanel>
          )}

          {/* The decision travels with the scroll, so on a file with forty bad
              rows the import button is not a screen and a half below the
              figures it follows from. `bottom` clears the dock navigation. */}
          <div className="sticky bottom-[var(--app-dock-inset,0px)] z-20 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t-2 border-gold bg-paper px-4 py-3 shadow-[0_-8px_16px_-12px_rgb(0_0_0/0.25)] sm:-mx-6 sm:px-6">
            {file && (
              <span className="inline-flex min-w-0 flex-[1_1_12rem] items-center gap-1.5 text-sm text-muted-foreground">
                <FileSpreadsheet className="size-4 shrink-0" aria-hidden />
                <span className="truncate">{file.name}</span>
              </span>
            )}

            <div className="ml-auto flex flex-wrap items-center gap-2">
              {preview.issues > 0 && (
                <Button
                  variant="outline"
                  disabled={busy !== null}
                  onClick={() => download('errors')}
                >
                  {busy === 'errors' ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  ) : (
                    <Download className="size-4" aria-hidden />
                  )}
                  Error report
                </Button>
              )}
              <Button
                disabled={held || busy !== null || preview.ready === 0}
                title={held ? heldReason : undefined}
                onClick={() => post('commit')}
              >
                {busy === 'commit' ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Check className="size-4" aria-hidden />
                )}
                Import {preview.ready} row{preview.ready === 1 ? '' : 's'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* ---------------------------------------------------- The history */}
      <UploadPanel
        title="Imports so far"
        description="One line per workbook, newest first. Kept on the audit trail, which nothing can edit."
      >
        {history.length === 0 ? (
          <UploadEmpty icon={History} title="No imports yet">
            No marks have been imported from a workbook yet.
          </UploadEmpty>
        ) : (
          <Table className="min-w-[44rem]" scrollLabel="Imports so far">
            <TableHeader>
              <TableRow>
                <TableHead className="w-48 pl-4 sm:pl-5">When</TableHead>
                <TableHead className="w-40">Who</TableHead>
                <TableHead className="w-40">Roll</TableHead>
                <TableHead>What was written</TableHead>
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
      </UploadPanel>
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
