'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';

import {
  CheckCircle2,
  CircleSlash,
  Download,
  FileSpreadsheet,
  Info,
  Loader2,
  TriangleAlert,
  Upload,
  Users,
  X,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import { StatCard } from '@/components/shared/stat-card';
import {
  UPLOAD_FRAME,
  UPLOAD_HEAD,
  UPLOAD_ROW,
  UploadNotice,
  UploadPanel,
  UploadPanelFooter,
} from '@/components/shared/upload-kit';
import { UploadDropzone, UploadSteps } from '@/components/shared/upload-kit-client';
import {
  MARK_CODES,
  MARK_MEANING,
  type UploadAnalysis,
  type UploadCommitSummary,
} from '@/features/attendance/bulk-upload-types';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * Download, fill in, upload, read the verdict, import.
 *
 * ── Why the verdict is a separate press from the import ─────────────────────
 * The file lands, the server judges it, and nothing is written until somebody
 * has read what it said. A one-press "upload and import" would be quicker and
 * would also mean the first time a school learns its file mapped the wrong
 * month is after the wrong month is in the register. The two presses cost a
 * second and turn every mistake into one that is still ahead of you.
 *
 * The file is sent again for the import rather than a token standing in for it.
 * Nothing the browser says about which rows were valid is trusted, because the
 * browser is not asked — the server re-reads and re-judges the same workbook.
 */

interface Props {
  classes: string[];
  sectionsByClass: Record<string, string[]>;
  /** `2026-08` — the month the school is in. */
  month: string;
  sessionName: string;
  canDownload: boolean;
  canImport: boolean;
  /** Set when a past year is selected: the register is readable, not writable. */
  readOnlyReason: string | null;
}

type Busy = 'template' | 'validate' | 'commit' | null;

export function BulkUploadAttendance({
  classes,
  sectionsByClass,
  month: initialMonth,
  sessionName,
  canDownload,
  canImport,
  readOnlyReason,
}: Props) {
  const router = useRouter();

  const [className, setClassName] = useState('');
  const [section, setSection] = useState('');
  const [month, setMonth] = useState(initialMonth);
  const [prefill, setPrefill] = useState(true);

  const [file, setFile] = useState<File | null>(null);
  const [analysis, setAnalysis] = useState<UploadAnalysis | null>(null);
  const [result, setResult] = useState<UploadCommitSummary | null>(null);
  const [busy, setBusy] = useState<Busy>(null);

  const picker = useRef<HTMLInputElement>(null);

  const blocked = readOnlyReason ?? (canImport ? null : 'You may not change the register.');

  async function call(action: string, init: RequestInit) {
    const response = await fetch(`/api/attendance/bulk-upload/${action}`, {
      method: 'POST',
      ...init,
    });

    if (!response.ok) {
      const type = response.headers.get('Content-Type') ?? '';
      if (type.includes('json')) {
        const body = (await response.json()) as { error?: string };
        throw new Error(body.error ?? 'Something went wrong.');
      }
      throw new Error('Something went wrong.');
    }
    return response;
  }

  async function downloadTemplate() {
    if (!className) {
      toast.error('Pick a class first.');
      return;
    }

    setBusy('template');
    try {
      const response = await call('template', {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ className, section: section || null, month, prefill }),
      });

      const blob = await response.blob();
      const named = /filename="([^"]+)"/.exec(
        response.headers.get('Content-Disposition') ?? '',
      )?.[1];

      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = named ?? 'attendance-template.xlsx';
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);

      toast.success('Template downloaded.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The template could not be built.');
    } finally {
      setBusy(null);
    }
  }

  async function upload(chosen: File) {
    setFile(chosen);
    setAnalysis(null);
    setResult(null);
    setBusy('validate');

    try {
      const body = new FormData();
      body.append('file', chosen);
      const response = await call('validate', { body });
      setAnalysis((await response.json()) as UploadAnalysis);
    } catch (error) {
      setFile(null);
      toast.error(error instanceof Error ? error.message : 'That file could not be read.');
    } finally {
      setBusy(null);
    }
  }

  async function runImport() {
    if (!file) return;
    setBusy('commit');

    try {
      const body = new FormData();
      body.append('file', file);
      const response = await call('commit', { body });
      const committed = (await response.json()) as UploadCommitSummary & {
        analysis: UploadAnalysis;
        warning?: string;
      };

      setResult(committed);
      setAnalysis(committed.analysis);

      if (committed.warning) toast.warning(committed.warning);
      else toast.success(`${committed.saved} marks saved.`);

      // The register and the dashboard are server-rendered and now out of date.
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The import failed.');
    } finally {
      setBusy(null);
    }
  }

  function clearFile() {
    setFile(null);
    setAnalysis(null);
    setResult(null);
    if (picker.current) picker.current.value = '';
  }

  const sectionOptions = className ? (sectionsByClass[className] ?? []) : [];

  // Where the run has got to, for the track at the top. Read off the state
  // above, never stored: the three panels below stay on the screen throughout,
  // and the track only says which of them the run is in and what each came to.
  const step = result ? 4 : analysis ? 3 : file ? 2 : 1;
  const steps = [
    {
      label: 'Download the month',
      caption: className
        ? `${className}${section ? ` ${section}` : ''}, ${formatDate(`${month}-01`, 'MMMM yyyy')}`
        : 'Pick a class and a month',
    },
    {
      label: 'Upload the filled-in file',
      caption: file ? (busy === 'validate' ? 'Checking…' : file.name) : 'Excel .xlsx, filled in',
    },
    {
      label: 'Check and import',
      caption: analysis
        ? analysis.fatal
          ? 'The file could not be read'
          : result
            ? `${result.saved} mark${result.saved === 1 ? '' : 's'} saved`
            : `${analysis.writes} mark${analysis.writes === 1 ? '' : 's'} ready to import`
        : 'Nothing is saved until you say so',
    },
  ];

  return (
    <div className="space-y-5">
      <div className={UPLOAD_FRAME}>
        <UploadSteps steps={steps} current={step} />
      </div>

      {blocked ? (
        <UploadNotice tone="warning" icon={TriangleAlert}>
          {blocked} You can still download a month to read.
        </UploadNotice>
      ) : null}

      {/* Download on the left, upload on the right on a wide screen: the two
          halves read in the order they happen. Stacked below that. */}
      <div className="grid gap-4 xl:grid-cols-2">
        {/* ---------------------------------------------------------------- */}
        {/* Step one — the sheet to fill in                                  */}
        {/* ---------------------------------------------------------------- */}
        <UploadPanel
          title="Download the month"
          description={
            <>
              One row per child, one column per day, for {sessionName}. Anything already marked is
              in the grid so you only type what is missing.
            </>
          }
          className="flex flex-col"
        >
          <div className="@container flex-1 space-y-4 p-4 sm:p-5">
            <div className="grid gap-3 @sm:grid-cols-2 @xl:grid-cols-3">
              <label className="min-w-0 text-sm">
                <span className="mb-1 block text-xs font-medium text-muted-foreground">Class</span>
                <select
                  value={className}
                  onChange={(event) => {
                    setClassName(event.target.value);
                    setSection('');
                  }}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="">Pick a class…</option>
                  {classes.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="min-w-0 text-sm">
                <span className="mb-1 block text-xs font-medium text-muted-foreground">Section</span>
                <select
                  value={section}
                  onChange={(event) => setSection(event.target.value)}
                  disabled={!className}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm disabled:opacity-50"
                >
                  <option value="">All sections</option>
                  {sectionOptions.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="min-w-0 text-sm">
                <span className="mb-1 block text-xs font-medium text-muted-foreground">Month</span>
                <input
                  type="month"
                  value={month}
                  onChange={(event) => setMonth(event.target.value)}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                />
              </label>
            </div>

            {/* The key to the grid: the register's own letters, each in the
                cell shape it will be typed into. */}
            <div className="border border-border/70 bg-surface/50 px-3.5 py-3">
              <p className="text-xs font-semibold text-foreground">Codes</p>
              <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
                {MARK_CODES.map((code) => (
                  <li key={code} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span className="flex size-6 shrink-0 items-center justify-center border border-border bg-paper text-xs font-semibold text-foreground">
                      {code}
                    </span>
                    {MARK_MEANING[code]}
                  </li>
                ))}
              </ul>
              <p className="mt-2.5 text-xs text-muted-foreground">Blank leaves the day untouched.</p>
            </div>
          </div>

          <UploadPanelFooter>
            <label className="flex min-h-9 min-w-0 flex-[1_1_14rem] cursor-pointer items-center gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                checked={prefill}
                onChange={(event) => setPrefill(event.target.checked)}
                className="size-3.5 rounded border-input"
              />
              Fill in the marks already on the register
            </label>

            <Button
              type="button"
              variant="outline"
              onClick={downloadTemplate}
              disabled={!canDownload || busy !== null || !className}
              className="max-sm:w-full"
            >
              {busy === 'template' ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Download className="size-4" aria-hidden />
              )}
              Download template
            </Button>
          </UploadPanelFooter>
        </UploadPanel>

        {/* ---------------------------------------------------------------- */}
        {/* Step two — the file back                                         */}
        {/* ---------------------------------------------------------------- */}
        <UploadPanel
          title="Upload the filled-in file"
          description="It is checked row by row and nothing is saved until you say so."
          className="flex flex-col"
        >
          <div className="flex flex-1 flex-col p-4 sm:p-5">
            {file ? (
              <div className="flex min-h-40 flex-1 flex-col items-center justify-center gap-2 border border-border bg-surface/50 px-6 py-7 text-center">
                {busy === 'validate' ? (
                  <Loader2 className="size-6 animate-spin text-primary-strong" aria-hidden />
                ) : (
                  <span className="mb-1 flex size-10 items-center justify-center bg-success-subtle text-success-strong">
                    <FileSpreadsheet className="size-5" aria-hidden />
                  </span>
                )}
                <span className="block max-w-full truncate text-[0.9375rem] font-semibold text-foreground">
                  {file.name}
                </span>
                {busy === 'validate' ? (
                  <span role="status" className="text-sm font-medium text-primary-strong">
                    Checking…
                  </span>
                ) : null}
                <Button type="button" variant="ghost" size="sm" onClick={clearFile} className="mt-1">
                  <X className="size-4" aria-hidden />
                  Remove this file
                </Button>
              </div>
            ) : (
              <UploadDropzone
                compact
                inputRef={picker}
                accept=".xlsx"
                disabled={busy !== null || Boolean(blocked)}
                onFiles={(files) => {
                  const chosen = files[0];
                  if (chosen) void upload(chosen);
                }}
              />
            )}
          </div>
        </UploadPanel>
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* Step three — what it says, and the press that writes it            */}
      {/* ------------------------------------------------------------------ */}
      {analysis ? (
        <Verdict
          analysis={analysis}
          result={result}
          busy={busy}
          blocked={Boolean(blocked)}
          onImport={runImport}
        />
      ) : null}
    </div>
  );
}

function Verdict({
  analysis,
  result,
  busy,
  blocked,
  onImport,
}: {
  analysis: UploadAnalysis;
  result: UploadCommitSummary | null;
  busy: Busy;
  blocked: boolean;
  onImport: () => void;
}) {
  if (analysis.fatal) {
    return (
      <UploadNotice tone="danger" icon={TriangleAlert}>
        {analysis.fatal}
      </UploadNotice>
    );
  }

  // Rows with something to say, listed or counted — the badge on the list.
  const flaggedRows = analysis.reports.length + analysis.more;

  return (
    <div className="space-y-4">
      <UploadPanel
        title={result ? 'Imported' : 'What the file says'}
        description={
          <>
            {analysis.dates.length} day{analysis.dates.length === 1 ? '' : 's'} of{' '}
            {analysis.monthLabel}, {analysis.from.slice(8)}–{analysis.to.slice(8)}.
          </>
        }
        actions={
          result ? null : (
            <Button
              type="button"
              onClick={onImport}
              disabled={busy !== null || blocked || analysis.writes === 0}
            >
              {busy === 'commit' ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Upload className="size-4" aria-hidden />
              )}
              Import {analysis.writes} mark{analysis.writes === 1 ? '' : 's'}
            </Button>
          )
        }
      >
        <div className="space-y-4 bg-surface/40 p-4 sm:p-5">
          {result ? (
            <UploadNotice tone="success" icon={CheckCircle2}>
              <span className="font-medium">
                {result.saved} marks saved for {result.students} student
                {result.students === 1 ? '' : 's'} across {result.days} day
                {result.days === 1 ? '' : 's'}.
              </span>
            </UploadNotice>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Students matched"
              value={analysis.students}
              hint={`of ${analysis.rows} rows`}
              icon={Users}
              index={0}
            />
            <StatCard
              label="Marks to save"
              value={analysis.writes}
              tone="success"
              hint="Blank cells are left alone"
              icon={CheckCircle2}
              index={1}
            />
            <StatCard
              label="Problems"
              value={analysis.errors}
              tone={analysis.errors ? 'destructive' : 'neutral'}
              hint="Not saved"
              icon={TriangleAlert}
              index={2}
            />
            <StatCard
              label="Skipped"
              value={analysis.warnings}
              tone={analysis.warnings ? 'warning' : 'neutral'}
              hint="Written off, with a reason"
              icon={CircleSlash}
              index={3}
            />
          </div>

          {analysis.ignored.length ? (
            <UploadNotice tone="info" icon={Info}>
              These columns were not recognised and were left out:{' '}
              <span className="font-medium">{analysis.ignored.join(', ')}</span>. A day column has
              to be headed with its date.
            </UploadNotice>
          ) : null}

          {analysis.reports.length ? null : (
            <UploadNotice tone="success" icon={CheckCircle2}>
              Every row read cleanly.
            </UploadNotice>
          )}
        </div>
      </UploadPanel>

      {analysis.reports.length ? (
        <UploadPanel
          title="Rows to fix"
          badge={`${flaggedRows} row${flaggedRows === 1 ? '' : 's'}`}
          tone={analysis.errors ? 'danger' : 'warning'}
        >
          {/* Rows with a date chip and a line per day, so a list, not a table:
              on a phone what is wrong drops under the child instead of pushing
              a third column off the screen. */}
          <div
            role="region"
            aria-label="Rows to fix"
            tabIndex={0}
            className="max-h-[28rem] overflow-y-auto scrollbar-thin focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          >
            <div
              aria-hidden
              className={cn(
                'sticky top-0 z-10 grid grid-cols-[3.5rem_minmax(0,1fr)] gap-3 px-4 py-2.5 sm:grid-cols-[3.5rem_minmax(0,1fr)_minmax(0,2fr)] sm:px-5',
                UPLOAD_HEAD,
              )}
            >
              <span>Row</span>
              <span>Student</span>
              <span className="hidden sm:block">What to fix</span>
            </div>

            <ul>
              {analysis.reports.map((report) => {
                const failed = report.issues.some((issue) => issue.severity === 'error');

                return (
                  <li
                    key={report.row}
                    className={cn(
                      'grid grid-cols-[3.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 px-4 py-3 text-sm sm:grid-cols-[3.5rem_minmax(0,1fr)_minmax(0,2fr)] sm:px-5',
                      UPLOAD_ROW,
                    )}
                  >
                    <span
                      className={cn(
                        'flex h-6 items-center justify-center text-xs font-semibold tabular-nums',
                        failed
                          ? 'bg-destructive-subtle text-destructive'
                          : 'bg-warning-subtle text-warning-strong',
                      )}
                    >
                      <span className="sr-only">Row </span>
                      {report.row}
                    </span>

                    <span className="min-w-0">
                      <span className="block truncate font-medium text-foreground">
                        {report.student ?? '—'}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {report.admissionNo || 'no admission number'}
                        {report.className ? ` · ${report.className}` : ''}
                      </span>
                    </span>

                    <ul className="col-span-2 min-w-0 space-y-1 sm:col-span-1">
                      {report.issues.map((issue, index) => (
                        <li
                          key={`${report.row}-${index}`}
                          className={cn(
                            'flex items-start gap-2',
                            issue.severity === 'error' ? 'text-destructive' : 'text-warning-strong',
                          )}
                        >
                          {issue.date ? (
                            <span className="mt-px shrink-0 border border-border bg-surface px-1.5 text-xs font-medium tabular-nums text-muted-foreground">
                              {issue.date.slice(5)}
                            </span>
                          ) : null}
                          <span className="min-w-0">{issue.message}</span>
                        </li>
                      ))}
                    </ul>
                  </li>
                );
              })}
            </ul>
          </div>

          {analysis.more > 0 ? (
            <p className="border-t border-border/70 bg-surface/60 px-4 py-2.5 text-xs text-muted-foreground sm:px-5">
              {analysis.more} more row{analysis.more === 1 ? '' : 's'} had something to say and are
              not listed. Fix these, upload again, and the rest will be shown.
            </p>
          ) : null}
        </UploadPanel>
      ) : null}
    </div>
  );
}
