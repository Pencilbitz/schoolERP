'use client';

import {
  AlertTriangle,
  Check,
  Download,
  FileSpreadsheet,
  History,
  Image as ImageIcon,
  Info,
  Loader2,
  Upload,
} from '@/components/icons';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import Link from 'next/link';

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

  return (
    <div className="space-y-4">
      {/* ------------------------------------------------- 1 — which roll */}
      <section className="surface-card overflow-hidden">
        <StepHead
          index={1}
          title="Which roll"
          hint="One class of one assessment, one sheet per voice."
        />

        <div className="grid gap-3 px-4 py-3 sm:grid-cols-3 2xl:grid-fill-3 sm:px-5">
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

        <div className="border-t border-border px-4 py-3 sm:px-5">
          <span className="mb-1.5 flex flex-wrap items-baseline gap-x-2">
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
            <p className="mt-3 flex flex-wrap items-start gap-2 rounded-lg border border-dashed border-border px-3 py-2.5 text-sm text-muted-foreground">
              <ImageIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                A workbook carries sentences, not photographs. No picture remark exists yet —{' '}
                <Link
                  href="/settings/report-card-comments"
                  className="font-medium text-foreground underline underline-offset-2"
                >
                  create one
                </Link>{' '}
                and it is filled in on the remarks board, a folder at a time.
              </span>
            </p>
          )}

          {imageVoices.length > 0 && (
            <p className="mt-3 flex flex-wrap items-start gap-2 rounded-lg border border-border bg-surface/50 px-3 py-2.5 text-sm text-muted-foreground">
              <ImageIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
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
              </span>
            </p>
          )}

          {/* Only where it is actually needed — a school with no subject
              teacher voice on this assessment is never asked. */}
          {voices.includes('subject_teacher') && (
            <label className="mt-3 block max-w-sm">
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
      </section>

      {/* ------------------------------------------------ 2 — the workbook */}
      <section className="surface-card overflow-hidden">
        <StepHead
          index={2}
          title="Download it, fill it in, bring it back"
          hint="It goes out with whatever is already written. A blank cell leaves that child's remark exactly as it is."
        />

        <div className="flex flex-wrap items-center gap-2 px-4 py-3 sm:px-5">
          <Button
            variant="outline"
            disabled={!ready || busy !== null}
            onClick={() => download('template')}
          >
            {busy === 'template' ? (
              <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden />
            ) : (
              <Download className="mr-1.5 size-4" aria-hidden />
            )}
            Download the workbook
          </Button>

          <input
            ref={input}
            type="file"
            accept=".xlsx"
            className="hidden"
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setPreview(null);
            }}
          />
          <Button variant="outline" disabled={busy !== null} onClick={() => input.current?.click()}>
            <Upload className="mr-1.5 size-4" aria-hidden />
            {file ? 'Choose a different file' : 'Choose the filled file'}
          </Button>

          <Button disabled={!file || busy !== null} onClick={() => post('validate')}>
            {busy === 'validate' && <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden />}
            Check it
          </Button>

          {file && (
            <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <FileSpreadsheet className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">{file.name}</span>
            </span>
          )}
        </div>
      </section>

      {/* ---------------------------------------------- 3 — what it found */}
      {preview && (
        <section className="surface-card overflow-hidden">
          <StepHead
            index={3}
            title="What the file says"
            hint="Checked row by row against the enrolled students. Nothing has been saved yet."
          />

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-surface/40 px-4 py-3 sm:px-5">
            <Figure n={preview.ready} label="to write" tone="good" />
            <Figure n={preview.unchanged} label="already say this" tone="plain" />
            <Figure
              n={preview.issues}
              label="rows with a problem"
              tone={preview.issues > 0 ? 'warn' : 'plain'}
            />

            <div className="ml-auto flex flex-wrap items-center gap-2">
              {preview.issues > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => download('errors')}
                >
                  {busy === 'errors' ? (
                    <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden />
                  ) : (
                    <Download className="mr-1.5 size-4" aria-hidden />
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
                  <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden />
                ) : (
                  <Check className="mr-1.5 size-4" aria-hidden />
                )}
                Write {preview.ready} remark{preview.ready === 1 ? '' : 's'}
              </Button>
            </div>
          </div>

          {held && (
            <p className="flex items-start gap-2 border-b border-warning/40 bg-warning/5 px-4 py-2.5 text-sm text-warning-foreground sm:px-5">
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{heldReason}</span>
            </p>
          )}

          <ul className="divide-y divide-border/60">
            {preview.sheets.map((sheet) => (
              <li
                key={sheet.label}
                className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2 text-sm sm:px-5"
              >
                <span className="font-medium">{sheet.label}</span>
                {sheet.sheet && (
                  <span className="text-xs text-muted-foreground">sheet &ldquo;{sheet.sheet}&rdquo;</span>
                )}
                <span className="ml-auto text-xs tabular-nums">
                  {sheet.missing ? (
                    <span className="text-muted-foreground">not in the file — left alone</span>
                  ) : (
                    <>
                      <span className="font-medium">{sheet.ready}</span>
                      <span className="text-muted-foreground"> to write</span>
                      {sheet.issues > 0 && (
                        <span className="text-warning-foreground">{` · ${sheet.issues} to fix`}</span>
                      )}
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>

          {preview.messages.length > 0 && (
            <div className="border-t border-border">
              <p className="flex items-center gap-2 bg-warning/5 px-4 py-2 text-sm font-medium text-warning-foreground sm:px-5">
                <AlertTriangle className="size-4" aria-hidden />
                {preview.messages.length} row
                {preview.messages.length === 1 ? '' : 's'} will not be written
              </p>
              <Table>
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
            </div>
          )}

          {/* A remark is prose, and the one check a workbook cannot make is
              whether the right sentence is against the right child. */}
          {preview.preview.length > 0 && (
            <div className="border-t border-border">
              <p className="bg-surface/40 px-4 py-2 text-sm font-medium sm:px-5">
                The first few, as they will be written
              </p>
              <Table>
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
            </div>
          )}
        </section>
      )}

      {/* ---------------------------------------------------- The history */}
      <section className="surface-card overflow-hidden">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-surface/40 px-4 py-2.5 sm:px-5">
          <History className="size-4 text-muted-foreground" aria-hidden />
          <p className="text-sm font-semibold">Imports so far</p>
          <p className="text-xs text-muted-foreground">
            One line per workbook, newest first. Kept on the audit trail, which nothing can edit.
          </p>
        </div>

        {history.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground sm:px-5">
            No remarks have been imported from a workbook yet.
          </p>
        ) : (
          <Table>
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
      </section>
    </div>
  );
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
