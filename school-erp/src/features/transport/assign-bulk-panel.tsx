'use client';

import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  ArrowRightLeft,
  Bus,
  Check,
  CircleCheck,
  Download,
  FileSpreadsheet,
  Info,
  ListFilter,
  Loader2,
  Minus,
  RotateCcw,
  TriangleAlert,
  X,
} from '@/components/icon-set';
import { toast } from 'sonner';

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
import { StatCard } from '@/components/shared/stat-card';
import {
  UPLOAD_FRAME,
  UPLOAD_ROW,
  UploadEmpty,
  UploadNotice,
  UploadPanel,
  UploadPanelFooter,
} from '@/components/shared/upload-kit';
import { UploadDropzone, UploadSteps } from '@/components/shared/upload-kit-client';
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
 *
 * ── The look (2026-12-15) ──────────────────────────────────────────────────
 * Drawn from the upload kit, like the student bulk upload: a step track that
 * says where the run is, a paper panel per step, figure tiles for the
 * verdicts, notices with an accent edge, a ledger-headed preview, and the
 * decision in a bar that travels with the scroll.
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

/* Spelled out in full: Tailwind only generates the class names it can read. */
const STATUS: Record<AssignStatus, { label: string; tag: string; row: string }> = {
  new: { label: 'New service', tag: 'bg-success-subtle text-success-strong', row: '' },
  change: {
    label: 'Changes stop',
    tag: 'bg-warning-subtle text-warning-strong',
    row: 'bg-warning-subtle/30',
  },
  unchanged: { label: 'Unchanged', tag: 'bg-muted text-muted-foreground', row: 'text-muted-foreground' },
  skip: { label: 'Left blank', tag: 'bg-muted text-muted-foreground', row: 'text-muted-foreground' },
  error: {
    label: 'Fix this',
    tag: 'bg-destructive-subtle text-destructive',
    row: 'bg-destructive-subtle/40',
  },
};

const STEPS = ['Download the sheet', 'Upload it back', 'Check, then apply'];

const ACCEPT = '.xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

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
      <section className={UPLOAD_FRAME}>
        <UploadEmpty icon={Bus} title="There is no one to seat yet" className="pb-5">
          A bulk sheet needs one dropdown for each stop, and no route has any stops yet. Add stops
          under Route Management and the template is built from them.
        </UploadEmpty>
        <div className="flex justify-center px-4 pb-10">
          <Button variant="outline" size="sm" asChild>
            <a href="/transport">
              Go to Route Management
              <ArrowRight className="size-3.5" />
            </a>
          </Button>
        </div>
      </section>
    );
  }

  const moving = parsed ? parsed.result.created + parsed.result.changed : 0;

  /*
   * Where the run has got to, read off the state the screen already holds.
   * The download is a plain navigation that leaves nothing behind, so step
   * one stays the current step until a file is being read.
   */
  const step = parsed ? 3 : stage === 'reading' ? 2 : 1;
  const scope =
    (scopeClass ? (scopeSection ? `${scopeClass} · ${scopeSection}` : scopeClass) : 'All classes') +
    (unassignedOnly ? ', not on a bus' : '');
  const captions = [
    scope,
    parsed ? parsed.fileName : stage === 'reading' ? 'Checking every row…' : 'Excel .xlsx, filled in',
    stage === 'applying'
      ? 'Applying…'
      : parsed
        ? parsed.result.errors > 0
          ? `${parsed.result.errors.toLocaleString('en-IN')} to fix first`
          : `${moving.toLocaleString('en-IN')} to apply`
        : 'Nothing is saved until you say so',
  ];

  return (
    <div className="space-y-5">
      <section className={UPLOAD_FRAME}>
        <UploadSteps
          steps={STEPS.map((label, index) => ({ label, caption: captions[index] }))}
          current={step}
        />
      </section>

      {!canEdit && (
        <UploadNotice tone="warning" icon={TriangleAlert}>
          You can download the sheet, but uploading it and applying it needs permission to edit
          transport.
        </UploadNotice>
      )}

      {/* Steps 1 and 2 — the file -------------------------------------------- */}
      <div className="grid gap-4 lg:grid-cols-2">
        <UploadPanel
          title="Download the sheet"
          description="One row per child, already holding the service they ride today. Pick-up, drop, fee schedule and the instalment the fare starts at are dropdowns built from this school’s own routes and schedules — click the cell and choose."
          className="flex flex-col"
        >
          <div className="flex-1 space-y-4 p-4 sm:p-5">
            <div className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap">
              <div className="min-w-0 space-y-1.5 sm:w-40">
                <Label htmlFor="bulk-scope-class" className="eyebrow">
                  Class
                </Label>
                <Select
                  value={scopeClass || 'all_classes'}
                  onValueChange={(value) => {
                    setScopeClass(value === 'all_classes' ? '' : value);
                    setScopeSection('');
                  }}
                >
                  <SelectTrigger id="bulk-scope-class" className="h-9 w-full text-xs">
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

              <div className="min-w-0 space-y-1.5 sm:w-36">
                <Label htmlFor="bulk-scope-section" className="eyebrow">
                  Section
                </Label>
                <Select
                  value={scopeSection || 'all_sections'}
                  disabled={!scopeClass}
                  onValueChange={(value) =>
                    setScopeSection(value === 'all_sections' ? '' : value)
                  }
                >
                  <SelectTrigger id="bulk-scope-section" className="h-9 w-full text-xs">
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
            </div>

            {/* Paired by id, not wrapped: Radix renders the Switch as a
                <button>, and a <label> around one forwards each activation
                back into it until the tab stops answering. See `Tickable` in
                components/shared/board-atoms. */}
            <div className="flex min-h-11 items-center gap-2.5 border border-border bg-surface/50 px-3 py-2">
              <Switch
                id="bulk-unassigned-only"
                checked={unassignedOnly}
                onCheckedChange={setUnassignedOnly}
              />
              <label htmlFor="bulk-unassigned-only" className="cursor-pointer text-sm text-foreground">
                Only children not on a bus
              </label>
            </div>
          </div>

          <UploadPanelFooter>
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <FileSpreadsheet className="size-3.5 shrink-0" aria-hidden />
              Excel workbook (.xlsx)
            </span>
            <Button variant="outline" onClick={download} className="max-sm:w-full">
              <Download className="size-4" aria-hidden /> Download Excel template
            </Button>
          </UploadPanelFooter>
        </UploadPanel>

        <UploadPanel
          title="Upload it back"
          description="Every row is checked against the roll, the routes and the fee schedules, and shown to you before anything is saved. Rows you left exactly as they were are reported as unchanged and never rewritten."
          className="flex flex-col"
        >
          <div className="flex flex-1 flex-col p-4 sm:p-5">
            <UploadDropzone
              inputRef={fileInput}
              accept={ACCEPT}
              busy={stage === 'reading'}
              disabled={!canEdit || stage === 'applying'}
              compact={Boolean(parsed)}
              title={parsed ? 'Drop another file to check it instead' : 'Drop the filled-in sheet here'}
              meta={
                parsed ? (
                  <span className="max-w-[12rem] truncate sm:max-w-[18rem]" title={parsed.fileName}>
                    {parsed.fileName}
                  </span>
                ) : (
                  'Excel .xlsx · nothing is saved yet'
                )
              }
              onFiles={(files) => {
                const file = files[0];
                if (file) void onFile(file);
              }}
            />
          </div>
        </UploadPanel>
      </div>

      {fatal && (
        <div role="alert">
          <UploadNotice tone="danger" icon={AlertCircle}>
            <p className="font-medium">That file could not be used</p>
            <p className="mt-0.5 text-muted-foreground">{fatal}</p>
          </UploadNotice>
        </div>
      )}

      {/* Step 3 — what it will do ------------------------------------------ */}
      {parsed && (
        <>
          {/*
            Every verdict, always. "412 will be seated" alone invites the file
            being uploaded again to catch the rest; beside the others it says
            what happened to every row in the file.
          */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard
              label="Newly seated"
              value={parsed.result.created.toLocaleString('en-IN')}
              hint="Not on a bus today"
              icon={CircleCheck}
              tone="success"
              index={0}
            />
            <StatCard
              label="Change stop"
              value={parsed.result.changed.toLocaleString('en-IN')}
              hint="Moving off today’s service"
              icon={ArrowRightLeft}
              tone={parsed.result.changed > 0 ? 'warning' : 'neutral'}
              index={1}
            />
            <StatCard
              label="To fix"
              value={parsed.result.errors.toLocaleString('en-IN')}
              hint={parsed.result.errors > 0 ? 'Refused — listed below' : 'Every row passed'}
              icon={X}
              tone={parsed.result.errors > 0 ? 'destructive' : 'neutral'}
              index={2}
            />
            <StatCard
              label="Unchanged"
              value={parsed.result.unchanged.toLocaleString('en-IN')}
              hint={
                parsed.result.skipped > 0
                  ? `Plus ${parsed.result.skipped.toLocaleString('en-IN')} left blank`
                  : 'Never rewritten'
              }
              icon={Minus}
              tone="neutral"
              index={3}
            />
          </div>

          {parsed.result.errors > 0 && (
            <UploadNotice tone="danger" icon={TriangleAlert}>
              Nothing is applied while any row is refused — half a bus route is worse than none.
              Fix those rows in the file and upload it again.
            </UploadNotice>
          )}

          {parsed.result.flagged > 0 && (
            <UploadNotice tone="info" icon={Info}>
              {parsed.result.flagged.toLocaleString('en-IN')} row
              {parsed.result.flagged === 1 ? ' carries' : 's carry'} a note. The note is shown
              under the row’s verdict below.
            </UploadNotice>
          )}

          {parsed.result.ignored.length > 0 && (
            <UploadNotice tone="warning" icon={TriangleAlert}>
              Columns ignored:{' '}
              <span className="font-medium">{parsed.result.ignored.join(', ')}</span>.
            </UploadNotice>
          )}

          <UploadPanel
            title="Check, then apply"
            description="What every row in the file will do. Row numbers are the spreadsheet’s own."
            badge={`${parsed.result.rows.length.toLocaleString('en-IN')} row${
              parsed.result.rows.length === 1 ? '' : 's'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-surface/60 px-4 py-2 sm:px-5">
              <p className="text-xs text-muted-foreground">
                Showing {visibleRows.length.toLocaleString('en-IN')} of{' '}
                {parsed.result.rows.length.toLocaleString('en-IN')} rows
              </p>
              <Button variant="outline" size="xs" onClick={() => setOnlyProblems((value) => !value)}>
                <ListFilter className="size-3" aria-hidden />
                {onlyProblems ? 'Show every row' : 'Only rows that move or fail'}
              </Button>
            </div>

            <div className="max-h-[30rem] overflow-auto scrollbar-thin">
              <table className="w-full min-w-[54rem] text-sm">
                <thead className="sticky top-0 z-10 bg-gold-wash">
                  <tr className="text-left text-[0.78125rem]">
                    <th className="h-11 px-4 font-semibold">Row</th>
                    <th className="h-11 px-4 font-semibold">Child</th>
                    <th className="h-11 px-4 font-semibold">Rides today</th>
                    <th className="h-11 px-4 font-semibold">Will ride</th>
                    <th className="h-11 px-4 font-semibold">Charged from</th>
                    <th className="h-11 px-4 text-right font-semibold">Fare a year</th>
                    <th className="h-11 px-4 font-semibold">Verdict</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((row) => (
                    <PreviewRow key={`${row.line}-${row.admissionNo}`} row={row} />
                  ))}
                </tbody>
              </table>
            </div>
          </UploadPanel>

          {/* The decision travels with the scroll: on a file with six hundred
              rows the apply button is otherwise a screen below the figures it
              follows from. `bottom` comes from `--app-dock-inset` so the bar
              clears the dock navigation, and the bleed matches the page's own
              padding at every width. */}
          <div className="sticky bottom-[var(--app-dock-inset,0px)] z-20 -mx-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t-2 border-gold bg-paper px-4 py-3 shadow-[0_-8px_16px_-12px_rgb(0_0_0/0.25)] sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8 2xl:-mx-10 2xl:px-10 3xl:-mx-12 3xl:px-12">
            <Button variant="ghost" onClick={reset} disabled={isPending}>
              <RotateCcw className="size-4" aria-hidden /> Discard
            </Button>

            {moving > 0 && (
              <p className="order-first w-full text-xs text-muted-foreground sm:order-none sm:w-auto sm:min-w-0 sm:flex-1 sm:text-right">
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
              </p>
            )}

            <Button
              className="ml-auto"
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
        </>
      )}
    </div>
  );
}

function PreviewRow({ row }: { row: ReadAssignRow }) {
  const tone = STATUS[row.status];
  const moves = row.status === 'new' || row.status === 'change';

  return (
    <tr className={cn(UPLOAD_ROW, 'align-top', tone.row)}>
      <td className="px-4 py-3">
        <span
          className={cn(
            'inline-flex h-6 min-w-9 items-center justify-center px-1.5 text-xs font-semibold tabular-nums',
            row.status === 'error'
              ? 'bg-destructive-subtle text-destructive'
              : 'bg-muted text-muted-foreground',
          )}
        >
          {row.line}
        </span>
      </td>

      <td className="px-4 py-3 text-xs">
        <span className="block text-sm font-medium text-foreground">{row.studentName || '—'}</span>
        <span className="block text-muted-foreground">
          {[row.admissionNo, row.className, row.section].filter(Boolean).join(' · ') || '—'}
        </span>
      </td>

      <td className="px-4 py-3 text-xs text-muted-foreground">{row.wasService || '—'}</td>

      <td className="px-4 py-3 text-xs">
        <span className={cn('block', moves && 'font-medium text-foreground')}>
          {row.service || '—'}
        </span>
        {row.effectiveFrom && (
          <span className="block text-muted-foreground">from {row.effectiveFrom}</span>
        )}
      </td>

      <td className="px-4 py-3 text-xs">
        <span className="block">{row.instalmentName || row.scheduleName || '—'}</span>
      </td>

      <td className="px-4 py-3 text-right text-xs tabular-nums">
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

      <td className="px-4 py-3">
        <span className="flex flex-col gap-1">
          <span
            className={cn(
              'inline-flex w-fit items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap',
              tone.tag,
            )}
          >
            {row.status === 'new' && <CircleCheck className="size-3" aria-hidden />}
            {row.status === 'change' && <ArrowRight className="size-3" aria-hidden />}
            {row.status === 'error' && <X className="size-3" aria-hidden />}
            {(row.status === 'unchanged' || row.status === 'skip') && (
              <Minus className="size-3" aria-hidden />
            )}
            {tone.label}
          </span>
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
