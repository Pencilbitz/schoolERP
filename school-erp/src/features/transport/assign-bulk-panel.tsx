'use client';

import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bus,
  Check,
  CircleCheck,
  Download,
  Loader2,
  Minus,
  RotateCcw,
  TriangleAlert,
  Upload,
  X,
} from '@/components/icon-set';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { EmptyState } from '@/components/shared/states';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

import { importTransportAssignments } from './assign-bulk-actions';
import {
  formatRupees,
  type AssignStatus,
  type ReadAssignResult,
  type ReadAssignRow,
} from './assign-sheet';

/**
 * Seat a whole class in one spreadsheet: scope it, download, choose, upload,
 * check, apply.
 *
 * ── Why the preview is not optional ────────────────────────────────────────
 * An assignment decides which bus a child boards and what their family is
 * billed for the year, and this screen does that six hundred times at once. An
 * upload that applied silently would be the most expensive button in the
 * product. So nothing is written until the person who uploaded the file has
 * seen, row by row, what it will do — and the same reader that produced that
 * list runs again on the server before a child is moved, so the screen is a
 * preview of the truth rather than a second opinion.
 *
 * ── Why `change` is a verdict of its own, not a kind of `new` ──────────────
 * Putting a child on a bus who was on none costs the school nothing it has not
 * already agreed to. MOVING a child closes a service that is being billed and
 * opens another, and the fare column shows both sides of that. A summary that
 * called both "will be assigned" would hide the only rows anybody needs to
 * look twice at.
 *
 * ── Why `unchanged` is its own verdict too ─────────────────────────────────
 * The template arrives holding today's services, so a school moving eleven
 * children out of six hundred uploads a file where 589 rows match. Calling
 * those "skipped" reads like the file failed. They are counted, greyed and
 * left alone — the summary leads with what actually moves.
 */

type Stage = 'idle' | 'reading' | 'preview' | 'applying';

interface ClassOption {
  id: string;
  name: string;
  sections: { id: string; name: string }[];
}

interface Parsed {
  result: ReadAssignResult;
  grid: string[][];
  fileName: string;
  fileSize: number;
  stash: string | null;
}

const STATUS: Record<
  AssignStatus,
  { label: string; badge: 'success' | 'warning' | 'destructive' | 'secondary' | 'ghost'; row: string }
> = {
  new: { label: 'New service', badge: 'success', row: '' },
  change: { label: 'Changes stop', badge: 'warning', row: 'bg-warning-subtle/30' },
  unchanged: { label: 'Unchanged', badge: 'ghost', row: 'text-muted-foreground' },
  skip: { label: 'Left blank', badge: 'ghost', row: 'text-muted-foreground' },
  error: { label: 'Fix this', badge: 'destructive', row: 'bg-destructive-subtle/40' },
};

export function AssignBulkPanel({
  classes,
  canEdit,
  hasStops,
}: {
  classes: ClassOption[];
  canEdit: boolean;
  hasStops: boolean;
}) {
  const [stage, setStage] = useState<Stage>('idle');
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [isPending, startTransition] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);

  /* The scope of the DOWNLOAD, not of the upload — a file can carry anybody. */
  const [scopeClass, setScopeClass] = useState('');
  const [scopeSection, setScopeSection] = useState('');
  const [unassignedOnly, setUnassignedOnly] = useState(false);

  const sections = classes.find((option) => option.id === scopeClass)?.sections ?? [];

  const visibleRows = useMemo(() => {
    if (!parsed) return [];
    const rows = onlyProblems
      ? parsed.result.rows.filter((row) => row.status !== 'unchanged' && row.status !== 'skip')
      : parsed.result.rows;
    // A two-thousand-row table in the DOM is a slow tab. The summary carries
    // the totals; the table is for reading the rows that need a decision, and
    // the filter above is how somebody reaches the rest.
    return rows.slice(0, 400);
  }, [parsed, onlyProblems]);

  /* ---------------------------------------------------------------------- */

  const download = () => {
    const params = new URLSearchParams();
    if (scopeClass) params.set('class', scopeClass);
    if (scopeSection) params.set('section', scopeSection);
    if (unassignedOnly) params.set('unassigned', '1');

    // A plain navigation, not fetch: it arrives through the browser's own
    // download manager with the filename the header names, and survives a
    // right-click "save as".
    window.location.href = `/api/transport/assign-bulk/template?${params.toString()}`;
  };

  const onFile = async (file: File) => {
    setStage('reading');
    setFatal(null);
    setParsed(null);

    try {
      const body = new FormData();
      body.append('file', file);

      const response = await fetch('/api/transport/assign-bulk/parse', {
        method: 'POST',
        body,
      });
      const payload = (await response.json()) as {
        grid?: string[][];
        preview?: ReadAssignResult;
        stash?: string | null;
        fileName?: string;
        fileSize?: number;
        error?: string;
      };

      if (!response.ok || !payload.grid || !payload.preview) {
        setFatal(payload.error || 'That file could not be read.');
        setStage('idle');
        return;
      }

      setParsed({
        result: payload.preview,
        grid: payload.grid,
        fileName: payload.fileName || file.name,
        fileSize: payload.fileSize ?? file.size,
        stash: payload.stash ?? null,
      });
      setStage('preview');
    } catch {
      setFatal('The file could not be sent. Check the connection and try again.');
      setStage('idle');
    }
  };

  const apply = () => {
    if (!parsed) return;
    setStage('applying');

    startTransition(async () => {
      const res = await importTransportAssignments({
        file_name: parsed.fileName,
        file_size: parsed.fileSize,
        stash: parsed.stash,
        grid: parsed.grid,
      });

      if (!res.ok || !res.data) {
        toast.error(res.ok ? 'Nothing was saved.' : res.error);
        setStage('preview');
        return;
      }

      const { created, changed, refused, fare, wasFare } = res.data;
      const move = fare - wasFare;

      toast.success(
        [
          created > 0 ? `${created} child${created === 1 ? '' : 'ren'} seated` : null,
          changed > 0 ? `${changed} moved` : null,
        ]
          .filter(Boolean)
          .join(', ') +
          (move === 0
            ? ''
            : ` — the year's fare ${move > 0 ? 'rises' : 'falls'} by ${formatRupees(Math.abs(move))}`) +
          (refused > 0 ? `, ${refused} refused` : ''),
      );

      if (refused > 0) {
        for (const failure of res.data.failures.slice(0, 3)) {
          toast.error(`Row ${failure.line}: ${failure.message}`);
        }
      }

      reset();
    });
  };

  const reset = () => {
    setParsed(null);
    setFatal(null);
    setOnlyProblems(false);
    setStage('idle');
    if (fileInput.current) fileInput.current.value = '';
  };

  /* ---------------------------------------------------------------------- */

  if (!hasStops) {
    return (
      <EmptyState
        icon={Bus}
        title="There is no one to seat yet"
        description="A bulk sheet needs one dropdown for each stop, and no route has any stops yet. Add stops under Route Management and the template is built from them."
        action={
          <Button variant="outline" size="sm" asChild>
            <a href="/transport">
              Go to Route Management
              <ArrowRight className="size-3.5" />
            </a>
          </Button>
        }
      />
    );
  }

  const moving = parsed ? parsed.result.created + parsed.result.changed : 0;

  return (
    <div className="space-y-4">
      {/* Step 1 — the file ------------------------------------------------ */}
      <div className="grid gap-4 md:grid-cols-2">
        <section className="flex flex-col justify-between gap-3 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4">
          <div className="space-y-1.5">
            <p className="flex items-center gap-2 text-sm font-medium text-foreground">
              <span className="flex size-5 items-center justify-center rounded-full bg-primary text-[0.65rem] font-semibold text-primary-foreground">
                1
              </span>
              Download the sheet
            </p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              One row per child, already holding the service they ride today. Pick-up, drop, fee
              schedule and the instalment the fare starts at are dropdowns built from this school’s
              own routes and schedules — click the cell and choose.
            </p>
          </div>

          <div className="space-y-3">
            <div className="flex flex-wrap items-end gap-2">
              <div className="w-40 space-y-1.5">
                <Label className="eyebrow">Class</Label>
                <Select
                  value={scopeClass || 'all_classes'}
                  onValueChange={(value) => {
                    setScopeClass(value === 'all_classes' ? '' : value);
                    setScopeSection('');
                  }}
                >
                  <SelectTrigger className="h-9 text-xs">
                    {/* The label as children, not as a value prop — the trigger
                        renders blank otherwise, app-wide. */}
                    <SelectValue placeholder="All classes">
                      {scopeClass || 'All classes'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all_classes" className="text-xs">
                      All classes
                    </SelectItem>
                    {classes.map((option) => (
                      <SelectItem key={option.id} value={option.id} className="text-xs">
                        {option.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="w-36 space-y-1.5">
                <Label className="eyebrow">Section</Label>
                <Select
                  value={scopeSection || 'all_sections'}
                  disabled={!scopeClass}
                  onValueChange={(value) =>
                    setScopeSection(value === 'all_sections' ? '' : value)
                  }
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="All sections">
                      {scopeSection || 'All sections'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all_sections" className="text-xs">
                      All sections
                    </SelectItem>
                    {sections.map((section) => (
                      <SelectItem key={section.id} value={section.id} className="text-xs">
                        {section.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Paired by id, not wrapped: Radix renders the Switch as a
                  <button>, and a <label> around one forwards each activation
                  back into it until the tab stops answering. See `Tickable` in
                  components/shared/board-atoms. */}
              <div className="flex h-9 items-center gap-2 text-xs text-muted-foreground">
                <Switch
                  id="bulk-unassigned-only"
                  checked={unassignedOnly}
                  onCheckedChange={setUnassignedOnly}
                />
                <label htmlFor="bulk-unassigned-only" className="cursor-pointer">
                  Only children not on a bus
                </label>
              </div>
            </div>

            <Button variant="outline" size="sm" onClick={download}>
              <Download className="size-3.5" /> Download Excel template
            </Button>
          </div>
        </section>

        <section className="flex flex-col justify-between gap-3 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4">
          <div className="space-y-1.5">
            <p className="flex items-center gap-2 text-sm font-medium text-foreground">
              <span
                className={cn(
                  'flex size-5 items-center justify-center rounded-full text-[0.65rem] font-semibold',
                  parsed ? 'bg-success text-white' : 'bg-primary text-primary-foreground',
                )}
              >
                {parsed ? <Check className="size-3" /> : 2}
              </span>
              Upload it back
            </p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Every row is checked against the roll, the routes and the fee schedules, and shown to
              you before anything is saved. Rows you left exactly as they were are reported as
              unchanged and never rewritten.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInput}
              type="file"
              accept=".xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void onFile(file);
              }}
            />
            <Button
              size="sm"
              disabled={!canEdit || stage === 'reading' || stage === 'applying'}
              onClick={() => fileInput.current?.click()}
            >
              {stage === 'reading' ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Upload className="size-3.5" />
              )}
              {parsed ? 'Choose another file' : 'Choose Excel file'}
            </Button>
            {parsed && (
              <span className="truncate text-xs text-muted-foreground" title={parsed.fileName}>
                {parsed.fileName}
              </span>
            )}
          </div>
        </section>
      </div>

      {fatal && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border border-destructive/25 bg-destructive-subtle px-4 py-3"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          <div className="min-w-0 space-y-1">
            <p className="text-sm font-medium text-foreground">That file could not be used</p>
            <p className="text-sm text-muted-foreground">{fatal}</p>
          </div>
        </div>
      )}

      {/* Step 3 — what it will do ------------------------------------------ */}
      {parsed && (
        <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
          <header className="space-y-3 border-b border-border bg-surface px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="flex items-center gap-2 text-sm font-medium text-foreground">
                <span className="flex size-5 items-center justify-center rounded-full bg-primary text-[0.65rem] font-semibold text-primary-foreground">
                  3
                </span>
                Check, then apply
              </p>
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={reset} disabled={isPending}>
                  <RotateCcw className="size-3.5" /> Discard
                </Button>
                <Button
                  size="sm"
                  onClick={apply}
                  disabled={!canEdit || isPending || moving === 0 || parsed.result.errors > 0}
                  title={
                    parsed.result.errors > 0
                      ? 'Fix the refused rows in the file and upload it again.'
                      : undefined
                  }
                >
                  {isPending ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Check className="size-4" />
                  )}
                  Apply {moving} row{moving === 1 ? '' : 's'}
                </Button>
              </div>
            </div>

            {/*
              Every verdict, always. "412 will be seated" alone invites the file
              being uploaded again to catch the rest; beside the others it says
              what happened to every row in the file.
            */}
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="success">{parsed.result.created} newly seated</Badge>
              {parsed.result.changed > 0 && (
                <Badge variant="warning">{parsed.result.changed} change stop</Badge>
              )}
              {parsed.result.errors > 0 && (
                <Badge variant="destructive">{parsed.result.errors} to fix</Badge>
              )}
              <Badge variant="secondary">{parsed.result.unchanged} unchanged</Badge>
              {parsed.result.skipped > 0 && (
                <Badge variant="ghost">{parsed.result.skipped} left blank</Badge>
              )}
              {parsed.result.flagged > 0 && (
                <Badge variant="ghost">{parsed.result.flagged} carry a note</Badge>
              )}
              {moving > 0 && (
                <span className="ml-1 text-xs text-muted-foreground">
                  {formatRupees(parsed.result.wasFare)} → {formatRupees(parsed.result.fare)} a year
                  on the children who move
                  {parsed.result.fare !== parsed.result.wasFare && (
                    <>
                      {' '}
                      (
                      <span
                        className={cn(
                          'font-medium',
                          parsed.result.fare > parsed.result.wasFare
                            ? 'text-warning-strong'
                            : 'text-success-strong',
                        )}
                      >
                        {parsed.result.fare > parsed.result.wasFare ? '+' : '−'}
                        {formatRupees(Math.abs(parsed.result.fare - parsed.result.wasFare))}
                      </span>
                      )
                    </>
                  )}
                </span>
              )}
            </div>

            {parsed.result.errors > 0 && (
              <p className="flex items-start gap-2 text-xs text-muted-foreground">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning-strong" />
                Nothing is applied while any row is refused — half a bus route is worse than none.
                Fix those rows in the file and upload it again.
              </p>
            )}

            {parsed.result.ignored.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Columns ignored: {parsed.result.ignored.join(', ')}.
              </p>
            )}
          </header>

          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
            <p className="text-xs text-muted-foreground">
              Showing {visibleRows.length.toLocaleString('en-IN')} of{' '}
              {parsed.result.rows.length.toLocaleString('en-IN')} rows
            </p>
            <Button variant="ghost" size="xs" onClick={() => setOnlyProblems((value) => !value)}>
              {onlyProblems ? 'Show every row' : 'Only rows that move or fail'}
            </Button>
          </div>

          <div className="max-h-[30rem] overflow-auto">
            <table className="w-full border-collapse text-sm">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-border bg-surface">
                  <th className="px-3 py-2 text-left"><span className="eyebrow">Row</span></th>
                  <th className="px-3 py-2 text-left"><span className="eyebrow">Child</span></th>
                  <th className="px-3 py-2 text-left"><span className="eyebrow">Rides today</span></th>
                  <th className="px-3 py-2 text-left"><span className="eyebrow">Will ride</span></th>
                  <th className="px-3 py-2 text-left"><span className="eyebrow">Charged from</span></th>
                  <th className="px-3 py-2 text-right"><span className="eyebrow">Fare a year</span></th>
                  <th className="px-3 py-2 text-left"><span className="eyebrow">Verdict</span></th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => (
                  <PreviewRow key={`${row.line}-${row.admissionNo}`} row={row} />
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

function PreviewRow({ row }: { row: ReadAssignRow }) {
  const tone = STATUS[row.status];
  const moves = row.status === 'new' || row.status === 'change';

  return (
    <tr className={cn('border-b border-border align-top last:border-0', tone.row)}>
      <td className="px-3 py-2 text-xs tabular-nums text-muted-foreground">{row.line}</td>

      <td className="px-3 py-2 text-xs">
        <span className="block font-medium text-foreground">{row.studentName || '—'}</span>
        <span className="block text-muted-foreground">
          {[row.admissionNo, row.className, row.section].filter(Boolean).join(' · ') || '—'}
        </span>
      </td>

      <td className="px-3 py-2 text-xs text-muted-foreground">{row.wasService || '—'}</td>

      <td className="px-3 py-2 text-xs">
        <span className={cn('block', moves && 'font-medium text-foreground')}>
          {row.service || '—'}
        </span>
        {row.effectiveFrom && (
          <span className="block text-muted-foreground">from {row.effectiveFrom}</span>
        )}
      </td>

      <td className="px-3 py-2 text-xs">
        <span className="block">{row.instalmentName || row.scheduleName || '—'}</span>
      </td>

      <td className="px-3 py-2 text-right text-xs tabular-nums">
        {row.status === 'error' ? (
          '—'
        ) : (
          <>
            {row.wasFare !== row.fare && row.wasFare > 0 && (
              <span className="block text-muted-foreground line-through">
                {formatRupees(row.wasFare)}
              </span>
            )}
            <span className={cn(moves && 'font-semibold text-foreground')}>
              {formatRupees(row.fare)}
            </span>
          </>
        )}
      </td>

      <td className="px-3 py-2">
        <span className="flex flex-col gap-1">
          <Badge variant={tone.badge} className="w-fit">
            {row.status === 'new' && <CircleCheck className="size-3" />}
            {row.status === 'change' && <ArrowRight className="size-3" />}
            {row.status === 'error' && <X className="size-3" />}
            {(row.status === 'unchanged' || row.status === 'skip') && <Minus className="size-3" />}
            {tone.label}
          </Badge>
          {row.message && <span className="text-xs text-destructive">{row.message}</span>}
          {row.warnings.map((warning) => (
            <span key={warning} className="text-xs text-muted-foreground">
              {warning}
            </span>
          ))}
        </span>
      </td>
    </tr>
  );
}
