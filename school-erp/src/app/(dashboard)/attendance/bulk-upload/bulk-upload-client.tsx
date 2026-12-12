'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';

import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Info,
  Loader2,
  TriangleAlert,
  Upload,
  X,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import { StatCard } from '@/components/shared/stat-card';
import {
  MARK_CODES,
  MARK_MEANING,
  type UploadAnalysis,
  type UploadCommitSummary,
} from '@/features/attendance/bulk-upload-types';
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

  return (
    <div className="space-y-5">
      {blocked ? (
        <p className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-subtle px-4 py-3 text-sm text-warning-foreground">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          <span>{blocked} You can still download a month to read.</span>
        </p>
      ) : null}

      {/* ------------------------------------------------------------------ */}
      {/* Step one — the sheet to fill in                                    */}
      {/* ------------------------------------------------------------------ */}
      <section className="rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4">
        <header className="mb-4 flex items-start gap-3">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-xs font-semibold text-primary-subtle-foreground">
            1
          </span>
          <div>
            <h2 className="text-sm font-semibold text-foreground">Download the month</h2>
            <p className="text-xs text-muted-foreground">
              One row per child, one column per day, for {sessionName}. Anything already marked is
              in the grid so you only type what is missing.
            </p>
          </div>
        </header>

        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">Class</span>
            <select
              value={className}
              onChange={(event) => {
                setClassName(event.target.value);
                setSection('');
              }}
              className="h-9 w-40 rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="">Pick a class…</option>
              {classes.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>

          <label className="text-sm">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">Section</span>
            <select
              value={section}
              onChange={(event) => setSection(event.target.value)}
              disabled={!className}
              className="h-9 w-36 rounded-md border border-input bg-background px-3 text-sm disabled:opacity-50"
            >
              <option value="">All sections</option>
              {sectionOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>

          <label className="text-sm">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">Month</span>
            <input
              type="month"
              value={month}
              onChange={(event) => setMonth(event.target.value)}
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            />
          </label>

          <Button
            type="button"
            variant="outline"
            onClick={downloadTemplate}
            disabled={!canDownload || busy !== null || !className}
          >
            {busy === 'template' ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Download className="size-4" />
            )}
            Download template
          </Button>
        </div>

        <label className="mt-3 flex w-fit items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={prefill}
            onChange={(event) => setPrefill(event.target.checked)}
            className="size-3.5 rounded border-input"
          />
          Fill in the marks already on the register
        </label>

        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border pt-3 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">Codes</span>
          {MARK_CODES.map((code) => (
            <span key={code}>
              <span className="font-semibold text-foreground">{code}</span> {MARK_MEANING[code]}
            </span>
          ))}
          <span className="text-muted-foreground/80">Blank leaves the day untouched.</span>
        </div>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* Step two — the file back                                           */}
      {/* ------------------------------------------------------------------ */}
      <section className="rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4">
        <header className="mb-4 flex items-start gap-3">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-xs font-semibold text-primary-subtle-foreground">
            2
          </span>
          <div>
            <h2 className="text-sm font-semibold text-foreground">Upload the filled-in file</h2>
            <p className="text-xs text-muted-foreground">
              It is checked row by row and nothing is saved until you say so.
            </p>
          </div>
        </header>

        <input
          ref={picker}
          type="file"
          accept=".xlsx"
          className="hidden"
          onChange={(event) => {
            const chosen = event.target.files?.[0];
            if (chosen) void upload(chosen);
          }}
        />

        {file ? (
          <div className="flex flex-wrap items-center gap-3 rounded-md border border-border bg-surface/60 px-3 py-2.5 text-sm">
            <FileSpreadsheet className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{file.name}</span>
            {busy === 'validate' ? (
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" /> Checking…
              </span>
            ) : null}
            <Button type="button" variant="ghost" size="icon-sm" onClick={clearFile}>
              <X className="size-4" />
              <span className="sr-only">Remove this file</span>
            </Button>
          </div>
        ) : (
          <Button
            type="button"
            variant="outline"
            onClick={() => picker.current?.click()}
            disabled={busy !== null || Boolean(blocked)}
          >
            <Upload className="size-4" />
            Choose an .xlsx file
          </Button>
        )}
      </section>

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
      <section className="flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive-subtle px-4 py-3 text-sm text-destructive">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" />
        <p>{analysis.fatal}</p>
      </section>
    );
  }

  return (
    <section className="space-y-4 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-xs font-semibold text-primary-subtle-foreground">
            3
          </span>
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              {result ? 'Imported' : 'What the file says'}
            </h2>
            <p className="text-xs text-muted-foreground">
              {analysis.dates.length} day{analysis.dates.length === 1 ? '' : 's'} of{' '}
              {analysis.monthLabel}, {analysis.from.slice(8)}–{analysis.to.slice(8)}.
            </p>
          </div>
        </div>

        {result ? (
          <p className="flex items-center gap-2 text-sm font-medium text-success-strong">
            <CheckCircle2 className="size-4" />
            {result.saved} marks saved for {result.students} student
            {result.students === 1 ? '' : 's'} across {result.days} day
            {result.days === 1 ? '' : 's'}.
          </p>
        ) : (
          <Button
            type="button"
            onClick={onImport}
            disabled={busy !== null || blocked || analysis.writes === 0}
          >
            {busy === 'commit' ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Upload className="size-4" />
            )}
            Import {analysis.writes} mark{analysis.writes === 1 ? '' : 's'}
          </Button>
        )}
      </header>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Students matched" value={analysis.students} hint={`of ${analysis.rows} rows`} index={0} />
        <StatCard
          label="Marks to save"
          value={analysis.writes}
          tone="success"
          hint="Blank cells are left alone"
          index={1}
        />
        <StatCard
          label="Problems"
          value={analysis.errors}
          tone={analysis.errors ? 'destructive' : 'neutral'}
          hint="Not saved"
          index={2}
        />
        <StatCard
          label="Skipped"
          value={analysis.warnings}
          tone={analysis.warnings ? 'warning' : 'neutral'}
          hint="Written off, with a reason"
          index={3}
        />
      </div>

      {analysis.ignored.length ? (
        <p className="flex items-start gap-2 rounded-md border border-border bg-surface/60 px-3 py-2 text-xs text-muted-foreground">
          <Info className="mt-0.5 size-3.5 shrink-0" />
          <span>
            These columns were not recognised and were left out:{' '}
            <span className="font-medium text-foreground">{analysis.ignored.join(', ')}</span>. A
            day column has to be headed with its date.
          </span>
        </p>
      ) : null}

      {analysis.reports.length ? (
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface/60 text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Row</th>
                <th className="px-3 py-2 font-medium">Student</th>
                <th className="px-3 py-2 font-medium">What to fix</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {analysis.reports.map((report) => (
                <tr key={report.row} className="align-top">
                  <td className="px-3 py-2 tabular-nums text-muted-foreground">{report.row}</td>
                  <td className="px-3 py-2">
                    <span className="block font-medium text-foreground">
                      {report.student ?? '—'}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {report.admissionNo || 'no admission number'}
                      {report.className ? ` · ${report.className}` : ''}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <ul className="space-y-1">
                      {report.issues.map((issue, index) => (
                        <li
                          key={`${report.row}-${index}`}
                          className={cn(
                            'flex items-start gap-1.5 text-xs',
                            issue.severity === 'error'
                              ? 'text-destructive'
                              : 'text-warning-foreground',
                          )}
                        >
                          {issue.date ? (
                            <span className="rounded bg-muted px-1 font-medium tabular-nums text-muted-foreground">
                              {issue.date.slice(5)}
                            </span>
                          ) : null}
                          <span>{issue.message}</span>
                        </li>
                      ))}
                    </ul>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="flex items-center gap-2 rounded-md border border-success/30 bg-success-subtle px-3 py-2 text-xs text-success-strong">
          <CheckCircle2 className="size-3.5" />
          Every row read cleanly.
        </p>
      )}

      {analysis.more > 0 ? (
        <p className="text-xs text-muted-foreground">
          {analysis.more} more row{analysis.more === 1 ? '' : 's'} had something to say and are not
          listed. Fix these, upload again, and the rest will be shown.
        </p>
      ) : null}
    </section>
  );
}
