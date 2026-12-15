'use client';

import {
  AlertTriangle,
  Check,
  CheckCheck,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  History,
  Image as ImageIcon,
  Loader2,
  Upload,
} from '@/components/icons';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import Link from 'next/link';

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
import type { ImportRecord } from '@/features/exams/marks-upload';
import { loadRemarksScope } from '@/features/exams/remarks-scope-actions';
import type { RemarksScope } from '@/features/exams/remarks-scope-schema';
import { useTransition } from '@/hooks/use-transition';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The remarks workbook, with room to read what went wrong.
 *
 * Deliberately the same shape as `MarksUpload` — same four steps, same error
 * table, same history — because they are the same job on a different column
 * and a school should not have to learn the screen twice. What differs is the
 * middle question: marks ask which SUBJECTS, remarks ask which VOICES, and a
 * subject teacher's voice needs a subject of its own before it can be written.
 */

interface SheetVerdict {
  label: string;
  sheet: string | null;
  missing: boolean;
  ready: number;
  issues: number;
}

interface Preview {
  ready: number;
  unchanged: number;
  issues: number;
  sheets: SheetVerdict[];
  messages: { row: number; sheet: string; message: string }[];
  preview: { sheet: string; student: string; text: string }[];
}

const CONTROL =
  'h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-50';

export function RemarksUpload({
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
  seedExamId: string | null;
  seedClassId: string | null;
  yearLocked: boolean;
  yearLockedReason?: string;
  history: ImportRecord[];
}) {
  const [examId, setExamId] = useState(seedExamId ?? '');
  const [classId, setClassId] = useState(seedClassId ?? '');
  const [sectionId, setSectionId] = useState('');
  const [subjectMapId, setSubjectMapId] = useState('');
  const [voices, setVoices] = useState<string[]>([]);
  /** Stamped with the roll it was read for — see `MarksUpload`. */
  const [scope, setScope] = useState<{ roll: string; data: RemarksScope } | null>(null);
  const [reading, startReading] = useTransition();

  const [busy, setBusy] = useState<'template' | 'validate' | 'errors' | 'commit' | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const roll = `${examId}:${classId}`;
  const loaded = scope?.roll === roll ? scope.data : null;
  /** The voices this page cannot carry, so it can say where they live. */
  const imageVoices = loaded?.imageVoices ?? [];

  useEffect(() => {
    if (!examId || !classId) return;
    startReading(async () => {
      const result = await loadRemarksScope({ examId, classId });
      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }
      setScope({ roll: `${examId}:${classId}`, data: result.data });
      /* Every written voice, which is what a school filling a term's remarks
         wants; a subject-teacher sheet is left out until a subject is named,
         because the workbook cannot build one without it. */
      setVoices(result.data.voices.map((voice) => voice.key));
      setSectionId((was) =>
        result.data.sections.some((section) => section.id === was) ? was : '',
      );
      setSubjectMapId((was) =>
        result.data.subjects.some((subject) => subject.id === was) ? was : '',
      );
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
      : 'Entry is closed for that assessment — re-open it to change its remarks.';

  /** A subject teacher writes about ONE subject, so that voice needs one. */
  const needsSubject = voices.includes('subject_teacher') && subjectMapId === '';
  const ready = loaded !== null && voices.length > 0 && !needsSubject;

  const url = (action: string) => {
    const params = new URLSearchParams({
      exam: examId,
      class: classId,
      kinds: voices.join(','),
    });
    if (sectionId) params.set('section', sectionId);
    if (subjectMapId) params.set('subjectMap', subjectMapId);
    return `/api/exams/remarks/${action}?${params.toString()}`;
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
        action === 'template' ? 'remarks-workbook.xlsx' : 'remarks-workbook-errors.xlsx';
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
        `${data.saved} remark${data.saved === 1 ? '' : 's'} written${
          data.unchanged > 0 ? `, ${data.unchanged} unchanged` : ''
        }.`,
      );
      setFile(null);
      setPreview(null);
      if (input.current) input.current.value = '';
    } finally {
      setBusy(null);
    }
  }

  /*
    Where the run has got to, for the track at the top. Read off the state
    above rather than kept as state of its own — see `MarksUpload`.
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
      caption: !loaded
        ? 'A sheet per voice'
        : needsSubject
          ? 'A subject is still needed'
          : `${voices.length} of ${loaded.voices.length} voice${loaded.voices.length === 1 ? '' : 's'}`,
    },
    { label: 'Check the file', caption: file ? file.name : 'The filled-in .xlsx' },
    {
      label: 'Write',
      caption: preview
        ? preview.issues > 0
          ? `${preview.ready} to write, ${preview.issues} to fix`
          : `${preview.ready} to write`
        : 'Nothing is written until you say so',
    },
  ];

  return (
    <div className="space-y-5">
      <div className={UPLOAD_FRAME}>
        <UploadSteps steps={steps} current={step} />
      </div>

      {/* ------------------------------------------------- 1 — which roll */}
      <UploadPanel title="Which roll" description="One class of one assessment, one sheet per voice.">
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

        <div className="border-t border-border/70 px-4 py-4 sm:px-5">
          <span className="mb-2 flex flex-wrap items-baseline gap-x-2">
            <Caption>Voices</Caption>
            {reading ? (
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <Loader2 className="size-3 animate-spin" aria-hidden />
                reading this roll…
              </span>
            ) : (
              <span className="text-xs text-muted-foreground">
                {!loaded
                  ? 'pick an assessment and a class'
                  : loaded.voices.length === 0
                    ? 'this assessment asks for no written remark, so there is no workbook to make'
                    : `${voices.length} of ${loaded.voices.length} on the workbook, a sheet each`}
              </span>
            )}
          </span>

          <div className="flex flex-wrap gap-1.5">
            {(loaded?.voices ?? []).map((voice) => {
              const on = voices.includes(voice.key);
              return (
                <button
                  key={voice.key}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    setVoices((was) =>
                      was.includes(voice.key)
                        ? was.filter((x) => x !== voice.key)
                        : [...was, voice.key],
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
                  {voice.label}
                </button>
              );
            })}
          </div>

          {/*
            ── Where the pictures went ───────────────────────────────────────
            A workbook column holds a sentence. It cannot hold a photograph,
            so an image voice is filtered out of this screen entirely — and
            that used to be invisible, because the board carried BOTH doors
            side by side and anybody looking for pictures found them without
            being told.

            Moving the workbook onto its own page broke that: "Bulk upload"
            now leads here, to a page about spreadsheets, and somebody looking
            for the photo uploader arrives, reads three steps about .xlsx
            files, and concludes the feature is gone. So this says where it
            went, and the link lands on the board with the image voice already
            chosen rather than on the board's default one.
          */}
          {/* The same note as the board's, for a school that has not made a
              picture kind: an empty space cannot say "not set up here". */}
          {loaded && imageVoices.length === 0 && (
            <UploadNotice tone="info" icon={ImageIcon} className="mt-4">
              A workbook carries sentences, not photographs. No picture remark exists yet —{' '}
              <Link
                href="/settings/report-card-comments"
                className="font-medium text-foreground underline underline-offset-2"
              >
                create one
              </Link>{' '}
              and it is filled in on the remarks board, a folder at a time.
            </UploadNotice>
          )}

          {imageVoices.length > 0 && (
            <UploadNotice tone="info" icon={ImageIcon} className="mt-4">
              {`${imageVoices.map((voice) => voice.label).join(' and ')} ${
                imageVoices.length === 1 ? 'is a picture' : 'are pictures'
              }, so ${imageVoices.length === 1 ? 'it is' : 'they are'} not in this workbook — a spreadsheet column cannot hold one. `}
              <Link
                href={`/exams/remarks?exam=${examId}&class=${classId}${
                  sectionId ? `&section=${sectionId}` : ''
                }&type=${imageVoices[0].key}`}
                className="font-medium text-foreground underline underline-offset-2"
              >
                Upload pictures on the remarks board
              </Link>
              , where a folder is matched to the children by admission number.
            </UploadNotice>
          )}

          {/* Only where it is actually needed — a school with no subject
              teacher voice on this assessment is never asked. */}
          {voices.includes('subject_teacher') && (
            <label className="mt-4 block max-w-sm">
              <Caption>Subject, for the subject teacher&rsquo;s sheet</Caption>
              <select
                value={subjectMapId}
                onChange={(e) => setSubjectMapId(e.target.value)}
                className={CONTROL}
              >
                <option value="">Pick a subject…</option>
                {(loaded?.subjects ?? []).map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.label}
                  </option>
                ))}
              </select>
              {needsSubject && (
                <span className="mt-1 block text-xs text-warning-foreground">
                  A subject teacher writes about one subject, so this sheet cannot be built
                  without one.
                </span>
              )}
            </label>
          )}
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
              <p className="text-xs text-muted-foreground">Excel workbook (.xlsx), a sheet per voice</p>
            </div>
          </header>

          <div className="flex flex-1 flex-col gap-4 p-4 sm:p-5">
            {loaded && loaded.voices.length > 0 && (
              <UploadFigure
                value={voices.length}
                total={loaded.voices.length}
                unit={loaded.voices.length === 1 ? 'voice' : 'voices'}
              />
            )}

            <p className="text-sm text-pretty text-muted-foreground">
              It goes out with whatever is already written. A blank cell leaves that child&rsquo;s
              remark exactly as it is.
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
              label="To write"
              value={preview.ready.toLocaleString()}
              hint="Nothing has been saved yet"
              icon={CheckCircle2}
              tone={preview.ready > 0 ? 'success' : 'neutral'}
              index={0}
            />
            <StatCard
              label="Already say this"
              value={preview.unchanged.toLocaleString()}
              hint="Left exactly as they are"
              icon={CheckCheck}
              tone="neutral"
              index={1}
            />
            <StatCard
              label="Rows with a problem"
              value={preview.issues.toLocaleString()}
              hint={preview.messages.length > 0 ? 'Listed below, and in the error report' : undefined}
              icon={AlertTriangle}
              tone={preview.issues > 0 ? 'destructive' : 'neutral'}
              index={2}
            />
          </div>

          {held && (
            <UploadNotice tone="warning" icon={AlertTriangle}>
              {heldReason}
            </UploadNotice>
          )}

          <UploadPanel
            title="What the file says"
            description="Checked row by row against the enrolled students. Nothing has been saved yet."
            badge={`${preview.sheets.length} sheet${preview.sheets.length === 1 ? '' : 's'}`}
          >
            <div
              className={cn(
                'grid grid-cols-[minmax(0,1fr)_auto] gap-3 px-4 py-2.5 sm:px-5',
                UPLOAD_HEAD,
              )}
            >
              <span>Voice</span>
              <span className="text-right">In the file</span>
            </div>
            <ul>
              {preview.sheets.map((sheet) => (
                <li
                  key={sheet.label}
                  className={cn(
                    'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-2.5 text-sm sm:px-5',
                    UPLOAD_ROW,
                  )}
                >
                  <span className="min-w-0 break-words">
                    <span className="block font-medium text-foreground">{sheet.label}</span>
                    {sheet.sheet && (
                      <span className="block text-xs text-muted-foreground">
                        sheet &ldquo;{sheet.sheet}&rdquo;
                      </span>
                    )}
                  </span>
                  {sheet.missing ? (
                    <span className="max-w-[12rem] text-right text-xs text-muted-foreground">
                      not in the file — left alone
                    </span>
                  ) : (
                    <span className="flex flex-wrap justify-end gap-1.5 text-xs font-medium tabular-nums">
                      <span
                        className={cn(
                          'rounded-full px-2 py-0.5 whitespace-nowrap',
                          sheet.ready > 0
                            ? 'bg-success-subtle text-success-strong'
                            : 'bg-muted text-muted-foreground',
                        )}
                      >
                        {sheet.ready} to write
                      </span>
                      {sheet.issues > 0 && (
                        <span className="rounded-full bg-destructive-subtle px-2 py-0.5 whitespace-nowrap text-destructive">
                          {sheet.issues} to fix
                        </span>
                      )}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </UploadPanel>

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

          {/* A remark is prose, and the one check a workbook cannot make is
              whether the right sentence is against the right child. */}
          {preview.preview.length > 0 && (
            <UploadPanel
              title="The first few, as they will be written"
              description="Read a few before writing: the workbook cannot tell whether each sentence is against the right child."
            >
              <Table className="min-w-[36rem]" scrollLabel="The first few remarks, as they will be written">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-48 pl-4 sm:pl-5">Child</TableHead>
                    <TableHead className="w-40">Sheet</TableHead>
                    <TableHead>Remark</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {preview.preview.map((row, index) => (
                    <TableRow key={`${row.sheet}:${row.student}:${index}`}>
                      <TableCell className="pl-4 sm:pl-5">{row.student}</TableCell>
                      <TableCell className="text-muted-foreground">{row.sheet}</TableCell>
                      <TableCell className="whitespace-normal">{row.text}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </UploadPanel>
          )}

          {/* The decision travels with the scroll, so on a file with forty bad
              rows the write button is not a screen and a half below the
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
                Write {preview.ready} remark{preview.ready === 1 ? '' : 's'}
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
            No remarks have been imported from a workbook yet.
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
