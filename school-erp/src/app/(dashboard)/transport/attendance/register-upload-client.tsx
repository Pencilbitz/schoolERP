'use client';

import { Download, FileSpreadsheet, Loader2, Upload } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { RUN_KIND_LABEL, type RunKind } from '@/features/transport/run-register';
import type {
  RegisterAnalysis,
  RegisterCommit,
} from '@/features/transport/run-register-workbook';
import { cn } from '@/lib/utils';

interface Props {
  date: string;
  today: string;
  kind: RunKind;
  routes: { value: string; label: string }[];
  canImport: boolean;
}

/**
 * Download the day's register, fill the Status column with P / A, upload it,
 * read the verdict, then import. Two presses, as in the attendance upload:
 * nothing is written until the school has seen what the file says.
 */
export function RegisterUpload({ date: initialDate, today, kind: initialKind, routes, canImport }: Props) {
  const router = useRouter();
  const picker = useRef<HTMLInputElement>(null);
  const [date, setDate] = useState(initialDate);
  const [kind, setKind] = useState<RunKind>(initialKind);
  const [routeId, setRouteId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [analysis, setAnalysis] = useState<RegisterAnalysis | null>(null);
  const [result, setResult] = useState<RegisterCommit | null>(null);
  const [busy, setBusy] = useState<'template' | 'validate' | 'commit' | null>(null);

  async function call(action: string, init: RequestInit) {
    const response = await fetch(`/api/transport/attendance-upload/${action}`, { method: 'POST', ...init });
    if (!response.ok) {
      const type = response.headers.get('Content-Type') ?? '';
      const body = type.includes('json') ? ((await response.json()) as { error?: string }) : {};
      throw new Error(body.error ?? 'Something went wrong.');
    }
    return response;
  }

  async function downloadTemplate() {
    setBusy('template');
    try {
      const response = await call('template', {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, kind, routeId: routeId || null }),
      });
      const blob = await response.blob();
      const named = /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1];
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = named ?? 'bus-register.xlsx';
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

  async function validate(chosen: File) {
    setFile(chosen);
    setAnalysis(null);
    setResult(null);
    setBusy('validate');
    try {
      const body = new FormData();
      body.append('file', chosen);
      const response = await call('validate', { body });
      setAnalysis((await response.json()) as RegisterAnalysis);
    } catch (error) {
      setFile(null);
      toast.error(error instanceof Error ? error.message : 'That file could not be read.');
    } finally {
      setBusy(null);
      if (picker.current) picker.current.value = '';
    }
  }

  async function runImport() {
    if (!file) return;
    setBusy('commit');
    try {
      const body = new FormData();
      body.append('file', file);
      const response = await call('commit', { body });
      const committed = (await response.json()) as { analysis: RegisterAnalysis; result: RegisterCommit };
      setAnalysis(committed.analysis);
      setResult(committed.result);
      if (committed.result.failedRoutes.length) {
        toast.warning(`${committed.result.saved} saved; ${committed.result.failedRoutes.length} route(s) refused.`);
      } else {
        toast.success(`${committed.result.saved} marks saved.`);
      }
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The import failed.');
    } finally {
      setBusy(null);
    }
  }

  const ready = analysis && !analysis.fatal && analysis.present + analysis.absent > 0;

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <section className="space-y-4 rounded-lg border p-5">
        <div className="flex items-center gap-2 font-semibold">
          <Download className="size-4" /> 1. Download the register
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground" htmlFor="upload-date">Date</label>
            <Input
              id="upload-date"
              type="date"
              value={date}
              max={today}
              onChange={(event) => setDate(event.target.value)}
              className="w-44"
            />
          </div>
          <div className="flex rounded-md border p-0.5">
            {(['pickup', 'drop'] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setKind(value)}
                className={cn(
                  'rounded px-4 py-1.5 text-sm font-medium',
                  value === kind ? 'bg-primary text-primary-foreground' : 'text-muted-foreground',
                )}
              >
                {RUN_KIND_LABEL[value]}
              </button>
            ))}
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground" htmlFor="upload-route">Route</label>
            <select
              id="upload-route"
              value={routeId}
              onChange={(event) => setRouteId(event.target.value)}
              className="h-9 rounded-md border bg-background px-2 text-sm"
            >
              <option value="">Every route</option>
              {routes.map((route) => (
                <option key={route.value} value={route.value}>
                  {route.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          One row per child, grouped by route and stop, with today’s marks filled in. Type <b>P</b> or{' '}
          <b>A</b> in the Status column. Blank rows are left as they are.
        </p>
        <Button variant="outline" onClick={downloadTemplate} disabled={busy !== null}>
          {busy === 'template' ? <Loader2 className="size-4 animate-spin" /> : <FileSpreadsheet className="size-4" />}
          Download Excel template
        </Button>
      </section>

      <section className="space-y-4 rounded-lg border p-5">
        <div className="flex items-center gap-2 font-semibold">
          <Upload className="size-4" /> 2. Upload the filled sheet
        </div>
        {!canImport ? (
          <p className="text-sm text-muted-foreground">You may download the register but not import marks.</p>
        ) : (
          <>
            <input
              ref={picker}
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="hidden"
              onChange={(event) => {
                const chosen = event.target.files?.[0];
                if (chosen) void validate(chosen);
              }}
            />
            <Button variant="outline" onClick={() => picker.current?.click()} disabled={busy !== null}>
              {busy === 'validate' ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
              {file ? `Choose another file (${file.name})` : 'Choose .xlsx file'}
            </Button>

            {analysis && (
              <div className="space-y-3 rounded-md bg-muted/40 p-3 text-sm">
                {analysis.fatal ? (
                  <p className="text-destructive">{analysis.fatal}</p>
                ) : (
                  <>
                    <p>
                      {analysis.kind && RUN_KIND_LABEL[analysis.kind]} · {analysis.date} · {analysis.routes} route(s)
                    </p>
                    <p>
                      <b className="text-success-strong">{analysis.present}</b> present ·{' '}
                      <b className="text-destructive">{analysis.absent}</b> absent · {analysis.blank} blank (left alone)
                    </p>
                  </>
                )}
                {analysis.issues.length > 0 && (
                  <div>
                    <p className="font-medium text-warning-foreground">
                      {analysis.issues.length} row(s) will be skipped:
                    </p>
                    <ul className="mt-1 max-h-48 list-disc space-y-0.5 overflow-auto pl-5 text-xs">
                      {analysis.issues.map((issue) => (
                        <li key={`${issue.row}-${issue.message}`}>
                          Row {issue.row}: {issue.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {result ? (
                  <div className="space-y-1">
                    <p className="font-medium">
                      {result.saved} marks saved{result.skipped ? `, ${result.skipped} skipped` : ''}.
                    </p>
                    {result.failedRoutes.map((failure) => (
                      <p key={failure.route} className="text-xs text-destructive">
                        {failure.route}: {failure.error}
                      </p>
                    ))}
                  </div>
                ) : (
                  ready && (
                    <Button onClick={runImport} disabled={busy !== null}>
                      {busy === 'commit' && <Loader2 className="size-4 animate-spin" />}
                      Import {analysis.present + analysis.absent} marks
                    </Button>
                  )
                )}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
