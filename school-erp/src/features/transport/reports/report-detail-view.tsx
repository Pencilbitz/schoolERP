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

import { findTransportReport } from './definitions';

/**
 * One transport report, in the shell every student report already uses.
 *
 * ── Why it was rebuilt ─────────────────────────────────────────────────────
 * This screen used to be a filter card, a Submit button and a hand-rolled
 * `<table>`: no sorting, no search within the result, no column toggle, no
 * print, and a "Select filters and click Submit" prompt that made every
 * report a two-step errand even when the default answer was the one wanted.
 * The student reports had all of that already. Sharing their shell is not
 * cosmetic — it is where the sorting, the paging and the spreadsheet-safe
 * export come from.
 *
 * ── Why it runs itself ─────────────────────────────────────────────────────
 * Opening a report shows the report. Filters re-run it as they change, the way
 * the student reports do; a Submit button in front of a default view is a
 * click that exists to protect a query nobody was worried about.
 *
 * ── Why some columns arrive from the server ────────────────────────────────
 * The fee reports are computed rather than selected — a bus fare is derived on
 * every read from the child's assignments and the stop price list — and the
 * structure report's columns ARE this school's instalments. No static column
 * list can know them, so those endpoints answer with their columns alongside
 * their rows, and the static spec below covers the rest.
 */

/* ─── Filter option types (passed from the server page) ───────────────── */

export interface RouteOption {
  id: string;
  name: string;
  code: string | null;
}
export interface VehicleOption {
  id: string;
  registration_no: string;
  name: string | null;
}
export interface StopOption {
  id: string;
  name: string;
  route_id: string;
}
export interface DriverOption {
  id: string;
  staff: { first_name: string; last_name: string } | null;
  licence_no: string | null;
}
export interface ClassOption {
  id: string;
  name: string;
}

export interface ReportFilterOptions {
  routes: RouteOption[];
  vehicles: VehicleOption[];
  stops: StopOption[];
  drivers: DriverOption[];
  classes: ClassOption[];
}

/* ─── Per-report filter config ────────────────────────────────────────── */

type FilterKey =
  | 'fromDate'
  | 'toDate'
  | 'route'
  | 'vehicle'
  | 'stop'
  | 'driver'
  | 'status'
  | 'classId'
  | 'paymentStatus';

const ALL = 'all';

/**
 * Which controls each report answers to.
 *
 * A filter that is drawn but ignored is worse than no filter: it is a promise
 * the report does not keep. Class and payment status are new here, and only
 * appear on the reports whose endpoint reads them.
 */
const REPORT_FILTERS: Record<string, FilterKey[]> = {
  'maintenance-report': ['vehicle', 'status'],
  'transport-service-report': ['route'],
  'vehicle-cumulative-avg-report': ['fromDate', 'toDate', 'vehicle'],
  'fuel-log-report': ['fromDate', 'toDate', 'vehicle'],
  'vehicle-document-report': ['vehicle', 'status'],
  'route-wise-fee-structure-report': ['route', 'stop', 'classId'],
  'routewise-fee-summary': ['route'],
  'transport-fee-payable-paid-report': ['route', 'stop', 'classId', 'paymentStatus'],
  'transport-fee-defaulters': ['route', 'stop', 'classId'],
  'transport-fee-instalment-collection': ['route', 'classId'],
  'transport-unbillable-stops': ['route'],
  'stop-wise-transport-passenger-report': ['route', 'stop'],
  'transport-route-wise-attendance-report': ['fromDate', 'toDate', 'route'],
  'vehicle-stop-wise-report': ['vehicle'],
  'student-staff-transport-report': ['route', 'stop'],
  'routewise-passengers-list-report': ['route'],
  'transport-school-attendance-report': ['fromDate', 'toDate', 'route'],
  'class-wise-route-wise-summary-report': ['route'],
  'route-occupancy-report': ['route'],
  'availing-and-withdrawal-report': ['fromDate', 'toDate'],
};

/** Reports whose underlying data this product does not record at all. */
const NO_DATA_REPORTS = new Set(['live-location-report', 'transport-school-attendance-report']);

/* ─── Report id → API path ────────────────────────────────────────────── */

const ENDPOINTS: Record<string, string> = {
  'maintenance-report': 'reports/vehicle-documents',
  'transport-service-report': 'reports/service-summary',
  'vehicle-cumulative-avg-report': 'reports/vehicle-cumulative',
  'fuel-log-report': 'reports/fuel-logs',
  'vehicle-document-report': 'reports/vehicle-documents',
  'route-wise-fee-structure-report': 'reports/fee-structure',
  'routewise-fee-summary': 'reports/fee-summary',
  'transport-fee-payable-paid-report': 'reports/fee-payable-paid',
  'transport-fee-defaulters': 'reports/fee-defaulters',
  'transport-fee-instalment-collection': 'reports/fee-instalments',
  'transport-unbillable-stops': 'reports/fee-gaps',
  'stop-wise-transport-passenger-report': 'reports/stop-passengers',
  'transport-route-wise-attendance-report': 'reports/route-attendance',
  'vehicle-stop-wise-report': 'reports/vehicle-stops',
  'student-staff-transport-report': 'reports/student-transport',
  'routewise-passengers-list-report': 'reports/route-passengers',
  'class-wise-route-wise-summary-report': 'reports/class-route-summary',
  'route-occupancy-report': 'reports/route-occupancy',
  'availing-and-withdrawal-report': 'reports/availing-withdrawal',
};

/* ─── Column definitions per report ───────────────────────────────────── */

/**
 * What each report's columns ARE — the label, and where the value comes from.
 *
 * The header list and the export used to be two independent things: the
 * headers came from a table of strings, and the CSV wrote `Object.values(row)`,
 * which is whatever order PostgREST happened to return the columns in. The two
 * agreed only by luck. In the fuel log they did not — the file put "Station"
 * over a column of litres — and any embedded object, a vehicle or a fee type,
 * arrived as `[object Object]`.
 *
 * One spec now, so a header cannot describe a column the export did not write,
 * and the table, the CSV and the printout all read it.
 */
type ExportFormat = 'text' | 'number' | 'currency' | 'percent' | 'date';

interface ReportField {
  key: string;
  label: string;
  format?: ExportFormat;
  value: (row: Record<string, unknown>) => string | number | null;
}

/** Reads a value the query embedded as a related object. */
const nested = (row: Record<string, unknown>, key: string, field: string): string | null => {
  const value = (row[key] as Record<string, unknown> | null)?.[field];
  return value === null || value === undefined ? null : String(value);
};

const text =
  (key: string) =>
  (row: Record<string, unknown>): string | null =>
    row[key] === null || row[key] === undefined ? null : String(row[key]);

/** Kept a Number, so the column still totals in the spreadsheet. */
const numeric =
  (key: string) =>
  (row: Record<string, unknown>): number | null => {
    const value = Number(row[key]);
    return row[key] === null || row[key] === undefined || !Number.isFinite(value) ? null : value;
  };

const VEHICLE_DOCUMENT_FIELDS: ReportField[] = [
  {
    key: 'vehicle',
    label: 'Vehicle',
    value: (row) => nested(row, 'vehicle', 'registration_no') ?? text('owner_id')(row),
  },
  {
    key: 'document_type',
    label: 'Document Type',
    value: (row) => String(row.document_type ?? '').replace(/_/g, ' ').toUpperCase() || null,
  },
  { key: 'document_number', label: 'Document No.', value: text('document_number') },
  { key: 'issue_date', label: 'Issue Date', format: 'date', value: text('issue_date') },
  { key: 'expiry_date', label: 'Expiry Date', format: 'date', value: text('expiry_date') },
  {
    key: 'status',
    label: 'Status',
    value: (row) => String(row.status ?? 'expired').replace('_', ' '),
  },
];

const REPORT_FIELDS: Record<string, ReportField[]> = {
  'maintenance-report': VEHICLE_DOCUMENT_FIELDS,
  'vehicle-document-report': VEHICLE_DOCUMENT_FIELDS,

  'transport-service-report': [
    { key: 'service_name', label: 'Service Name', value: text('service_name') },
    { key: 'route_name', label: 'Route', value: text('route_name') },
    { key: 'shift', label: 'Shift', value: text('shift') },
    {
      key: 'vehicle',
      label: 'Vehicle',
      value: (row) => nested(row, 'vehicle', 'registration_no'),
    },
    {
      key: 'driver',
      label: 'Driver',
      value: (row) =>
        row.driver
          ? `${nested(row, 'driver', 'first_name') ?? ''} ${
              nested(row, 'driver', 'last_name') ?? ''
            }`.trim() || null
          : null,
    },
    { key: 'is_active', label: 'Status', value: (row) => (row.is_active ? 'Active' : 'Inactive') },
  ],

  'vehicle-cumulative-avg-report': [
    { key: 'registration_no', label: 'Vehicle', value: text('registration_no') },
    { key: 'total_litres', label: 'Total Litres', format: 'number', value: numeric('total_litres') },
    { key: 'total_cost', label: 'Total Cost', format: 'currency', value: numeric('total_cost') },
    { key: 'entries', label: 'Entries', format: 'number', value: numeric('entries') },
    {
      key: 'avg_cost_per_litre',
      label: 'Avg Cost/Litre',
      format: 'currency',
      value: numeric('avg_cost_per_litre'),
    },
    {
      key: 'avg_km_per_litre',
      label: 'Avg km/Litre',
      format: 'number',
      value: numeric('avg_km_per_litre'),
    },
  ],

  'fuel-log-report': [
    { key: 'vehicle', label: 'Vehicle', value: (row) => nested(row, 'vehicle', 'registration_no') },
    { key: 'fueling_date', label: 'Date', format: 'date', value: text('fueling_date') },
    { key: 'refill_station', label: 'Station', value: text('refill_station') },
    { key: 'fuel_quantity', label: 'Qty (L)', format: 'number', value: numeric('fuel_quantity') },
    { key: 'fuel_cost', label: 'Cost', format: 'currency', value: numeric('fuel_cost') },
    {
      key: 'odometer_reading',
      label: 'Odometer',
      format: 'number',
      value: numeric('odometer_reading'),
    },
    { key: 'bill_no', label: 'Bill No.', value: text('bill_no') },
  ],

  'stop-wise-transport-passenger-report': [
    { key: 'stop_name', label: 'Stop', value: text('stop_name') },
    { key: 'route_name', label: 'Route', value: text('route_name') },
    { key: 'sequence_no', label: 'Sequence', format: 'number', value: numeric('sequence_no') },
    { key: 'total', label: 'Passengers (Both)', format: 'number', value: numeric('total') },
    { key: 'boarding', label: 'Boarding', format: 'number', value: numeric('boarding') },
    { key: 'alighting', label: 'Alighting', format: 'number', value: numeric('alighting') },
  ],

  'transport-route-wise-attendance-report': [
    { key: 'student_name', label: 'Student', value: text('student_name') },
    { key: 'route_name', label: 'Route', value: text('route_name') },
    { key: 'stop_name', label: 'Stop', value: text('stop_name') },
    { key: 'direction', label: 'Direction', value: text('direction') },
    { key: 'event_type', label: 'Event', value: text('event_type') },
    { key: 'scanned_at', label: 'Time', format: 'date', value: text('scanned_at') },
  ],

  'vehicle-stop-wise-report': [
    { key: 'vehicle_reg', label: 'Vehicle', value: text('vehicle_reg') },
    { key: 'service_name', label: 'Service', value: text('service_name') },
    { key: 'route_name', label: 'Route', value: text('route_name') },
    { key: 'stop_name', label: 'Stop', value: text('stop_name') },
    { key: 'sequence_no', label: 'Sequence', format: 'number', value: numeric('sequence_no') },
  ],

  'student-staff-transport-report': [
    { key: 'student_name', label: 'Student', value: text('student_name') },
    { key: 'class_section', label: 'Class', value: text('class_section') },
    { key: 'route_name', label: 'Route', value: text('route_name') },
    { key: 'stop_name', label: 'Stop', value: text('stop_name') },
    { key: 'direction', label: 'Direction', value: text('direction') },
    { key: 'starts_on', label: 'From Date', format: 'date', value: text('starts_on') },
  ],

  'routewise-passengers-list-report': [
    { key: 'route_name', label: 'Route', value: text('route_name') },
    { key: 'student_name', label: 'Student', value: text('student_name') },
    { key: 'class_section', label: 'Class', value: text('class_section') },
    { key: 'stop_name', label: 'Stop', value: text('stop_name') },
    { key: 'direction', label: 'Direction', value: text('direction') },
    { key: 'starts_on', label: 'From Date', format: 'date', value: text('starts_on') },
  ],

  'class-wise-route-wise-summary-report': [
    { key: 'class_section', label: 'Class', value: text('class_section') },
    { key: 'route_name', label: 'Route', value: text('route_name') },
    {
      key: 'passenger_count',
      label: 'Passengers',
      format: 'number',
      value: numeric('passenger_count'),
    },
  ],

  'route-occupancy-report': [
    { key: 'route_name', label: 'Route', value: text('route_name') },
    { key: 'code', label: 'Code', value: text('code') },
    { key: 'registration_no', label: 'Vehicle', value: text('registration_no') },
    { key: 'driver_name', label: 'Driver', value: text('driver_name') },
    { key: 'stops', label: 'Stops', format: 'number', value: numeric('stops') },
    { key: 'riders', label: 'Riders', format: 'number', value: numeric('riders') },
    { key: 'capacity', label: 'Capacity', format: 'number', value: numeric('capacity') },
    { key: 'seats_free', label: 'Seats Free', format: 'number', value: numeric('seats_free') },
    { key: 'occupancy', label: 'Occupancy', format: 'percent', value: numeric('occupancy') },
  ],

  'availing-and-withdrawal-report': [
    { key: 'student_name', label: 'Student', value: text('student_name') },
    { key: 'class_section', label: 'Class', value: text('class_section') },
    { key: 'route_name', label: 'Route', value: text('route_name') },
    { key: 'stop_name', label: 'Stop', value: text('stop_name') },
    { key: 'starts_on', label: 'From Date', format: 'date', value: text('starts_on') },
    {
      key: 'ends_on',
      label: 'To Date',
      format: 'date',
      value: (row) => text('ends_on')(row) ?? 'Active',
    },
    { key: 'type', label: 'Type', value: (row) => (row.ends_on ? 'Withdrawn' : 'Availing') },
  ],
};

/**
 * What a report does not say, said out loud.
 *
 * The fee reports need this more than any other screen in the module: a fare
 * is derived, a child who changed stop mid-year is billed at two rates, and a
 * figure a bursar cannot account for is a figure they stop trusting.
 */
const CAVEATS: Record<string, string[]> = {
  'route-wise-fee-structure-report': [
    'These are the prices as they stand today, not what any child has been charged. A child who joined mid-year is billed only from the instalment their assignment starts at.',
    'A class with no column here is not billed for transport in that instalment. That mapping is under Transport → Fee Settings.',
  ],
  'routewise-fee-summary': [
    'Billed is the fare actually worked out for each rider. So a child who changed stop counts at both fares, not at the new stop’s annual rate.',
    'Collected is money on live receipts only, net of refunds; a cancelled receipt releases what it settled.',
  ],
  'transport-fee-payable-paid-report': [
    'Payable is the whole year’s fare for the stops this child has ridden from, including instalments not yet due.',
    'A rider charged nothing has a stop with no price for their class, or no fee head. The Unbillable Stops report lists those.',
  ],
  'transport-fee-defaulters': [
    'Overdue counts only instalments whose due date has passed. Outstanding also includes quarters that are not due yet.',
    'Riders are ordered by what is past due first, so the top of the list is what to chase.',
  ],
  'transport-fee-instalment-collection': [
    'Riders is how many people are billed in that instalment, not how many rode the bus that quarter.',
  ],
  'transport-unbillable-stops': [
    'A stop needs both a price for the rider’s class and a fee head before a rupee can be charged. Saving its prices creates the head.',
  ],
  'route-occupancy-report': [
    'Seats free is blank where the bus has no capacity recorded — unknown and none free are different answers.',
  ],
  'availing-and-withdrawal-report': [
    'A child appears as Availing on the date they started and again as Withdrawn if their ride ended inside the window.',
  ],
};

/* ─── Server-supplied shape, for the computed reports ─────────────────── */

interface ServerColumn {
  key: string;
  label: string;
  format?: ExportFormat;
  align?: 'left' | 'right' | 'center';
}

interface ServerEnvelope {
  columns: ServerColumn[];
  totals: Record<string, unknown> | null;
  summary: { label: string; value: string }[];
  notes: string[];
}

type Row = Record<string, unknown>;

interface Column {
  key: string;
  label: string;
  format?: ExportFormat;
  numeric: boolean;
  value: (row: Row) => string | number | null;
}

const isNumericFormat = (format?: ExportFormat) =>
  format === 'number' || format === 'currency' || format === 'percent';

/** Rupees, the way every other money screen in the product prints them. */
const rupees = (value: number) => `₹${Math.round(value).toLocaleString('en-IN')}`;

function display(value: string | number | null | undefined, format?: ExportFormat): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'number') {
    if (format === 'currency') return rupees(value);
    if (format === 'percent') return `${value}%`;
    if (format === 'number') return value.toLocaleString('en-IN');
  }
  return String(value);
}

/* ─── Main component ──────────────────────────────────────────────────── */

interface Filters {
  fromDate: string;
  toDate: string;
  route: string;
  vehicle: string;
  stop: string;
  driver: string;
  status: string;
  classId: string;
  paymentStatus: string;
}

export function TransportReportDetailView({
  reportId,
  filterOptions,
  title,
  schoolName,
}: {
  reportId: string;
  filterOptions: ReportFilterOptions;
  title?: string;
  /** Heads the printed sheet and the workbook. */
  schoolName?: string;
}) {
  const report = findTransportReport(reportId);
  const shown = REPORT_FILTERS[reportId] ?? [];
  const shows = (key: FilterKey) => shown.includes(key);
  const unavailable = NO_DATA_REPORTS.has(reportId);

  const today = new Date().toLocaleDateString('en-CA');
  const monthStart = useMemo(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1).toLocaleDateString('en-CA');
  }, []);

  const emptyFilters = useMemo<Filters>(
    () => ({
      fromDate: monthStart,
      toDate: today,
      route: ALL,
      vehicle: ALL,
      stop: ALL,
      driver: ALL,
      status: ALL,
      classId: ALL,
      paymentStatus: ALL,
    }),
    [monthStart, today],
  );

  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [rows, setRows] = useState<Row[]>([]);
  const [envelope, setEnvelope] = useState<ServerEnvelope | null>(null);
  const [loading, setLoading] = useState(!unavailable);
  const [error, setError] = useState<string | null>(null);

  /**
   * The fetch, with no state in it.
   *
   * Kept pure so the mount effect can call it and settle the result in a
   * callback: `setLoading(true)` in an effect body is a synchronous setState
   * inside render, which cascades a second render before the request has even
   * left. The student reports resolve it the same way.
   */
  const request = useCallback(
    async (next: Filters): Promise<{ rows: Row[]; envelope: ServerEnvelope | null }> => {
      if (unavailable) return { rows: [], envelope: null };

      const path = ENDPOINTS[reportId];
      if (!path) throw new Error('This report has no endpoint configured yet.');

      const params = new URLSearchParams();
      if (shown.includes('fromDate') && next.fromDate) params.set('fromDate', next.fromDate);
      if (shown.includes('toDate') && next.toDate) params.set('toDate', next.toDate);
      if (shown.includes('route') && next.route !== ALL) params.set('routeId', next.route);
      if (shown.includes('vehicle') && next.vehicle !== ALL) params.set('vehicleId', next.vehicle);
      if (shown.includes('stop') && next.stop !== ALL) params.set('stopId', next.stop);
      if (shown.includes('driver') && next.driver !== ALL) params.set('driverId', next.driver);
      if (shown.includes('status') && next.status !== ALL) params.set('status', next.status);
      if (shown.includes('classId') && next.classId !== ALL) params.set('classId', next.classId);
      // Payment status rides the same `status` parameter — the fee endpoints
      // take one status word and no report asks for both meanings at once.
      if (shown.includes('paymentStatus') && next.paymentStatus !== ALL)
        params.set('status', next.paymentStatus);

      const response = await fetch(`/api/transport/${path}?${params.toString()}`);
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.success) {
        throw new Error(body.error || 'The report could not be loaded.');
      }
      return { rows: body.data ?? [], envelope: (body.report as ServerEnvelope) ?? null };
    },
    // `shown` is derived from `reportId`, which is in the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reportId, unavailable],
  );

  // Opening a report shows the report. No Submit button in front of a default
  // view: that is a click which exists to protect a query nobody worried about.
  useEffect(() => {
    let alive = true;
    request(emptyFilters)
      .then((result) => {
        if (!alive) return;
        setRows(result.rows);
        setEnvelope(result.envelope);
      })
      .catch((cause: unknown) => {
        if (alive) setError(cause instanceof Error ? cause.message : 'The report could not be loaded.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [request, emptyFilters]);

  /** A filter change re-runs the report, the way the student reports do. */
  const apply = (patch: Partial<Filters>) => {
    const next = { ...filters, ...patch };
    setFilters(next);
    setLoading(true);
    setError(null);
    request(next)
      .then((result) => {
        setRows(result.rows);
        setEnvelope(result.envelope);
      })
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : 'The report could not be loaded.');
        setRows([]);
        setEnvelope(null);
      })
      .finally(() => setLoading(false));
  };

  const clear = () => apply(emptyFilters);

  const dirty = (Object.keys(emptyFilters) as (keyof Filters)[]).some(
    (key) => filters[key] !== emptyFilters[key],
  );

  /* ---- Columns: the server's if it sent any, the static spec otherwise -- */

  const columns = useMemo<Column[]>(() => {
    if (envelope?.columns?.length) {
      return envelope.columns.map((column) => ({
        key: column.key,
        label: column.label,
        format: column.format,
        numeric: column.align === 'right' || isNumericFormat(column.format),
        value: (row: Row) => (row[column.key] ?? null) as string | number | null,
      }));
    }
    return (REPORT_FIELDS[reportId] ?? []).map((field) => ({
      key: field.key,
      label: field.label,
      format: field.format,
      numeric: isNumericFormat(field.format),
      value: field.value,
    }));
  }, [envelope, reportId]);

  const tableColumns = useMemo<ColumnDef<Row, unknown>[]>(
    () =>
      columns.map((column) => ({
        id: column.key,
        header: column.label,
        meta: column.label,
        accessorFn: (row) => column.value(row),
        cell: ({ row }) => (
          <span className={cn('block text-sm', column.numeric && 'text-right tabular-nums')}>
            {display(column.value(row.original), column.format)}
          </span>
        ),
      })),
    [columns],
  );

  /* ---- Highlights and totals ------------------------------------------- */

  const highlights = useMemo(() => {
    if (envelope?.summary?.length) return envelope.summary;
    return [{ label: 'Rows', value: rows.length.toLocaleString('en-IN') }];
  }, [envelope, rows.length]);

  /**
   * A totals strip, from the server's own footer when it sent one.
   *
   * Computed here only for the reports whose rows are plain records: summing
   * an already-summarised column would double the school, so a report that
   * carries its own totals is never re-added.
   */
  const totals = useMemo(() => {
    if (envelope?.totals) {
      return columns
        .filter((column) => column.numeric && envelope.totals?.[column.key] != null)
        .map((column) => ({
          label: column.label,
          value: display(envelope.totals?.[column.key] as number, column.format),
        }));
    }
    return columns
      .filter((column) => column.format === 'currency' || column.format === 'number')
      .map((column) => {
        const sum = rows.reduce((running, row) => running + (Number(column.value(row)) || 0), 0);
        return { label: column.label, value: display(sum, column.format), sum };
      })
      .filter((total) => total.sum > 0)
      .map(({ label, value }) => ({ label, value }));
  }, [envelope, columns, rows]);

  // Deduped: a server note and a written caveat can say the same thing, and
  // the same sentence twice under "How to read this" reads as a bug.
  const caveats = [...new Set([...(CAVEATS[reportId] ?? []), ...(envelope?.notes ?? [])])];
  const reportName = title ?? report?.title ?? 'Transport report';

  const stopsForRoute =
    filters.route === ALL
      ? filterOptions.stops
      : filterOptions.stops.filter((stop) => stop.route_id === filters.route);

  if (!report) {
    return (
      <div className="rounded-none border bg-card p-6 text-sm text-muted-foreground">
        There is no report with that name. Pick one from the reports index.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* ---- Filters ------------------------------------------------------ */}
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

          {shows('route') && (
            <Picker
              label="Route"
              value={filters.route}
              disabled={loading}
              allLabel="Every route"
              // A stop belongs to a route, so changing the route clears the
              // stop: the pair otherwise settles on a combination that matches
              // nothing and reads as an empty report.
              onChange={(value) => apply({ route: value, stop: ALL })}
              options={filterOptions.routes.map((route) => ({
                value: route.id,
                label: route.code ? `${route.name} (${route.code})` : route.name,
              }))}
            />
          )}

          {shows('stop') && (
            <Picker
              label="Stop"
              value={filters.stop}
              disabled={loading}
              allLabel="Every stop"
              onChange={(value) => apply({ stop: value })}
              options={stopsForRoute.map((stop) => ({ value: stop.id, label: stop.name }))}
            />
          )}

          {shows('classId') && (
            <Picker
              label="Class"
              value={filters.classId}
              disabled={loading}
              allLabel="Every class"
              onChange={(value) => apply({ classId: value })}
              options={filterOptions.classes.map((cls) => ({ value: cls.id, label: cls.name }))}
            />
          )}

          {shows('vehicle') && (
            <Picker
              label="Vehicle"
              value={filters.vehicle}
              disabled={loading}
              allLabel="Every vehicle"
              onChange={(value) => apply({ vehicle: value })}
              options={filterOptions.vehicles.map((vehicle) => ({
                value: vehicle.id,
                label: vehicle.name
                  ? `${vehicle.registration_no} — ${vehicle.name}`
                  : vehicle.registration_no,
              }))}
            />
          )}

          {shows('driver') && (
            <Picker
              label="Driver"
              value={filters.driver}
              disabled={loading}
              allLabel="Every driver"
              onChange={(value) => apply({ driver: value })}
              options={filterOptions.drivers.map((driver) => ({
                value: driver.id,
                label: driver.staff
                  ? `${driver.staff.first_name} ${driver.staff.last_name}`.trim()
                  : (driver.licence_no ?? 'Driver'),
              }))}
            />
          )}

          {shows('status') && (
            <Picker
              label="Document status"
              value={filters.status}
              disabled={loading}
              allLabel="Any status"
              onChange={(value) => apply({ status: value })}
              options={[
                { value: 'valid', label: 'Valid' },
                { value: 'expiring_soon', label: 'Expiring soon' },
                { value: 'expired', label: 'Expired' },
              ]}
            />
          )}

          {shows('paymentStatus') && (
            <Picker
              label="Payment status"
              value={filters.paymentStatus}
              disabled={loading}
              allLabel="Every rider"
              onChange={(value) => apply({ paymentStatus: value })}
              options={[
                { value: 'paid', label: 'Fully paid' },
                { value: 'partial', label: 'Part paid' },
                { value: 'unpaid', label: 'Nothing paid' },
                { value: 'overdue', label: 'Past due date' },
              ]}
            />
          )}

          {dirty && (
            <Button variant="ghost" size="sm" disabled={loading} onClick={clear}>
              <RotateCcw className="size-4" aria-hidden /> Clear
            </Button>
          )}
        </div>
      )}

      {unavailable ? (
        <div className="rounded-none border bg-card p-6 text-sm">
          <p className="font-medium">This product does not record what the report needs.</p>
          <p className="mt-1 text-muted-foreground">
            {report.description} Nothing is hidden behind a filter here — the underlying data is
            not captured, so the report would be empty however it was run.
          </p>
        </div>
      ) : error ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive-subtle p-4 text-sm text-destructive">
          {error}
        </div>
      ) : (
        <>
          {/* ---- Highlights ---------------------------------------------- */}
          {highlights.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-fill-4">
              {highlights.map((item) => (
                <div key={item.label} className="rounded-none border bg-card px-4 py-3">
                  <p className="text-xs text-muted-foreground">{item.label}</p>
                  <p className="mt-0.5 text-xl font-semibold tabular-nums">{item.value}</p>
                </div>
              ))}
            </div>
          )}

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
                title={reportName}
                caveats={caveats}
                schoolName={schoolName}
              />
            )}
          />

          {/* ---- Totals --------------------------------------------------- */}
          {totals.length > 0 && (
            <div className="flex flex-wrap gap-x-6 gap-y-1 rounded-lg border bg-surface px-4 py-3 text-sm">
              <span className="font-medium">Totals</span>
              {totals.map((total) => (
                <span key={total.label} className="text-muted-foreground">
                  {total.label}:{' '}
                  <span className="font-medium tabular-nums text-foreground">{total.value}</span>
                </span>
              ))}
            </div>
          )}

          {/* ---- What this does not count --------------------------------- */}
          {caveats.length > 0 && (
            <div className="rounded-none border bg-card p-4 text-sm">
              <p className="flex items-center gap-1.5 font-medium">
                <Info className="size-4 text-info-strong" aria-hidden />
                How to read this
              </p>
              <ul className="mt-1.5 list-disc space-y-1 pl-5 text-muted-foreground">
                {caveats.map((caveat) => (
                  <li key={caveat}>{caveat}</li>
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
/*  Filter controls                                                            */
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
/*  Export                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * PDF, Excel and Print, all three reading the table rather than the envelope —
 * so the Columns menu and the search box mean the same thing in the file as
 * they do on screen.
 *
 * A transport column carries a `value(row)` getter rather than a plain key
 * lookup (a route name lives two joins away from the row it is shown on), so
 * the rows are projected through it before they go out. The shared bar takes
 * `key -> cell` records, which is what the workbook and the printed sheet both
 * want.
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
  columns: Column[];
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
      pageKey="transport"
      schoolName={schoolName}
      title={title}
      columns={visible.map((column) => ({
        key: column.key,
        label: column.label,
        format: column.format,
        numeric: column.numeric,
      }))}
      rows={rows.map((row) =>
        Object.fromEntries(visible.map((column) => [column.key, column.value(row)])),
      )}
      caveats={caveats}
      filenameBase={reportId}
    />
  );
}
