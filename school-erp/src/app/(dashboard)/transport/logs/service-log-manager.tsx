'use client';

import { useState, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowDown,
  ArrowUp,
  CalendarCheck,
  ChevronsUpDown,
  Download,
  Edit2,
  FileText,
  Gauge,
  IndianRupee,
  Loader2,
  MoreVertical,
  Plus,
  Search,
  Trash2,
  Wrench,
  X,
} from '@/components/icon-set';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { EmptyState } from '@/components/shared/states';
import { StatCard } from '@/components/shared/stat-card';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { notifyActionFailure } from '@/components/feedback/notice';
import {
  createServiceLog,
  updateServiceLog,
  deleteServiceLog,
  serviceDocumentLink,
} from '@/features/transport/actions';
import { useTransition } from '@/hooks/use-transition';
import { uploadTransportDocument } from '@/lib/supabase/storage';
import { downloadCsv, toCsv } from '@/lib/csv';
import { formatCurrency, formatDate } from '@/lib/format';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';

export interface ServiceLog {
  id: string;
  log_no: string | null;
  service_date: string;
  vehicle_id: string;
  vehicle: {
    id: string;
    registration_no: string;
    name: string | null;
    make_model: string | null;
  } | null;
  odometer_reading: number | null;
  service_type: string;
  cost: number;
  service_station: string;
  description: string | null;
  /** Object PATH in the private `transport-docs` bucket, not a URL (0185). */
  document_url: string | null;
  created_at?: string | null;
}

export interface VehicleOption {
  value: string;
  label: string;
  make_model: string;
  registration_no: string;
  isActive: boolean;
}

interface ServiceLogManagerProps {
  logs: ServiceLog[];
  vehicleOptions: VehicleOption[];
  /** The tenant folder every `transport-docs` object is written under (0289). */
  schoolId: string;
  canEdit: boolean;
}

const SERVICE_TYPE_PRESETS = [
  'General Servicing',
  'Oil Change',
  'Brake Repair',
  'Tyre Replacement',
  'Battery',
  'Engine Tuning',
  'AC Maintenance',
  'Electrical Work',
  'Wheel Alignment',
  'Suspension Repair',
  'Other',
];

const PERIODS = [
  { value: 'all', label: 'All time' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
  { value: 'fy', label: 'This financial year' },
] as const;

type PeriodValue = (typeof PERIODS)[number]['value'];
type SortKey = 'service_date' | 'cost' | 'odometer_reading' | 'vehicle';
type SortDir = 'asc' | 'desc';

/* -------------------------------------------------------------------------- */
/* Dates                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Local calendar day as `yyyy-MM-dd`.
 *
 * Not `toISOString().slice(0, 10)`: that converts to UTC first, so in IST every
 * date between midnight and 05:30 serialises as YESTERDAY — a bus serviced this
 * morning would be filed against the day before.
 */
function toIsoDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The earliest date a period admits, or null for "all time". */
function periodStart(period: PeriodValue): string | null {
  const now = new Date();
  if (period === 'fy') {
    // April to March, as every Indian school's books are kept.
    const year = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
    return toIsoDate(new Date(year, 3, 1));
  }
  const days = Number(period);
  if (!Number.isFinite(days)) return null;
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
  return toIsoDate(from);
}

/* -------------------------------------------------------------------------- */

/** A short, tile-sized rupee figure — paise on a KPI is noise. */
function money(value: number): string {
  return `₹${Math.round(value).toLocaleString('en-IN')}`;
}

export function ServiceLogManager({
  logs,
  vehicleOptions,
  schoolId,
  canEdit,
}: ServiceLogManagerProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  // Filters
  const [filterType, setFilterType] = useState<string>('all');
  const [filterVehicle, setFilterVehicle] = useState<string>('all');
  const [filterPeriod, setFilterPeriod] = useState<PeriodValue>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Sorting
  const [sortKey, setSortKey] = useState<SortKey>('service_date');
  const [sortDir, setSortDir] = useState<SortDir>('desc');

  // Dialog states
  const [dialogOpen, setDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [selectedLog, setSelectedLog] = useState<ServiceLog | null>(null);
  const [openingDocId, setOpeningDocId] = useState<string | null>(null);

  // Form states
  const [formLogNo, setFormLogNo] = useState('');
  const [formVehicleId, setFormVehicleId] = useState('');
  const [formServiceDate, setFormServiceDate] = useState(toIsoDate(new Date()));
  const [formServiceType, setFormServiceType] = useState('');
  const [formCustomServiceType, setFormCustomServiceType] = useState('');
  const [formCost, setFormCost] = useState('');
  const [formStation, setFormStation] = useState('');
  const [formOdometer, setFormOdometer] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formDocUrl, setFormDocUrl] = useState('');
  const [uploadingDoc, setUploadingDoc] = useState(false);

  // Distinct vehicle types (make_model) for the filter
  const vehicleTypes = useMemo(() => {
    const types = new Set<string>();
    vehicleOptions.forEach((opt) => {
      if (opt.make_model) types.add(opt.make_model);
    });
    return Array.from(types).sort();
  }, [vehicleOptions]);

  // Vehicles the type filter still admits
  const filteredVehicleOptions = useMemo(() => {
    if (filterType === 'all') return vehicleOptions;
    return vehicleOptions.filter((v) => v.make_model === filterType);
  }, [vehicleOptions, filterType]);

  /*
   * The entry form only offers buses still in service — plus, when editing,
   * whichever vehicle the row already points at, so opening an old bill does
   * not silently re-point it at a different bus on save.
   */
  const formVehicleOptions = useMemo(() => {
    return vehicleOptions.filter((v) => v.isActive || v.value === formVehicleId);
  }, [vehicleOptions, formVehicleId]);

  const filtersActive =
    filterType !== 'all' ||
    filterVehicle !== 'all' ||
    filterPeriod !== 'all' ||
    searchQuery.trim() !== '';

  const clearFilters = () => {
    setFilterType('all');
    setFilterVehicle('all');
    setFilterPeriod('all');
    setSearchQuery('');
  };

  // Filtered + sorted table list
  const filteredLogs = useMemo(() => {
    const from = periodStart(filterPeriod);
    const q = searchQuery.trim().toLowerCase();

    const rows = logs.filter((log) => {
      if (filterType !== 'all' && (log.vehicle?.make_model || '') !== filterType) return false;
      if (filterVehicle !== 'all' && log.vehicle_id !== filterVehicle) return false;
      if (from && log.service_date < from) return false;

      if (q) {
        const haystack = [
          log.vehicle?.registration_no,
          log.vehicle?.name,
          log.service_station,
          log.service_type,
          log.description,
          log.log_no,
        ];
        if (!haystack.some((field) => field?.toLowerCase().includes(q))) return false;
      }
      return true;
    });

    const direction = sortDir === 'asc' ? 1 : -1;
    return rows.sort((a, b) => {
      let diff = 0;
      if (sortKey === 'cost') {
        diff = (Number(a.cost) || 0) - (Number(b.cost) || 0);
      } else if (sortKey === 'odometer_reading') {
        // Nulls last whichever way the column is pointing — an unrecorded
        // reading is missing data, not the smallest reading on the fleet.
        const av = a.odometer_reading;
        const bv = b.odometer_reading;
        if (av == null && bv == null) diff = 0;
        else if (av == null) return 1;
        else if (bv == null) return -1;
        else diff = av - bv;
      } else if (sortKey === 'vehicle') {
        diff = (a.vehicle?.registration_no || '').localeCompare(b.vehicle?.registration_no || '');
      } else {
        diff = a.service_date.localeCompare(b.service_date);
      }
      if (diff !== 0) return diff * direction;
      // Same date, same cost — fall back to the date so the order is stable.
      return a.service_date.localeCompare(b.service_date) * -1;
    });
  }, [logs, filterType, filterVehicle, filterPeriod, searchQuery, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((dir) => (dir === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      // Money and distance are asked about biggest-first; a date, latest-first.
      setSortDir(key === 'vehicle' ? 'asc' : 'desc');
    }
  };

  /*
   * Every figure on the banner is computed over the FILTERED rows, so the tiles
   * and the table can never disagree. "Total spend ₹4.2L" above a table showing
   * one bus's ₹9,000 is the kind of number that ends up in a budget note.
   */
  const stats = useMemo(() => {
    const total = filteredLogs.reduce((sum, item) => sum + (Number(item.cost) || 0), 0);
    const count = filteredLogs.length;

    const vehicles = new Set(filteredLogs.map((l) => l.vehicle_id).filter(Boolean));

    const counts: Record<string, number> = {};
    filteredLogs.forEach((l) => {
      counts[l.service_type] = (counts[l.service_type] || 0) + 1;
    });
    let topType = '—';
    let topCount = 0;
    Object.entries(counts).forEach(([type, n]) => {
      if (n > topCount) {
        topCount = n;
        topType = type;
      }
    });

    // Independent of the sort — "latest" means latest by date, and "dearest"
    // the biggest bill, not whatever column somebody happens to have clicked.
    const latest = filteredLogs.reduce<ServiceLog | null>((newest, log) => {
      if (!newest || log.service_date > newest.service_date) return log;
      return newest;
    }, null);

    const dearest = filteredLogs.reduce<ServiceLog | null>((worst, log) => {
      if (!worst || (Number(log.cost) || 0) > (Number(worst.cost) || 0)) return log;
      return worst;
    }, null);

    return {
      total,
      count,
      vehicleCount: vehicles.size,
      average: count ? total / count : 0,
      topType,
      latest,
      dearest,
    };
  }, [filteredLogs]);

  /** The last odometer this vehicle was recorded at, for the form's hint. */
  const lastReadingForForm = useMemo(() => {
    if (!formVehicleId) return null;
    return logs
      .filter(
        (l) =>
          l.vehicle_id === formVehicleId &&
          l.odometer_reading != null &&
          l.id !== selectedLog?.id,
      )
      .reduce<ServiceLog | null>((newest, log) => {
        if (!newest || log.service_date > newest.service_date) return log;
        return newest;
      }, null);
  }, [logs, formVehicleId, selectedLog]);

  /*
   * A reading below the last one on the same bus. Flagged, never blocked: an
   * odometer that has been replaced genuinely does start again from zero, and
   * refusing the entry would leave that visit unrecorded.
   */
  const odometerLooksLow =
    formOdometer !== '' &&
    lastReadingForForm?.odometer_reading != null &&
    Number(formOdometer) < Number(lastReadingForForm.odometer_reading);

  /* ---------------------------------------------------------------------- */
  /* Add / edit                                                              */
  /* ---------------------------------------------------------------------- */

  /**
   * Next in the `SL-###` series.
   *
   * Reads the highest number already issued rather than counting the rows: with
   * `logs.length + 1`, deleting one entry hands the next one a number that is
   * already on the table.
   */
  const nextLogNo = () => {
    const highest = logs.reduce((max, log) => {
      const match = /(\d+)\s*$/.exec(log.log_no ?? '');
      const n = match ? Number(match[1]) : 0;
      return n > max ? n : max;
    }, 0);
    return `SL-${String(highest + 1).padStart(3, '0')}`;
  };

  const openAddDialog = () => {
    setSelectedLog(null);
    setFormLogNo(nextLogNo());
    setFormVehicleId(
      filterVehicle !== 'all'
        ? filterVehicle
        : vehicleOptions.find((v) => v.isActive)?.value || '',
    );
    setFormServiceDate(toIsoDate(new Date()));
    setFormServiceType('General Servicing');
    setFormCustomServiceType('');
    setFormCost('');
    setFormStation('');
    setFormOdometer('');
    setFormDescription('');
    setFormDocUrl('');
    setDialogOpen(true);
  };

  const openEditDialog = (log: ServiceLog) => {
    setSelectedLog(log);
    setFormLogNo(log.log_no || '');
    setFormVehicleId(log.vehicle_id);
    setFormServiceDate(log.service_date);
    if (SERVICE_TYPE_PRESETS.includes(log.service_type)) {
      setFormServiceType(log.service_type);
      setFormCustomServiceType('');
    } else {
      setFormServiceType('Other');
      setFormCustomServiceType(log.service_type);
    }
    setFormCost(String(log.cost ?? ''));
    setFormStation(log.service_station || '');
    setFormOdometer(log.odometer_reading != null ? String(log.odometer_reading) : '');
    setFormDescription(log.description || '');
    setFormDocUrl(log.document_url || '');
    setDialogOpen(true);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadingDoc(true);
    try {
      // The bucket is private and its policy checks the first path segment
      // against the session's school, so the real id has to go in — the literal
      // 'school' this used to pass was refused by the object policy.
      const res = await uploadTransportDocument(
        schoolId,
        'vehicle',
        formVehicleId || 'service-docs',
        file,
      );
      if (res.error) {
        toast.error(`Upload failed: ${res.error}`);
      } else if (res.path) {
        setFormDocUrl(res.path);
        toast.success('Document attached');
      }
    } catch {
      toast.error('Could not upload file.');
    } finally {
      setUploadingDoc(false);
      // Clear the picker, so re-choosing the same file still fires a change.
      e.target.value = '';
    }
  };

  const handleSave = () => {
    if (!formVehicleId) {
      toast.error('Please select a vehicle');
      return;
    }
    const finalType = formServiceType === 'Other' ? formCustomServiceType.trim() : formServiceType;
    if (!finalType) {
      toast.error('Please specify the service type');
      return;
    }
    const cost = Number(formCost);
    if (formCost === '' || !Number.isFinite(cost) || cost < 0) {
      toast.error('Enter the cost as a number, zero or more');
      return;
    }
    if (!formStation.trim()) {
      toast.error('Please enter the service station / workshop name');
      return;
    }
    const odometer = formOdometer === '' ? null : Number(formOdometer);
    if (odometer !== null && (!Number.isFinite(odometer) || odometer < 0)) {
      toast.error('Enter the odometer reading as a number, zero or more');
      return;
    }

    const logNo = formLogNo.trim();
    if (
      logNo &&
      logs.some((l) => l.id !== selectedLog?.id && (l.log_no ?? '').trim() === logNo)
    ) {
      toast.error(`Log no. ${logNo} is already on another entry`);
      return;
    }

    const payload = {
      vehicle_id: formVehicleId,
      service_date: formServiceDate,
      service_type: finalType,
      cost,
      service_station: formStation.trim(),
      log_no: logNo || null,
      odometer_reading: odometer,
      description: formDescription.trim() || null,
      document_url: formDocUrl || null,
    };

    startTransition(async () => {
      const res = selectedLog
        ? await updateServiceLog(selectedLog.id, payload)
        : await createServiceLog(payload);

      if (res.ok) {
        toast.success(selectedLog ? 'Service log updated' : 'Service log created');
        setDialogOpen(false);
        router.refresh();
      } else {
        notifyActionFailure(res, { title: 'Operation failed' });
      }
    });
  };

  const handleDelete = () => {
    if (!selectedLog) return;
    startTransition(async () => {
      const res = await deleteServiceLog(selectedLog.id);
      if (res.ok) {
        toast.success('Service log deleted');
        setDeleteDialogOpen(false);
        setSelectedLog(null);
        router.refresh();
      } else {
        notifyActionFailure(res, { title: 'Could not delete service log.' });
      }
    });
  };

  /**
   * Open a workshop invoice.
   *
   * The tab is opened on the click and pointed at the URL once it arrives —
   * a `window.open` after the await is a pop-up as far as the browser is
   * concerned, and gets blocked.
   */
  const openDocument = async (log: ServiceLog) => {
    if (!log.document_url) return;
    setOpeningDocId(log.id);
    const tab = window.open('', '_blank', 'noopener,noreferrer');
    try {
      const res = await serviceDocumentLink(log.id);
      if (res.ok && res.data?.url) {
        if (tab) tab.location.href = res.data.url;
        else window.location.assign(res.data.url);
      } else {
        tab?.close();
        toast.error(res.ok ? 'Could not open that document.' : res.error);
      }
    } catch {
      tab?.close();
      toast.error('Could not open that document.');
    } finally {
      setOpeningDocId(null);
    }
  };

  const exportCsv = () => {
    if (filteredLogs.length === 0) {
      toast.error('Nothing to export with these filters');
      return;
    }
    const csv = toCsv(
      [
        'Log no.',
        'Date',
        'Vehicle',
        'Vehicle name',
        'Odometer (km)',
        'Service type',
        'Cost',
        'Service station',
        'Description',
      ],
      filteredLogs.map((log) => [
        log.log_no ?? '',
        log.service_date,
        log.vehicle?.registration_no ?? '',
        log.vehicle?.name || log.vehicle?.make_model || '',
        log.odometer_reading ?? '',
        log.service_type,
        Number(log.cost) || 0,
        log.service_station,
        log.description ?? '',
      ]),
    );
    downloadCsv(`service-log-${toIsoDate(new Date())}.csv`, csv);
  };

  /* ---------------------------------------------------------------------- */

  const filterTypeLabel = filterType === 'all' ? 'All types' : filterType;
  const filterVehicleLabel =
    filterVehicle === 'all'
      ? 'All vehicles'
      : (vehicleOptions.find((v) => v.value === filterVehicle)?.registration_no ?? 'All vehicles');
  const filterPeriodLabel = PERIODS.find((p) => p.value === filterPeriod)?.label ?? 'All time';
  const formVehicleLabel =
    vehicleOptions.find((v) => v.value === formVehicleId)?.label ?? 'Select vehicle';

  return (
    <div className="space-y-5">
      {/* --------------------------------------------------------------- */}
      {/* What the filtered set adds up to                                 */}
      {/* --------------------------------------------------------------- */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4">
        <StatCard
          index={0}
          tone="primary"
          icon={IndianRupee}
          label={filtersActive ? 'Spend (filtered)' : 'Total spend'}
          value={money(stats.total)}
          hint={
            stats.count
              ? `${stats.count} ${stats.count === 1 ? 'visit' : 'visits'} across ${stats.vehicleCount} ${stats.vehicleCount === 1 ? 'vehicle' : 'vehicles'}`
              : 'Nothing recorded yet'
          }
        />
        <StatCard
          index={1}
          tone="info"
          icon={Wrench}
          label="Average a visit"
          value={money(stats.average)}
          hint={stats.count ? `Most often: ${stats.topType}` : 'No visits in this view'}
        />
        <StatCard
          index={2}
          tone="neutral"
          icon={Gauge}
          label="Dearest single visit"
          value={money(stats.dearest?.cost ?? 0)}
          hint={
            stats.dearest
              ? `${stats.dearest.vehicle?.registration_no ?? 'Vehicle'} · ${stats.dearest.service_type}`
              : '—'
          }
        />
        <StatCard
          index={3}
          tone="success"
          icon={CalendarCheck}
          label="Latest service"
          value={stats.latest ? formatDate(stats.latest.service_date) : '—'}
          hint={
            stats.latest
              ? `${stats.latest.vehicle?.registration_no ?? 'Vehicle'} · ${stats.latest.service_type}`
              : 'No visits in this view'
          }
        />
      </div>

      {/* --------------------------------------------------------------- */}
      {/* Toolbar                                                          */}
      {/* --------------------------------------------------------------- */}
      <div className="rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-3">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[15rem] flex-1 space-y-1">
            <Label className="eyebrow" htmlFor="service-log-search">
              Search
            </Label>
            <div className="relative">
              <Search
                className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                id="service-log-search"
                type="search"
                placeholder="Log no., registration, workshop, job or note…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-9 pl-8"
              />
            </div>
          </div>

          <div className="w-40 space-y-1">
            <Label className="eyebrow">Vehicle type</Label>
            <Select
              value={filterType}
              onValueChange={(val) => {
                setFilterType(val);
                setFilterVehicle('all');
              }}
            >
              <SelectTrigger className="h-9 w-full">
                {/* Children, not the bare `<SelectValue />` — the trigger
                    renders blank without them everywhere in this app. */}
                <SelectValue>{filterTypeLabel}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All types</SelectItem>
                {vehicleTypes.map((t) => (
                  <SelectItem key={t} value={t}>
                    {t}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="w-48 space-y-1">
            <Label className="eyebrow">Vehicle</Label>
            <Select value={filterVehicle} onValueChange={setFilterVehicle}>
              <SelectTrigger className="h-9 w-full">
                <SelectValue>{filterVehicleLabel}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All vehicles</SelectItem>
                {filteredVehicleOptions.map((v) => (
                  <SelectItem key={v.value} value={v.value}>
                    {v.label}
                    {!v.isActive && ' · retired'}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="w-44 space-y-1">
            <Label className="eyebrow">Period</Label>
            <Select
              value={filterPeriod}
              onValueChange={(val) => setFilterPeriod(val as PeriodValue)}
            >
              <SelectTrigger className="h-9 w-full">
                <SelectValue>{filterPeriodLabel}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {PERIODS.map((p) => (
                  <SelectItem key={p.value} value={p.value}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {filtersActive && (
            <Button variant="ghost" size="sm" onClick={clearFilters} className="h-9">
              <X className="size-3.5" aria-hidden /> Clear
            </Button>
          )}

          <div className="ms-auto flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={exportCsv} className="h-9">
              <Download className="size-3.5" aria-hidden /> Export
            </Button>
            {canEdit && (
              <Button size="sm" onClick={openAddDialog} className="h-9">
                <Plus className="size-4" aria-hidden /> Add service log
              </Button>
            )}
          </div>
        </div>

        {filtersActive && logs.length > 0 && (
          <p className="mt-2.5 border-t border-border pt-2.5 text-xs text-muted-foreground">
            Showing <span className="font-medium text-foreground">{filteredLogs.length}</span> of{' '}
            {logs.length} records.
          </p>
        )}
      </div>

      {/* --------------------------------------------------------------- */}
      {/* The register                                                     */}
      {/* --------------------------------------------------------------- */}
      {filteredLogs.length === 0 ? (
        <EmptyState
          icon={Wrench}
          title={logs.length === 0 ? 'No service has been logged yet' : 'Nothing matches these filters'}
          description={
            logs.length === 0
              ? 'Record each workshop visit as it happens — the job, the bill, the odometer it was done at and the invoice. That history is what a renewal quote, a resale value and a breakdown enquiry are all argued from.'
              : 'No workshop visit in this view. Widen the period or clear the filters to see the rest of the register.'
          }
          action={
            logs.length === 0 ? (
              canEdit ? (
                <Button size="sm" onClick={openAddDialog}>
                  <Plus className="size-4" aria-hidden /> Add service log
                </Button>
              ) : undefined
            ) : (
              <Button variant="outline" size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            )
          }
        />
      ) : (
        <div className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
          <div className="max-h-[36rem] overflow-auto">
            <table className="w-full border-collapse text-sm">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-border bg-surface">
                  <SortableHead
                    label="Date"
                    sortKey="service_date"
                    activeKey={sortKey}
                    dir={sortDir}
                    onSort={toggleSort}
                  />
                  <SortableHead
                    label="Vehicle"
                    sortKey="vehicle"
                    activeKey={sortKey}
                    dir={sortDir}
                    onSort={toggleSort}
                  />
                  <th className="px-3 py-2 text-left">
                    <span className="eyebrow">Job</span>
                  </th>
                  <SortableHead
                    label="Odometer"
                    sortKey="odometer_reading"
                    activeKey={sortKey}
                    dir={sortDir}
                    onSort={toggleSort}
                    align="right"
                  />
                  <th className="px-3 py-2 text-left">
                    <span className="eyebrow">Workshop</span>
                  </th>
                  <SortableHead
                    label="Cost"
                    sortKey="cost"
                    activeKey={sortKey}
                    dir={sortDir}
                    onSort={toggleSort}
                    align="right"
                  />
                  <th className="px-3 py-2 text-center">
                    <span className="eyebrow">Invoice</span>
                  </th>
                  {canEdit && <th className="w-10 px-3 py-2" />}
                </tr>
              </thead>

              <tbody>
                {filteredLogs.map((row) => (
                  <tr
                    key={row.id}
                    className="border-b border-border align-top transition-colors last:border-0 hover:bg-surface/70"
                  >
                    {/* Date, with the log number under it — one column for
                        "which entry is this", instead of two. */}
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className="block font-medium text-foreground">
                        {formatDate(row.service_date)}
                      </span>
                      {row.log_no && (
                        <span className="block font-mono text-xs text-muted-foreground">
                          {row.log_no}
                        </span>
                      )}
                    </td>

                    {/* Vehicle */}
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className="block font-mono font-medium text-foreground">
                        {row.vehicle?.registration_no || '—'}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {row.vehicle?.name || row.vehicle?.make_model || 'Bus'}
                      </span>
                    </td>

                    {/* Job — type, and what was actually done beneath it */}
                    <td className="max-w-[22rem] px-3 py-2.5">
                      <Badge variant="secondary">{row.service_type}</Badge>
                      {row.description && (
                        <span
                          className="mt-1 block truncate text-xs text-muted-foreground"
                          title={row.description}
                        >
                          {row.description}
                        </span>
                      )}
                    </td>

                    {/* Odometer */}
                    <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums">
                      {row.odometer_reading != null ? (
                        <>
                          {Number(row.odometer_reading).toLocaleString('en-IN')}
                          <span className="text-xs text-muted-foreground"> km</span>
                        </>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>

                    {/* Workshop */}
                    <td className="max-w-[14rem] px-3 py-2.5">
                      <span className="block truncate" title={row.service_station || ''}>
                        {row.service_station || '—'}
                      </span>
                    </td>

                    {/* Cost */}
                    <td className="px-3 py-2.5 text-right font-medium whitespace-nowrap tabular-nums">
                      {formatCurrency(Number(row.cost) || 0)}
                    </td>

                    {/* Invoice — signed on click, never linked directly */}
                    <td className="px-3 py-2.5 text-center">
                      {row.document_url ? (
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => openDocument(row)}
                          disabled={openingDocId === row.id}
                          className="text-primary-strong"
                        >
                          {openingDocId === row.id ? (
                            <Loader2 className="size-3 animate-spin" aria-hidden />
                          ) : (
                            <FileText className="size-3" aria-hidden />
                          )}
                          View
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>

                    {/* Row actions */}
                    {canEdit && (
                      <td className="px-3 py-2.5 text-right">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon-sm" aria-label="Row actions">
                              <MoreVertical className="size-4" aria-hidden />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => openEditDialog(row)}>
                              <Edit2 className="size-3.5" aria-hidden /> Edit
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={() => {
                                setSelectedLog(row);
                                setDeleteDialogOpen(true);
                              }}
                              className="text-destructive focus:text-destructive"
                            >
                              <Trash2 className="size-3.5" aria-hidden /> Delete
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>

              {/* The column the office actually adds up, added up. */}
              <tfoot className="sticky bottom-0">
                <tr className="border-t border-border bg-surface">
                  <td className="px-3 py-2 text-xs font-medium" colSpan={5}>
                    {filteredLogs.length === 1 ? '1 visit' : `${filteredLogs.length} visits`}
                    {filtersActive && ' in this view'}
                  </td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums">
                    {formatCurrency(stats.total)}
                  </td>
                  <td colSpan={canEdit ? 2 : 1} />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------- */}
      {/* Add / edit                                                       */}
      {/* --------------------------------------------------------------- */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{selectedLog ? 'Edit service log' : 'Add service log'}</DialogTitle>
            <DialogDescription>
              One entry per workshop visit: which bus went in, what was done, what it cost and the
              invoice that proves it.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 py-1 sm:grid-cols-2">
            {/* Vehicle */}
            <div className="space-y-1.5 sm:col-span-2">
              <Label>Vehicle *</Label>
              <Select value={formVehicleId} onValueChange={setFormVehicleId}>
                <SelectTrigger className="w-full">
                  <SelectValue>{formVehicleLabel}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {formVehicleOptions.map((v) => (
                    <SelectItem key={v.value} value={v.value}>
                      {v.label}
                      {!v.isActive && ' · retired'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Date */}
            <div className="space-y-1.5">
              <Label htmlFor="sl-date">Service date *</Label>
              <Input
                id="sl-date"
                type="date"
                max={toIsoDate(new Date())}
                value={formServiceDate}
                onChange={(e) => setFormServiceDate(e.target.value)}
              />
            </div>

            {/* Log no */}
            <div className="space-y-1.5">
              <Label htmlFor="sl-no">Log no.</Label>
              <Input
                id="sl-no"
                type="text"
                placeholder="e.g. SL-001"
                value={formLogNo}
                onChange={(e) => setFormLogNo(e.target.value)}
                className="font-mono"
              />
            </div>

            {/* Type of service */}
            <div
              className={cn('space-y-1.5', formServiceType !== 'Other' && 'sm:col-span-2')}
            >
              <Label>Type of service *</Label>
              <Select value={formServiceType} onValueChange={setFormServiceType}>
                <SelectTrigger className="w-full">
                  <SelectValue>{formServiceType || 'Select service type'}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {SERVICE_TYPE_PRESETS.map((t) => (
                    <SelectItem key={t} value={t}>
                      {t}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {formServiceType === 'Other' && (
              <div className="space-y-1.5">
                <Label htmlFor="sl-custom">Describe the job *</Label>
                <Input
                  id="sl-custom"
                  type="text"
                  placeholder="e.g. Gearbox overhaul"
                  value={formCustomServiceType}
                  onChange={(e) => setFormCustomServiceType(e.target.value)}
                />
              </div>
            )}

            {/* Cost */}
            <div className="space-y-1.5">
              <Label htmlFor="sl-cost">Cost (₹) *</Label>
              <Input
                id="sl-cost"
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                placeholder="0.00"
                value={formCost}
                onChange={(e) => setFormCost(e.target.value)}
              />
            </div>

            {/* Odometer */}
            <div className="space-y-1.5">
              <Label htmlFor="sl-odo">Odometer (km)</Label>
              <Input
                id="sl-odo"
                type="number"
                min={0}
                step="1"
                inputMode="numeric"
                placeholder="e.g. 12222"
                value={formOdometer}
                onChange={(e) => setFormOdometer(e.target.value)}
              />
              {/* The reading a keying slip shows up against — a number lower
                  than the last one on the same bus is almost always a typo, and
                  saying so beats recolouring a line nobody was reading. */}
              {lastReadingForForm?.odometer_reading != null &&
                (odometerLooksLow ? (
                  <p className="text-xs font-medium text-warning-strong">
                    Lower than the last reading on this vehicle —{' '}
                    {Number(lastReadingForForm.odometer_reading).toLocaleString('en-IN')} km on{' '}
                    {formatDate(lastReadingForForm.service_date)}. Saved as typed.
                  </p>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Last recorded{' '}
                    {Number(lastReadingForForm.odometer_reading).toLocaleString('en-IN')} km on{' '}
                    {formatDate(lastReadingForForm.service_date)}
                  </p>
                ))}
            </div>

            {/* Workshop */}
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="sl-station">Service station / workshop *</Label>
              <Input
                id="sl-station"
                type="text"
                placeholder="e.g. CBE Service Station / TVS Workshop"
                value={formStation}
                onChange={(e) => setFormStation(e.target.value)}
              />
            </div>

            {/* Description */}
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="sl-desc">What was done</Label>
              <Textarea
                id="sl-desc"
                placeholder="Work carried out, parts replaced, anything flagged for next time…"
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
                rows={3}
                className="resize-none"
              />
            </div>

            {/* Invoice */}
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="sl-doc">Invoice / receipt</Label>
              {formDocUrl ? (
                <div className="flex items-center justify-between gap-3 rounded-md border border-border bg-surface px-3 py-2">
                  <span className="flex min-w-0 items-center gap-2 text-sm">
                    <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="truncate">{formDocUrl.split('/').pop()}</span>
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => setFormDocUrl('')}
                    className="text-destructive"
                  >
                    Remove
                  </Button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <Input
                    id="sl-doc"
                    type="file"
                    accept="image/*,.pdf"
                    onChange={handleFileUpload}
                    className="cursor-pointer"
                    disabled={uploadingDoc}
                  />
                  {uploadingDoc && (
                    <Loader2 className="size-4 shrink-0 animate-spin text-primary-strong" aria-hidden />
                  )}
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                Kept in the school&apos;s private document store; the link is minted fresh each time
                somebody opens it.
              </p>
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDialogOpen(false)}
              disabled={isPending}
            >
              Cancel
            </Button>
            <Button onClick={handleSave} disabled={isPending || uploadingDoc}>
              {isPending && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
              {selectedLog ? 'Save changes' : 'Create entry'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteDialogOpen}
        onOpenChange={setDeleteDialogOpen}
        title="Delete service log"
        description={
          selectedLog
            ? `This removes the ${selectedLog.service_type.toLowerCase()} entry for ${
                selectedLog.vehicle?.registration_no ?? 'this vehicle'
              } on ${formatDate(selectedLog.service_date)}, worth ${formatCurrency(
                Number(selectedLog.cost) || 0,
              )}. It cannot be undone.`
            : 'This cannot be undone.'
        }
        confirmLabel="Delete"
        destructive
        onConfirm={handleDelete}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * A column head that sorts. The arrow only appears on the active column —
 * three arrows pointing in three directions is a header nobody can read.
 */
function SortableHead({
  label,
  sortKey,
  activeKey,
  dir,
  onSort,
  align = 'left',
}: {
  label: string;
  sortKey: SortKey;
  activeKey: SortKey;
  dir: SortDir;
  onSort: (key: SortKey) => void;
  align?: 'left' | 'right';
}) {
  const active = activeKey === sortKey;
  const Icon = !active ? ChevronsUpDown : dir === 'asc' ? ArrowUp : ArrowDown;

  return (
    <th
      className={cn('px-3 py-2', align === 'right' ? 'text-right' : 'text-left')}
      aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={cn(
          'inline-flex items-center gap-1 rounded-sm transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          align === 'right' && 'flex-row-reverse',
        )}
      >
        <span className={cn('eyebrow', active && 'text-foreground')}>{label}</span>
        <Icon
          className={cn('size-3', active ? 'text-foreground' : 'text-muted-foreground/50')}
          aria-hidden
        />
      </button>
    </th>
  );
}
