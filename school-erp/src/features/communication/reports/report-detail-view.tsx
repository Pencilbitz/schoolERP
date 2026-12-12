'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ColumnDef, Table as TanStackTable } from '@tanstack/react-table';
import { Info, RotateCcw } from '@/components/icon-set';

import { DataTable } from '@/components/shared/data-table';
import { ReportExportBar } from '@/components/shared/report-export-bar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';

import {
  findCommunicationReport,
  type CommunicationFilterKey,
} from './definitions';

/**
 * One communication report, in the shell the student and transport reports use.
 *
 * ── Why this file is a fifth the size of transport's ───────────────────────
 * It carries no column spec. Every communication report answers with its own
 * columns, its own summary figures and its own caveats beside its rows — see
 * `reports/queries.ts` — so this screen renders whatever arrived rather than
 * holding eighteen static specs that have to be kept in step with eighteen
 * queries. The failure mode that removes is the quiet one: a column renamed in
 * the query and still spelled the old way here shows a table of dashes.
 *
 * ── Why it runs itself ─────────────────────────────────────────────────────
 * Opening a report shows the report; filters re-run it as they change. A Submit
 * button in front of a default view is a click that exists to protect a query
 * nobody was worried about.
 */

const ALL = '__all__';

type Cell = string | number | null;
type Row = Record<string, Cell>;

interface ServerColumn {
  key: string;
  label: string;
  format?: 'text' | 'number' | 'percent' | 'date' | 'datetime';
  align?: 'left' | 'right';
}

interface Envelope {
  columns: ServerColumn[];
  rows: Row[];
  summary?: { label: string; value: string }[];
  notes?: string[];
}

/* -------------------------------------------------------------------------- */
/* Filter vocabularies                                                        */
/* -------------------------------------------------------------------------- */

const CHANNEL_OPTIONS = [
  { value: 'sms', label: 'SMS' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'email', label: 'Email' },
  { value: 'push', label: 'Notification' },
  { value: 'notice', label: 'Notice board' },
];

/**
 * The status words, per report.
 *
 * A single list cannot serve all of them: "sent" means a campaign that left the
 * building, an accepted delivery and an alert that told somebody, and offering
 * a school one word for three meanings produces empty reports it cannot explain.
 */
const STATUS_OPTIONS: Record<string, { value: string; label: string }[]> = {
  'campaign-register': [
    { value: 'sent', label: 'Sent' },
    { value: 'draft', label: 'Draft' },
    { value: 'failed', label: 'Failed' },
  ],
  'delivery-log': [
    { value: 'sent', label: 'Accepted by gateway' },
    { value: 'failed', label: 'Refused' },
    { value: 'skipped', label: 'Skipped — never attempted' },
  ],
  'alert-firing-log': [
    { value: 'sent', label: 'Told somebody' },
    { value: 'nothing_sent', label: 'Told nobody' },
    { value: 'no_recipients', label: 'Nobody matched' },
    { value: 'no_channel', label: 'No channel ticked' },
    { value: 'error', label: 'Error' },
  ],
  'alert-coverage': [
    { value: 'on', label: 'Switched on' },
    { value: 'off', label: 'Switched off' },
    { value: 'attention', label: 'On but incomplete' },
  ],
  'template-register': [
    { value: 'active', label: 'In the composer' },
    { value: 'hidden', label: 'Hidden' },
  ],
};

const STATUS_ALL_LABEL: Record<string, string> = {
  'campaign-register': 'Any status',
  'delivery-log': 'Every outcome',
  'alert-firing-log': 'Every outcome',
  'alert-coverage': 'Every state',
  'template-register': 'All templates',
};

/* -------------------------------------------------------------------------- */
/* Formatting                                                                 */
/* -------------------------------------------------------------------------- */

function display(value: Cell | undefined, format?: ServerColumn['format']): string {
  if (value === null || value === undefined || value === '') return '—';

  if (format === 'datetime' || format === 'date') {
    const parsed = new Date(String(value));
    if (Number.isNaN(parsed.getTime())) return String(value);
    return format === 'date'
      ? parsed.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
      : parsed.toLocaleString('en-IN', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        });
  }

  if (typeof value === 'number') {
    if (format === 'percent') return `${value}%`;
    if (format === 'number') return value.toLocaleString('en-IN');
  }

  return String(value);
}

/* -------------------------------------------------------------------------- */
/* The screen                                                                 */
/* -------------------------------------------------------------------------- */

interface Filters {
  fromDate: string;
  toDate: string;
  channel: string;
  status: string;
  module: string;
}

export function CommunicationReportDetailView({
  reportId,
  title,
  modules,
  schoolName,
}: {
  reportId: string;
  title: string;
  /** The alert modules, for the reports that narrow by one. */
  modules: { value: string; label: string }[];
  /** Heads the printed sheet and the workbook. */
  schoolName?: string;
}) {
  const report = findCommunicationReport(reportId);

  const [today, monthStart] = useMemo(() => {
    const now = new Date();
    const iso = (date: Date) => date.toLocaleDateString('en-CA');
    // Local fields, never `toISOString()` — in IST that serialises local
    // midnight as yesterday, and a report would open on the wrong window.
    return [iso(now), iso(new Date(now.getFullYear(), now.getMonth() - 2, 1))];
  }, []);

  const shown = useMemo<CommunicationFilterKey[]>(() => report?.filters ?? [], [report]);
  const shows = (key: CommunicationFilterKey) => shown.includes(key);

  const emptyFilters = useMemo<Filters>(
    () => ({ fromDate: monthStart, toDate: today, channel: ALL, status: ALL, module: ALL }),
    [monthStart, today],
  );

  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [envelope, setEnvelope] = useState<Envelope | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /**
   * The fetch, with no state in it — kept pure so the mount effect can settle
   * the result in a callback. `setLoading(true)` in an effect body is a
   * synchronous setState inside render, which cascades a second render before
   * the request has even left.
   */
  const request = useCallback(
    async (next: Filters): Promise<Envelope> => {
      const params = new URLSearchParams({ report: reportId });
      if (shown.includes('fromDate') && next.fromDate) params.set('fromDate', next.fromDate);
      if (shown.includes('toDate') && next.toDate) params.set('toDate', next.toDate);
      if (shown.includes('channel') && next.channel !== ALL) params.set('channel', next.channel);
      if (shown.includes('status') && next.status !== ALL) params.set('status', next.status);
      if (shown.includes('module') && next.module !== ALL) params.set('module', next.module);

      const response = await fetch(`/api/communication/reports?${params.toString()}`);
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.success) {
        throw new Error(body.error || 'The report could not be loaded.');
      }
      return { columns: body.columns ?? [], rows: body.rows ?? [], summary: body.summary, notes: body.notes };
    },
    [reportId, shown],
  );

  useEffect(() => {
    let alive = true;
    request(emptyFilters)
      .then((result) => {
        if (alive) setEnvelope(result);
      })
      .catch((cause: unknown) => {
        if (alive)
          setError(cause instanceof Error ? cause.message : 'The report could not be loaded.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [request, emptyFilters]);

  const apply = (patch: Partial<Filters>) => {
    const next = { ...filters, ...patch };
    setFilters(next);
    setLoading(true);
    setError(null);
    request(next)
      .then(setEnvelope)
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : 'The report could not be loaded.');
        setEnvelope(null);
      })
      .finally(() => setLoading(false));
  };

  const clear = () => apply(emptyFilters);

  const dirty = (Object.keys(emptyFilters) as (keyof Filters)[]).some(
    (key) => filters[key] !== emptyFilters[key],
  );

  // Both memoised against the envelope itself: `envelope?.columns ?? []`
  // hands back a fresh array on every render, which makes the table's column
  // memo below rebuild — and with it every cell — on each keystroke in the
  // search box.
  const columns = useMemo(() => envelope?.columns ?? [], [envelope]);
  const rows = useMemo(() => envelope?.rows ?? [], [envelope]);

  const tableColumns = useMemo<ColumnDef<Row, unknown>[]>(
    () =>
      columns.map((column) => ({
        id: column.key,
        header: column.label,
        meta: column.label,
        accessorFn: (row) => row[column.key],
        cell: ({ row }) => (
          <span
            className={cn(
              'block text-sm',
              (column.align === 'right' || column.format === 'number' || column.format === 'percent') &&
                'text-right tabular-nums',
            )}
          >
            {display(row.original[column.key], column.format)}
          </span>
        ),
      })),
    [columns],
  );

  const summary = envelope?.summary?.length
    ? envelope.summary
    : [{ label: 'Rows', value: rows.length.toLocaleString('en-IN') }];

  if (!report) {
    return (
      <div className="rounded-none border bg-card p-6 text-sm text-muted-foreground">
        There is no report with that name. Pick one from the reports index.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {shown.length > 0 && (
        <div className="flex flex-wrap items-end gap-3 rounded-none border bg-card p-4">
          {shows('fromDate') && (
            <Field label="From date">
              <Input
                type="date"
                value={filters.fromDate}
                disabled={loading}
                onChange={(event) => apply({ fromDate: event.target.value })}
                className="w-40"
                aria-label="From date"
              />
            </Field>
          )}

          {shows('toDate') && (
            <Field label="To date">
              <Input
                type="date"
                value={filters.toDate}
                disabled={loading}
                onChange={(event) => apply({ toDate: event.target.value })}
                className="w-40"
                aria-label="To date"
              />
            </Field>
          )}

          {shows('channel') && (
            <Picker
              label="Channel"
              value={filters.channel}
              disabled={loading}
              allLabel="Every channel"
              onChange={(value) => apply({ channel: value })}
              options={CHANNEL_OPTIONS}
            />
          )}

          {shows('module') && (
            <Picker
              label="Module"
              value={filters.module}
              disabled={loading}
              allLabel="Every module"
              onChange={(value) => apply({ module: value })}
              options={modules}
            />
          )}

          {shows('status') && (
            <Picker
              label="Status"
              value={filters.status}
              disabled={loading}
              allLabel={STATUS_ALL_LABEL[reportId] ?? 'Any status'}
              onChange={(value) => apply({ status: value })}
              options={STATUS_OPTIONS[reportId] ?? []}
            />
          )}

          {dirty && (
            <Button variant="ghost" size="sm" disabled={loading} onClick={clear}>
              <RotateCcw className="size-4" aria-hidden /> Clear
            </Button>
          )}
        </div>
      )}

      {error ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive-subtle p-4 text-sm text-destructive">
          {error}
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-fill-4">
            {summary.map((item) => (
              <div key={item.label} className="rounded-none border bg-card px-4 py-3">
                <p className="text-xs text-muted-foreground">{item.label}</p>
                <p className="mt-0.5 text-xl font-semibold tabular-nums">{item.value}</p>
              </div>
            ))}
          </div>

          <DataTable
            columns={tableColumns}
            data={rows}
            isLoading={loading}
            searchPlaceholder="Search this report…"
            getRowId={(_row, index) => String(index)}
            pageSize={50}
            emptyTitle="Nothing to report"
            emptyDescription="No records matched these filters."
            toolbar={(table) => (
              <ExportBar
                table={table}
                columns={columns}
                reportId={reportId}
                title={title}
                caveats={envelope?.notes ?? []}
                schoolName={schoolName}
              />
            )}
          />

          {envelope?.notes && envelope.notes.length > 0 && (
            <div className="rounded-none border bg-card p-4 text-sm">
              <p className="flex items-center gap-1.5 font-medium">
                <Info className="size-4 text-info-strong" aria-hidden />
                How to read this
              </p>
              <ul className="mt-1.5 list-disc space-y-1 pl-5 text-muted-foreground">
                {envelope.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Controls                                                                   */
/* -------------------------------------------------------------------------- */

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      {children}
    </div>
  );
}

function Picker({
  label,
  value,
  options,
  allLabel,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  allLabel: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <Field label={label}>
      <Select value={value} disabled={disabled} onValueChange={onChange}>
        <SelectTrigger className="w-44" aria-label={label}>
          {/* The chosen label is passed as children: a bare `SelectValue`
              renders blank across this product. */}
          <SelectValue>
            {options.find((option) => option.value === value)?.label ?? allLabel}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{allLabel}</SelectItem>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

/* -------------------------------------------------------------------------- */
/* Export                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * PDF, Excel and Print, all three reading the table rather than the envelope.
 *
 * A communication column distinguishes `date` from `datetime`; the shared sheet
 * does not need to be told, because it decides from the value — a string
 * carrying a time of day prints with one. So both map to `date` here rather
 * than inventing a fourth vocabulary for the same four formats.
 */
function ExportBar({
  table,
  columns,
  reportId,
  title,
  caveats,
  schoolName,
}: {
  table: TanStackTable<Row>;
  columns: ServerColumn[];
  reportId: string;
  title: string;
  caveats: string[];
  schoolName?: string;
}) {
  const visibleIds = table.getVisibleLeafColumns().map((column) => column.id);
  const visible = columns.filter((column) => visibleIds.includes(column.key));
  const rows = table.getSortedRowModel().rows.map((row) => row.original);

  return (
    <ReportExportBar
      pageKey="communication"
      schoolName={schoolName}
      title={title}
      columns={visible.map((column) => ({
        key: column.key,
        label: column.label,
        format: column.format === 'datetime' ? 'date' : column.format,
        numeric: column.align === 'right',
      }))}
      rows={rows}
      caveats={caveats}
      filenameBase={reportId}
    />
  );
}
