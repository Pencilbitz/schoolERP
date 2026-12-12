'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  TriangleAlert,
  Upload,
} from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import { importCalendarEvents } from '@/features/calendar/actions';
import { applyCalendarRule, readCalendarSheet, type ImportPreviewRow } from '@/features/calendar/import';
import { nameBookOf, type CalendarSpan } from '@/features/calendar/leave-days';
import type { CalendarLookups } from '@/features/calendar/queries';
import { useTransition } from '@/hooks/use-transition';
import { parseCsv } from '@/lib/csv';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

const ACCEPT =
  '.xlsx,.xlsm,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * A school year, uploaded in one go.
 *
 * ── Why the preview is not optional ─────────────────────────────────────────
 * The alternative — upload, import, report — writes forty events and then tells
 * the school that six of them went somewhere they did not intend, by which time
 * the only way back is to find and delete six rows. Every row is read and shown
 * BEFORE anything is written, with the reason beside the ones that cannot go
 * in, and the button counts what will actually land.
 *
 * ── Why the good rows still import when others are bad ──────────────────────
 * Because a school with one misspelled class name should not have to re-upload
 * thirty-nine correct rows to fix it. The bad rows are excluded from the
 * payload, named in the preview, and can be re-uploaded on their own.
 *
 * ── Leave in the preview ─────────────────────────────────────────────────────
 * A working-day row on leave for its classes — leave already on the calendar,
 * or leave this same file declares — and a leave row over a working-day event
 * already saved are both marked here, by the rule the commit enforces again
 * (`leave-days.ts`). A repeating working-day row keeps its other dates and says
 * which it will leave out.
 *
 * `.csv` never leaves the browser: `lib/csv` parses it here and the same
 * `readCalendarSheet` judges it. `.xlsx` goes to `api/calendar/sheet`, which
 * hands back a grid of strings and judges nothing.
 */
export function CalendarImportDialog({
  open,
  onOpenChange,
  lookups,
  calendar,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  lookups: CalendarLookups;
  /** Every date already on the calendar, leave and events. */
  calendar: readonly CalendarSpan[];
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<'template' | 'read' | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [rows, setRows] = useState<ImportPreviewRow[] | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const ready = useMemo(() => (rows ?? []).filter((row) => row.values !== null), [rows]);
  const broken = useMemo(() => (rows ?? []).filter((row) => row.values === null), [rows]);
  const warned = useMemo(() => ready.filter((row) => row.warnings.length > 0), [ready]);
  const leaveRows = useMemo(() => ready.filter((row) => row.values?.closes_school), [ready]);

  function reset() {
    setRows(null);
    setFileName(null);
    setFatal(null);
    if (inputRef.current) inputRef.current.value = '';
  }

  async function downloadTemplate() {
    setBusy('template');
    try {
      const response = await fetch('/api/calendar/template', { method: 'POST' });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? 'The template could not be built.');
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'school-calendar-template.xlsx';
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      setFatal(error instanceof Error ? error.message : 'The template could not be built.');
    } finally {
      setBusy(null);
    }
  }

  async function readFile(file: File) {
    setBusy('read');
    setFatal(null);
    setFileName(file.name);

    try {
      const grid = /\.csv$/i.test(file.name)
        ? parseCsv(await file.text())
        : await gridFromWorkbook(file);

      if (grid.length === 0) {
        setRows([]);
        setFatal('There are no rows in that file.');
        return;
      }

      setRows(applyCalendarRule(readCalendarSheet(grid, lookups), calendar, nameBookOf(lookups)));
    } catch (error) {
      setRows(null);
      setFatal(error instanceof Error ? error.message : 'That file could not be read.');
    } finally {
      setBusy(null);
    }
  }

  async function gridFromWorkbook(file: File): Promise<string[][]> {
    const body = new FormData();
    body.append('file', file);

    const response = await fetch('/api/calendar/sheet', { method: 'POST', body });
    const payload = (await response.json()) as { grid?: string[][]; error?: string };

    if (!response.ok) throw new Error(payload.error ?? 'That file could not be read.');
    return payload.grid ?? [];
  }

  function commit() {
    startTransition(async () => {
      const result = await importCalendarEvents({
        // `ready` is already filtered on `values !== null`; flatMap is how the
        // compiler is told so without an assertion.
        rows: ready.flatMap((row) => (row.values ? [row.values] : [])),
        academic_session_id: lookups.currentSessionId ?? '',
      });

      const written = toastResult(result);
      if (!written) return;

      if (written.imported > 0) {
        toast.success(
          `${written.imported} ${written.imported === 1 ? 'event' : 'events'} imported (${written.dates} ${written.dates === 1 ? 'date' : 'dates'}).` +
            (written.skipped > 0
              ? ` ${written.skipped} ${written.skipped === 1 ? 'date on leave was' : 'dates on leave were'} left out.`
              : ''),
        );
      }

      if (written.failures.length > 0) {
        setFatal(
          `${written.imported} imported. ${written.failures.length} could not be saved:\n` +
            written.failures.join('\n'),
        );
        setRows(null);
      } else {
        onOpenChange(false);
        reset();
      }

      router.refresh();
    });
  }

  function onDrop(event: React.DragEvent<HTMLButtonElement>) {
    event.preventDefault();
    setDragOver(false);
    const file = event.dataTransfer.files?.[0];
    if (file && busy === null && !pending) void readFile(file);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) reset();
      }}
    >
      {/* `sm:` prefix required — DialogContent's own base sets sm:max-w-lg. */}
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader icon={FileSpreadsheet}>
          <DialogTitle>Import calendar events</DialogTitle>
          <DialogDescription>
            Nothing is saved until you press Import. Every row is checked first.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 md:grid-cols-2">
          <div className="flex flex-col gap-3 rounded-xl border bg-muted/30 p-4">
            <div className="flex items-start gap-3">
              <StepNumber value={1} />
              <div className="min-w-0 space-y-1">
                <p className="font-semibold">Download the template</p>
                <p className="text-sm text-muted-foreground">
                  Dropdowns for Type, Leave / working day, Colour, Repeats, and this year&apos;s
                  Classes and Departments. A How to fill tab explains each column.
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              className="mt-auto self-start"
              onClick={downloadTemplate}
              disabled={busy !== null}
            >
              {busy === 'template' ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Download className="size-4" aria-hidden />
              )}
              Download template (.xlsx)
            </Button>
          </div>

          <div className="flex flex-col gap-3 rounded-xl border bg-muted/30 p-4">
            <div className="flex items-start gap-3">
              <StepNumber value={2} />
              <div className="min-w-0 space-y-1">
                <p className="font-semibold">Upload the filled file</p>
                <p className="text-sm text-muted-foreground">Excel (.xlsx) or CSV.</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              onDragOver={(event) => {
                event.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDrop}
              disabled={busy !== null || pending}
              className={cn(
                'flex flex-1 items-center justify-center gap-2 rounded-lg border-2 border-dashed px-4 py-4 text-sm transition',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                dragOver
                  ? 'border-primary bg-primary-subtle text-primary-subtle-foreground'
                  : 'border-border bg-card text-muted-foreground hover:border-primary/50 hover:text-foreground',
              )}
            >
              {busy === 'read' ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : fileName ? (
                <FileSpreadsheet className="size-4 text-primary-strong" aria-hidden />
              ) : (
                <Upload className="size-4" aria-hidden />
              )}
              <span className="min-w-0 truncate">
                {fileName ?? 'Drop the file here, or click to choose'}
              </span>
            </button>
            <input
              ref={inputRef}
              type="file"
              className="sr-only"
              accept={ACCEPT}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void readFile(file);
              }}
            />
          </div>
        </div>

        {fatal && (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
            <p className="min-w-0 whitespace-pre-wrap">{fatal}</p>
          </div>
        )}

        {rows !== null && rows.length > 0 && (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge variant="secondary" className="gap-1">
                <CheckCircle2 className="size-3.5" aria-hidden />
                {ready.length} ready
              </Badge>
              {leaveRows.length > 0 && (
                <Badge variant="outline" className="gap-1 border-destructive/40 text-destructive">
                  {leaveRows.length} leave
                </Badge>
              )}
              {warned.length > 0 && (
                <Badge variant="outline" className="gap-1 border-warning/50 text-warning-strong">
                  <TriangleAlert className="size-3.5" aria-hidden />
                  {warned.length} with dates left out
                </Badge>
              )}
              {broken.length > 0 && (
                <Badge variant="destructive" className="gap-1">
                  <AlertTriangle className="size-3.5" aria-hidden />
                  {broken.length} to fix
                </Badge>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="ml-auto"
                onClick={reset}
                disabled={pending}
              >
                Clear
              </Button>
            </div>

            <ScrollArea className="h-[46vh] rounded-lg border">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-[1] bg-muted/95 backdrop-blur">
                  <tr className="text-left">
                    <th className="w-12 px-3 py-2 font-medium">Row</th>
                    <th className="px-3 py-2 font-medium">Event</th>
                    <th className="px-3 py-2 font-medium">Day</th>
                    <th className="px-3 py-2 font-medium">Type</th>
                    <th className="px-3 py-2 font-medium">Dates</th>
                    <th className="px-3 py-2 font-medium">Repeats</th>
                    <th className="px-3 py-2 font-medium">For</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {rows.map((row) => (
                    <tr
                      key={row.line}
                      className={cn(
                        'align-top',
                        row.values === null && 'bg-destructive/5',
                        row.values !== null && row.warnings.length > 0 && 'bg-warning-subtle/30',
                      )}
                    >
                      <td className="px-3 py-2 tabular-nums text-muted-foreground">{row.line}</td>
                      <td className="px-3 py-2">
                        <p className="font-medium">{row.display.name}</p>
                        {row.errors.length > 0 && (
                          <ul className="mt-1 space-y-0.5 text-xs text-destructive">
                            {row.errors.map((message) => (
                              <li key={message}>{message}</li>
                            ))}
                          </ul>
                        )}
                        {row.warnings.length > 0 && (
                          <ul className="mt-1 space-y-0.5 text-xs text-warning-strong">
                            {row.warnings.map((message) => (
                              <li key={message}>{message}</li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={cn(
                            'inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium',
                            row.display.day === 'Leave'
                              ? 'bg-destructive-subtle text-destructive'
                              : 'bg-primary-subtle text-primary-subtle-foreground',
                          )}
                        >
                          {row.display.day}
                        </span>
                      </td>
                      <td className="px-3 py-2">{row.display.type}</td>
                      <td className="whitespace-nowrap px-3 py-2 tabular-nums">{row.display.dates}</td>
                      <td className="px-3 py-2">{row.display.repeats}</td>
                      <td className="px-3 py-2">{row.display.audience}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollArea>
          </>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" onClick={commit} disabled={pending || ready.length === 0}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {ready.length === 0
              ? 'Import'
              : `Import ${ready.length} ${ready.length === 1 ? 'event' : 'events'}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function StepNumber({ value }: { value: number }) {
  return (
    <span
      aria-hidden
      className="grid size-7 shrink-0 place-items-center rounded-full bg-primary text-sm font-bold text-primary-foreground"
    >
      {value}
    </span>
  );
}
