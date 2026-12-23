'use client';

import { useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Banknote,
  Bus,
  Calendar,
  Droplet,
  Edit2,
  Eye,
  FileText,
  Fuel,
  Gauge,
  Info,
  Loader2,
  MoreVertical,
  Paperclip,
  Plus,
  Route as RouteIcon,
  Search,
  Trash2,
  UploadCloud,
  X,
} from '@/components/icon-set';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { ShowMoreRows, useRowBatches } from '@/components/shared/row-batches';
import { EmptyState } from '@/components/shared/states';
import { StatCard } from '@/components/shared/stat-card';
import { notifyActionFailure } from '@/components/feedback/notice';
import { ExportCsvButton } from '@/features/fees/export-csv-button';
import {
  createFuelLog,
  deleteFuelLog,
  fuelReceiptLink,
  updateFuelLog,
} from '@/features/transport/actions';
import { useTransition } from '@/hooks/use-transition';
import { uploadTransportDocument } from '@/lib/supabase/storage';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

export interface FuelLog {
  id: string;
  vehicle_id: string;
  fueling_date: string;
  bill_no: string | null;
  vehicle: {
    id: string;
    registration_no: string;
    name: string;
    make_model: string;
  } | null;
  odometer_reading: number | null;
  fuel_quantity: number;
  fuel_cost: number;
  refill_station: string;
  not_documented: boolean;
  receipt_url?: string | null;
}

interface VehicleOption {
  value: string;
  label: string;
  registration_no: string;
  make_model: string;
}

interface FuelLogManagerProps {
  logs: FuelLog[];
  vehicleOptions: VehicleOption[];
  /** The tenant folder every `transport-docs` object is written under (0289). */
  schoolId: string;
  /** Today in the school's timezone, read on the server — never from the render. */
  today: string;
  canEdit: boolean;
}

/** A log row with the numbers this screen works out rather than stores. */
interface FuelRow extends FuelLog {
  /** Kilometres per litre, tank to tank. Null on the first fill of a vehicle. */
  mileage: number | null;
  /** Distance since the previous fill, in km. */
  distance: number | null;
  /** What the fuel cost per litre on this bill. */
  rate: number | null;
  /** True when the odometer went backwards — a typo, or a replaced cluster. */
  odometerBack: boolean;
}

type SortKey =
  | 'fueling_date'
  | 'vehicle'
  | 'odometer_reading'
  | 'fuel_quantity'
  | 'fuel_cost'
  | 'rate'
  | 'mileage';

const PERIODS = [
  { value: 'all', label: 'All time' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
  { value: 'month', label: 'This month' },
  { value: 'fy', label: 'This financial year' },
  { value: 'custom', label: 'Custom range' },
] as const;

type Period = (typeof PERIODS)[number]['value'];

const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;

/** `n` days before an ISO date, without dragging a timezone into it. */
function shiftDays(iso: string, days: number): string {
  const at = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(at)) return iso;
  return new Date(at + days * 86_400_000).toISOString().slice(0, 10);
}

/** April to March — the year a school's accounts actually run on. */
function financialYearStart(iso: string): string {
  const year = Number(iso.slice(0, 4));
  const month = Number(iso.slice(5, 7));
  return `${month >= 4 ? year : year - 1}-04-01`;
}

function money(value: number, fractionDigits = 2): string {
  return value.toLocaleString('en-IN', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
}

function litres(value: number): string {
  return value.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

/**
 * A column heading that sorts. Lives out here because a component declared
 * inside the render is a new type on every pass — React throws the old subtree
 * away and the header loses focus mid-click.
 */
function SortHeader({
  label,
  sortBy,
  activeKey,
  direction,
  onSort,
  align = 'left',
}: {
  label: string;
  sortBy: SortKey;
  activeKey: SortKey;
  direction: 'asc' | 'desc';
  onSort: (key: SortKey) => void;
  align?: 'left' | 'right';
}) {
  const active = activeKey === sortBy;

  return (
    <th
      aria-sort={active ? (direction === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={cn('px-4 py-3 font-semibold', align === 'right' && 'text-right')}
    >
      <button
        type="button"
        onClick={() => onSort(sortBy)}
        className={cn(
          'inline-flex items-center gap-1.5 rounded-sm transition-colors hover:text-foreground',
          active && 'text-foreground',
          align === 'right' && 'flex-row-reverse',
        )}
      >
        {label}
        {!active ? (
          <ArrowUpDown className="size-3 opacity-40" aria-hidden />
        ) : direction === 'asc' ? (
          <ArrowUp className="size-3" aria-hidden />
        ) : (
          <ArrowDown className="size-3" aria-hidden />
        )}
      </button>
    </th>
  );
}

export function FuelLogManager({
  logs,
  vehicleOptions,
  schoolId,
  today,
  canEdit,
}: FuelLogManagerProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  /* ── Filters ───────────────────────────────────────────────────────────── */
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState('all');
  const [filterVehicle, setFilterVehicle] = useState('all');
  const [period, setPeriod] = useState<Period>('all');
  const [fromDate, setFromDate] = useState(shiftDays(today, -30));
  const [toDate, setToDate] = useState(today);
  const [sortKey, setSortKey] = useState<SortKey>('fueling_date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  /* ── Dialogs ───────────────────────────────────────────────────────────── */
  const [entryDialogOpen, setEntryDialogOpen] = useState(false);
  const [detailLog, setDetailLog] = useState<FuelRow | null>(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [selectedLog, setSelectedLog] = useState<FuelLog | null>(null);
  const [openingReceiptId, setOpeningReceiptId] = useState<string | null>(null);

  /* ── Entry form ────────────────────────────────────────────────────────── */
  const [formVehicleId, setFormVehicleId] = useState('');
  const [formQuantity, setFormQuantity] = useState('');
  const [formCost, setFormCost] = useState('');
  const [formDate, setFormDate] = useState(today);
  const [formStation, setFormStation] = useState('');
  const [formOdometer, setFormOdometer] = useState('');
  const [formBillNo, setFormBillNo] = useState('');
  const [formNotDocumented, setFormNotDocumented] = useState(false);
  const [formReceiptPath, setFormReceiptPath] = useState<string | null>(null);
  const [formReceiptName, setFormReceiptName] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const vehicleTypes = useMemo(() => {
    const types = new Set<string>();
    vehicleOptions.forEach((opt) => opt.make_model && types.add(opt.make_model));
    return Array.from(types).sort();
  }, [vehicleOptions]);

  const filteredVehicleOptions = useMemo(
    () =>
      filterType === 'all'
        ? vehicleOptions
        : vehicleOptions.filter((v) => v.make_model === filterType),
    [vehicleOptions, filterType],
  );

  /** Stations already used, so the same pump is spelt one way in the ledger. */
  const stationSuggestions = useMemo(
    () => Array.from(new Set(logs.map((l) => l.refill_station).filter(Boolean))).sort(),
    [logs],
  );

  /* ------------------------------------------------------------------------
   * Mileage is worked out over the WHOLE history of a vehicle, before any
   * filter runs. Narrow the range first and the first row on screen loses the
   * fill it should have been measured against — the number would change
   * depending on what you were looking at, which is worse than not having it.
   * ---------------------------------------------------------------------- */
  const rows = useMemo<FuelRow[]>(() => {
    const byVehicle: Record<string, FuelLog[]> = {};
    logs.forEach((log) => {
      if (!log.vehicle_id) return;
      (byVehicle[log.vehicle_id] ??= []).push(log);
    });

    const derived = new Map<
      string,
      { mileage: number | null; distance: number | null; back: boolean }
    >();
    Object.values(byVehicle).forEach((vLogs) => {
      const chronological = [...vLogs].sort((a, b) => a.fueling_date.localeCompare(b.fueling_date));

      chronological.forEach((current, index) => {
        const previous = index > 0 ? chronological[index - 1] : null;
        if (
          current.odometer_reading === null ||
          !previous ||
          previous.odometer_reading === null ||
          Number(previous.fuel_quantity) <= 0
        ) {
          derived.set(current.id, {
            mileage: null,
            distance: null,
            back: false,
          });
          return;
        }

        const distance = Number(current.odometer_reading) - Number(previous.odometer_reading);
        derived.set(current.id, {
          mileage: distance > 0 ? distance / Number(previous.fuel_quantity) : null,
          distance: distance > 0 ? distance : null,
          back: distance < 0,
        });
      });
    });

    return logs.map((log) => {
      const d = derived.get(log.id);
      const quantity = Number(log.fuel_quantity) || 0;
      return {
        ...log,
        mileage: d?.mileage ?? null,
        distance: d?.distance ?? null,
        odometerBack: d?.back ?? false,
        rate: quantity > 0 ? Number(log.fuel_cost) / quantity : null,
      };
    });
  }, [logs]);

  const range = useMemo(() => {
    switch (period) {
      case '30':
        return { from: shiftDays(today, -29), to: today };
      case '90':
        return { from: shiftDays(today, -89), to: today };
      case 'month':
        return { from: `${today.slice(0, 7)}-01`, to: today };
      case 'fy':
        return { from: financialYearStart(today), to: today };
      case 'custom':
        return { from: fromDate, to: toDate };
      default:
        return null;
    }
  }, [period, today, fromDate, toDate]);

  const filteredLogs = useMemo(() => {
    const needle = search.trim().toLowerCase();

    const matched = rows.filter((log) => {
      if (filterVehicle !== 'all' && log.vehicle_id !== filterVehicle) return false;
      if (filterType !== 'all' && log.vehicle?.make_model !== filterType) return false;
      if (range && (log.fueling_date < range.from || log.fueling_date > range.to)) return false;
      if (!needle) return true;
      return [
        log.bill_no,
        log.refill_station,
        log.vehicle?.registration_no,
        log.vehicle?.name,
        log.vehicle?.make_model,
      ]
        .filter(Boolean)
        .some((field) => String(field).toLowerCase().includes(needle));
    });

    const direction = sortDir === 'asc' ? 1 : -1;
    return [...matched].sort((a, b) => {
      const compare = (() => {
        switch (sortKey) {
          case 'vehicle':
            return (a.vehicle?.registration_no ?? '').localeCompare(
              b.vehicle?.registration_no ?? '',
            );
          case 'odometer_reading':
            return Number(a.odometer_reading ?? -1) - Number(b.odometer_reading ?? -1);
          case 'fuel_quantity':
            return Number(a.fuel_quantity) - Number(b.fuel_quantity);
          case 'fuel_cost':
            return Number(a.fuel_cost) - Number(b.fuel_cost);
          case 'rate':
            return (a.rate ?? -1) - (b.rate ?? -1);
          case 'mileage':
            return (a.mileage ?? -1) - (b.mileage ?? -1);
          default:
            return a.fueling_date.localeCompare(b.fueling_date);
        }
      })();
      // A tie between two fills on the same day still has to be stable, or the
      // list reshuffles every time the component re-renders.
      return compare !== 0 ? compare * direction : a.id.localeCompare(b.id);
    });
  }, [rows, search, filterVehicle, filterType, range, sortKey, sortDir]);

  /** The tiles describe what is on screen, not the whole table. */
  const totals = useMemo(() => {
    const spend = filteredLogs.reduce((sum, l) => sum + Number(l.fuel_cost || 0), 0);
    const quantity = filteredLogs.reduce((sum, l) => sum + Number(l.fuel_quantity || 0), 0);
    const measured = filteredLogs.filter((l) => l.mileage !== null);
    const distance = measured.reduce((sum, l) => sum + (l.distance ?? 0), 0);
    // Litres that actually burned over that distance — the tank before each
    // measured fill — not every litre bought in the window.
    const burned = measured.reduce((sum, l) => sum + (l.distance ?? 0) / (l.mileage || 1), 0);

    return {
      spend,
      quantity,
      fills: filteredLogs.length,
      rate: quantity > 0 ? spend / quantity : null,
      mileage: burned > 0 ? distance / burned : null,
      distance,
      undocumented: filteredLogs.filter((l) => l.not_documented || (!l.receipt_url && !l.bill_no))
        .length,
    };
  }, [filteredLogs]);

  /* Drawn a batch at a time — see `useRowBatches`. Totals, the per-vehicle tab
     and the CSV still read `filteredLogs`, all of it. */
  const ledger = useRowBatches(filteredLogs);

  /** One line per bus: what it drank, what it cost, how far it went. */
  const byVehicle = useMemo(() => {
    const map = new Map<
      string,
      {
        id: string;
        registration: string;
        model: string;
        fills: number;
        quantity: number;
        spend: number;
        distance: number;
        burned: number;
        lastFill: string;
        lastOdometer: number | null;
      }
    >();

    filteredLogs.forEach((log) => {
      const key = log.vehicle_id;
      const entry = map.get(key) ?? {
        id: key,
        registration: log.vehicle?.registration_no ?? '—',
        model: log.vehicle?.make_model || log.vehicle?.name || 'Bus',
        fills: 0,
        quantity: 0,
        spend: 0,
        distance: 0,
        burned: 0,
        lastFill: log.fueling_date,
        lastOdometer: log.odometer_reading,
      };

      entry.fills += 1;
      entry.quantity += Number(log.fuel_quantity || 0);
      entry.spend += Number(log.fuel_cost || 0);
      if (log.mileage !== null && log.distance !== null) {
        entry.distance += log.distance;
        entry.burned += log.distance / log.mileage;
      }
      if (log.fueling_date >= entry.lastFill) {
        entry.lastFill = log.fueling_date;
        entry.lastOdometer = log.odometer_reading;
      }
      map.set(key, entry);
    });

    return Array.from(map.values()).sort((a, b) => b.spend - a.spend);
  }, [filteredLogs]);

  /** The last odometer on record for a vehicle, so the form can sanity-check. */
  const lastReadingFor = useMemo(() => {
    const map = new Map<string, { odometer: number; date: string }>();
    logs.forEach((log) => {
      if (log.odometer_reading === null) return;
      const current = map.get(log.vehicle_id);
      if (!current || log.fueling_date > current.date) {
        map.set(log.vehicle_id, {
          odometer: Number(log.odometer_reading),
          date: log.fueling_date,
        });
      }
    });
    return map;
  }, [logs]);

  const activeFilters =
    (search.trim() ? 1 : 0) +
    (filterType === 'all' ? 0 : 1) +
    (filterVehicle === 'all' ? 0 : 1) +
    (period === 'all' ? 0 : 1);

  function resetFilters() {
    setSearch('');
    setFilterType('all');
    setFilterVehicle('all');
    setPeriod('all');
  }

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((dir) => (dir === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      // Money, litres and dates are read newest/largest first; a name is not.
      setSortDir(key === 'vehicle' ? 'asc' : 'desc');
    }
  }

  /* ── Form plumbing ─────────────────────────────────────────────────────── */
  function handleOpenAdd() {
    setSelectedLog(null);
    setFormVehicleId(filterVehicle !== 'all' ? filterVehicle : vehicleOptions[0]?.value || '');
    setFormQuantity('');
    setFormCost('');
    setFormDate(today);
    setFormStation('');
    setFormOdometer('');
    setFormBillNo('');
    setFormNotDocumented(false);
    setFormReceiptPath(null);
    setFormReceiptName(null);
    setEntryDialogOpen(true);
  }

  function handleOpenEdit(log: FuelLog) {
    setSelectedLog(log);
    setFormVehicleId(log.vehicle_id);
    setFormQuantity(String(log.fuel_quantity));
    setFormCost(String(log.fuel_cost));
    setFormDate(log.fueling_date);
    setFormStation(log.refill_station);
    setFormOdometer(log.odometer_reading !== null ? String(log.odometer_reading) : '');
    setFormBillNo(log.bill_no || '');
    setFormNotDocumented(log.not_documented);
    setFormReceiptPath(log.receipt_url || null);
    setFormReceiptName(log.receipt_url ? 'Receipt on file' : null);
    setEntryDialogOpen(true);
  }

  async function handleFile(file: File | undefined | null) {
    if (!file) return;
    if (file.size > MAX_RECEIPT_BYTES) {
      toast.error('That file is over 5MB. Attach a smaller scan.');
      return;
    }

    setUploading(true);
    try {
      const res = await uploadTransportDocument(
        schoolId,
        'vehicle',
        formVehicleId || 'fuel-receipts',
        file,
      );
      if (res.error) {
        toast.error(`Upload failed: ${res.error}`);
        return;
      }
      setFormReceiptPath(res.path);
      setFormReceiptName(file.name);
      setFormNotDocumented(false);
      toast.success('Receipt attached.');
    } catch {
      toast.error('That file could not be uploaded.');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function openReceipt(log: FuelLog) {
    setOpeningReceiptId(log.id);
    const res = await fuelReceiptLink(log.id);
    setOpeningReceiptId(null);
    if (!res.ok) {
      notifyActionFailure(res, { title: 'That receipt could not be opened.' });
      return;
    }
    window.open(res.data.url, '_blank', 'noopener,noreferrer');
  }

  const formQuantityNum = Number(formQuantity);
  const formCostNum = Number(formCost);
  const formRate = formQuantityNum > 0 && formCostNum > 0 ? formCostNum / formQuantityNum : null;
  const lastReading = lastReadingFor.get(formVehicleId);
  const odometerWarning =
    lastReading &&
    formOdometer !== '' &&
    Number(formOdometer) < lastReading.odometer &&
    formDate >= lastReading.date &&
    selectedLog?.odometer_reading !== Number(formOdometer);

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!formVehicleId) return toast.error('Select a vehicle.');
    if (!formQuantity || formQuantityNum <= 0) return toast.error('Enter a valid fuel quantity.');
    if (!formCost || formCostNum < 0) return toast.error('Enter a valid fuel cost.');
    if (!formStation.trim()) return toast.error('Enter the refill station name.');

    startTransition(async () => {
      const payload = {
        vehicle_id: formVehicleId,
        fuel_quantity: formQuantityNum,
        fuel_cost: formCostNum,
        fueling_date: formDate,
        refill_station: formStation.trim(),
        odometer_reading: formOdometer ? Number(formOdometer) : null,
        bill_no: formBillNo.trim() || null,
        not_documented: formNotDocumented,
        receipt_url: formReceiptPath,
      };

      const res = selectedLog
        ? await updateFuelLog(selectedLog.id, payload)
        : await createFuelLog(payload);

      if (res.ok) {
        toast.success(selectedLog ? 'Fuel log updated.' : 'Fuel log recorded.');
        setEntryDialogOpen(false);
        router.refresh();
      } else {
        notifyActionFailure(res, { title: 'That fuel log could not be saved.' });
      }
    });
  }

  function handleDeleteConfirm() {
    if (!selectedLog) return;
    startTransition(async () => {
      const res = await deleteFuelLog(selectedLog.id);
      if (res.ok) {
        toast.success('Fuel log deleted.');
        setDeleteDialogOpen(false);
        router.refresh();
      } else {
        notifyActionFailure(res, { title: 'That fuel log could not be deleted.' });
      }
    });
  }

  const csvRows = filteredLogs.map((log) => [
    log.fueling_date,
    log.bill_no ?? '',
    log.vehicle?.registration_no ?? '',
    log.vehicle?.make_model ?? '',
    log.odometer_reading ?? '',
    Number(log.fuel_quantity),
    Number(log.fuel_cost),
    log.rate !== null ? Number(log.rate.toFixed(2)) : '',
    log.mileage !== null ? Number(log.mileage.toFixed(2)) : '',
    log.refill_station,
    log.receipt_url ? 'Attached' : log.not_documented ? 'Not documented' : '',
  ]);

  return (
    <div className="space-y-5">
      {/* ── 1. What the filtered window adds up to ─────────────────────────── */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4">
        <StatCard
          index={0}
          tone="primary"
          icon={Banknote}
          label="Fuel spend"
          value={`₹${money(totals.spend, 0)}`}
          hint={`${totals.fills} ${totals.fills === 1 ? 'fill' : 'fills'} in view`}
        />
        <StatCard
          index={1}
          tone="info"
          icon={Droplet}
          label="Fuel filled"
          value={`${litres(totals.quantity)} L`}
          hint={totals.rate !== null ? `₹${money(totals.rate)} average per litre` : 'No litres yet'}
        />
        <StatCard
          index={2}
          tone="success"
          icon={Gauge}
          label="Fleet mileage"
          value={totals.mileage !== null ? `${totals.mileage.toFixed(2)} km/L` : '—'}
          hint={
            totals.distance > 0
              ? `Over ${totals.distance.toLocaleString('en-IN')} km measured`
              : 'Needs two fills with odometer readings'
          }
        />
        <StatCard
          index={3}
          tone={totals.undocumented > 0 ? 'warning' : 'neutral'}
          icon={Paperclip}
          label="Bills missing"
          value={totals.undocumented}
          hint={
            totals.undocumented > 0
              ? 'Entries with no receipt and no bill number'
              : 'Every entry is documented'
          }
        />
      </div>

      {/* ── 2. Filters and the things you do to the list ───────────────────── */}
      <div className="rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[13rem] flex-1 space-y-1.5">
            <Label className="eyebrow" htmlFor="fuel-search">
              Search
            </Label>
            <div className="relative">
              <Search
                className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                id="fuel-search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Bill no, station or vehicle…"
                className="h-9 pl-8 text-sm"
              />
            </div>
          </div>

          <div className="w-40 space-y-1.5">
            <Label className="eyebrow">Vehicle type</Label>
            <Select
              value={filterType}
              onValueChange={(val) => {
                setFilterType(val);
                setFilterVehicle('all');
              }}
            >
              <SelectTrigger className="h-9 text-sm">
                <SelectValue>{filterType === 'all' ? 'All types' : filterType}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All types</SelectItem>
                {vehicleTypes.map((type) => (
                  <SelectItem key={type} value={type}>
                    {type}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="w-52 space-y-1.5">
            <Label className="eyebrow">Vehicle</Label>
            <Select value={filterVehicle} onValueChange={setFilterVehicle}>
              <SelectTrigger className="h-9 text-sm">
                <SelectValue>
                  {filterVehicle === 'all'
                    ? 'All vehicles'
                    : (vehicleOptions.find((v) => v.value === filterVehicle)?.registration_no ??
                      'All vehicles')}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All vehicles</SelectItem>
                {filteredVehicleOptions.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="w-44 space-y-1.5">
            <Label className="eyebrow">Period</Label>
            <Select value={period} onValueChange={(val) => setPeriod(val as Period)}>
              <SelectTrigger className="h-9 text-sm">
                <SelectValue>
                  {PERIODS.find((p) => p.value === period)?.label ?? 'All time'}
                </SelectValue>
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

          {period === 'custom' && (
            <div className="flex items-end gap-2">
              <div className="space-y-1.5">
                <Label className="eyebrow" htmlFor="fuel-from">
                  From
                </Label>
                <Input
                  id="fuel-from"
                  type="date"
                  value={fromDate}
                  max={toDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="h-9 w-36 text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="eyebrow" htmlFor="fuel-to">
                  To
                </Label>
                <Input
                  id="fuel-to"
                  type="date"
                  value={toDate}
                  min={fromDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="h-9 w-36 text-sm"
                />
              </div>
            </div>
          )}

          {/* Export is a shared size="sm" button; on this row the filters and
              Add fuel entry are h-9, so it is lifted to match. */}
          <div className="ml-auto flex items-center gap-2 [&>button]:h-9">
            <ExportCsvButton
              filename="fuel-log"
              headers={[
                'Date',
                'Bill no',
                'Vehicle',
                'Type',
                'Odometer (km)',
                'Litres',
                'Cost (₹)',
                'Rate (₹/L)',
                'Mileage (km/L)',
                'Station',
                'Receipt',
              ]}
              rows={csvRows}
            />
            {canEdit && (
              <Button onClick={handleOpenAdd} size="sm" className="h-9 gap-1.5 font-semibold">
                <Plus className="size-4" aria-hidden />
                Add fuel entry
              </Button>
            )}
          </div>
        </div>

        {(activeFilters > 0 || filteredLogs.length !== logs.length) && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border/60 pt-3 text-xs text-muted-foreground">
            <span>
              Showing <span className="font-semibold text-foreground">{filteredLogs.length}</span>{' '}
              of {logs.length} entries
              {range ? ` · ${formatDate(range.from)} to ${formatDate(range.to)}` : ''}
            </span>
            {activeFilters > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={resetFilters}
                className="h-6 gap-1 px-2 text-xs"
              >
                <X className="size-3" aria-hidden />
                Clear filters
              </Button>
            )}
          </div>
        )}
      </div>

      {/* ── 3. The ledger, and the same numbers rolled up per bus ──────────── */}
      <Tabs defaultValue="entries" className="space-y-4">
        <TabsList>
          <TabsTrigger value="entries" className="gap-1.5">
            <Fuel className="size-3.5" aria-hidden />
            Entries
            <Badge variant="secondary" className="ml-1 px-1.5 py-0 text-[10px]">
              {filteredLogs.length}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="vehicles" className="gap-1.5">
            <Bus className="size-3.5" aria-hidden />
            By vehicle
            <Badge variant="secondary" className="ml-1 px-1.5 py-0 text-[10px]">
              {byVehicle.length}
            </Badge>
          </TabsTrigger>
        </TabsList>

        {/* ── Entries ─────────────────────────────────────────────────────── */}
        <TabsContent value="entries" className="space-y-3">
          {filteredLogs.length === 0 ? (
            <EmptyState
              icon={Fuel}
              title={
                logs.length === 0 ? 'No refills recorded yet' : 'No entries match these filters'
              }
              description={
                logs.length === 0
                  ? 'Record a refill and this page starts tracking spend, cost per litre and mileage across the fleet.'
                  : 'Widen the period or clear the filters to see the rest of the ledger.'
              }
              action={
                logs.length === 0 ? (
                  canEdit ? (
                    <Button size="sm" onClick={handleOpenAdd} className="gap-1.5">
                      <Plus className="size-4" aria-hidden />
                      Add fuel entry
                    </Button>
                  ) : undefined
                ) : (
                  <Button size="sm" variant="outline" onClick={resetFilters}>
                    Clear filters
                  </Button>
                )
              }
            />
          ) : (
            <div className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
              <div className="max-h-[34rem] overflow-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead className="sticky top-0 z-10 bg-muted/70 text-xs text-muted-foreground uppercase backdrop-blur">
                    <tr className="border-b border-border">
                      <SortHeader
                        label="Date"
                        sortBy="fueling_date"
                        activeKey={sortKey}
                        direction={sortDir}
                        onSort={toggleSort}
                      />
                      <SortHeader
                        label="Vehicle"
                        sortBy="vehicle"
                        activeKey={sortKey}
                        direction={sortDir}
                        onSort={toggleSort}
                      />
                      <SortHeader
                        label="Odometer"
                        sortBy="odometer_reading"
                        align="right"
                        activeKey={sortKey}
                        direction={sortDir}
                        onSort={toggleSort}
                      />
                      <SortHeader
                        label="Litres"
                        sortBy="fuel_quantity"
                        align="right"
                        activeKey={sortKey}
                        direction={sortDir}
                        onSort={toggleSort}
                      />
                      <SortHeader
                        label="Cost"
                        sortBy="fuel_cost"
                        align="right"
                        activeKey={sortKey}
                        direction={sortDir}
                        onSort={toggleSort}
                      />
                      <SortHeader
                        label="₹ / litre"
                        sortBy="rate"
                        align="right"
                        activeKey={sortKey}
                        direction={sortDir}
                        onSort={toggleSort}
                      />
                      <SortHeader
                        label="Mileage"
                        sortBy="mileage"
                        align="right"
                        activeKey={sortKey}
                        direction={sortDir}
                        onSort={toggleSort}
                      />
                      <th className="px-4 py-3 font-semibold">Station</th>
                      <th className="px-4 py-3 text-center font-semibold">Receipt</th>
                      <th className="w-12 px-4 py-3 text-center font-semibold">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-border/60">
                    {ledger.shown.map((log) => (
                      <tr key={log.id} className="transition-colors hover:bg-accent/25">
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className="font-medium text-foreground">
                            {formatDate(log.fueling_date)}
                          </span>
                        </td>

                        <td className="px-4 py-3">
                          <div className="flex flex-col leading-tight">
                            <span className="font-mono font-semibold text-foreground">
                              {log.vehicle?.registration_no || '—'}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {log.vehicle?.make_model || log.vehicle?.name || 'Bus'}
                            </span>
                          </div>
                        </td>

                        <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                          {log.odometer_reading !== null ? (
                            <div className="flex flex-col items-end leading-tight">
                              <span className="text-foreground">
                                {Number(log.odometer_reading).toLocaleString('en-IN')} km
                              </span>
                              {log.distance !== null && (
                                <span className="text-xs text-muted-foreground">
                                  +{log.distance.toLocaleString('en-IN')} km
                                </span>
                              )}
                              {log.odometerBack && (
                                <span
                                  className="inline-flex items-center gap-1 text-xs text-warning-foreground"
                                  title="This reading is lower than the previous fill"
                                >
                                  <AlertTriangle className="size-3" aria-hidden />
                                  Check
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-muted-foreground/60">—</span>
                          )}
                        </td>

                        <td className="px-4 py-3 text-right tabular-nums">
                          {litres(Number(log.fuel_quantity))}
                        </td>

                        <td className="px-4 py-3 text-right font-semibold tabular-nums whitespace-nowrap">
                          ₹{money(Number(log.fuel_cost))}
                        </td>

                        <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                          {log.rate !== null ? `₹${money(log.rate)}` : '—'}
                        </td>

                        <td className="px-4 py-3 text-right">
                          {log.mileage !== null ? (
                            <Badge variant="success" className="tabular-nums">
                              {log.mileage.toFixed(2)} km/L
                            </Badge>
                          ) : (
                            <span
                              className="text-xs text-muted-foreground/60"
                              title="Needs the previous fill's odometer reading and litres"
                            >
                              —
                            </span>
                          )}
                        </td>

                        <td className="px-4 py-3">
                          <div className="flex flex-col leading-tight">
                            <span className="text-foreground capitalize">{log.refill_station}</span>
                            {log.bill_no && (
                              <span className="font-mono text-xs text-muted-foreground">
                                #{log.bill_no}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="px-4 py-3 text-center">
                          {log.receipt_url ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 gap-1 px-2 text-xs"
                              disabled={openingReceiptId === log.id}
                              onClick={() => openReceipt(log)}
                            >
                              {openingReceiptId === log.id ? (
                                <Loader2 className="size-3.5 animate-spin" aria-hidden />
                              ) : (
                                <FileText className="size-3.5" aria-hidden />
                              )}
                              View
                            </Button>
                          ) : log.not_documented ? (
                            <Badge variant="warning">No bill</Badge>
                          ) : (
                            <span className="text-muted-foreground/60">—</span>
                          )}
                        </td>

                        <td className="px-4 py-3 text-center">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" className="size-8">
                                <MoreVertical
                                  className="size-4 text-muted-foreground"
                                  aria-hidden
                                />
                                <span className="sr-only">Actions for this entry</span>
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onClick={() => setDetailLog(log)} className="gap-2">
                                <Eye className="size-3.5" aria-hidden /> View details
                              </DropdownMenuItem>
                              {log.receipt_url && (
                                <DropdownMenuItem
                                  onClick={() => openReceipt(log)}
                                  className="gap-2"
                                >
                                  <FileText className="size-3.5" aria-hidden /> Open receipt
                                </DropdownMenuItem>
                              )}
                              {canEdit && (
                                <>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    onClick={() => handleOpenEdit(log)}
                                    className="gap-2"
                                  >
                                    <Edit2 className="size-3.5" aria-hidden /> Edit entry
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    onClick={() => {
                                      setSelectedLog(log);
                                      setDeleteDialogOpen(true);
                                    }}
                                    className="gap-2 text-destructive focus:text-destructive"
                                  >
                                    <Trash2 className="size-3.5" aria-hidden /> Delete entry
                                  </DropdownMenuItem>
                                </>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </td>
                      </tr>
                    ))}
                    {ledger.hidden > 0 && (
                      <tr>
                        <td colSpan={10}>
                          <ShowMoreRows
                            hidden={ledger.hidden}
                            batch={ledger.batch}
                            onShowMore={ledger.showMore}
                            noun="refills"
                          />
                        </td>
                      </tr>
                    )}
                  </tbody>

                  <tfoot className="sticky bottom-0 bg-muted/70 backdrop-blur">
                    <tr className="border-t border-border text-sm font-semibold">
                      <td colSpan={3} className="px-4 py-3 text-muted-foreground">
                        Total of {filteredLogs.length}{' '}
                        {filteredLogs.length === 1 ? 'entry' : 'entries'}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {litres(totals.quantity)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">
                        ₹{money(totals.spend)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                        {totals.rate !== null ? `₹${money(totals.rate)}` : '—'}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {totals.mileage !== null ? `${totals.mileage.toFixed(2)} km/L` : '—'}
                      </td>
                      <td colSpan={3} />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          <p className="flex items-start gap-2 rounded-lg border border-info/25 bg-info-subtle px-3 py-2 text-xs text-info-strong">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>
              Mileage is measured tank to tank: (this odometer reading − the previous one) ÷ the
              litres put in at the previous fill. An entry shows a dash until the fill before it has
              both a reading and litres on record.
            </span>
          </p>
        </TabsContent>

        {/* ── By vehicle ──────────────────────────────────────────────────── */}
        <TabsContent value="vehicles">
          {byVehicle.length === 0 ? (
            <EmptyState
              icon={Bus}
              title="Nothing to summarise"
              description="No refills fall inside the current filters, so there is nothing to roll up per vehicle."
            />
          ) : (
            <div className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead className="bg-muted/70 text-xs text-muted-foreground uppercase">
                    <tr className="border-b border-border">
                      <th className="px-4 py-3 font-semibold">Vehicle</th>
                      <th className="px-4 py-3 text-right font-semibold">Fills</th>
                      <th className="px-4 py-3 text-right font-semibold">Litres</th>
                      <th className="px-4 py-3 text-right font-semibold">Spend</th>
                      <th className="px-4 py-3 text-right font-semibold">₹ / litre</th>
                      <th className="px-4 py-3 text-right font-semibold">Distance</th>
                      <th className="px-4 py-3 text-right font-semibold">Mileage</th>
                      <th className="px-4 py-3 font-semibold">Last fill</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {byVehicle.map((v) => {
                      const mileage = v.burned > 0 ? v.distance / v.burned : null;
                      const shareOfSpend = totals.spend > 0 ? (v.spend / totals.spend) * 100 : 0;

                      return (
                        <tr key={v.id} className="transition-colors hover:bg-accent/25">
                          <td className="px-4 py-3">
                            <div className="flex flex-col leading-tight">
                              <span className="font-mono font-semibold text-foreground">
                                {v.registration}
                              </span>
                              <span className="text-xs text-muted-foreground">{v.model}</span>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">{v.fills}</td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            {litres(v.quantity)}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="flex flex-col items-end leading-tight">
                              <span className="font-semibold tabular-nums">
                                ₹{money(v.spend, 0)}
                              </span>
                              <span className="text-xs text-muted-foreground">
                                {shareOfSpend.toFixed(0)}% of spend
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                            {v.quantity > 0 ? `₹${money(v.spend / v.quantity)}` : '—'}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                            {v.distance > 0 ? `${v.distance.toLocaleString('en-IN')} km` : '—'}
                          </td>
                          <td className="px-4 py-3 text-right">
                            {mileage !== null ? (
                              <Badge variant="success" className="tabular-nums">
                                {mileage.toFixed(2)} km/L
                              </Badge>
                            ) : (
                              <span className="text-xs text-muted-foreground/60">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-col leading-tight">
                              <span className="text-foreground">{formatDate(v.lastFill)}</span>
                              <span className="text-xs text-muted-foreground tabular-nums">
                                {v.lastOdometer !== null
                                  ? `${Number(v.lastOdometer).toLocaleString('en-IN')} km`
                                  : 'No reading'}
                              </span>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* ── 4. Add / edit ──────────────────────────────────────────────────── */}
      <Dialog open={entryDialogOpen} onOpenChange={setEntryDialogOpen}>
        <DialogContent className="max-h-[90vh] max-w-2xl sm:max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{selectedLog ? 'Edit fuel entry' : 'Record a refill'}</DialogTitle>
            <DialogDescription>
              Fields marked * are required. The odometer reading is what makes mileage possible —
              leave it out and this fill is spend only.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleFormSubmit} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs font-semibold">Vehicle *</Label>
                <Select value={formVehicleId} onValueChange={setFormVehicleId}>
                  <SelectTrigger className="h-10">
                    <SelectValue>
                      {vehicleOptions.find((v) => v.value === formVehicleId)?.label ??
                        'Select a vehicle'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent className="max-h-60">
                    {vehicleOptions.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {lastReading && (
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <RouteIcon className="size-3" aria-hidden />
                    Last fill on {formatDate(lastReading.date)} at{' '}
                    {lastReading.odometer.toLocaleString('en-IN')} km
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold" htmlFor="fuel-quantity">
                  Fuel quantity (litres) *
                </Label>
                <div className="relative">
                  <Droplet
                    className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden
                  />
                  <Input
                    id="fuel-quantity"
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={formQuantity}
                    onChange={(e) => setFormQuantity(e.target.value)}
                    placeholder="50"
                    required
                    className="h-10 pl-9"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold" htmlFor="fuel-cost">
                  Amount paid (₹) *
                </Label>
                <div className="relative">
                  <span className="absolute top-1/2 left-3 -translate-y-1/2 font-semibold text-muted-foreground">
                    ₹
                  </span>
                  <Input
                    id="fuel-cost"
                    type="number"
                    step="0.01"
                    min="0"
                    value={formCost}
                    onChange={(e) => setFormCost(e.target.value)}
                    placeholder="5000"
                    required
                    className="h-10 pl-7"
                  />
                </div>
              </div>

              {formRate !== null && (
                <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs sm:col-span-2">
                  That works out to{' '}
                  <span className="font-semibold tabular-nums text-foreground">
                    ₹{money(formRate)}
                  </span>{' '}
                  per litre.
                </div>
              )}

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold" htmlFor="fuel-date">
                  Date of fueling *
                </Label>
                <div className="relative">
                  <Calendar
                    className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden
                  />
                  <Input
                    id="fuel-date"
                    type="date"
                    value={formDate}
                    max={today}
                    onChange={(e) => setFormDate(e.target.value)}
                    required
                    className="h-10 pl-9"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold" htmlFor="fuel-odometer">
                  Odometer reading (km)
                </Label>
                <div className="relative">
                  <Gauge
                    className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden
                  />
                  <Input
                    id="fuel-odometer"
                    type="number"
                    min="0"
                    value={formOdometer}
                    onChange={(e) => setFormOdometer(e.target.value)}
                    placeholder={lastReading ? String(lastReading.odometer) : '10020'}
                    className="h-10 pl-9"
                  />
                </div>
                {odometerWarning && (
                  <p className="flex items-start gap-1.5 text-xs text-warning-foreground">
                    <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden />
                    Lower than the last recorded reading (
                    {lastReading!.odometer.toLocaleString('en-IN')} km). Save it if the cluster was
                    replaced — mileage will skip this fill.
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold" htmlFor="fuel-station">
                  Refill station *
                </Label>
                <Input
                  id="fuel-station"
                  list="fuel-stations"
                  value={formStation}
                  onChange={(e) => setFormStation(e.target.value)}
                  placeholder="Indian Oil, Palladam Road"
                  required
                  className="h-10"
                />
                <datalist id="fuel-stations">
                  {stationSuggestions.map((station) => (
                    <option key={station} value={station} />
                  ))}
                </datalist>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold" htmlFor="fuel-bill">
                  Bill number
                </Label>
                <Input
                  id="fuel-bill"
                  value={formBillNo}
                  onChange={(e) => setFormBillNo(e.target.value)}
                  placeholder="B-947"
                  className="h-10 font-mono"
                />
              </div>
            </div>

            {/* Receipt: a real upload, not a decoration. */}
            <div className="space-y-2">
              <Label className="text-xs font-semibold">Bill / receipt</Label>

              {formReceiptPath ? (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-3 py-2.5">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-success-subtle text-success-strong">
                      <FileText className="size-4" aria-hidden />
                    </span>
                    <div className="min-w-0 leading-tight">
                      <p className="truncate text-sm font-medium">
                        {formReceiptName || 'Receipt attached'}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Stored in the private transport-docs bucket
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {selectedLog?.receipt_url === formReceiptPath && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-8 text-xs"
                        onClick={() => selectedLog && openReceipt(selectedLog)}
                      >
                        View
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-8"
                      onClick={() => {
                        setFormReceiptPath(null);
                        setFormReceiptName(null);
                      }}
                    >
                      <X className="size-4" aria-hidden />
                      <span className="sr-only">Remove receipt</span>
                    </Button>
                  </div>
                </div>
              ) : (
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => fileInputRef.current?.click()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragActive(false);
                    void handleFile(e.dataTransfer.files?.[0]);
                  }}
                  className={cn(
                    'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-border bg-muted/20 px-6 py-6 text-center transition-colors',
                    'hover:border-primary/50 hover:bg-accent/25',
                    dragActive && 'border-primary bg-accent/40',
                  )}
                >
                  <span className="flex size-10 items-center justify-center rounded-full bg-primary-subtle text-primary-subtle-foreground">
                    {uploading ? (
                      <Loader2 className="size-5 animate-spin" aria-hidden />
                    ) : (
                      <UploadCloud className="size-5" aria-hidden />
                    )}
                  </span>
                  <span className="text-sm font-medium">
                    {uploading ? 'Uploading…' : 'Drop the bill here, or click to browse'}
                  </span>
                  <span className="text-xs text-muted-foreground">PDF, JPG or PNG up to 5MB</span>
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                className="hidden"
                onChange={(e) => void handleFile(e.target.files?.[0])}
              />

              <div className="flex items-start gap-2.5 rounded-md border border-border/60 px-3 py-2.5">
                <Checkbox
                  id="not_documented"
                  checked={formNotDocumented}
                  onCheckedChange={(checked) => setFormNotDocumented(!!checked)}
                  className="mt-0.5"
                />
                <label
                  htmlFor="not_documented"
                  className="cursor-pointer select-none leading-tight"
                >
                  <span className="text-sm font-medium">No bill for this refill</span>
                  <span className="block text-xs text-muted-foreground">
                    Flags the entry for the auditor when no printed receipt exists.
                  </span>
                </label>
              </div>
            </div>

            <DialogFooter className="border-t border-border/60 pt-4">
              <Button type="button" variant="outline" onClick={() => setEntryDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={isPending || uploading} className="gap-1.5 px-5">
                {isPending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {selectedLog ? 'Save changes' : 'Record refill'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ── 5. One entry, in full ──────────────────────────────────────────── */}
      <Dialog open={Boolean(detailLog)} onOpenChange={(open) => !open && setDetailLog(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              Refill on {detailLog ? formatDate(detailLog.fueling_date) : ''}
            </DialogTitle>
            <DialogDescription>
              {detailLog?.vehicle?.registration_no} · {detailLog?.refill_station}
            </DialogDescription>
          </DialogHeader>

          {detailLog && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                {[
                  {
                    label: 'Litres',
                    value: `${litres(Number(detailLog.fuel_quantity))} L`,
                  },
                  {
                    label: 'Amount paid',
                    value: `₹${money(Number(detailLog.fuel_cost))}`,
                  },
                  {
                    label: 'Rate per litre',
                    value: detailLog.rate !== null ? `₹${money(detailLog.rate)}` : '—',
                  },
                  {
                    label: 'Mileage',
                    value:
                      detailLog.mileage !== null
                        ? `${detailLog.mileage.toFixed(2)} km/L`
                        : 'First fill',
                  },
                  {
                    label: 'Odometer',
                    value:
                      detailLog.odometer_reading !== null
                        ? `${Number(detailLog.odometer_reading).toLocaleString('en-IN')} km`
                        : 'Not recorded',
                  },
                  {
                    label: 'Distance since last fill',
                    value:
                      detailLog.distance !== null
                        ? `${detailLog.distance.toLocaleString('en-IN')} km`
                        : '—',
                  },
                  {
                    label: 'Bill number',
                    value: detailLog.bill_no || 'Not given',
                  },
                  {
                    label: 'Vehicle type',
                    value: detailLog.vehicle?.make_model || detailLog.vehicle?.name || 'Bus',
                  },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-md border border-border bg-muted/25 px-3 py-2"
                  >
                    <p className="eyebrow">{item.label}</p>
                    <p className="mt-0.5 text-sm font-semibold tabular-nums">{item.value}</p>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {detailLog.receipt_url ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1.5"
                    disabled={openingReceiptId === detailLog.id}
                    onClick={() => openReceipt(detailLog)}
                  >
                    {openingReceiptId === detailLog.id ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden />
                    ) : (
                      <FileText className="size-3.5" aria-hidden />
                    )}
                    Open receipt
                  </Button>
                ) : (
                  <Badge variant={detailLog.not_documented ? 'warning' : 'secondary'}>
                    {detailLog.not_documented ? 'No bill on record' : 'No receipt attached'}
                  </Badge>
                )}
                {canEdit && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="gap-1.5"
                    onClick={() => {
                      const log = detailLog;
                      setDetailLog(null);
                      handleOpenEdit(log);
                    }}
                  >
                    <Edit2 className="size-3.5" aria-hidden />
                    Edit entry
                  </Button>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ── 6. Delete ──────────────────────────────────────────────────────── */}
      <ConfirmDialog
        open={deleteDialogOpen}
        onOpenChange={setDeleteDialogOpen}
        title="Delete this fuel entry?"
        description="The refill comes off the ledger and the mileage of the fill after it will be recalculated. This cannot be undone."
        confirmLabel={isPending ? 'Deleting…' : 'Delete'}
        destructive
        onConfirm={handleDeleteConfirm}
      />
    </div>
  );
}
