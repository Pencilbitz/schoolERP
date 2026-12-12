'use client';

import { useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
} from '@/components/icons';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { notifyActionFailure } from '@/components/feedback/notice';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';
import { downloadCsv, toCsv } from '@/lib/csv';
import { importSubjectTeacherMapping } from '@/features/academic-setup/teacher-mapping-actions';
import {
  MAPPING_HEADERS,
  mappingToRows,
  readMappingFile,
  type ReadMappingResult,
} from '@/features/academic-setup/teacher-mapping-csv';
import type { MappingRow, MappingWorkspace } from '@/features/academic-setup/teacher-mapping-types';

/**
 * A spreadsheet of mappings, read before it is applied.
 *
 * The rule the whole dialog is built around: nothing is written until the
 * person has seen, row by row, what the file was understood to say. A file of
 * four hundred rows with two misspelt teacher names should tell you which two
 * rows and what the names were — not fail after writing three hundred, and not
 * quietly skip them either.
 *
 * ── What a blank cell means ──────────────────────────────────────────────
 * "Leave this alone." A school that exports everything, corrects twelve rows
 * and sends the file back must not wipe the other three hundred and
 * eighty-eight. Clearing is asked for in words — a `-` in the cell — because it
 * is a decision, and a decision should not be expressible by accident.
 */
export function BulkMappingDialog({
  open,
  onOpenChange,
  data,
  rows,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: MappingWorkspace;
  rows: MappingRow[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);

  const [text, setText] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [createMissing, setCreateMissing] = useState(false);
  const [result, setResult] = useState<{
    mapped: number;
    created: number;
    classTeachers: number;
    failed: { line: number; message: string }[];
  } | null>(null);

  const read: ReadMappingResult | null = useMemo(
    () => (text.trim() ? readMappingFile(text, data) : null),
    [text, data],
  );

  const applicable = useMemo(
    () => (read?.rows ?? []).filter((row) => row.status === 'ready' && row.payload),
    [read],
  );

  const willApply = createMissing
    ? applicable
    : applicable.filter((row) => !row.createsAllocation);

  const onFile = async (file: File | null) => {
    if (!file) return;
    setFileName(file.name);
    setText(await file.text());
    setResult(null);
  };

  const apply = () => {
    startTransition(async () => {
      const response = await importSubjectTeacherMapping({
        rows: willApply.map((row) => row.payload!),
        create_missing: createMissing,
      });

      if (!response.ok) {
        notifyActionFailure(response);
        return;
      }

      setResult(response.data);
      toast.success(
        `${response.data.mapped} subject${response.data.mapped === 1 ? '' : 's'} mapped` +
          (response.data.failed.length > 0 ? `, ${response.data.failed.length} refused` : ''),
      );
      router.refresh();
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl">
        <DialogHeader className="shrink-0 px-6 py-4 text-left">
          <DialogTitle>Import subject teacher mapping</DialogTitle>
          <DialogDescription>
            Upload the spreadsheet a school filled in. Every row is matched and shown to you before
            anything is written.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
          {result ? (
            <ImportResult result={result} onDone={() => onOpenChange(false)} />
          ) : (
            <>
              {/* ---- Where the file comes from ------------------------------ */}
              <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-center">
                <div className="rounded-lg border border-dashed border-border bg-surface/50 px-4 py-3">
                  <p className="text-sm font-medium">
                    {fileName ?? 'Choose a CSV file, or paste the rows below'}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Columns: {MAPPING_HEADERS.join(', ')}. A blank teacher cell leaves that mapping
                    as it is; type <span className="font-medium text-foreground">-</span> to remove
                    the teachers. Several co-teachers go in one cell, separated by semicolons.
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="gap-1.5"
                    onClick={() =>
                      downloadCsv(
                        'subject-teacher-mapping-template.csv',
                        toCsv([...MAPPING_HEADERS], mappingToRows(rows, true)),
                      )
                    }
                  >
                    <Download className="size-4" aria-hidden />
                    Template
                  </Button>
                  <Button size="sm" className="gap-1.5" onClick={() => fileInput.current?.click()}>
                    <Upload className="size-4" aria-hidden />
                    Choose file
                  </Button>
                  <input
                    ref={fileInput}
                    type="file"
                    accept=".csv,.txt,text/csv,text/plain"
                    className="hidden"
                    onChange={(event) => void onFile(event.target.files?.[0] ?? null)}
                  />
                </div>
              </div>

              <Textarea
                value={text}
                onChange={(event) => {
                  setText(event.target.value);
                  setFileName(null);
                }}
                rows={text ? 4 : 6}
                placeholder={`${MAPPING_HEADERS.join(',')}\nGrade 6,A,Mathematics,MAT,Core,6,Sunita Sharma (EMP014),Ravi Menon,Anita Desai,`}
                className="font-mono text-xs"
              />

              {/* ---- What it was understood to say -------------------------- */}
              {read?.fatal && (
                <p className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive-subtle px-3 py-2.5 text-sm text-destructive">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                  {read.fatal}
                </p>
              )}

              {read && !read.fatal && (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="success">{read.ready} ready</Badge>
                    {read.errors > 0 && <Badge variant="destructive">{read.errors} to fix</Badge>}
                    {read.unchanged > 0 && (
                      <Badge variant="secondary">{read.unchanged} with nothing to change</Badge>
                    )}
                    {read.newAllocations > 0 && (
                      <Badge variant="warning">
                        {read.newAllocations} subject{read.newAllocations === 1 ? '' : 's'} the class
                        does not have
                      </Badge>
                    )}
                    {read.ignored.length > 0 && (
                      <Badge variant="ghost">Ignored columns: {read.ignored.join(', ')}</Badge>
                    )}
                  </div>

                  {/* The box and its text are SIBLINGS, not a <label> around
                      the box. Radix renders a Checkbox as a <button>, a button
                      is a labelable element, and a <label> forwards activation
                      to the control it wraps — the click bubbles to the label,
                      the label re-fires it at the button, and the two loop
                      until the tab stops answering. */}
                  {read.newAllocations > 0 && (
                    <div className="flex items-start gap-2.5 rounded-lg border border-border bg-warning-subtle/40 px-3 py-2.5 text-sm">
                      <Checkbox
                        id="bulk-mapping-create-missing"
                        checked={createMissing}
                        onCheckedChange={(value) => setCreateMissing(Boolean(value))}
                        className="mt-0.5"
                      />
                      <label htmlFor="bulk-mapping-create-missing" className="cursor-pointer">
                        Add the subjects those classes do not have yet
                        <span className="mt-0.5 block text-xs text-muted-foreground">
                          Off by default, because a misspelt subject name is the other reason a row
                          looks like this. Leaving it off skips those rows
                          instead of adding subjects to a class.
                        </span>
                      </label>
                    </div>
                  )}

                  <div className="overflow-hidden rounded-lg border border-border">
                    <div className="max-h-72 overflow-y-auto">
                      <Table>
                        <TableHeader className="sticky top-0 z-10 bg-surface">
                          <TableRow>
                            <TableHead className="w-14">Row</TableHead>
                            <TableHead>Class</TableHead>
                            <TableHead>Subject</TableHead>
                            <TableHead>What it says</TableHead>
                            <TableHead className="w-32">Status</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {read.rows.slice(0, 400).map((row) => (
                            <TableRow
                              key={row.line}
                              className={cn(row.status === 'error' && 'bg-destructive-subtle/40')}
                            >
                              <TableCell className="tabular-nums text-muted-foreground">
                                {row.line}
                              </TableCell>
                              <TableCell className="whitespace-nowrap">
                                {row.className}
                                <span className="text-muted-foreground"> · {row.sectionName}</span>
                              </TableCell>
                              <TableCell className="whitespace-nowrap">{row.subjectName}</TableCell>
                              <TableCell className="text-muted-foreground">
                                {row.status === 'error' ? row.message : row.intent}
                                {row.status === 'ready' && row.message && (
                                  <span className="block text-xs text-warning-strong">
                                    {row.message}
                                  </span>
                                )}
                              </TableCell>
                              <TableCell>
                                {row.status === 'ready' ? (
                                  <Badge variant={row.createsAllocation ? 'warning' : 'success'}>
                                    {row.createsAllocation
                                      ? createMissing
                                        ? 'Will add'
                                        : 'Skipped'
                                      : 'Ready'}
                                  </Badge>
                                ) : row.status === 'error' ? (
                                  <Badge variant="destructive">Fix the file</Badge>
                                ) : (
                                  <Badge variant="ghost">No change</Badge>
                                )}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                    {read.rows.length > 400 && (
                      <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
                        Showing the first 400 of {read.rows.length} rows. All of them are imported.
                      </p>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </div>

        {!result && (
          <DialogFooter className="shrink-0 items-center justify-between gap-3 border-t border-border px-6 py-4 sm:justify-between">
            <p className="text-sm text-muted-foreground">
              {willApply.length > 0
                ? `${willApply.length} row${willApply.length === 1 ? '' : 's'} will be applied`
                : 'Nothing to apply yet'}
            </p>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
                Cancel
              </Button>
              <Button onClick={apply} disabled={willApply.length === 0 || pending || !data.canEdit}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Apply {willApply.length > 0 ? willApply.length : ''} row
                {willApply.length === 1 ? '' : 's'}
              </Button>
            </div>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ImportResult({
  result,
  onDone,
}: {
  result: { mapped: number; created: number; classTeachers: number; failed: { line: number; message: string }[] };
  onDone: () => void;
}) {
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3 rounded-lg border border-success/30 bg-success-subtle px-4 py-3">
        <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success-strong" aria-hidden />
        <div className="text-sm">
          <p className="font-medium text-success-strong">Import finished</p>
          <p className="text-muted-foreground">
            {result.mapped} subject{result.mapped === 1 ? '' : 's'} mapped
            {result.created > 0 && `, ${result.created} allocation${result.created === 1 ? '' : 's'} added`}
            {result.classTeachers > 0 &&
              `, ${result.classTeachers} class teacher${result.classTeachers === 1 ? '' : 's'} set`}
            .
          </p>
        </div>
      </div>

      {result.failed.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-border">
          <p className="flex items-center gap-2 border-b border-border bg-surface px-4 py-2.5 text-sm font-medium">
            <AlertTriangle className="size-4 text-warning-strong" aria-hidden />
            {result.failed.length} row{result.failed.length === 1 ? '' : 's'} were refused
          </p>
          <div className="max-h-56 divide-y divide-border overflow-y-auto">
            {result.failed.map((failure) => (
              <p key={failure.line} className="px-4 py-2 text-sm">
                <span className="text-muted-foreground tabular-nums">Row {failure.line}: </span>
                {failure.message}
              </p>
            ))}
          </div>
        </div>
      )}

      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onDone} className="gap-1.5">
          <FileSpreadsheet className="size-4" aria-hidden />
          Done
        </Button>
      </div>
    </div>
  );
}
