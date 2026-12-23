'use client';

import { useState, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Search,
  Plus,
  Trash2,
  MapPin,
  Snowflake,
  Bus,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Users,
  Satellite,
  ChevronRight,
  X,
} from '@/components/icon-set';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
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
import { Form } from '@/components/ui/form';
import { TextField } from '@/components/shared/form-fields';
import { StatCard } from '@/components/shared/stat-card';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { notifyActionFailure } from '@/components/feedback/notice';
import { createVehicle, deleteVehicle } from '@/features/transport/actions';
import { vehicleSchema, type VehicleInput } from '@/features/transport/schema';
import {
  BAND_LABELS,
  BAND_STYLES,
  VEHICLE_DOCUMENT_TYPES,
  documentHealth,
  worstBand,
  type DocumentBand,
} from '@/features/transport/documents';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

interface VehicleRow {
  id: string;
  registration_no: string;
  name: string | null;
  make_model: string | null;
  capacity: number | null;
  is_active: boolean;
  notes: string | null;
  // Extras
  model: string | null;
  category: 'owned' | 'rented';
  is_ac: boolean;
  gps_enabled: boolean;
  gps_imei: string | null;
  speed_limit: number | null;
  // Computed
  route_code: string | null;
}

/** Just enough of a document to work out whether a bus is road-legal today. */
export interface VehicleDocumentSummary {
  owner_id: string;
  expiry_date: string;
  reminder_days: number | null;
}

export function VehiclesManager({
  vehicles,
  documents,
  canEdit,
}: {
  vehicles: VehicleRow[];
  documents: VehicleDocumentSummary[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  // Filters
  const [filterType, setFilterType] = useState<string>('all');
  const [filterCategory, setFilterCategory] = useState<string>('all');
  const [filterCompliance, setFilterCompliance] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Dialog State
  const [addOpen, setAddOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [selectedVehicle, setSelectedVehicle] = useState<VehicleRow | null>(null);

  /**
   * Every bus's papers, folded down to the one thing the list has room for:
   * the worst band across them. A bus with no documents at all reads "not on
   * file" rather than green — an empty file is not a clean file.
   */
  const compliance = useMemo(() => {
    const byVehicle = new Map<string, VehicleDocumentSummary[]>();
    for (const doc of documents) {
      const list = byVehicle.get(doc.owner_id);
      if (list) list.push(doc);
      else byVehicle.set(doc.owner_id, [doc]);
    }

    const map = new Map<string, { band: DocumentBand; onFile: number; expired: number; soon: number }>();
    for (const vehicle of vehicles) {
      const docs = byVehicle.get(vehicle.id) ?? [];
      let expired = 0;
      let soon = 0;
      for (const doc of docs) {
        const { band } = documentHealth(doc.expiry_date, doc.reminder_days ?? 30);
        if (band === 'expired') expired += 1;
        else if (band === 'expiring_soon') soon += 1;
      }
      map.set(vehicle.id, { band: worstBand(docs), onFile: docs.length, expired, soon });
    }
    return map;
  }, [vehicles, documents]);

  const stats = useMemo(() => {
    const active = vehicles.filter((v) => v.is_active);
    let expired = 0;
    let soon = 0;
    for (const v of vehicles) {
      const c = compliance.get(v.id);
      if (!c) continue;
      expired += c.expired;
      soon += c.soon;
    }
    return {
      total: vehicles.length,
      active: active.length,
      seats: vehicles.reduce((sum, v) => sum + (v.capacity ?? 0), 0),
      gps: vehicles.filter((v) => v.gps_enabled).length,
      expired,
      soon,
    };
  }, [vehicles, compliance]);

  // Distinct vehicle types
  const vehicleTypes = useMemo(() => {
    const types = new Set<string>();
    vehicles.forEach((v) => {
      if (v.make_model) types.add(v.make_model);
    });
    return Array.from(types).sort();
  }, [vehicles]);

  const filteredVehicles = useMemo(() => {
    return vehicles.filter((v) => {
      if (filterType !== 'all' && v.make_model !== filterType) return false;
      if (filterCategory !== 'all' && v.category !== filterCategory) return false;

      if (filterCompliance !== 'all') {
        const band = compliance.get(v.id)?.band ?? 'missing';
        if (filterCompliance === 'attention') {
          if (band === 'valid') return false;
        } else if (band !== filterCompliance) {
          return false;
        }
      }

      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase().trim();
        const haystack = [v.registration_no, v.name, v.model, v.route_code, v.gps_imei]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      return true;
    });
  }, [vehicles, filterType, filterCategory, filterCompliance, searchQuery, compliance]);

  const filtersActive =
    filterType !== 'all' ||
    filterCategory !== 'all' ||
    filterCompliance !== 'all' ||
    searchQuery.trim() !== '';

  function clearFilters() {
    setFilterType('all');
    setFilterCategory('all');
    setFilterCompliance('all');
    setSearchQuery('');
  }

  // Form definition for adding vehicle
  const form = useForm<VehicleInput>({
    resolver: zodResolver(vehicleSchema),
    defaultValues: {
      registration_no: '',
      name: '',
      make_model: 'Bus',
      capacity: '',
      model: '',
      category: 'owned',
      is_ac: false,
      gps_enabled: false,
      gps_imei: '',
      speed_limit: '',
      is_active: true,
      notes: '',
    },
  });

  const onSubmit = form.handleSubmit((values) => {
    startTransition(async () => {
      const res = await createVehicle(values);
      if (res.ok) {
        toast.success('Vehicle registered successfully.');
        setAddOpen(false);
        form.reset();
        router.refresh();
      } else {
        notifyActionFailure(res, { title: 'Could not create vehicle.' });
      }
    });
  });

  const handleDeleteConfirm = async () => {
    if (!selectedVehicle) return;
    startTransition(async () => {
      const res = await deleteVehicle(selectedVehicle.id);
      if (res.ok) {
        toast.success('Vehicle deleted.');
        setDeleteOpen(false);
        router.refresh();
      } else {
        notifyActionFailure(res, { title: 'Could not delete vehicle.' });
      }
    });
  };

  /** The compliance chip, drawn identically in the table and on the cards. */
  function ComplianceChip({ vehicleId }: { vehicleId: string }) {
    const c = compliance.get(vehicleId);
    const total = VEHICLE_DOCUMENT_TYPES.length;
    // A complete set that is in order is the only thing that earns green. Two
    // valid certificates out of six is not a clean file, it is four gaps.
    const complete = (c?.onFile ?? 0) >= total;
    const band: DocumentBand =
      c?.band === 'valid' && !complete ? 'missing' : (c?.band ?? 'missing');
    const detail =
      c?.band === 'expired'
        ? `${c.expired} expired`
        : c?.band === 'expiring_soon'
          ? `${c.soon} due`
          : (c?.onFile ?? 0) === 0
            ? 'None on file'
            : complete
              ? 'All valid'
              : `${c?.onFile}/${total} on file`;

    return (
      <Badge
        variant="outline"
        className={cn('gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold', BAND_STYLES[band])}
        title={`${BAND_LABELS[band]} — ${detail}`}
      >
        {band === 'valid' ? <ShieldCheck className="size-2.5" /> : <ShieldAlert className="size-2.5" />}
        {detail}
      </Badge>
    );
  }

  return (
    <div className="space-y-5 text-xs">
      {/* ── What the fleet looks like today ─────────────────────────────── */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Vehicles"
          value={stats.total}
          hint={`${stats.active} in service`}
          icon={Bus}
          tone="primary"
          index={0}
        />
        <StatCard
          label="Seats"
          value={stats.seats}
          hint="Across the fleet"
          icon={Users}
          tone="info"
          index={1}
        />
        <StatCard
          label="GPS tracked"
          value={stats.gps}
          hint={stats.total ? `${Math.round((stats.gps / stats.total) * 100)}% of the fleet` : '—'}
          icon={Satellite}
          tone="neutral"
          index={2}
        />
        <StatCard
          label="Papers needing attention"
          value={stats.expired + stats.soon}
          hint={
            stats.expired > 0
              ? `${stats.expired} expired, ${stats.soon} due soon`
              : stats.soon > 0
                ? `${stats.soon} due for renewal`
                : 'Nothing lapsing'
          }
          icon={ShieldAlert}
          tone={stats.expired > 0 ? 'destructive' : stats.soon > 0 ? 'warning' : 'success'}
          index={3}
        />
      </div>

      {/* ── Toolbar ─────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-end justify-between gap-4 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4">
        <div className="flex flex-1 flex-wrap items-end gap-3">
          <div className="min-w-[200px] flex-1 sm:max-w-xs">
            <Label className="mb-1.5 block text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Search
            </Label>
            {/* The icon is centred on the input itself, not placed a fixed
                30px below the label, which only held for one label height. */}
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Registration, name, route or IMEI"
                className="h-9 bg-muted/20 pl-8 text-xs"
              />
            </div>
          </div>

          <div className="w-36 space-y-1.5">
            <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Vehicle type
            </Label>
            <Select value={filterType} onValueChange={setFilterType}>
              <SelectTrigger className="h-9 text-xs">
                <SelectValue>{filterType === 'all' ? 'All types' : filterType}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="text-xs">All types</SelectItem>
                {vehicleTypes.map((type) => (
                  <SelectItem key={type} value={type} className="text-xs">
                    {type}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="w-32 space-y-1.5">
            <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Category
            </Label>
            <Select value={filterCategory} onValueChange={setFilterCategory}>
              <SelectTrigger className="h-9 text-xs">
                <SelectValue>
                  {filterCategory === 'all'
                    ? 'All'
                    : filterCategory === 'owned'
                      ? 'Owned'
                      : 'Rented'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="text-xs">All</SelectItem>
                <SelectItem value="owned" className="text-xs">Owned</SelectItem>
                <SelectItem value="rented" className="text-xs">Rented</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="w-40 space-y-1.5">
            <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Documents
            </Label>
            <Select value={filterCompliance} onValueChange={setFilterCompliance}>
              <SelectTrigger className="h-9 text-xs">
                <SelectValue>
                  {filterCompliance === 'all'
                    ? 'Any state'
                    : filterCompliance === 'attention'
                      ? 'Needs attention'
                      : BAND_LABELS[filterCompliance as DocumentBand]}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="text-xs">Any state</SelectItem>
                <SelectItem value="attention" className="text-xs">Needs attention</SelectItem>
                <SelectItem value="expired" className="text-xs">Expired</SelectItem>
                <SelectItem value="expiring_soon" className="text-xs">Renew soon</SelectItem>
                <SelectItem value="missing" className="text-xs">Not on file</SelectItem>
                <SelectItem value="valid" className="text-xs">Valid</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {filtersActive && (
            <Button
              variant="ghost"
              size="sm"
              onClick={clearFilters}
              className="h-9 gap-1 text-[11px] font-semibold text-muted-foreground"
            >
              <X className="size-3" /> Clear
            </Button>
          )}
        </div>

        <div className="flex items-center gap-3">
          <span className="whitespace-nowrap text-[11px] font-semibold text-muted-foreground">
            {filteredVehicles.length}
            {filteredVehicles.length !== vehicles.length && ` of ${vehicles.length}`} shown
          </span>
          {canEdit && (
            <Button
              onClick={() => {
                form.reset();
                setAddOpen(true);
              }}
              className="h-9 gap-1.5 text-xs font-semibold"
            >
              <Plus className="size-4" /> Add vehicle
            </Button>
          )}
        </div>
      </div>

      {/* ── The fleet ───────────────────────────────────────────────────── */}
      {filteredVehicles.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] px-6 py-16 text-center">
          <div className="flex size-11 items-center justify-center rounded-lg border border-border bg-muted/30 text-muted-foreground">
            <Bus className="size-5" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-semibold text-foreground">
              {vehicles.length === 0 ? 'No vehicles yet' : 'Nothing matches those filters'}
            </p>
            <p className="mx-auto max-w-sm text-[11px] text-muted-foreground">
              {vehicles.length === 0
                ? 'Register each bus, van or car once. Routes, drivers and compliance certificates all hang off the vehicle record.'
                : 'Widen the search, or clear the filters to see the whole fleet.'}
            </p>
          </div>
          {vehicles.length === 0
            ? canEdit && (
                <Button
                  onClick={() => {
                    form.reset();
                    setAddOpen(true);
                  }}
                  size="sm"
                  className="h-8 gap-1.5 text-xs font-semibold"
                >
                  <Plus className="size-3.5" /> Add the first vehicle
                </Button>
              )
            : (
                <Button variant="outline" size="sm" onClick={clearFilters} className="h-8 text-xs font-semibold">
                  Clear filters
                </Button>
              )}
        </div>
      ) : (
        <>
          {/* Table — from md up, where there is room for nine columns */}
          <div className="hidden overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] md:block">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-border/85 bg-muted/40 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    <th className="px-5 py-3">Vehicle</th>
                    <th className="px-5 py-3">Route</th>
                    <th className="px-5 py-3">Type</th>
                    <th className="px-5 py-3 text-right">Seats</th>
                    <th className="px-5 py-3">Category</th>
                    <th className="px-5 py-3">IMEI</th>
                    <th className="px-5 py-3">Documents</th>
                    <th className="w-28 px-5 py-3 text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60 text-xs">
                  {filteredVehicles.map((vehicle) => (
                    <tr key={vehicle.id} className="transition-colors hover:bg-muted/20">
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-3">
                          <div
                            className={cn(
                              'flex size-8 shrink-0 items-center justify-center rounded-lg',
                              vehicle.is_active
                                ? 'bg-amber-100 text-amber-600 dark:bg-amber-500/15'
                                : 'bg-muted text-muted-foreground',
                            )}
                          >
                            <Bus className="size-4" />
                          </div>
                          <div className="min-w-0">
                            <Link
                              href={`/transport/vehicles/${vehicle.id}`}
                              className="font-mono text-xs font-semibold text-primary-strong hover:underline"
                            >
                              {vehicle.registration_no}
                            </Link>
                            <div className="mt-0.5 flex items-center gap-1.5">
                              <span className="truncate text-[11px] text-muted-foreground">
                                {vehicle.name || vehicle.model || '—'}
                              </span>
                              {vehicle.is_ac && (
                                <span title="AC equipped">
                                  <Snowflake className="size-3 text-sky-500" />
                                </span>
                              )}
                              {vehicle.gps_enabled && (
                                <span title="GPS tracking active">
                                  <MapPin className="size-3 text-emerald-500" />
                                </span>
                              )}
                              {!vehicle.is_active && (
                                <Badge variant="outline" className="bg-muted/40 px-1 py-0 text-[9px] leading-none">
                                  Disabled
                                </Badge>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="px-5 py-3 font-mono font-semibold text-muted-foreground">
                        {vehicle.route_code || '—'}
                      </td>

                      <td className="px-5 py-3 font-medium text-foreground">
                        {vehicle.make_model || '—'}
                      </td>

                      <td className="px-5 py-3 text-right font-mono tabular-nums text-muted-foreground">
                        {vehicle.capacity ?? '—'}
                      </td>

                      <td className="px-5 py-3">
                        <span className="font-semibold capitalize text-foreground">{vehicle.category}</span>
                      </td>

                      <td className="px-5 py-3 font-mono text-muted-foreground">
                        {vehicle.gps_imei || '—'}
                      </td>

                      <td className="px-5 py-3">
                        <ComplianceChip vehicleId={vehicle.id} />
                      </td>

                      <td className="px-5 py-3">
                        <div className="flex items-center justify-center gap-0.5">
                          <Button
                            asChild
                            variant="outline"
                            size="sm"
                            className="h-8 gap-0.5 px-2 text-[11px] font-semibold text-primary-strong"
                            title="Open this bus's 360° view — seats, trips, fuel, service and documents"
                          >
                            <Link href={`/transport/vehicles/${vehicle.id}`}>
                              360° <ChevronRight className="size-3.5" />
                            </Link>
                          </Button>
                          {canEdit && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setSelectedVehicle(vehicle);
                                setDeleteOpen(true);
                              }}
                              className="h-8 w-8 p-0 text-destructive hover:bg-destructive/10"
                              title="Delete vehicle"
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Cards — below md, where a nine-column table becomes a scroll bar */}
          <div className="grid gap-3 md:hidden">
            {filteredVehicles.map((vehicle) => (
              <Link
                key={vehicle.id}
                href={`/transport/vehicles/${vehicle.id}`}
                className="rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4 transition-colors hover:border-primary/40"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-600 dark:bg-amber-500/15">
                      <Bus className="size-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate font-mono text-xs font-semibold text-foreground">
                        {vehicle.registration_no}
                      </p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {[vehicle.name, vehicle.make_model].filter(Boolean).join(' · ') || '—'}
                      </p>
                    </div>
                  </div>
                  <ComplianceChip vehicleId={vehicle.id} />
                </div>

                <p className="mt-2 inline-flex items-center gap-0.5 text-[11px] font-semibold text-primary-strong">
                  Open 360° view <ChevronRight className="size-3" />
                </p>

                <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-border/50 pt-3 text-[11px]">
                  <div>
                    <dt className="text-[10px] uppercase text-muted-foreground">Route</dt>
                    <dd className="font-mono font-semibold text-foreground">{vehicle.route_code || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase text-muted-foreground">Seats</dt>
                    <dd className="font-mono font-semibold text-foreground">{vehicle.capacity ?? '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase text-muted-foreground">Category</dt>
                    <dd className="font-semibold capitalize text-foreground">{vehicle.category}</dd>
                  </div>
                </dl>
              </Link>
            ))}
          </div>
        </>
      )}

      {/* ── Register a vehicle ──────────────────────────────────────────── */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="max-h-[90vh] max-w-xl sm:max-w-xl overflow-y-auto text-xs">
          <DialogHeader>
            <DialogTitle>Register new vehicle</DialogTitle>
            <DialogDescription className="text-[11px] text-muted-foreground">
              Define the vehicle type, registration parameters, and default capacity. Certificates
              are added on the vehicle&apos;s own page once it exists.
            </DialogDescription>
          </DialogHeader>

          <Form {...form}>
            <form onSubmit={onSubmit} className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                {/* Vehicle Type selection */}
                <div className="col-span-2 space-y-1.5">
                  <Label className="text-[11px] font-semibold text-muted-foreground">Vehicle type *</Label>
                  <Select
                    value={form.watch('make_model') || 'Bus'}
                    onValueChange={(val) => form.setValue('make_model', val)}
                  >
                    <SelectTrigger className="h-10 text-xs">
                      <SelectValue>{form.watch('make_model') || 'Bus'}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Bus" className="text-xs">Bus</SelectItem>
                      <SelectItem value="MiniBus" className="text-xs">MiniBus</SelectItem>
                      <SelectItem value="Van" className="text-xs">Van</SelectItem>
                      <SelectItem value="Car" className="text-xs">Car</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <TextField
                  control={form.control}
                  name="registration_no"
                  label="Vehicle no *"
                  placeholder="e.g. KA-06-C-4758"
                  required
                />

                <TextField
                  control={form.control}
                  name="capacity"
                  label="Seating capacity *"
                  type="number"
                  min={1}
                  required
                />

                <TextField
                  control={form.control}
                  name="name"
                  label="Vehicle name"
                  placeholder="e.g. School Bus 4"
                />

                <TextField
                  control={form.control}
                  name="model"
                  label="Model"
                  placeholder="e.g. Tata LP 909"
                />

                {/* Radio Type AC / Non-AC */}
                <div className="space-y-2">
                  <Label className="text-[11px] font-semibold text-muted-foreground">Type</Label>
                  <RadioGroup
                    value={form.watch('is_ac') ? 'ac' : 'non-ac'}
                    onValueChange={(val) => form.setValue('is_ac', val === 'ac')}
                    className="flex gap-4 pt-1"
                  >
                    <div className="flex items-center gap-2">
                      <RadioGroupItem value="ac" id="r-ac" />
                      <Label htmlFor="r-ac" className="font-semibold text-muted-foreground">AC</Label>
                    </div>
                    <div className="flex items-center gap-2">
                      <RadioGroupItem value="non-ac" id="r-non-ac" />
                      <Label htmlFor="r-non-ac" className="font-semibold text-muted-foreground">Non-AC</Label>
                    </div>
                  </RadioGroup>
                </div>

                {/* GPS Enabled toggle */}
                <div className="space-y-2">
                  <Label className="text-[11px] font-semibold text-muted-foreground">GPS tracking</Label>
                  <div className="flex items-center gap-3 pt-1">
                    <Switch
                      checked={form.watch('gps_enabled')}
                      onCheckedChange={(val) => form.setValue('gps_enabled', val)}
                    />
                    <span className="font-semibold text-muted-foreground">
                      {form.watch('gps_enabled') ? 'Enabled' : 'Disabled'}
                    </span>
                  </div>
                </div>

                {/* GPS IMEI No — always rendered to avoid hook count change */}
                <div className={`col-span-2 ${form.watch('gps_enabled') ? 'block' : 'hidden'}`}>
                  <TextField
                    control={form.control}
                    name="gps_imei"
                    label="GPS IMEI no"
                    placeholder="e.g. 354324789762198"
                  />
                </div>

                <TextField
                  control={form.control}
                  name="speed_limit"
                  label="Speed limit (km/h)"
                  type="number"
                  min={1}
                />

                {/* Category select dropdown */}
                <div className="space-y-1.5">
                  <Label className="text-[11px] font-semibold text-muted-foreground">Category</Label>
                  <Select
                    value={form.watch('category') || 'owned'}
                    onValueChange={(val: any) => form.setValue('category', val)}
                  >
                    <SelectTrigger className="h-10 text-xs">
                      <SelectValue>
                        {form.watch('category') === 'rented' ? 'Rented' : 'Owned'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="owned" className="text-xs">Owned</SelectItem>
                      <SelectItem value="rented" className="text-xs">Rented</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <DialogFooter className="border-t border-border/40 pt-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setAddOpen(false)} className="text-xs">
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={isPending} className="px-5 text-xs font-semibold">
                  {isPending ? <Loader2 className="size-4 animate-spin" /> : 'Save'}
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      {/* Delete Confirm */}
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete Vehicle?"
        description={`Are you sure you want to delete vehicle: "${selectedVehicle?.registration_no}"? This action is permanent.`}
        confirmLabel={isPending ? 'Deleting...' : 'Delete'}
        destructive
        onConfirm={handleDeleteConfirm}
      />
    </div>
  );
}
