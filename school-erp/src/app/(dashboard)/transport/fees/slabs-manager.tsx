'use client';

import Link from 'next/link';
import { useState, useMemo, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  Search,
  Settings2,
  Loader2,
  ArrowLeft,
  Check,
  RotateCcw,
  MapPin,
  Copy,
  IndianRupee,
  Route as RouteIcon,
  CircleDashed,
  CircleCheck,
  TriangleAlert,
  Wand2,
  ArrowRight,
} from '@/components/icon-set';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { EmptyState } from '@/components/shared/states';
import { StatCard } from '@/components/shared/stat-card';
import { notifyActionFailure } from '@/components/feedback/notice';
import { TransportFeeGuide } from '@/features/transport/fee-guide';
import {
  getFeeSchedulesMatrixData,
  getStopClassInstallmentPricing,
  saveStopClassInstallmentPricing,
  copyRouteInstallmentPricing,
  copyStopInstallmentPricingToOtherStops,
} from '@/features/transport/actions';
import type {
  AllStopPricing,
  ClassItem,
  FeeScheduleDetail,
  StopPricing,
} from '@/features/transport/fee-settings-types';
import { toast } from 'sonner';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

interface RouteRow {
  id: string;
  name: string;
  code: string | null;
}

interface StopRow {
  id: string;
  route_id: string;
  name: string;
  sequence_no: number;
  fee_type_id: string | null;
}

interface SlabsManagerProps {
  routes: RouteRow[];
  stops: StopRow[];
  canEdit: boolean;
}

type Installment = { id: string; scheduleId: string; name: string; scheduleName: string };

const rupees = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

/**
 * Amounts are keyed by class id, but older rows were written keyed by class
 * name and both spellings are still on disk. Every read goes through here so
 * the two shapes are one shape everywhere above this line.
 */
function readAmount(grid: StopPricing, cls: ClassItem, instId: string): number {
  return grid[cls.id]?.[instId] ?? grid[cls.name]?.[instId] ?? 0;
}

export function SlabsManager({ routes, stops, canEdit }: SlabsManagerProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [activeView, setActiveView] = useState<'route_overview' | 'modify_installments'>(
    'route_overview',
  );

  const [searchRoute, setSearchRoute] = useState('');
  const [selectedRouteId, setSelectedRouteId] = useState<string>(routes[0]?.id || '');
  const [selectedStopId, setSelectedStopId] = useState<string>('');

  // Copy dialogs
  const [copyRouteOpen, setCopyRouteOpen] = useState(false);
  const [targetRouteIds, setTargetRouteIds] = useState<string[]>([]);
  const [copyStopOpen, setCopyStopOpen] = useState(false);
  const [sourceStop, setSourceStop] = useState<StopRow | null>(null);
  const [targetStopIds, setTargetStopIds] = useState<string[]>([]);

  // Classes and instalments, as configured in Fee Settings
  const [classesList, setClassesList] = useState<ClassItem[]>([]);
  const [schedulesList, setSchedulesList] = useState<FeeScheduleDetail[]>([]);
  const [mappings, setMappings] = useState<Record<string, Record<string, string[]>>>({});
  const [allStopPricing, setAllStopPricing] = useState<AllStopPricing>({});
  const [loadingMatrix, setLoadingMatrix] = useState(true);

  // The open stop's grid, and the copy it was loaded as, so "changed" is real
  const [amounts, setAmounts] = useState<StopPricing>({});
  const [savedAmounts, setSavedAmounts] = useState<StopPricing>({});
  const [loadingAmounts, setLoadingAmounts] = useState(false);

  const [bulkAmount, setBulkAmount] = useState<string>('');

  useEffect(() => {
    startTransition(async () => {
      setLoadingMatrix(true);
      const res = await getFeeSchedulesMatrixData();
      if (res.ok && res.data) {
        setClassesList(res.data.classes);
        setSchedulesList(res.data.schedules);
        setMappings(res.data.savedMappings || {});
        setAllStopPricing(res.data.allStopPricing || {});
      }
      setLoadingMatrix(false);
    });
  }, []);

  const routeStops = useMemo(
    () =>
      stops
        .filter((s) => s.route_id === selectedRouteId)
        .sort((a, b) => a.sequence_no - b.sequence_no),
    [stops, selectedRouteId],
  );

  useEffect(() => {
    if (!selectedStopId) return;
    startTransition(async () => {
      setLoadingAmounts(true);
      const res = await getStopClassInstallmentPricing(selectedStopId);
      const grid = res.ok && res.data ? res.data : {};
      setAmounts(grid);
      setSavedAmounts(grid);
      setLoadingAmounts(false);
    });
  }, [selectedStopId]);

  const filteredRoutes = useMemo(() => {
    const q = searchRoute.toLowerCase().trim();
    if (!q) return routes;
    return routes.filter(
      (r) => r.name.toLowerCase().includes(q) || (r.code && r.code.toLowerCase().includes(q)),
    );
  }, [routes, searchRoute]);

  const selectedRoute = useMemo(
    () => routes.find((r) => r.id === selectedRouteId) || null,
    [routes, selectedRouteId],
  );
  // No stop is preselected: the grid is only ever reached by clicking one, so
  // defaulting to the first stop only ever loaded a grid nobody asked for.
  const selectedStop = useMemo(
    () => stops.find((s) => s.id === selectedStopId) || null,
    [stops, selectedStopId],
  );

  /* ---------------------------------------------------------------------- */
  /* What Fee Settings has actually mapped                                   */
  /* ---------------------------------------------------------------------- */

  /**
   * Only classes with at least one instalment ticked in Fee Settings. An
   * unmapped class has nothing to price, and showing it as an empty row reads
   * as "we forgot to fill this in" rather than "this class does not pay here".
   */
  const mappedClasses = useMemo(() => {
    const ids = new Set<string>();
    Object.entries(mappings).forEach(([key, bySchedule]) => {
      if (Object.values(bySchedule).some((list) => Array.isArray(list) && list.length > 0)) {
        ids.add(key);
      }
    });
    if (ids.size === 0) return [];
    return classesList.filter((c) => ids.has(c.id) || ids.has(c.name));
  }, [classesList, mappings]);

  /** Only instalments some class is mapped to — the grid's columns. */
  const installments = useMemo<Installment[]>(() => {
    const mapped = new Set<string>();
    Object.values(mappings).forEach((bySchedule) =>
      Object.values(bySchedule).forEach((list) => {
        if (Array.isArray(list)) list.forEach((id) => mapped.add(id));
      }),
    );
    if (mapped.size === 0) return [];

    const list: Installment[] = [];
    schedulesList.forEach((sch) =>
      sch.installments.forEach((inst) => {
        if (mapped.has(inst.id)) {
          list.push({
            id: inst.id,
            scheduleId: sch.id,
            name: inst.name,
            scheduleName: sch.name,
          });
        }
      }),
    );
    return list;
  }, [schedulesList, mappings]);

  /** Nothing to price until Fee Settings has been through. */
  const notConfigured = !loadingMatrix && (mappedClasses.length === 0 || installments.length === 0);

  const isCellMapped = useCallback(
    (cls: ClassItem, inst: Installment) => {
      const bySchedule = mappings[cls.id] || mappings[cls.name] || {};
      return (bySchedule[inst.scheduleId] || []).includes(inst.id);
    },
    [mappings],
  );

  /* ---------------------------------------------------------------------- */
  /* Per-stop rollups, so a row says what it costs without being opened      */
  /* ---------------------------------------------------------------------- */

  const stopTotals = useMemo(() => {
    const out: Record<string, { total: number; filled: number; cells: number }> = {};
    const grids: AllStopPricing = { ...allStopPricing };
    if (selectedStopId) grids[selectedStopId] = amounts;

    stops.forEach((stop) => {
      const grid = grids[stop.id];
      let total = 0;
      let filled = 0;
      let cells = 0;
      mappedClasses.forEach((cls) => {
        installments.forEach((inst) => {
          if (!isCellMapped(cls, inst)) return;
          cells += 1;
          const value = grid ? readAmount(grid, cls, inst.id) : 0;
          if (value > 0) {
            total += value;
            filled += 1;
          }
        });
      });
      out[stop.id] = { total, filled, cells };
    });
    return out;
  }, [
    allStopPricing,
    amounts,
    selectedStopId,
    stops,
    mappedClasses,
    installments,
    isCellMapped,
  ]);

  const isStopPriced = (stopId: string) => (stopTotals[stopId]?.filled ?? 0) > 0;

  const routePricedCount = useCallback(
    (routeId: string) =>
      stops.filter((s) => s.route_id === routeId && isStopPriced(s.id)).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stops, stopTotals],
  );

  const summary = useMemo(() => {
    const withStops = new Set(stops.map((s) => s.route_id));
    const priced = stops.filter((s) => isStopPriced(s.id)).length;
    return {
      routes: routes.length,
      routesWithoutStops: routes.filter((r) => !withStops.has(r.id)).length,
      stops: stops.length,
      priced,
      unpriced: stops.length - priced,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routes, stops, stopTotals]);

  /** What step one of the guide can honestly claim, on either view. */
  const guideInstalments = useMemo(
    () => ({
      done: !loadingMatrix && mappedClasses.length > 0 && installments.length > 0,
      label: `${mappedClasses.length} class${mappedClasses.length === 1 ? '' : 'es'} mapped to ${installments.length} instalment${installments.length === 1 ? '' : 's'}`,
    }),
    [loadingMatrix, mappedClasses.length, installments.length],
  );

  /* ---------------------------------------------------------------------- */
  /* Grid editing                                                            */
  /* ---------------------------------------------------------------------- */

  const changedCells = useMemo(() => {
    let count = 0;
    mappedClasses.forEach((cls) =>
      installments.forEach((inst) => {
        if (!isCellMapped(cls, inst)) return;
        if (readAmount(amounts, cls, inst.id) !== readAmount(savedAmounts, cls, inst.id)) {
          count += 1;
        }
      }),
    );
    return count;
  }, [mappedClasses, installments, amounts, savedAmounts, isCellMapped]);

  const openStopTotal = useMemo(() => {
    let sum = 0;
    mappedClasses.forEach((cls) =>
      installments.forEach((inst) => {
        if (isCellMapped(cls, inst)) sum += readAmount(amounts, cls, inst.id);
      }),
    );
    return sum;
  }, [mappedClasses, installments, amounts, isCellMapped]);

  const classYearTotal = useCallback(
    (cls: ClassItem) =>
      installments.reduce(
        (sum, inst) => (isCellMapped(cls, inst) ? sum + readAmount(amounts, cls, inst.id) : sum),
        0,
      ),
    [installments, amounts, isCellMapped],
  );

  const setCell = (classId: string, instId: string, raw: string) => {
    const value = raw === '' ? 0 : Number(raw);
    if (!Number.isFinite(value) || value < 0) return;
    setAmounts((prev) => ({ ...prev, [classId]: { ...(prev[classId] || {}), [instId]: value } }));
  };

  /** The bulk box, parsed once, with the one error message it can produce. */
  const parsedBulk = (): number | null => {
    const value = Number(bulkAmount);
    if (bulkAmount.trim() === '' || !Number.isFinite(value) || value < 0) {
      toast.error('Type a non-negative amount in the "Fill with" box first');
      return null;
    }
    return value;
  };

  const fillAll = () => {
    const value = parsedBulk();
    if (value === null) return;
    setAmounts((prev) => {
      const next = { ...prev };
      mappedClasses.forEach((cls) => {
        next[cls.id] = { ...(next[cls.id] || {}) };
        installments.forEach((inst) => {
          if (isCellMapped(cls, inst)) next[cls.id][inst.id] = value;
        });
      });
      return next;
    });
    toast.success(`Filled every mapped cell with ${rupees(value)}`);
  };

  const fillColumn = (inst: Installment) => {
    const value = parsedBulk();
    if (value === null) return;
    setAmounts((prev) => {
      const next = { ...prev };
      mappedClasses.forEach((cls) => {
        if (!isCellMapped(cls, inst)) return;
        next[cls.id] = { ...(next[cls.id] || {}), [inst.id]: value };
      });
      return next;
    });
    toast.success(`Filled ${inst.name} with ${rupees(value)}`);
  };

  const fillRow = (cls: ClassItem) => {
    const value = parsedBulk();
    if (value === null) return;
    setAmounts((prev) => {
      const next = { ...prev, [cls.id]: { ...(prev[cls.id] || {}) } };
      installments.forEach((inst) => {
        if (isCellMapped(cls, inst)) next[cls.id][inst.id] = value;
      });
      return next;
    });
    toast.success(`Filled ${cls.name} with ${rupees(value)} per instalment`);
  };

  const saveGrid = () => {
    if (!selectedStop) return;
    startTransition(async () => {
      const res = await saveStopClassInstallmentPricing(selectedStop.id, amounts);
      if (res.ok) {
        toast.success(`Saved transport prices for ${selectedStop.name}`);
        setSavedAmounts(amounts);
        setAllStopPricing((prev) => ({ ...prev, [selectedStop.id]: { ...amounts } }));
        setActiveView('route_overview');
        router.refresh();
      } else {
        notifyActionFailure(res, { title: 'Could not save the prices for this stop' });
      }
    });
  };

  /* ---------------------------------------------------------------------- */
  /* Copying                                                                 */
  /* ---------------------------------------------------------------------- */

  const otherRoutes = useMemo(
    () => routes.filter((r) => r.id !== selectedRouteId),
    [routes, selectedRouteId],
  );
  const otherStops = useMemo(
    () => (sourceStop ? routeStops.filter((s) => s.id !== sourceStop.id) : []),
    [routeStops, sourceStop],
  );

  const copyRoute = () => {
    if (!selectedRouteId || targetRouteIds.length === 0) {
      toast.error('Pick at least one route to copy into');
      return;
    }
    startTransition(async () => {
      const res = await copyRouteInstallmentPricing(selectedRouteId, targetRouteIds);
      if (!res.ok) {
        notifyActionFailure(res, { title: 'Could not copy this route’s prices' });
        return;
      }
      toast.success(
        `Copied ${selectedRoute?.name} prices into ${targetRouteIds.length} route${targetRouteIds.length === 1 ? '' : 's'}`,
      );
      // Mirror the server's stop-by-sequence match so the list marks the
      // targets priced straight away rather than after a round trip.
      const sourceStops = stops.filter((s) => s.route_id === selectedRouteId);
      setAllStopPricing((prev) => {
        const next = { ...prev };
        stops
          .filter((s) => targetRouteIds.includes(s.route_id))
          .forEach((target) => {
            const match =
              sourceStops.find((s) => s.sequence_no === target.sequence_no) || sourceStops[0];
            if (!match) return;
            const grid = match.id === selectedStopId ? amounts : prev[match.id];
            if (grid) next[target.id] = { ...grid };
          });
        return next;
      });
      setCopyRouteOpen(false);
      router.refresh();
    });
  };

  const copyStop = () => {
    if (!sourceStop || targetStopIds.length === 0) {
      toast.error('Pick at least one stop to copy into');
      return;
    }
    startTransition(async () => {
      const res = await copyStopInstallmentPricingToOtherStops(sourceStop.id, targetStopIds);
      if (!res.ok) {
        notifyActionFailure(res, { title: 'Could not copy this stop’s prices' });
        return;
      }
      toast.success(
        `Copied ${sourceStop.name} into ${targetStopIds.length} stop${targetStopIds.length === 1 ? '' : 's'}`,
      );
      const grid = sourceStop.id === selectedStopId ? amounts : allStopPricing[sourceStop.id];
      if (grid) {
        setAllStopPricing((prev) => {
          const next = { ...prev };
          targetStopIds.forEach((id) => {
            next[id] = { ...grid };
          });
          return next;
        });
      }
      setCopyStopOpen(false);
      router.refresh();
    });
  };

  /* ====================================================================== */
  /* VIEW 2 — the price grid for one stop                                    */
  /* ====================================================================== */

  if (activeView === 'modify_installments') {
    return (
      <div className="space-y-4 pb-24">
        <TransportFeeGuide
          step={3}
          route={selectedRoute ?? undefined}
          stop={selectedStop ? { name: selectedStop.name } : undefined}
          instalments={guideInstalments}
        />

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <Button
              variant="outline"
              size="icon-sm"
              onClick={() => setActiveView('route_overview')}
              title="Back to the stop list"
            >
              <ArrowLeft className="size-4" />
            </Button>
            <div className="min-w-0">
              <p className="eyebrow">
                {selectedRoute?.code || selectedRoute?.name} · Stop #{selectedStop?.sequence_no}
              </p>
              <h2 className="truncate text-base font-semibold tracking-tight text-foreground">
                {selectedStop?.name}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="hidden text-right sm:block">
              <p className="eyebrow">Year total, all classes</p>
              <p className="text-sm font-semibold tabular-nums text-foreground">
                {rupees(openStopTotal)}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setAmounts(savedAmounts);
                toast.info('Reverted to the last saved prices');
              }}
              disabled={changedCells === 0}
            >
              <RotateCcw className="size-3.5" /> Revert
            </Button>
          </div>
        </div>

        {/* Fill helper — the reason this grid is not 90 boxes typed by hand. */}
        <div className="rounded-lg border border-border bg-surface/60 px-4 py-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="bulk-amount" className="text-xs font-medium">
                Fill with
              </Label>
              <div className="relative w-40">
                <IndianRupee className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="bulk-amount"
                  type="number"
                  min="0"
                  inputMode="numeric"
                  value={bulkAmount}
                  onChange={(e) => setBulkAmount(e.target.value)}
                  placeholder="1500"
                  className="h-9 pl-7 tabular-nums"
                />
              </div>
            </div>
            <Button variant="outline" size="sm" onClick={fillAll} className="mb-0.5">
              <Wand2 className="size-3.5" /> Fill every cell
            </Button>
            <p className="mb-2 max-w-md text-xs leading-relaxed text-muted-foreground">
              Type an amount, then fill the whole grid, one instalment column, or one class row —
              and correct the handful that differ. Cells marked{' '}
              <span className="font-medium text-foreground">NA</span> are classes Fee Settings does
              not bill in that instalment.
            </p>
          </div>
        </div>

        {loadingAmounts ? (
          <div className="flex items-center justify-center gap-2 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] py-16 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin text-primary-strong" /> Loading this stop’s prices…
          </div>
        ) : (
          <div className="overflow-x-auto rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-border bg-surface">
                  <th className="sticky left-0 z-20 min-w-[11rem] border-r border-border bg-surface px-3 py-2.5 text-left">
                    <span className="eyebrow">Class</span>
                  </th>
                  {installments.map((inst) => (
                    <th
                      key={inst.id}
                      className="min-w-[9.5rem] border-l border-border px-3 py-2 text-center"
                    >
                      <p className="text-xs font-semibold text-foreground">{inst.name}</p>
                      <p className="truncate text-[0.6875rem] text-muted-foreground">
                        {inst.scheduleName}
                      </p>
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => fillColumn(inst)}
                        className="mt-1"
                        title={`Fill this column with the amount in the "Fill with" box`}
                      >
                        Fill column
                      </Button>
                    </th>
                  ))}
                  <th className="min-w-[7rem] border-l border-border px-3 py-2.5 text-right">
                    <span className="eyebrow">Year total</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {mappedClasses.map((cls) => (
                  <tr key={cls.id} className="group border-b border-border last:border-0">
                    <th
                      scope="row"
                      className="sticky left-0 z-10 border-r border-border bg-card px-3 py-2 text-left font-medium whitespace-nowrap group-hover:bg-accent/25"
                    >
                      <span className="flex items-center gap-2">
                        <span className="truncate">{cls.name}</span>
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => fillRow(cls)}
                          className="opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                          title={`Fill every instalment for ${cls.name}`}
                        >
                          Fill row
                        </Button>
                      </span>
                    </th>

                    {installments.map((inst) => {
                      if (!isCellMapped(cls, inst)) {
                        return (
                          <td
                            key={inst.id}
                            className="border-l border-border bg-surface/50 px-3 py-2 text-center"
                          >
                            <span
                              className="text-xs text-muted-foreground"
                              title={`${cls.name} is not billed in ${inst.name}. Change this in Fee Settings.`}
                            >
                              NA
                            </span>
                          </td>
                        );
                      }

                      const value = readAmount(amounts, cls, inst.id);
                      const changed = value !== readAmount(savedAmounts, cls, inst.id);

                      return (
                        <td key={inst.id} className="border-l border-border px-2 py-1.5">
                          <div className="relative mx-auto max-w-[8rem]">
                            <IndianRupee className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                            <Input
                              type="number"
                              min="0"
                              inputMode="numeric"
                              aria-label={`${cls.name}, ${inst.name}`}
                              value={value === 0 ? '' : value}
                              onChange={(e) => setCell(cls.id, inst.id, e.target.value)}
                              disabled={!canEdit}
                              placeholder="0"
                              className={cn(
                                'h-8 pl-7 text-right tabular-nums',
                                changed && 'border-warning bg-warning-subtle',
                              )}
                            />
                          </div>
                        </td>
                      );
                    })}

                    <td className="border-l border-border px-3 py-2 text-right text-sm font-semibold tabular-nums">
                      {rupees(classYearTotal(cls))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Sticky bar, but only while there is something to save — a permanent
            one is a strip of chrome that means nothing by the third screen. */}
        {changedCells > 0 && (
          <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 px-4 py-3 backdrop-blur-md">
            <div className="mx-auto flex max-w-7xl items-center justify-between gap-4">
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Badge variant="warning">{changedCells} unsaved</Badge>
                <span className="hidden sm:inline">
                  {selectedStop?.name} · {rupees(openStopTotal)} across all classes
                </span>
              </p>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => setAmounts(savedAmounts)}>
                  Discard
                </Button>
                <Button size="sm" onClick={saveGrid} disabled={isPending || !canEdit}>
                  {isPending ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Check className="size-4" />
                  )}
                  Save stop prices
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  /* ====================================================================== */
  /* VIEW 1 — routes, their stops, and what each stop costs                  */
  /* ====================================================================== */

  return (
    <div className="space-y-4">
      <TransportFeeGuide
        step={2}
        route={selectedRoute ?? undefined}
        instalments={guideInstalments}
      />

      {notConfigured && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/40 bg-warning-subtle px-4 py-3">
          <TriangleAlert className="size-4 shrink-0 text-warning-foreground" />
          <p className="min-w-0 flex-1 text-sm text-warning-foreground">
            No class has transport instalments mapped yet, so there is nothing to price. Map them in
            Fee Settings first — the grid here is built from that mapping.
          </p>
          <Button size="sm" variant="outline" asChild>
            <Link href="/transport/fees/settings">
              Open Fee Settings <ArrowRight className="size-3.5" />
            </Link>
          </Button>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Routes" value={summary.routes} icon={RouteIcon} tone="primary" index={0} />
        <StatCard
          label="Stops"
          value={summary.stops}
          hint={
            summary.routesWithoutStops > 0
              ? `${summary.routesWithoutStops} route${summary.routesWithoutStops === 1 ? '' : 's'} with no stops`
              : 'Every route has stops'
          }
          icon={MapPin}
          tone="info"
          index={1}
        />
        <StatCard
          label="Priced stops"
          value={summary.priced}
          hint="Carry an amount for at least one class"
          icon={CircleCheck}
          tone="success"
          index={2}
        />
        <StatCard
          label="Still unpriced"
          value={summary.unpriced}
          hint={summary.unpriced > 0 ? 'Students here cannot be billed' : 'Nothing left to price'}
          icon={CircleDashed}
          tone={summary.unpriced > 0 ? 'warning' : 'neutral'}
          index={3}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-[18rem_1fr] xl:grid-cols-[20rem_1fr]">
        {/* Routes */}
        <aside className="space-y-3 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={searchRoute}
              onChange={(e) => setSearchRoute(e.target.value)}
              placeholder="Search routes…"
              aria-label="Search routes"
              className="h-9 pl-8"
            />
          </div>

          <div className="max-h-[32rem] space-y-1 overflow-y-auto pr-0.5">
            {filteredRoutes.length === 0 ? (
              <p className="px-2 py-8 text-center text-sm text-muted-foreground">
                No route matches “{searchRoute}”.
              </p>
            ) : (
              filteredRoutes.map((route) => {
                const active = route.id === selectedRouteId;
                const total = stops.filter((s) => s.route_id === route.id).length;
                const priced = routePricedCount(route.id);

                return (
                  <button
                    key={route.id}
                    type="button"
                    onClick={() => setSelectedRouteId(route.id)}
                    aria-current={active ? 'true' : undefined}
                    className={cn(
                      'w-full rounded-md border px-3 py-2 text-left transition-colors',
                      active
                        ? 'border-primary/40 bg-primary-subtle/50'
                        : 'border-transparent hover:bg-accent/50',
                    )}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span
                        className={cn(
                          'truncate text-sm',
                          active ? 'font-semibold text-foreground' : 'font-medium',
                        )}
                      >
                        {route.name}
                      </span>
                      {route.code && (
                        <Badge variant="secondary" className="shrink-0 font-mono">
                          {route.code}
                        </Badge>
                      )}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {total === 0
                        ? 'No stops mapped'
                        : priced === total
                          ? `All ${total} stops priced`
                          : `${priced} of ${total} stops priced`}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Stops on the selected route */}
        <section className="min-w-0 space-y-3">
          {!selectedRoute ? (
            <EmptyState
              icon={RouteIcon}
              title="No routes yet"
              description="Add a route and its stops under Route Management, then come back to price them."
              action={
                <Button variant="outline" size="sm" asChild>
                  <Link href="/transport">Go to Route Management</Link>
                </Button>
              }
            />
          ) : (
            <div className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
              <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface px-4 py-3">
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-semibold text-foreground">
                    {selectedRoute.name}
                    {selectedRoute.code && (
                      <span className="ml-2 font-mono text-xs font-normal text-muted-foreground">
                        {selectedRoute.code}
                      </span>
                    )}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    A child is billed for the stop they board at, so each stop is priced on its own.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {canEdit && otherRoutes.length > 0 && routePricedCount(selectedRoute.id) > 0 && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setTargetRouteIds([]);
                        setCopyRouteOpen(true);
                      }}
                    >
                      <Copy className="size-3.5" /> Copy route to…
                    </Button>
                  )}
                  <Button variant="outline" size="sm" asChild>
                    <Link href="/transport/fees/settings">
                      <Settings2 className="size-3.5" /> Fee Settings
                    </Link>
                  </Button>
                </div>
              </header>

              {routeStops.length === 0 ? (
                <EmptyState
                  icon={MapPin}
                  title="This route has no stops"
                  description="Prices hang off stops. Add stops to this route under Route Management first."
                  className="rounded-none border-0"
                  action={
                    <Button variant="outline" size="sm" asChild>
                      <Link href={`/transport/routes/${selectedRoute.id}`}>Edit this route</Link>
                    </Button>
                  }
                />
              ) : (
                <ul className="divide-y divide-border">
                  {routeStops.map((stop) => {
                    const roll = stopTotals[stop.id] ?? { total: 0, filled: 0, cells: 0 };
                    const priced = roll.filled > 0;
                    const partial = priced && roll.filled < roll.cells;

                    return (
                      <li
                        key={stop.id}
                        className="flex flex-wrap items-center gap-3 px-4 py-3 transition-colors hover:bg-accent/25"
                      >
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-semibold tabular-nums text-muted-foreground">
                          {stop.sequence_no}
                        </span>

                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-foreground">
                            {stop.name}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {notConfigured
                              ? 'Waiting on Fee Settings'
                              : priced
                                ? `${rupees(roll.total)} a year across ${roll.filled} of ${roll.cells} class instalments`
                                : 'No amount set — students boarding here cannot be billed'}
                          </p>
                        </div>

                        <Badge
                          variant={priced ? (partial ? 'warning' : 'success') : 'secondary'}
                          className="shrink-0"
                        >
                          {priced ? (partial ? 'Partly priced' : 'Priced') : 'Not priced'}
                        </Badge>

                        <div className="flex shrink-0 items-center gap-2">
                          {canEdit && priced && routeStops.length > 1 && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setSourceStop(stop);
                                setTargetStopIds([]);
                                setCopyStopOpen(true);
                              }}
                              title={`Copy ${stop.name} prices to other stops on this route`}
                            >
                              <Copy className="size-3.5" /> Copy
                            </Button>
                          )}
                          <Button
                            variant={priced ? 'outline' : 'default'}
                            size="sm"
                            disabled={notConfigured}
                            onClick={() => {
                              setSelectedStopId(stop.id);
                              setActiveView('modify_installments');
                            }}
                          >
                            {priced ? 'Edit prices' : 'Set prices'}
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Copy one route's prices onto others */}
      <Dialog open={copyRouteOpen} onOpenChange={setCopyRouteOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Copy {selectedRoute?.name} prices</DialogTitle>
            <DialogDescription>
              Each target route’s stops take the prices of the stop at the same position on{' '}
              {selectedRoute?.name}. Existing prices on those stops are replaced.
            </DialogDescription>
          </DialogHeader>

          <PickList
            items={otherRoutes.map((r) => ({
              id: r.id,
              title: r.name,
              subtitle: `${stops.filter((s) => s.route_id === r.id).length} stops`,
              badge: r.code ?? undefined,
            }))}
            selected={targetRouteIds}
            onChange={setTargetRouteIds}
            allLabel="Every other route"
          />

          <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
            <Button variant="ghost" size="sm" onClick={() => setCopyRouteOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={copyRoute}
              disabled={isPending || targetRouteIds.length === 0}
            >
              {isPending ? <Loader2 className="size-4 animate-spin" /> : <Copy className="size-4" />}
              Copy to {targetRouteIds.length || 0} route{targetRouteIds.length === 1 ? '' : 's'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Copy one stop's prices onto others on the same route */}
      <Dialog open={copyStopOpen} onOpenChange={setCopyStopOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Copy {sourceStop?.name} prices</DialogTitle>
            <DialogDescription>
              The class and instalment amounts on {sourceStop?.name} replace whatever the stops you
              pick carry now.
            </DialogDescription>
          </DialogHeader>

          <PickList
            items={otherStops.map((s) => ({
              id: s.id,
              title: s.name,
              subtitle: isStopPriced(s.id)
                ? `Currently ${rupees(stopTotals[s.id]?.total ?? 0)} — will be replaced`
                : 'Not priced yet',
              badge: `#${s.sequence_no}`,
            }))}
            selected={targetStopIds}
            onChange={setTargetStopIds}
            allLabel="Every other stop on this route"
          />

          <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
            <Button variant="ghost" size="sm" onClick={() => setCopyStopOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" onClick={copyStop} disabled={isPending || targetStopIds.length === 0}>
              {isPending ? <Loader2 className="size-4 animate-spin" /> : <Copy className="size-4" />}
              Copy to {targetStopIds.length || 0} stop{targetStopIds.length === 1 ? '' : 's'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* A checkable list, shared by both copy dialogs                              */
/* -------------------------------------------------------------------------- */

function PickList({
  items,
  selected,
  onChange,
  allLabel,
}: {
  items: { id: string; title: string; subtitle?: string; badge?: string }[];
  selected: string[];
  onChange: (next: string[]) => void;
  allLabel: string;
}) {
  const allOn = items.length > 0 && selected.length === items.length;

  const row = (
    id: string,
    on: boolean,
    onToggle: () => void,
    title: string,
    subtitle?: string,
    badge?: string,
  ) => (
    <button
      key={id}
      type="button"
      onClick={onToggle}
      aria-pressed={on}
      className={cn(
        'flex w-full items-center gap-3 rounded-md border px-3 py-2 text-left transition-colors',
        on ? 'border-primary/40 bg-primary-subtle/40' : 'border-border hover:bg-accent/40',
      )}
    >
      <span
        className={cn(
          'flex size-4 shrink-0 items-center justify-center rounded-[0.25rem] border',
          on ? 'border-primary bg-primary text-primary-foreground' : 'border-input',
        )}
        aria-hidden
      >
        {on && <Check className="size-3" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-foreground">{title}</span>
        {subtitle && <span className="block truncate text-xs text-muted-foreground">{subtitle}</span>}
      </span>
      {badge && (
        <Badge variant="secondary" className="shrink-0 font-mono">
          {badge}
        </Badge>
      )}
    </button>
  );

  return (
    <div className="space-y-2">
      {row(
        '__all__',
        allOn,
        () => onChange(allOn ? [] : items.map((i) => i.id)),
        allLabel,
        `${items.length} in total`,
      )}
      <div className="max-h-64 space-y-1.5 overflow-y-auto pr-0.5">
        {items.map((item) =>
          row(
            item.id,
            selected.includes(item.id),
            () =>
              onChange(
                selected.includes(item.id)
                  ? selected.filter((id) => id !== item.id)
                  : [...selected, item.id],
              ),
            item.title,
            item.subtitle,
            item.badge,
          ),
        )}
      </div>
    </div>
  );
}
