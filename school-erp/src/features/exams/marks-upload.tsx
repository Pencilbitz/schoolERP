'use client';

import {
  AlertTriangle,
  Check,
  Download,
  FileSpreadsheet,
  History,
  Info,
  Loader2,
  Upload,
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

  return (
    <div className="space-y-4">
      {/* ------------------------------------------------- 1 — which roll */}
      <section className="surface-card overflow-hidden">
        <StepHead index={1} title="Which roll" hint="The workbook is built for one class of one assessment, one sheet per subject." />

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

        {/* The subjects, narrowed by the three above — a sheet each. */}
        <div className="border-t border-border px-4 py-3 sm:px-5">
          <span className="mb-1.5 flex flex-wrap items-baseline gap-x-2">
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
      </section>

      {/* ------------------------------------------------ 2 — the workbook */}
      <section className="surface-card overflow-hidden">
        <StepHead
          index={2}
          title="Download it, fill it in, bring it back"
          hint="Type a mark, or AB, or EX. A blank cell is left exactly as it is, and re-uploading a corrected file updates the marks rather than duplicating them."
        />

        <div className="flex flex-wrap items-center gap-2 px-4 py-3 sm:px-5">
          <Button variant="outline" disabled={!ready || busy !== null} onClick={() => download('template')}>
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
            <Figure n={preview.ready} label="ready to write" tone="good" />
            <Figure n={preview.issues} label="rows with a problem" tone={preview.issues > 0 ? 'warn' : 'plain'} />
            <Figure n={preview.unknown} label="rows nobody on this roll" tone={preview.unknown > 0 ? 'warn' : 'plain'} />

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
                Import {preview.ready} row{preview.ready === 1 ? '' : 's'}
              </Button>
            </div>
          </div>

          {held && (
            <p className="flex items-start gap-2 border-b border-warning/40 bg-warning/5 px-4 py-2.5 text-sm text-warning-foreground sm:px-5">
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{heldReason}</span>
            </p>
          )}

          {/* One row per sheet — which were found, and what each holds. */}
          <ul className="divide-y divide-border/60">
            {preview.subjects.map((subject) => (
              <li
                key={subject.label}
                className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2 text-sm sm:px-5"
              >
                <span className="font-medium">{subject.label}</span>
                {subject.sheet && (
                  <span className="text-xs text-muted-foreground">sheet “{subject.sheet}”</span>
                )}
                <span className="ml-auto text-xs tabular-nums">
                  {subject.missing ? (
                    <span className="text-muted-foreground">not in the file — left alone</span>
                  ) : (
                    <>
                      <span className="font-medium">{subject.ready}</span>
                      <span className="text-muted-foreground"> ready</span>
                      {subject.issues > 0 && (
                        <span className="text-warning-foreground">{` · ${subject.issues} to fix`}</span>
                      )}
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>

          {/*
            ── The part a dialog had no room for ─────────────────────────────
            A sheet, a row and a sentence. It was a cramped scrolling list in
            768px of modal; forty of them is the state in which somebody gives
            up and guesses, which is exactly when they most need to read it.
          */}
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

          {preview.skipped.length > 0 && (
            <ul className="border-t border-border px-4 py-2 text-xs text-muted-foreground sm:px-5">
              {preview.skipped.map((entry) => (
                <li key={entry.label}>
                  <span className="font-medium">{entry.label}</span> — {entry.why}
                </li>
              ))}
            </ul>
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
            No marks have been imported from a workbook yet.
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
