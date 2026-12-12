'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Clock,
  Loader2,
  Lock,
  Upload,
  Users,
} from '@/components/icons';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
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
import {
  importFeeCollection,
  loadBulkCollectWorkspace,
  loadCollectionRuns,
  type BulkCollectOutcome,
} from '@/features/fees/bulk-collect-actions';
import type { CollectionRun } from '@/features/fees/bulk-collect-history';
import { CollectionHistory } from '@/features/fees/bulk-collect-history-panel';
import { CollectionHistoryTab } from '@/features/fees/bulk-collect-history-tab';
import {
  collectionHeaders,
  defaultMode,
  readCollectionFile,
  readCollectionGrid,
  MAX_BULK_ROWS,
  type BulkCollectWorkspace,
  type ReadCollectionResult,
} from '@/features/fees/bulk-collect-csv';
import { MODE_LABELS } from '@/features/fees/collection-rules';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * A class's collection as a spreadsheet, read before a rupee is taken.
 *
 * The rule the whole dialog is built around is the one `BulkMappingDialog`
 * established for subject mappings, and it matters more here because the
 * subject of this file is money: nothing is written until the person has seen,
 * row by row, what the file was understood to say. A sheet of forty rows with
 * two amounts larger than what is due should say which two rows, which head,
 * and both figures — not write thirty-eight receipts and then refuse.
 *
 * ── The three verdicts ─────────────────────────────────────────────────────
 * `Ready` will produce a receipt. `Error` has to be corrected in the file.
 * `Nothing collected` is the ordinary case and not a problem at all: a school
 * downloads the whole roll and fills in the eleven children who paid today, and
 * the other twenty-nine rows are meant to be left alone.
 */
/** The picker's value for "the whole school" — the loader's own literal. */
const ALL = 'all';

export function BulkCollectDialog({
  open,
  onOpenChange,
  classId,
  classes,
  canCollect,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The class the list is filtered to, when it is filtered to one. */
  classId: string | null;
  classes: { id: string; name: string }[];
  /**
   * Whether this person may take money at all — the `fees` edit grant, decided
   * by the page (0381).
   *
   * The sheet half learns this per class from `workspace.canCollect`, because
   * it also needs to know the class is readable. The history half has no class,
   * so it is told separately rather than waiting for a workspace it does not
   * use.
   */
  canCollect: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);

  /**
   * Which class this upload is for.
   *
   * ── Why the picker is in here and not a precondition ──────────────────────
   * The button used to be disabled until the list was filtered to a class,
   * because the template's columns come from a class's price list. That reads
   * as a broken button: you click Bulk collect, nothing happens, and there is
   * nothing on screen connecting the two. The requirement is real, so it is
   * asked as the first question of the flow instead — the list's own class, if
   * it has one, is simply the answer already filled in.
   */
  const [selected, setSelected] = useState<string | null>(classId);
  const [workspace, setWorkspace] = useState<BulkCollectWorkspace | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [text, setText] = useState('');
  /** A workbook, already turned into a grid by the upload route. */
  const [grid, setGrid] = useState<string[][] | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [outcome, setOutcome] = useState<BulkCollectOutcome | null>(null);
  const [runs, setRuns] = useState<CollectionRun[] | null>(null);
  /**
   * Which half of the dialog is on screen: the sheet, or what previous sheets
   * did (0381).
   *
   * Local state rather than a URL, unlike the transport importer's two tabs.
   * That one IS a page and a tab there is a link somebody can send; this is a
   * dialog over the collect list, and putting its tab in the URL would make the
   * back button close the dialog rather than return to the sheet — with a
   * half-filled paste box and a read file thrown away on the way.
   */
  const [tab, setTab] = useState<'upload' | 'history'>('upload');

  /**
   * The roll and its dues are fetched when a class is chosen, not by the page.
   *
   * The per-head split is genuinely expensive — see `loadBulkCollectWorkspace`
   * — and most visits to the collect list are a clerk looking for one child.
   */
  useEffect(() => {
    if (!open || !selected) return;
    if (workspace?.scope.id === selected) return;

    /*
     * Nothing is reset here: `pickClass` has already cleared the previous
     * class's error and its file, and clearing again from inside the effect
     * would be a synchronous setState that cascades a second render for no
     * change anybody can see.
     */
    let live = true;

    void loadBulkCollectWorkspace(selected).then((result) => {
      if (!live) return;
      if (!result.ok) {
        setLoadError(result.error);
        return;
      }
      setWorkspace(result.data);
    });

    return () => {
      live = false;
    };
  }, [open, selected, workspace]);

  /**
   * Changing class throws away the file with it.
   *
   * A sheet of II-A admission numbers read against III-B's roll is forty rows
   * of "no student with that admission number" — or, far worse, a handful that
   * happen to match. The rows belong to the class they were downloaded for.
   */
  function pickClass(next: string) {
    if (next === selected) return;
    setSelected(next);
    setWorkspace(null);
    setLoadError(null);
    setText('');
    setGrid(null);
    setFileName(null);
    setOutcome(null);
  }

  /**
   * The upload history, fetched once per opening.
   *
   * Not keyed on the class: an upload belongs to the school, and "did somebody
   * already collect from this file" is a question that crosses classes — the
   * whole-school sheet in particular.
   */
  useEffect(() => {
    if (!open || runs) return;
    let live = true;

    void loadCollectionRuns().then((result) => {
      if (live) setRuns(result.ok ? result.data : []);
    });

    return () => {
      live = false;
    };
  }, [open, runs]);

  /**
   * Read the runs again, from the two places that change them.
   *
   * A collection adds a row; a reversal moves the counts on one. Both re-read
   * rather than patching what is on screen, because the counts a run carries
   * are derived from the receipts — and a reversal that queued thirty
   * signatures and struck seven is not something a client can work out from the
   * outcome it was handed.
   */
  const refreshRuns = () => {
    void loadCollectionRuns().then((again) => setRuns(again.ok ? again.data : []));
  };

  const read: ReadCollectionResult | null = useMemo(() => {
    if (!workspace) return null;
    /*
     * A workbook wins over the paste box when one has been chosen. They are the
     * same reader either way — the route only turned cells into strings.
     */
    if (grid) return readCollectionGrid(grid, workspace);
    return text.trim() ? readCollectionFile(text, workspace) : null;
  }, [text, grid, workspace]);

  const applicable = useMemo(
    () => (read?.rows ?? []).filter((row) => row.status === 'ready' && row.payload),
    [read],
  );

  const blocked = Boolean(read?.fatal) || Boolean(workspace?.locked) || !workspace?.canCollect;

  /**
   * A chosen file, whichever kind it is.
   *
   * A workbook goes to the server to be turned into a grid, because reading
   * xlsx in the browser means shipping a megabyte of parser to every visitor of
   * this page for a button most of them never press. A CSV is read here, where
   * it always was. Either way the SAME reader judges the result — the route
   * decides nothing about which rows are valid.
   */
  const onFile = async (file: File | null) => {
    if (!file) return;

    setFileName(file.name);
    setOutcome(null);
    setLoadError(null);

    const isWorkbook = /\.xlsx?$/i.test(file.name);

    if (!isWorkbook) {
      setGrid(null);
      setText(await file.text());
      return;
    }

    setReading(true);
    setText('');

    try {
      const body = new FormData();
      body.append('file', file);

      const response = await fetch('/api/fees/bulk-collect/parse', { method: 'POST', body });
      const payload = (await response.json()) as { grid?: string[][]; error?: string };

      if (!response.ok || !payload.grid) {
        setGrid(null);
        setLoadError(payload.error ?? 'That workbook could not be read.');
        return;
      }

      setGrid(payload.grid);
    } catch {
      setGrid(null);
      setLoadError('That workbook could not be uploaded. Check the connection and try again.');
    } finally {
      setReading(false);
    }
  };

  const apply = () => {
    if (!workspace) return;

    startTransition(async () => {
      const response = await importFeeCollection({
        scope_id: workspace.scope.id,
        rows: applicable.map((row) => row.payload!),
        /*
         * What the file was and what the preview made of the rows NOT being
         * sent. The history has to be able to say "forty rows, eleven taken,
         * two to fix" and those two are, by definition, not in `rows`.
         */
        file_name: fileName ?? 'pasted rows',
        preview: {
          rows: read?.rows.length ?? applicable.length,
          skipped: read?.skipped ?? 0,
          invalid: read?.errors ?? 0,
        },
      });

      if (!response.ok) {
        notifyActionFailure(response);
        return;
      }

      setOutcome(response.data);

      if (response.data.collected.length > 0) {
        toast.success(
          `${response.data.collected.length} receipt${
            response.data.collected.length === 1 ? '' : 's'
          } written — ${formatCurrency(response.data.total)}` +
            (response.data.failed.length > 0 ? `, ${response.data.failed.length} refused` : ''),
        );
      } else {
        toast.error('No receipt could be written. See the reasons below.');
      }

      /* The panel below has just gained a row — re-read it rather than
         guessing at what the server wrote. */
      refreshRuns();
      router.refresh();
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/**
       * Full screen, and not as a flourish.
       *
       * This dialog is a spreadsheet with twenty-nine columns in it, a preview
       * that has to show a row per child, and a history beside both. At
       * `max-w-5xl` the preview table scrolled inside a box inside a box, which
       * is how a person reading forty verdicts loses their place. The work
       * deserves the window, so it takes it: no rounding, no inset, and the
       * page behind it is not something anybody needs to see while deciding
       * whether to take forty payments.
       *
       * `100dvh` rather than `100vh` — on a phone the browser chrome is part of
       * the viewport under `vh`, so the footer with Collect in it sits below
       * the fold and cannot be reached.
       */}
      <DialogContent className="flex h-[100dvh] max-h-none w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none border-0 p-0 top-0 left-0 sm:max-w-none">
        <DialogHeader className="shrink-0 px-6 py-4 text-left">
          <DialogTitle>Bulk fee collection</DialogTitle>
          <DialogDescription>
            Download the roll, type what each family paid against each head, and upload it back.
            Every row is matched, priced and shown to you before a single receipt is written.
          </DialogDescription>
        </DialogHeader>

        {/**
         * The two halves of bulk collection: the sheet, and what previous
         * sheets did (0381).
         *
         * Radix triggers rather than links, because this is one dialog and not
         * two server renders — see the note on `tab`. The count is the number of
         * uploads on file, which is what makes the tab worth pressing: "3"
         * beside History is the reason somebody looks before they upload.
         */}
        <div className="shrink-0 border-b border-border px-6">
          <Tabs value={tab} onValueChange={(next) => setTab(next as typeof tab)}>
            <TabsList variant="line" className="justify-start gap-4">
              <TabsTrigger value="upload">
                <FileSpreadsheet className="size-4" aria-hidden />
                Upload a sheet
              </TabsTrigger>
              <TabsTrigger value="history">
                <Clock className="size-4" aria-hidden />
                Upload history
                {runs && runs.length > 0 && (
                  <span
                    className={cn(
                      'ml-0.5 rounded-full px-1.5 py-0.5 text-[0.6875rem] leading-none font-semibold tabular-nums',
                      tab === 'history'
                        ? 'bg-primary-subtle text-primary-subtle-foreground'
                        : 'bg-muted text-muted-foreground',
                    )}
                  >
                    {runs.length}
                  </span>
                )}
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        {tab === 'history' ? (
          /**
           * Full width, and no rail beside it.
           *
           * The rail IS this list, compressed to 24rem. Showing both would put
           * the same uploads on screen twice with two different affordances —
           * and the one that can reverse forty receipts would be the smaller of
           * them. The rail's job is to be glanced at while filling in a sheet;
           * on this tab there is no sheet.
           */
          <div className="flex-1 overflow-y-auto px-6 py-5">
            <CollectionHistoryTab
              runs={runs}
              onChanged={refreshRuns}
              /*
               * The same grant the Collect button is gated on, and passed in from
               * the page rather than read off `workspace`: a workspace is per
               * class and this tab has no class, so gating on it would hide the
               * reversal until somebody picked a class it has nothing to do with.
               * `reverseCollectionRun` checks the grant again on the server, and
               * the school's cancellation approval policy on top of it.
               */
              canReverse={canCollect}
            />
          </div>
        ) : (
        <>
        {/**
         * Two columns, and the right one never goes away.
         *
         * "Show the history before uploading" is the whole reason it is a rail
         * rather than a panel at the bottom: under the preview it was true but
         * useless, because the moment somebody wants it — "did the front desk
         * already upload Saturday's camp?" — is the moment before they press
         * Collect, and at that moment the preview is what fills the screen.
         * Beside the work, it is answered without anybody going to look.
         *
         * It stacks under the working column below `xl`, where there is no room
         * for a rail and a twenty-nine column preview at the same time.
         */}
        <div className="grid flex-1 gap-0 overflow-hidden xl:grid-cols-[minmax(0,1fr)_24rem]">
          <div className="space-y-4 overflow-y-auto px-6 py-5">
          {/* ---- Which class, always the first question ------------------- */}
          <div className="grid gap-3 rounded-lg border border-border bg-surface/40 px-4 py-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] sm:items-center">
            <div className="space-y-1.5">
              <Label htmlFor="bulk-class">Class</Label>
              <Select value={selected ?? ''} onValueChange={pickClass}>
                <SelectTrigger id="bulk-class" size="sm" className="w-full">
                  <SelectValue>
                    {selected === ALL
                      ? 'Every class'
                      : (classes.find((option) => option.id === selected)?.name ??
                        'Choose a class')}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {/* The whole school, first, because it is the answer for a
                      collection camp or a bank statement — neither of which
                      arrives sorted by class. */}
                  <SelectItem value={ALL}>Every class</SelectItem>
                  {classes.map((option) => (
                    <SelectItem key={option.id} value={option.id}>
                      {option.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <p className="text-xs text-muted-foreground">
              <strong className="text-foreground">Every class</strong> puts the whole school in one sheet, with a Class column. That is the one to
              use for a collection camp or a bank statement. It reads every
              class’s price list, so it takes longer to build. A single class
              is quicker, and has only that class’s fee heads as columns.
            </p>
          </div>

          {!selected && (
            <p className="py-6 text-sm text-muted-foreground">
              Choose a class above, or Every class, to download the template.
            </p>
          )}

          {loadError && <Fatal message={loadError} />}

          {selected && !workspace && !loadError && (
            <p className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              Reading the student list and what each child owes…
            </p>
          )}

          {workspace && outcome ? (
            <ImportOutcome outcome={outcome} onDone={() => onOpenChange(false)} />
          ) : (
            workspace && (
              <>
                {/* ---- What stops this before it starts --------------------- */}
                {workspace.locked && (
                  <p className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive-subtle px-3 py-2.5 text-sm text-destructive">
                    <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
                    <span>
                      Fee collection is locked, so nothing can be uploaded.{' '}
                      {workspace.locked}
                    </span>
                  </p>
                )}

                {!workspace.canCollect && (
                  <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-subtle px-3 py-2.5 text-sm text-warning-foreground">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                    You can read this class but not take payments, so the file can be checked here
                    and not applied.
                  </p>
                )}

                {/* ---- The template ---------------------------------------- */}
                <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-start">
                  <div className="rounded-lg border border-dashed border-border bg-surface/50 px-4 py-3">
                    <p className="flex items-center gap-2 text-sm font-medium">
                      <Users className="size-4 text-muted-foreground" aria-hidden />
                      {fileName ??
                        `${workspace.scope.wholeSchool ? 'Whole school' : workspace.scope.name} — ${workspace.students.length} students`}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Each head gets three columns — <strong>Billed</strong> and{' '}
                      <strong>Pending</strong> to read, and a blank <strong>Paid</strong> to type
                      into
                      {workspace.heads.length > 0 && (
                        <> — {workspace.heads.map((head) => head.column).join(', ')}</>
                      )}
                      . In the Excel template the columns you fill in are the only coloured ones,
                      and the second sheet is the key. A blank row collects nothing and is skipped.
                    </p>
                  </div>

                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1.5"
                      asChild
                      /* An anchor to a GET, not a fetch: it works from the
                         browser's download manager, survives a right-click
                         "save as", and needs no JavaScript to have run. */
                    >
                      <a
                        href={`/api/fees/bulk-collect/template?scope=${encodeURIComponent(workspace.scope.id)}`}
                      >
                        <Download className="size-4" aria-hidden />
                        Excel template
                      </a>
                    </Button>
                    <Button
                      size="sm"
                      className="gap-1.5"
                      onClick={() => fileInput.current?.click()}
                      disabled={reading}
                    >
                      {reading ? (
                        <Loader2 className="size-4 animate-spin" aria-hidden />
                      ) : (
                        <Upload className="size-4" aria-hidden />
                      )}
                      {reading ? 'Reading…' : 'Choose file'}
                    </Button>
                    <input
                      ref={fileInput}
                      type="file"
                      accept=".xlsx,.xls,.csv,.txt,text/csv,text/plain"
                      className="hidden"
                      onChange={(event) => void onFile(event.target.files?.[0] ?? null)}
                    />
                  </div>
                </div>

                {/* ---- What a blank Mode or Date cell means ----------------- */}
                <p className="rounded-lg border border-border bg-surface/40 px-4 py-3 text-xs text-muted-foreground">
                  <strong className="text-foreground">Payment Mode</strong> and{' '}
                  <strong className="text-foreground">Payment Date</strong> are columns in the
                  sheet, one per child — the template arrives filled in with{' '}
                  {MODE_LABELS[defaultMode(workspace)]} and {workspace.today}, and you overtype the
                  rows that paid another way or on another day. A row that leaves them blank falls
                  back to those same two values.
                </p>

                {/* The split (0317). Said here rather than left to the column
                    note in the workbook, because a school that pastes rows
                    straight out of its own register never opens the template —
                    and this is the one thing the sheet can now do that it could
                    not before. */}
                <p className="text-xs leading-relaxed text-muted-foreground">
                  A family who paid two ways — cash at the window and the rest transferred — goes in
                  on one row: put the second mode and how much arrived that way in{' '}
                  <strong className="text-foreground">Second Mode</strong> and{' '}
                  <strong className="text-foreground">Second Amount</strong>. The rest of the row is
                  taken as the first mode, so nothing is typed twice, and the receipt is one receipt
                  with one number. Leave them blank for everybody else, which is nearly everybody.
                </p>

                <Textarea
                  value={text}
                  onChange={(event) => {
                    setText(event.target.value);
                    setFileName(null);
                    setOutcome(null);
                  }}
                  rows={text ? 4 : 5}
                  placeholder={`${collectionHeaders(workspace.heads).join(',')}\n…or paste the rows straight out of Excel.`}
                  className="font-mono text-xs"
                />

                {/* ---- What it was understood to say ------------------------ */}
                {read?.fatal && <Fatal message={read.fatal} />}

                {read && !read.fatal && (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="success">{read.ready} ready</Badge>
                      {read.errors > 0 && <Badge variant="destructive">{read.errors} to fix</Badge>}
                      {read.skipped > 0 && (
                        <Badge variant="secondary">{read.skipped} collecting nothing</Badge>
                      )}
                      <Badge variant="info" className="tabular-nums">
                        {formatCurrency(read.total)} to be receipted
                      </Badge>
                      {read.ignored.length > 0 && (
                        <Badge variant="ghost">Ignored columns: {read.ignored.join(', ')}</Badge>
                      )}
                    </div>

                    {read.errors > 0 && (
                      <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-subtle px-3 py-2.5 text-sm text-warning-foreground">
                        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                        <span>
                          {read.errors} row{read.errors === 1 ? '' : 's'} cannot be collected as
                          written. Correct them in the file and choose it again — nothing here is
                          written until you press Collect, and rows marked{' '}
                          <strong>Fix the file</strong> are never written at all.
                        </span>
                      </p>
                    )}

                    <div className="overflow-hidden rounded-lg border border-border">
                      <div className="max-h-80 overflow-y-auto">
                        <Table>
                          <TableHeader className="sticky top-0 z-10 bg-surface">
                            <TableRow>
                              <TableHead className="w-14">Row</TableHead>
                              <TableHead>Student</TableHead>
                              <TableHead>What it settles</TableHead>
                              <TableHead className="w-28 text-right">Amount</TableHead>
                              <TableHead className="w-36">How</TableHead>
                              <TableHead className="w-32">Status</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {read.rows.slice(0, 400).map((row) => (
                              <TableRow
                                key={row.line}
                                className={cn(
                                  row.status === 'error' && 'bg-destructive-subtle/40',
                                  row.status === 'skip' && 'text-muted-foreground',
                                )}
                              >
                                <TableCell className="tabular-nums text-muted-foreground">
                                  {row.line}
                                </TableCell>
                                <TableCell className="whitespace-nowrap">
                                  {row.name}
                                  <span className="block text-xs text-muted-foreground">
                                    {row.admissionNo || 'no admission number'}
                                  </span>
                                </TableCell>
                                <TableCell className="text-muted-foreground">
                                  {row.status === 'error' ? row.message : row.detail}
                                </TableCell>
                                <TableCell className="text-right tabular-nums">
                                  {row.status === 'ready' ? formatCurrency(row.total) : '—'}
                                </TableCell>
                                {/* Not `whitespace-nowrap`: a split row names
                                    both halves with their figures (0317), and
                                    a cell that refuses to wrap would push the
                                    amount column off the dialog. */}
                                <TableCell className="text-xs text-muted-foreground">
                                  {row.status === 'ready' ? (
                                    <>
                                      {row.modeLabel}
                                      <span className="block">{row.paidOn}</span>
                                    </>
                                  ) : (
                                    '—'
                                  )}
                                </TableCell>
                                <TableCell>
                                  {row.status === 'ready' ? (
                                    <Badge variant="success">Ready</Badge>
                                  ) : row.status === 'error' ? (
                                    <Badge variant="destructive">Fix the file</Badge>
                                  ) : (
                                    <Badge variant="ghost">{row.message}</Badge>
                                  )}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                      {read.rows.length > 400 && (
                        <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
                          Showing the first 400 of {read.rows.length} rows. All of them are read,
                          and up to {MAX_BULK_ROWS} receipts are written per upload.
                        </p>
                      )}
                    </div>
                  </>
                )}
              </>
            )
          )}
          </div>

          <aside className="overflow-y-auto border-t border-border bg-surface/30 px-6 py-5 xl:border-t-0 xl:border-l">
            <CollectionHistory runs={runs} />
          </aside>
        </div>
        </>
        )}

        {tab === 'upload' && workspace && !outcome && (
          <DialogFooter className="shrink-0 items-center justify-between gap-3 border-t border-border px-6 py-4 sm:justify-between">
            <p className="text-sm text-muted-foreground">
              {applicable.length > 0 ? (
                <>
                  <span className="font-medium text-foreground">
                    {applicable.length} receipt{applicable.length === 1 ? '' : 's'}
                  </span>{' '}
                  worth{' '}
                  <span className="font-medium tabular-nums text-foreground">
                    {formatCurrency(read?.total ?? 0)}
                  </span>{' '}
                  will be written
                </>
              ) : (
                'Nothing to collect yet'
              )}
            </p>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
                Cancel
              </Button>
              <Button onClick={apply} disabled={applicable.length === 0 || pending || blocked}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {pending ? 'Writing receipts…' : `Collect ${applicable.length || ''}`}
              </Button>
            </div>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Fatal({ message }: { message: string }) {
  return (
    <p className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive-subtle px-3 py-2.5 text-sm text-destructive">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
      {message}
    </p>
  );
}

/**
 * What actually happened, receipt by receipt.
 *
 * Both lists are shown and neither is collapsed, because a receipt is final the
 * moment it lands: a batch where thirty-eight rows were taken and two refused
 * is not a failure to be retried wholesale, it is thirty-eight payments the
 * school now holds and two rows to look at. Re-uploading the whole file would
 * take the thirty-eight a second time — so the numbers written are named, and
 * the refusals are given in the counter's own words.
 */
function ImportOutcome({
  outcome,
  onDone,
}: {
  outcome: BulkCollectOutcome;
  onDone: () => void;
}) {
  return (
    <div className="space-y-4">
      <div
        className={cn(
          'flex items-start gap-3 rounded-lg border px-4 py-3',
          outcome.collected.length > 0
            ? 'border-success/30 bg-success-subtle'
            : 'border-destructive/30 bg-destructive-subtle',
        )}
      >
        {outcome.collected.length > 0 ? (
          <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success-strong" aria-hidden />
        ) : (
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden />
        )}
        <div className="text-sm">
          <p
            className={cn(
              'font-medium',
              outcome.collected.length > 0 ? 'text-success-strong' : 'text-destructive',
            )}
          >
            {outcome.collected.length} receipt{outcome.collected.length === 1 ? '' : 's'} written —{' '}
            {formatCurrency(outcome.total)}
          </p>
          <p className="text-muted-foreground">
            {outcome.failed.length > 0
              ? `${outcome.failed.length} row${outcome.failed.length === 1 ? ' was' : 's were'} refused and took no money. Fix those rows and upload them on their own — re-uploading the whole file would collect the rest a second time.`
              : 'Every row in the file was taken.'}
          </p>
        </div>
      </div>

      {outcome.collected.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-border">
          <p className="border-b border-border bg-surface px-4 py-2.5 text-sm font-medium">
            Receipts written
          </p>
          <div className="max-h-56 overflow-y-auto">
            <Table>
              <TableBody>
                {outcome.collected.map((entry) => (
                  <TableRow key={entry.line}>
                    <TableCell className="w-14 tabular-nums text-muted-foreground">
                      {entry.line}
                    </TableCell>
                    <TableCell>{entry.name}</TableCell>
                    <TableCell className="w-40 font-medium">
                      {entry.receiptNo ?? 'unnumbered'}
                    </TableCell>
                    <TableCell className="w-28 text-right tabular-nums">
                      {formatCurrency(entry.amount)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      {outcome.failed.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-border">
          <p className="flex items-center gap-2 border-b border-border bg-surface px-4 py-2.5 text-sm font-medium">
            <AlertTriangle className="size-4 text-warning-strong" aria-hidden />
            {outcome.failed.length} row{outcome.failed.length === 1 ? '' : 's'} refused
          </p>
          <div className="max-h-56 divide-y divide-border overflow-y-auto">
            {outcome.failed.map((failure) => (
              <p key={failure.line} className="px-4 py-2 text-sm">
                <span className="tabular-nums text-muted-foreground">
                  Row {failure.line} · {failure.name}:{' '}
                </span>
                {failure.message}
              </p>
            ))}
          </div>
        </div>
      )}

      <div className="flex justify-end">
        <Button variant="outline" onClick={onDone} className="gap-1.5">
          <FileSpreadsheet className="size-4" aria-hidden />
          Done
        </Button>
      </div>
    </div>
  );
}
