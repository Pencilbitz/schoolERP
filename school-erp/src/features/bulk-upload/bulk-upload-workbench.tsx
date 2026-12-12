'use client';

import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Layers,
  Loader2,
  Rows3,
  SlidersHorizontal,
  TriangleAlert,
  Upload,
  Zap,
} from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { StatCard } from '@/components/shared/stat-card';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { FieldPicker, type PickerResult } from '@/features/bulk-upload/field-picker';
import {
  attachesToStudent,
  FORM_NOUNS,
  renameFieldIdFor,
  type AnalysisSummary,
  type BulkCatalog,
  type BulkMode,
  type CommitSummary,
  type RowReport,
} from '@/features/bulk-upload/types';
import { cn } from '@/lib/utils';

/**
 * The whole import, as three questions on one screen.
 *
 * ── Why the steps are a strip and not three pages ───────────────────────────
 * Choose columns, fill in the file, look at what will happen. The middle step
 * takes a school somewhere between ten minutes and a week — the file goes round
 * the office — so the screen has to be re-enterable at any point and has to say,
 * without being asked, which of the three you are on and what the other two
 * were. A wizard that loses its place on a refresh turns a week-long task into a
 * fresh start.
 *
 * ── Why each step in the strip carries a caption ────────────────────────────
 * The strip used to be three numbered dots, which said where you were and
 * nothing about how you got there: on the confirm step the columns you chose
 * and the file you picked had both scrolled out of existence. Every step now
 * reports its own outcome — "18 of 74 columns", the file's name, "2,860 ready"
 * — so the state of the whole run is legible from one row, and a completed step
 * is a button back to itself rather than a decoration.
 *
 * ── Why nothing is written until the third step ─────────────────────────────
 * Uploading validates and reports; it does not import. The school sees "2,860
 * ready, 140 need fixing" and then decides. This is the difference between an
 * import that can be run by the person who has the data and one that has to be
 * run by the person who is willing to be blamed for it.
 */

interface WorkbenchProps {
  catalog: BulkCatalog;
  canEdit: boolean;
  canExport: boolean;
  /** Set when the selected year is closed — students may be read but not written. */
  readOnlyReason?: string;
  /**
   * A named job, arrived at from its own tile.
   *
   * ── Why renumbering is a task and not a column ─────────────────────────────
   * It was built as one: a "New admission number" column, present in the update
   * template, doing exactly what it should. It was also unfindable. A school
   * that decides to change its numbering format does not go looking for a
   * column — it looks for the thing that renumbers, and the column lived two
   * decisions deep, behind the Update tab and inside the Complete template,
   * absent from Basic because it is not mandatory. A capability nobody can find
   * has not been delivered.
   *
   * So the tile leads here with the mode fixed, the columns already chosen and
   * the first step skipped. Everything below is the same pipeline — the same
   * validation, the same collision checks, the same correction sheet.
   */
  task?: 'renumber';
}

type Preset = 'basic' | 'complete';

export function BulkUploadWorkbench({
  catalog,
  canEdit,
  canExport,
  readOnlyReason,
  task,
}: WorkbenchProps) {
  // Scoped to the mode, so the column counts on screen match the columns the
  // template will actually carry.
  // Renumbering is an edit to records that exist, so there is no add half of
  // it and the strip does not offer one.
  const [mode, setMode] = useState<BulkMode>(task === 'renumber' ? 'update' : 'add');

  // Scoped to the mode, so the column counts on screen match the columns the
  // template will actually carry.
  const fields = useMemo(
    () =>
      catalog.groups
        .flatMap((group) => group.fields)
        .filter((field) => !field.onlyMode || field.onlyMode === mode),
    [catalog, mode],
  );
  const mandatoryIds = useMemo(
    () => fields.filter((field) => field.mandatory).map((field) => field.id),
    [fields],
  );
  const keyLabel = useMemo(
    () => fields.find((field) => field.id === catalog.keyFieldId)?.label ?? 'the key column',
    [fields, catalog.keyFieldId],
  );
  /**
   * The renumbering file: what a row is matched on, what it becomes, and just
   * enough of the child to read the row.
   *
   * The server adds the mandatory columns back whatever this asks for — so a
   * student file arrives carrying First name and Class regardless — and that is
   * the right outcome here rather than something to work around: a sheet of
   * bare numbers is one nobody can proof-read before uploading it.
   */
  const renumberIds = useMemo(() => {
    const wanted = [
      catalog.keyFieldId,
      renameFieldIdFor(catalog.keyFieldId),
      'column:first_name',
      'column:last_name',
      'column:class_name',
      'column:section',
    ];
    const known = new Set(fields.map((field) => field.id));
    return wanted.filter((id) => known.has(id));
  }, [catalog.keyFieldId, fields]);

  const [preset, setPreset] = useState<Preset | null>(task === 'renumber' ? 'complete' : null);
  const [selection, setSelection] = useState<string[] | null>(
    task === 'renumber' ? renumberIds : null,
  );
  const [pickerOpen, setPickerOpen] = useState(false);

  const [file, setFile] = useState<File | null>(null);
  const [summary, setSummary] = useState<AnalysisSummary | null>(null);
  const [result, setResult] = useState<CommitSummary | null>(null);
  const [busy, setBusy] = useState<null | 'template' | 'validate' | 'errors' | 'commit'>(null);

  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const noun = FORM_NOUNS[catalog.form];
  // A checkup hangs off a child, so its second identifying column changes what
  // the mode strip has to say and what "every column" means.
  const attached = attachesToStudent(catalog.form);

  const step = summary ? 3 : selection ? 2 : 1;

  function clearFile() {
    setFile(null);
    setSummary(null);
    setResult(null);
    if (inputRef.current) inputRef.current.value = '';
  }

  function reset(next?: Partial<{ mode: BulkMode }>) {
    if (next?.mode) setMode(next.mode);
    if (task === 'renumber') {
      // The columns are the task. Changing the file does not reopen the
      // question of which columns a renumbering file has.
      clearFile();
      return;
    }
    setPreset(null);
    setSelection(null);
    clearFile();
  }

  /**
   * Walking back up the strip.
   *
   * Step one keeps the preset that was chosen — coming back to change a couple
   * of columns should not also unselect the template — but drops the selection,
   * because the selection is what puts the screen on step two.
   */
  function goTo(target: number) {
    if (target >= step) return;
    // Step one does not exist for a named task — see `renumberIds`.
    if (target === 1 && task !== 'renumber') setSelection(null);
    clearFile();
  }

  async function call(action: string, init: RequestInit) {
    const response = await fetch(`/api/bulk-upload/${action}?form=${catalog.form}&mode=${mode}`, {
      method: 'POST',
      ...init,
    });

    if (!response.ok && response.headers.get('Content-Type')?.includes('json')) {
      const body = (await response.json()) as { error?: string; fatal?: string };
      throw new Error(body.error ?? body.fatal ?? 'Something went wrong.');
    }
    if (!response.ok) throw new Error('Something went wrong.');
    return response;
  }

  async function download(action: string, init: RequestInit, fallbackName: string) {
    const response = await call(action, init);
    const blob = await response.blob();

    const disposition = response.headers.get('Content-Disposition') ?? '';
    const named = /filename="([^"]+)"/.exec(disposition)?.[1];

    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = named ?? fallbackName;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  async function downloadTemplate(picked: PickerResult) {
    setBusy('template');
    try {
      await download(
        'template',
        {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(picked),
        },
        `${noun}-template.xlsx`,
      );
      setSelection(picked.fieldIds);
      setPickerOpen(false);
      toast.success('Template downloaded.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The template could not be built.');
    } finally {
      setBusy(null);
    }
  }

  async function upload(chosen: File) {
    setFile(chosen);
    setResult(null);
    setBusy('validate');

    try {
      const body = new FormData();
      body.append('file', chosen);
      const response = await call('validate', { body });
      setSummary((await response.json()) as AnalysisSummary);
    } catch (error) {
      setFile(null);
      toast.error(error instanceof Error ? error.message : 'That file could not be read.');
    } finally {
      setBusy(null);
    }
  }

  async function downloadErrors() {
    if (!file) return;
    setBusy('errors');
    try {
      const body = new FormData();
      body.append('file', file);
      await download('errors', { body }, `${noun}-to-fix.xlsx`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The file could not be marked up.');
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
      const committed = (await response.json()) as CommitSummary;
      setResult(committed);

      const written = committed.created + committed.updated;
      if (written > 0) {
        toast.success(`${written} ${noun} record${written === 1 ? '' : 's'} saved.`);
        // The history panel is rendered by the server component above this one,
        // and the run that just happened belongs on it now rather than after
        // the next navigation.
        router.refresh();
      } else {
        toast.error('Nothing was saved.');
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The import failed.');
    } finally {
      setBusy(null);
    }
  }

  const blocked = readOnlyReason ?? (canEdit ? undefined : 'You may not edit these records.');

  const captions: string[] = [
    selection
      ? `${selection.length} of ${fields.length} columns`
      : preset === 'basic'
        ? 'Basic — the required columns'
        : preset === 'complete'
          ? 'Complete — every column'
          : 'Basic, complete, or your own',
    file ? file.name : 'Excel .xlsx, filled in',
    summary
      ? summary.fatal
        ? 'The file could not be read'
        : result
          ? `${(result.created + result.updated).toLocaleString()} saved`
          : summary.flagged > 0
            ? `${summary.valid.toLocaleString()} ready, ${summary.flagged.toLocaleString()} to check`
            : `${summary.valid.toLocaleString()} of ${summary.total.toLocaleString()} ready`
      : 'Nothing is saved until you say so',
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] px-4 py-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          {/* Renumbering edits records that already exist, so there is no add
              half of it. Offering the tab would let one click put the screen in
              a mode where its own columns mean nothing. */}
          {task !== 'renumber' && (
            <Tabs value={mode} onValueChange={(value) => reset({ mode: value as BulkMode })}>
              <TabsList>
                <TabsTrigger value="add">Add {noun}</TabsTrigger>
                <TabsTrigger value="update">Update {noun}</TabsTrigger>
              </TabsList>
            </Tabs>
          )}

          <p className="min-w-0 text-sm text-muted-foreground">
            {mode === 'add'
              ? 'Every row becomes a new record.'
              : attached
                ? `Rows are matched on ${keyLabel} and the ${
                    catalog.form === 'health' ? 'date' : 'vaccine and date'
                  } beside it.`
                : `Rows are matched on ${keyLabel} and the record is edited.`}
          </p>
        </div>

        {catalog.form !== 'staff' && catalog.session && (
          <span
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1 text-xs"
            title="The year selected in the sidebar. The file itself has no year column."
          >
            <CalendarDays className="size-3.5 text-muted-foreground" aria-hidden />
            <span className="text-muted-foreground">Filed under</span>
            <span className="font-medium text-foreground">{catalog.session.name}</span>
          </span>
        )}
      </div>

      <Stepper step={step} captions={captions} onGo={goTo} firstStep={task ? 2 : 1} />

      {blocked && (
        <Notice tone="warning" icon={AlertTriangle}>
          {blocked} You can still download a template and check a file.
        </Notice>
      )}

      {step === 1 && (
        <TemplateChoice
          fields={fields.length}
          mandatory={mandatoryIds.length}
          mode={mode}
          noun={noun}
          preset={preset}
          attached={attached}
          year={catalog.form === 'staff' ? undefined : catalog.session?.name}
          onChoose={setPreset}
          onNext={() =>
            setSelection(preset === 'basic' ? mandatoryIds : fields.map((field) => field.id))
          }
          onCustomise={() => {
            setPreset((current) => current ?? 'complete');
            setPickerOpen(true);
          }}
          canExport={canExport}
        />
      )}

      {step === 2 && selection && (
        <UploadStep
          noun={noun}
          mode={mode}
          columns={selection.length}
          total={fields.length}
          busy={busy}
          canExport={canExport}
          inputRef={inputRef}
          onDownload={() => setPickerOpen(true)}
          onFile={upload}
          onBack={task ? undefined : () => goTo(1)}
        />
      )}

      {step === 3 && summary && (
        <ConfirmStep
          summary={summary}
          result={result}
          noun={noun}
          mode={mode}
          busy={busy}
          fileName={file?.name}
          canImport={!blocked}
          onDownloadErrors={downloadErrors}
          onImport={runImport}
          onRestart={() => goTo(2)}
        />
      )}

      {pickerOpen && (
        <FieldPicker
          open={pickerOpen}
          onOpenChange={setPickerOpen}
          catalog={catalog}
          mode={mode}
          // A second download keeps the columns chosen for the first: the
          // dialog is where a school builds its own template, and re-opening it
          // on the preset would throw that away every time.
          initial={selection ?? (preset === 'basic' ? mandatoryIds : fields.map((field) => field.id))}
          busy={busy === 'template'}
          onConfirm={downloadTemplate}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The strip                                                                   */
/* -------------------------------------------------------------------------- */

const STEPS = ['Choose template', 'Upload data', 'Confirm'];

function Stepper({
  step,
  captions,
  onGo,
  firstStep = 1,
}: {
  step: number;
  captions: string[];
  onGo: (target: number) => void;
  /** The earliest step this run can return to — 2 when the columns are the task. */
  firstStep?: number;
}) {
  return (
    <ol className="grid gap-3 sm:grid-cols-3" aria-label="Progress">
      {STEPS.map((label, index) => {
        const number = index + 1;
        const done = number < step;
        const current = number === step;
        const reachable = done && number >= firstStep;

        const body = (
          <>
            <span
              className={cn(
                'absolute inset-y-0 left-0 w-1',
                done && 'bg-success',
                current && 'bg-primary',
                !done && !current && 'bg-transparent',
              )}
              aria-hidden
            />
            <span
              className={cn(
                'flex size-8 shrink-0 items-center justify-center rounded-full border text-xs font-semibold',
                done && 'border-transparent bg-success-subtle text-success-strong',
                current && 'border-transparent bg-primary text-primary-foreground',
                !done && !current && 'border-dashed border-border text-muted-foreground',
              )}
            >
              {done ? <Check className="size-4" aria-hidden /> : number}
            </span>
            <span className="min-w-0 flex-1">
              <span
                className={cn(
                  'block truncate text-sm font-semibold',
                  current || done ? 'text-foreground' : 'text-muted-foreground',
                )}
              >
                {label}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {captions[index]}
              </span>
            </span>
          </>
        );

        const shell = cn(
          'relative flex w-full items-center gap-3 overflow-hidden rounded-xl border py-3 pr-4 pl-4 text-left transition-colors',
          current && 'border-primary/45 bg-primary/5',
          done && 'border-border bg-card',
          !done && !current && 'border-dashed border-border bg-surface/40',
        );

        return (
          <li key={label}>
            {reachable ? (
              <button
                type="button"
                onClick={() => onGo(number)}
                className={cn(
                  shell,
                  'hover:border-primary/45 hover:bg-accent/30 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                )}
              >
                {body}
                <ArrowLeft className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="sr-only">Go back to this step</span>
              </button>
            ) : (
              <div className={shell} aria-current={current ? 'step' : undefined}>
                {body}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/* -------------------------------------------------------------------------- */
/* Step 1 — the template                                                       */
/* -------------------------------------------------------------------------- */

interface TemplateChoiceProps {
  fields: number;
  mandatory: number;
  mode: BulkMode;
  noun: string;
  preset: Preset | null;
  canExport: boolean;
  /** The year students land in, repeated here because this is where the file is decided. */
  year?: string;
  /** A form whose rows hang off a student — its columns are fixed, not the school's. */
  attached: boolean;
  onChoose: (preset: Preset) => void;
  onNext: () => void;
  onCustomise: () => void;
}

function TemplateChoice({
  fields,
  mandatory,
  mode,
  noun,
  preset,
  canExport,
  year,
  attached,
  onChoose,
  onNext,
  onCustomise,
}: TemplateChoiceProps) {
  const options: {
    key: Preset;
    title: string;
    icon: typeof Zap;
    description: string;
    recommended: string;
    columns: number;
  }[] = [
    {
      key: 'basic',
      title: 'Basic',
      icon: Zap,
      description: `Only the columns a ${noun} record cannot be created without.`,
      recommended: 'A quick first load, with the detail filled in later',
      columns: mandatory,
    },
    {
      key: 'complete',
      title: 'Complete',
      icon: Layers,
      description: attached
        ? `Every column the ${noun} register holds.`
        : `Every column on the ${noun} form, including this school's own fields.`,
      recommended:
        mode === 'add' ? 'Setting a school up from its old records' : 'Correcting anything, anywhere',
      columns: fields,
    },
  ];

  return (
    <Panel
      title="Choose a template"
      description={`Which columns the spreadsheet carries. Every ${noun} in the file is one row.`}
    >
      <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5">
        {options.map((option) => {
          const chosen = preset === option.key;
          const Icon = option.icon;

          return (
            <label
              key={option.key}
              className={cn(
                'flex cursor-pointer flex-col gap-3 rounded-lg border p-4 transition-colors',
                chosen
                  ? 'border-primary/60 bg-primary/5 ring-1 ring-primary/25'
                  : 'border-border bg-card hover:border-primary/40 hover:bg-accent/25',
              )}
            >
              <span className="flex items-start justify-between gap-3">
                <span className="flex items-center gap-2.5">
                  <input
                    type="radio"
                    name="bulk-template"
                    className="size-4 accent-[var(--color-primary)]"
                    checked={chosen}
                    onChange={() => onChoose(option.key)}
                  />
                  <span className="text-sm font-semibold text-foreground">{option.title}</span>
                </span>
                <span
                  className={cn(
                    'flex size-8 shrink-0 items-center justify-center rounded-md',
                    chosen
                      ? 'bg-primary-subtle text-primary-subtle-foreground'
                      : 'bg-muted text-muted-foreground',
                  )}
                >
                  <Icon className="size-4" aria-hidden />
                </span>
              </span>

              <span className="flex items-baseline gap-1.5">
                <span className="text-2xl leading-none font-semibold tabular-nums text-foreground">
                  {option.columns}
                </span>
                <span className="text-xs text-muted-foreground">of {fields} columns</span>
              </span>

              <span className="text-sm text-pretty text-muted-foreground">{option.description}</span>

              <span className="mt-auto flex items-start gap-1.5 border-t border-border/70 pt-3 text-xs text-muted-foreground">
                <span className="eyebrow shrink-0">Best for</span>
                <span className="min-w-0 text-pretty">{option.recommended}</span>
              </span>
            </label>
          );
        })}
      </div>

      {year && (
        <p className="border-t border-border/70 px-4 pt-3 pb-1 text-xs text-muted-foreground sm:px-5">
          Rows are filed under <span className="font-medium text-foreground">{year}</span> — the year
          selected in the sidebar. The file has no year column.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface/50 px-4 py-3 sm:px-5">
        <Button variant="ghost" size="sm" disabled={!canExport} onClick={onCustomise}>
          <SlidersHorizontal className="size-4" aria-hidden />
          Choose the columns yourself
        </Button>
        <Button disabled={!preset} onClick={onNext}>
          Next
          <ArrowRight className="size-4" aria-hidden />
        </Button>
      </div>
    </Panel>
  );
}

/* -------------------------------------------------------------------------- */
/* Step 2 — the file                                                           */
/* -------------------------------------------------------------------------- */

interface UploadStepProps {
  noun: string;
  mode: BulkMode;
  columns: number;
  total: number;
  busy: string | null;
  canExport: boolean;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onDownload: () => void;
  onFile: (file: File) => void;
  /** Absent when the columns are the task and step one does not exist. */
  onBack?: () => void;
}

function UploadStep({
  noun,
  mode,
  columns,
  total,
  busy,
  canExport,
  inputRef,
  onDownload,
  onFile,
  onBack,
}: UploadStepProps) {
  const [dragging, setDragging] = useState(false);

  return (
    <div className="space-y-4">
      {/* Download on the left, upload on the right: the two halves of the step
          read left to right in the order they happen, and neither is buried
          under the other on a wide screen. */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
        <section className="flex flex-col gap-4 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4 sm:p-5">
          <div className="space-y-1">
            <p className="eyebrow">Your template</p>
            <p className="flex items-baseline gap-1.5">
              <span className="text-2xl leading-none font-semibold tabular-nums text-foreground">
                {columns}
              </span>
              <span className="text-xs text-muted-foreground">of {total} columns</span>
            </p>
          </div>

          <p className="text-sm text-pretty text-muted-foreground">
            {mode === 'add'
              ? 'A blank sheet with the headings and the accepted values built in.'
              : `The ${noun} records you pick, filled in and ready to edit.`}
          </p>

          <div className="mt-auto space-y-2">
            <Button
              className="w-full"
              variant="outline"
              disabled={!canExport || busy === 'template'}
              onClick={onDownload}
            >
              {busy === 'template' ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Download className="size-4" aria-hidden />
              )}
              Download template
            </Button>
            <Button
              className="w-full"
              variant="ghost"
              size="sm"
              disabled={!canExport || busy === 'template'}
              onClick={onDownload}
            >
              <SlidersHorizontal className="size-4" aria-hidden />
              Change the columns
            </Button>
          </div>
        </section>

        <section className="rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4 sm:p-5">
          <div className="mb-3 space-y-0.5">
            <p className="text-sm font-semibold text-foreground">Upload the filled-in file</p>
            <p className="text-sm text-muted-foreground">
              Every row is checked and reported before anything is written.
            </p>
          </div>

          <label
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              const dropped = event.dataTransfer.files?.[0];
              if (dropped) onFile(dropped);
            }}
            className={cn(
              'flex min-h-52 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-primary/40 bg-primary/5 px-6 py-10 text-center transition-colors hover:border-primary/70 hover:bg-primary/10',
              dragging && 'border-primary bg-primary/10',
            )}
          >
            <input
              ref={inputRef}
              type="file"
              accept=".xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="sr-only"
              onChange={(event) => {
                const chosen = event.target.files?.[0];
                if (chosen) onFile(chosen);
              }}
            />
            {busy === 'validate' ? (
              <>
                <Loader2 className="size-6 animate-spin text-primary-strong" aria-hidden />
                <span className="text-sm font-medium text-primary-strong">Checking every row…</span>
              </>
            ) : (
              <>
                <span className="flex size-11 items-center justify-center rounded-full bg-primary-subtle text-primary-subtle-foreground">
                  <Upload className="size-5" aria-hidden />
                </span>
                <span className="text-sm font-medium text-primary-strong">
                  Drop the filled-in file here, or choose one
                </span>
                <span className="text-xs text-muted-foreground">
                  Excel .xlsx — nothing is saved yet
                </span>
              </>
            )}
          </label>
        </section>
      </div>

      {onBack && (
        <div className="flex justify-start">
          <Button variant="ghost" onClick={onBack}>
            <ArrowLeft className="size-4" aria-hidden />
            Back to templates
          </Button>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Step 3 — what will happen, and then what did                                */
/* -------------------------------------------------------------------------- */

interface ConfirmStepProps {
  summary: AnalysisSummary;
  result: CommitSummary | null;
  noun: string;
  mode: BulkMode;
  busy: string | null;
  fileName?: string;
  canImport: boolean;
  onDownloadErrors: () => void;
  onImport: () => void;
  onRestart: () => void;
}

function ConfirmStep({
  summary,
  result,
  noun,
  mode,
  busy,
  fileName,
  canImport,
  onDownloadErrors,
  onImport,
  onRestart,
}: ConfirmStepProps) {
  const rows: RowReport[] = result ? result.errors : summary.rows;
  const bad = result ? result.skipped + result.failed : summary.invalid;
  const flagged = result ? result.flagged : summary.flagged;
  // A failing row's warnings are shown beside its errors, so the amber list
  // below is only the rows that went in.
  const warnedRows = summary.warned;

  return (
    <div className="space-y-4">
      {summary.fatal && (
        <Notice tone="danger" icon={AlertTriangle}>
          {summary.fatal}
        </Notice>
      )}

      {!summary.fatal && (
        <div className={cn('grid gap-3 sm:grid-cols-3', flagged > 0 && 'xl:grid-cols-4')}>
          <StatCard
            label="Rows in the file"
            value={summary.total.toLocaleString()}
            hint={fileName}
            icon={Rows3}
            tone="neutral"
            index={0}
          />
          <StatCard
            label={result ? (mode === 'add' ? 'Created' : 'Updated') : 'Ready to import'}
            value={(result ? result.created + result.updated : summary.valid).toLocaleString()}
            hint={result ? 'Written to the database' : 'Nothing is saved yet'}
            icon={CheckCircle2}
            tone="success"
            index={1}
          />
          <StatCard
            label="Need fixing"
            value={bad.toLocaleString()}
            hint={bad > 0 ? 'Listed below, and in the download' : 'Every row passed'}
            icon={AlertTriangle}
            tone={bad > 0 ? 'destructive' : 'neutral'}
            index={2}
          />
          {/* Only when there is something to say. A permanent zero teaches the
              reader to stop looking at the row, which is the opposite of what a
              warning is for. */}
          {flagged > 0 && (
            <StatCard
              label={result ? 'Imported with a warning' : 'Worth checking'}
              value={flagged.toLocaleString()}
              hint="Repeated numbers — these rows still go in"
              icon={TriangleAlert}
              tone="warning"
              index={3}
            />
          )}
        </div>
      )}

      {summary.ignored.length > 0 && (
        <Notice tone="warning" icon={AlertTriangle}>
          {summary.ignored.length} column{summary.ignored.length === 1 ? ' was' : 's were'} not
          recognised and {summary.ignored.length === 1 ? 'was' : 'were'} skipped:{' '}
          <span className="font-medium">{summary.ignored.slice(0, 8).join(', ')}</span>.
        </Notice>
      )}

      {result && result.created + result.updated > 0 && (
        <Notice tone="success" icon={CheckCircle2}>
          {result.created > 0 && `${result.created} ${noun} record${result.created === 1 ? '' : 's'} created. `}
          {result.updated > 0 && `${result.updated} record${result.updated === 1 ? '' : 's'} updated. `}
          {result.skipped + result.failed > 0
            ? 'The rows below were left alone — download them, fix them, and upload the file again.'
            : 'Nothing was left behind.'}
        </Notice>
      )}

      {rows.length > 0 && (
        <RowTable
          title={result ? 'Rows that were left alone' : 'Rows that need fixing'}
          description="Row numbers are the spreadsheet's own, so row 47 is row 47 in Excel."
          badge={`${bad.toLocaleString()} row${bad === 1 ? '' : 's'}`}
          tone="danger"
          rows={rows}
          footer={
            summary.invalid > rows.length && !result
              ? `Showing the first ${rows.length} of ${summary.invalid}. The download below has all of them.`
              : undefined
          }
        />
      )}

      {/* Below the failures, never mixed into them. These rows are written —
          the list is something to read, not a queue of work — and putting an
          amber row in the red table would have a clerk hunting for a mistake
          that is not there. */}
      {warnedRows.length > 0 && (
        <RowTable
          title={result ? 'Imported, and worth a look' : 'These will go in — worth a look first'}
          description="A repeated number is usually a family. Occasionally it is the same row pasted twice."
          badge={`${flagged.toLocaleString()} row${flagged === 1 ? '' : 's'}`}
          tone="warning"
          rows={warnedRows}
          useWarnings
          footer={
            flagged > warnedRows.length
              ? `Showing the first ${warnedRows.length} of ${flagged}. The download below has all of them.`
              : undefined
          }
        />
      )}

      {/* The decision travels with the scroll: on a file with two hundred bad
          rows the import button is otherwise a screen and a half below the
          numbers it follows from. `bottom` comes from `--app-dock-inset` so the
          bar clears the dock navigation rather than hiding under it. */}
      <div className="sticky bottom-[var(--app-dock-inset,0px)] z-20 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-background px-4 py-3 shadow-[0_-8px_16px_-12px_rgb(0_0_0/0.25)] sm:-mx-6 sm:px-6">
        <Button variant="ghost" onClick={onRestart}>
          <ArrowLeft className="size-4" aria-hidden />
          Choose another file
        </Button>

        <div className="flex flex-wrap gap-2">
          {(summary.invalid > 0 || flagged > 0 || (result?.failed ?? 0) > 0) && (
            <Button variant="outline" disabled={busy === 'errors'} onClick={onDownloadErrors}>
              {busy === 'errors' ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <FileSpreadsheet className="size-4" aria-hidden />
              )}
              {bad > 0 ? 'Download rows to fix' : 'Download rows to check'}
            </Button>
          )}

          {!result && !summary.fatal && (
            <Button disabled={!canImport || summary.valid === 0 || busy === 'commit'} onClick={onImport}>
              {busy === 'commit' && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {mode === 'add' ? 'Create' : 'Update'} {summary.valid.toLocaleString()} record
              {summary.valid === 1 ? '' : 's'}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Small pieces                                                                */
/* -------------------------------------------------------------------------- */

/**
 * The rows a report is about, red or amber.
 *
 * One component for both because they are one table with one colour changed:
 * a row, who it is, and what was noticed about it. Two hand-written copies is
 * how the amber one ends up without the sticky header, or with the row number
 * in a different place, six months after somebody adds a column to the red one.
 */
function RowTable({
  title,
  description,
  badge,
  tone,
  rows,
  useWarnings,
  footer,
}: {
  title: string;
  description: string;
  badge: string;
  tone: 'danger' | 'warning';
  rows: RowReport[];
  /** Read `warnings` instead of `errors` — the amber list. */
  useWarnings?: boolean;
  footer?: string;
}) {
  return (
    <Panel title={title} description={description} badge={badge} tone={tone}>
      <div className="max-h-[28rem] overflow-y-auto scrollbar-thin">
        <div className="sticky top-0 z-10 grid grid-cols-[3.5rem_minmax(0,1fr)] gap-3 border-b border-border bg-surface px-4 py-2 sm:grid-cols-[3.5rem_minmax(0,1fr)_minmax(0,2fr)]">
          <span className="eyebrow">Row</span>
          <span className="eyebrow">Record</span>
          <span className="eyebrow hidden sm:block">
            {tone === 'danger' ? 'What is wrong' : 'What was noticed'}
          </span>
        </div>

        {rows.map((row) => {
          const cells = useWarnings ? (row.warnings ?? []) : row.errors;

          return (
            <div
              key={row.row}
              className="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 border-b border-border/60 px-4 py-2.5 text-sm transition-colors last:border-b-0 hover:bg-surface/60 sm:grid-cols-[3.5rem_minmax(0,1fr)_minmax(0,2fr)]"
            >
              <span
                className={cn(
                  'flex h-5 items-center justify-center rounded text-xs font-medium tabular-nums',
                  tone === 'danger'
                    ? 'bg-muted text-muted-foreground'
                    : 'bg-warning-subtle text-warning-strong',
                )}
              >
                {row.row}
              </span>
              <span className="min-w-0 truncate text-foreground">
                {row.name || row.key || '—'}
                {row.name && row.key && (
                  <span className="ml-1.5 text-muted-foreground">({row.key})</span>
                )}
              </span>
              <ul className="col-span-2 min-w-0 space-y-0.5 sm:col-span-1">
                {cells.map((cell, index) => (
                  <li key={index} className="text-muted-foreground">
                    <span className="font-medium text-foreground">{cell.label}:</span>{' '}
                    {cell.message}
                  </li>
                ))}
                {/* A failing row that also repeats a number says both things
                    here, so the clerk edits the row once. */}
                {!useWarnings &&
                  row.warnings?.map((cell, index) => (
                    <li key={`warn-${index}`} className="text-warning-strong">
                      <span className="font-medium">{cell.label}:</span> {cell.message}
                    </li>
                  ))}
              </ul>
            </div>
          );
        })}
      </div>

      {footer && (
        <p className="border-t border-border bg-surface px-4 py-2 text-xs text-muted-foreground">
          {footer}
        </p>
      )}
    </Panel>
  );
}

/**
 * A titled box. Every step is one of these, so the three screens share a shape
 * even though what they hold — radio cards, a dropzone, a scrolling table —
 * has nothing else in common.
 */
function Panel({
  title,
  description,
  badge,
  tone,
  children,
}: {
  title: string;
  description?: string;
  badge?: string;
  tone?: 'danger' | 'warning';
  children: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 sm:px-5">
        <div className="min-w-0 space-y-0.5">
          <h2 className="text-sm font-semibold text-foreground">{title}</h2>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        {badge && (
          <span
            className={cn(
              'shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium',
              tone === 'danger' && 'bg-destructive-subtle text-destructive',
              tone === 'warning' && 'bg-warning-subtle text-warning-strong',
              !tone && 'bg-muted text-muted-foreground',
            )}
          >
            {badge}
          </span>
        )}
      </header>
      {children}
    </section>
  );
}

function Notice({
  tone,
  icon: Icon,
  children,
}: {
  tone: 'warning' | 'danger' | 'success';
  icon: typeof AlertTriangle;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'flex items-start gap-2.5 rounded-lg border px-4 py-3 text-sm',
        tone === 'warning' && 'border-warning/40 bg-warning-subtle',
        tone === 'danger' && 'border-destructive/40 bg-destructive/10',
        tone === 'success' && 'border-success/40 bg-success-subtle',
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p className="min-w-0">{children}</p>
    </div>
  );
}
