'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Armchair,
  Bus,
  CalendarClock,
  CheckCircle2,
  Fuel,
  Gauge,
  IdCard,
  LayoutDashboard,
  MapPin,
  Phone,
  Route as RouteIcon,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Snowflake,
  UserRound,
  Wrench,
  type AppIcon,
} from '@/components/icon-set';

import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { StatCard } from '@/components/shared/stat-card';
import {
  BAND_LABELS,
  BAND_STYLES,
  DOCUMENT_TYPE_LABELS,
  VEHICLE_DOCUMENT_TYPES,
  documentHealth,
  worstBand,
  type DocumentBand,
} from '@/features/transport/documents';
import type { Vehicle360Snapshot } from '@/features/transport/vehicle-360';
import {
  TRIP_WINDOW_DAYS,
  isVehicle360Tab,
  type Vehicle360Tab,
} from '@/features/transport/vehicle-360-constants';
import {
  runsToday,
  seatLoads,
  summariseFuel,
  summariseService,
} from '@/features/transport/vehicle-360-math';
import { TRANSPORT_DIRECTION_LABELS } from '@/features/transport/schema';
import { formatDate, formatNumber, formatRupees } from '@/lib/format';
import { cn } from '@/lib/utils';
import { VehicleDetailsManager, type VehicleDetails } from './vehicle-details-manager';
import { VehicleDocumentsPanel, type VehicleDocumentRow } from './vehicle-documents-panel';
import { VehicleFuel, VehicleService } from './vehicle-360-logs';
import { VehicleSeats } from './vehicle-360-seats';
import { Fact, Panel, SHIFT_LABELS, TRIP_STATUS_LABELS, clock } from './vehicle-360-shared';
import { RunStateBadge, VehicleTrips } from './vehicle-360-trips';

interface Alert {
  tone: 'destructive' | 'warning';
  text: string;
  tab: Vehicle360Tab;
}

/**
 * One bus, all of it: who rides it, how today's runs are going, what it burns,
 * what the workshop has done to it, whether its papers are in order, and its
 * registration record — each a tab, with the overview answering "is this bus
 * fit to run, and is anything about it wrong" before any tab is opened.
 */
export function Vehicle360({
  vehicle,
  snapshot,
  documents,
  photoUrl,
  canEdit,
  initialTab,
}: {
  vehicle: VehicleDetails;
  snapshot: Vehicle360Snapshot;
  documents: VehicleDocumentRow[];
  photoUrl: string | null;
  canEdit: boolean;
  initialTab: Vehicle360Tab;
}) {
  const [tab, setTab] = useState<Vehicle360Tab>(initialTab);
  const { routes, runs, riders, crew, trips, fuel, service, today, todayWeekday, odometer } = snapshot;
  const capacity = vehicle.capacity && vehicle.capacity > 0 ? vehicle.capacity : null;

  const loads = useMemo(() => seatLoads(routes, runs, riders), [routes, runs, riders]);
  const peak = loads.reduce((max, load) => Math.max(max, load.riders.length), 0);
  const todayRuns = useMemo(
    () => runsToday(runs, trips, today, todayWeekday),
    [runs, trips, today, todayWeekday],
  );
  const fuelSummary = useMemo(() => summariseFuel(fuel, today), [fuel, today]);
  const serviceSummary = useMemo(
    () => summariseService(service, today, odometer?.km ?? null),
    [service, today, odometer],
  );
  const crewById = useMemo(() => new Map(crew.map((c) => [c.id, c])), [crew]);

  // ── Papers ──────────────────────────────────────────────────────────────
  const papers = useMemo(() => {
    const onFile = new Set(documents.map((d) => d.document_type));
    const missing = VEHICLE_DOCUMENT_TYPES.filter((t) => !onFile.has(t.value));
    const expired = documents.filter(
      (d) => documentHealth(d.expiry_date, d.reminder_days ?? 30).band === 'expired',
    );
    const soon = documents.filter(
      (d) => documentHealth(d.expiry_date, d.reminder_days ?? 30).band === 'expiring_soon',
    );
    const worst = worstBand(documents);
    const band: DocumentBand = worst === 'valid' && missing.length > 0 ? 'missing' : worst;
    return { missing, expired, soon, band, onFile: VEHICLE_DOCUMENT_TYPES.length - missing.length };
  }, [documents]);

  // ── What needs someone to act ───────────────────────────────────────────
  const alerts = useMemo(() => {
    const out: Alert[] = [];
    for (const doc of papers.expired) {
      out.push({
        tone: 'destructive',
        text: `${DOCUMENT_TYPE_LABELS[doc.document_type] ?? doc.document_type} expired on ${formatDate(doc.expiry_date)}.`,
        tab: 'documents',
      });
    }
    for (const doc of papers.soon) {
      out.push({
        tone: 'warning',
        text: `${DOCUMENT_TYPE_LABELS[doc.document_type] ?? doc.document_type} ${documentHealth(doc.expiry_date, doc.reminder_days ?? 30).label.toLowerCase()} (${formatDate(doc.expiry_date)}).`,
        tab: 'documents',
      });
    }
    if (papers.missing.length > 0) {
      out.push({
        tone: 'warning',
        text: `Not on file: ${papers.missing.map((t) => t.label).join(', ')}.`,
        tab: 'documents',
      });
    }
    if (capacity === null) {
      out.push({ tone: 'warning', text: 'Seating capacity is not recorded.', tab: 'details' });
    }
    for (const load of loads) {
      if (capacity !== null && load.riders.length > capacity) {
        out.push({
          tone: 'destructive',
          text: `${load.routeName} (${load.label.toLowerCase()}) carries ${load.riders.length} riders on ${capacity} seats.`,
          tab: 'seats',
        });
      }
    }
    if (vehicle.is_active && routes.length === 0 && runs.length === 0) {
      out.push({ tone: 'warning', text: 'Not on any route this year.', tab: 'trips' });
    }
    if (!vehicle.is_active && (routes.length > 0 || runs.length > 0)) {
      out.push({
        tone: 'destructive',
        text: 'The bus is disabled but still set on a route or a run.',
        tab: 'trips',
      });
    }
    for (const run of runs) {
      if (run.isActive && !run.driverId) {
        out.push({ tone: 'destructive', text: `${run.name} has no driver.`, tab: 'trips' });
      }
    }
    // A route with no trips set up has no runs to carry a driver, so its own
    // driver is the only one there is.
    for (const route of routes) {
      const hasRuns = runs.some((run) => run.routeId === route.id);
      if (route.isActive && route.isDefaultBus && !hasRuns && !route.driverId) {
        out.push({ tone: 'warning', text: `${route.name} has no driver assigned.`, tab: 'trips' });
      }
    }
    const crewOnBus = new Set(
      [...runs, ...routes].flatMap((r) => [r.driverId, r.attendantId]).filter(Boolean),
    );
    for (const member of crew) {
      if (!crewOnBus.has(member.id) || !member.licenceExpiry || member.isAttendant) continue;
      const health = documentHealth(member.licenceExpiry, 30);
      if (health.band === 'expired') {
        out.push({
          tone: 'destructive',
          text: `${member.name}'s driving licence expired on ${formatDate(member.licenceExpiry)}.`,
          tab: 'trips',
        });
      } else if (health.band === 'expiring_soon') {
        out.push({
          tone: 'warning',
          text: `${member.name}'s driving licence ${health.label.toLowerCase()}.`,
          tab: 'trips',
        });
      }
    }
    const unclosed = trips.filter((t) => t.status === 'started' && t.tripDate < today).length;
    if (unclosed > 0) {
      out.push({
        tone: 'warning',
        text: `${unclosed} trip${unclosed === 1 ? ' from an earlier day is' : 's from earlier days are'} still marked as on the road.`,
        tab: 'trips',
      });
    }
    return out.sort((a, b) => (a.tone === b.tone ? 0 : a.tone === 'destructive' ? -1 : 1));
  }, [papers, capacity, loads, vehicle.is_active, routes, runs, crew, trips, today]);

  // The driver shown in the strip: the morning run's, else any run's, else the
  // route's.
  const mainDriverId =
    runs.find((r) => r.driverId)?.driverId ?? routes.find((r) => r.driverId)?.driverId ?? null;
  const mainDriver = mainDriverId ? (crewById.get(mainDriverId) ?? null) : null;

  const todayActive = todayRuns.filter((r) => r.state !== 'not_today' && r.state !== 'switched_off');
  const todayDone = todayActive.filter((r) => r.state === 'completed').length;
  const onRoad = todayActive.some((r) => r.state === 'started');

  function changeTab(value: string) {
    if (!isVehicle360Tab(value)) return;
    const next = value;
    setTab(next);
    const url = new URL(window.location.href);
    if (next === 'overview') url.searchParams.delete('tab');
    else url.searchParams.set('tab', next);
    window.history.replaceState(null, '', url);
    document
      .querySelector(`[data-vehicle-tab="${next}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  const TABS: Array<{ value: Vehicle360Tab; label: string; icon: AppIcon; count?: string; dot?: string }> = [
    { value: 'overview', label: 'Overview', icon: LayoutDashboard, dot: alerts.length ? 'bg-destructive' : undefined },
    { value: 'seats', label: 'Seats', icon: Armchair, count: capacity !== null ? `${peak}/${capacity}` : String(peak) },
    { value: 'trips', label: 'Trips', icon: CalendarClock, dot: onRoad ? 'bg-amber-500' : undefined },
    { value: 'fuel', label: 'Fuel log', icon: Fuel, count: fuel.length ? String(fuel.length) : undefined },
    { value: 'service', label: 'Service', icon: Wrench, count: service.length ? String(service.length) : undefined },
    {
      value: 'documents',
      label: 'Documents',
      icon: ShieldCheck,
      count: `${papers.onFile}/${VEHICLE_DOCUMENT_TYPES.length}`,
      dot: papers.expired.length ? 'bg-destructive' : papers.soon.length ? 'bg-amber-500' : undefined,
    },
    { value: 'details', label: 'Details', icon: Settings2 },
  ];

  return (
    <div className="space-y-5 text-xs">
      {/* ── The bus at a glance ───────────────────────────────────────────── */}
      <section className="flex flex-col gap-4 rounded-card border border-card-border bg-card p-4 shadow-[var(--card-shadow)] md:flex-row md:items-center">
        <div className="flex items-center gap-3 md:w-64 md:shrink-0">
          <div className="size-16 shrink-0 overflow-hidden rounded-xl border border-border bg-muted">
            {photoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={photoUrl} alt={vehicle.registration_no} className="size-full object-cover" />
            ) : (
              <div className="flex size-full items-center justify-center text-muted-foreground">
                <Bus className="size-7" />
              </div>
            )}
          </div>
          <div className="min-w-0 space-y-1">
            <p className="truncate font-mono text-sm font-bold text-foreground">{vehicle.registration_no}</p>
            <div className="flex flex-wrap gap-1">
              <Badge variant={vehicle.is_active ? 'success' : 'secondary'} className="px-1.5 py-0 text-[10px]">
                {vehicle.is_active ? 'In service' : 'Disabled'}
              </Badge>
              {vehicle.is_ac && (
                <Badge variant="info" className="gap-0.5 px-1.5 py-0 text-[10px]">
                  <Snowflake className="size-2.5" /> AC
                </Badge>
              )}
              {vehicle.gps_enabled && (
                <Badge variant="success" className="gap-0.5 px-1.5 py-0 text-[10px]">
                  <MapPin className="size-2.5" /> GPS
                </Badge>
              )}
              {onRoad && (
                <Badge variant="warning" className="px-1.5 py-0 text-[10px]">
                  On the road
                </Badge>
              )}
            </div>
          </div>
        </div>

        <dl className="grid flex-1 grid-cols-2 gap-x-4 gap-y-3 border-t border-border/60 pt-3 sm:grid-cols-3 md:border-l md:border-t-0 md:pl-4 md:pt-0 lg:grid-cols-6">
          <Fact
            label="Vehicle"
            value={vehicle.make_model || 'Bus'}
            hint={[vehicle.name, vehicle.model].filter(Boolean).join(' · ') || undefined}
          />
          <Fact
            label="Seats"
            value={capacity ?? 'Not recorded'}
            hint={capacity !== null && loads.length ? `${Math.max(capacity - peak, 0)} free at the busiest run` : undefined}
          />
          <Fact label="Category" value={vehicle.category === 'rented' ? 'Rented' : 'Owned'} hint={vehicle.speed_limit ? `Limit ${vehicle.speed_limit} km/h` : undefined} />
          <Fact
            label="Odometer"
            value={odometer ? `${formatNumber(odometer.km)} km` : '—'}
            hint={odometer ? `${odometer.source === 'fuel' ? 'Fill' : 'Service'} on ${formatDate(odometer.date)}` : 'No reading yet'}
            mono
          />
          <Fact
            label="Routes"
            value={routes.length ? routes.map((r) => r.code || r.name).join(', ') : 'None'}
            hint={`${runs.length} run${runs.length === 1 ? '' : 's'}${snapshot.yearLabel ? ` · ${snapshot.yearLabel}` : ''}`}
          />
          <Fact
            label="Driver"
            value={mainDriver?.name ?? 'Not assigned'}
            hint={mainDriver?.phone ?? undefined}
          />
        </dl>
      </section>

      {snapshot.errors.length > 0 && (
        <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-[11px] text-destructive">
          <p className="font-semibold">Part of this page could not be read, so some figures may be missing:</p>
          <ul className="mt-1 list-disc pl-4">
            {snapshot.errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}

      <Tabs value={tab} onValueChange={changeTab} activationMode="manual" className="gap-5">
        {/* The scroll lives on a wrapper, not the list: the active tab's
            underline sits on the list's bottom border, and a scrolling list
            would clip it. Seven tabs do not fit a phone, and wrapping them
            onto two rows loses which one is selected. */}
        <div className="overflow-x-auto [scrollbar-width:none]">
          <TabsList
            variant="line"
            aria-label="Bus 360 sections"
            className="w-max min-w-full justify-start gap-5"
          >
            {TABS.map(({ value, label, icon: Icon, count, dot }) => (
              <TabsTrigger key={value} data-vehicle-tab={value} value={value} className="flex-none text-xs">
                <Icon className="size-3.5" />
                {label}
                {count && (
                  <span className="rounded-full bg-muted px-1.5 py-px font-mono text-[10px] text-muted-foreground">
                    {count}
                  </span>
                )}
                {dot && <span className={cn('size-1.5 rounded-full', dot)} aria-hidden />}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        {/* ── Overview ────────────────────────────────────────────────────── */}
        <TabsContent value="overview" className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Seats taken, busiest run"
              value={capacity !== null ? `${peak} / ${capacity}` : String(peak)}
              hint={
                loads.length === 0
                  ? 'Not on a route this year'
                  : capacity === null
                    ? 'Capacity not recorded'
                    : peak > capacity
                      ? `${peak - capacity} over capacity`
                      : `${capacity - peak} seats free`
              }
              icon={Armchair}
              tone={capacity !== null && peak > capacity ? 'destructive' : 'primary'}
              index={0}
            />
            <StatCard
              label="Today's runs"
              value={todayActive.length ? `${todayDone} / ${todayActive.length}` : '—'}
              hint={
                todayActive.length === 0
                  ? 'Nothing scheduled today'
                  : onRoad
                    ? 'On the road now'
                    : todayDone === todayActive.length
                      ? 'All runs completed'
                      : 'Completed so far'
              }
              icon={CalendarClock}
              tone={onRoad ? 'warning' : todayActive.length && todayDone === todayActive.length ? 'success' : 'info'}
              index={1}
            />
            <StatCard
              label="Fuel this month"
              value={formatRupees(fuelSummary.monthSpend)}
              hint={
                fuelSummary.mileage !== null
                  ? `Averages ${fuelSummary.mileage.toFixed(2)} km/L`
                  : `${fuelSummary.monthFills} fill${fuelSummary.monthFills === 1 ? '' : 's'}`
              }
              icon={Fuel}
              tone="neutral"
              index={2}
            />
            <StatCard
              label="Documents"
              value={`${papers.onFile} / ${VEHICLE_DOCUMENT_TYPES.length}`}
              hint={
                papers.expired.length
                  ? `${papers.expired.length} expired`
                  : papers.soon.length
                    ? `${papers.soon.length} due for renewal`
                    : papers.missing.length
                      ? `${papers.missing.length} not on file`
                      : 'All valid'
              }
              icon={papers.band === 'valid' ? ShieldCheck : ShieldAlert}
              tone={
                papers.band === 'expired'
                  ? 'destructive'
                  : papers.band === 'valid'
                    ? 'success'
                    : 'warning'
              }
              index={3}
            />
          </div>

          <Panel
            title="Needs attention"
            description={alerts.length ? `${alerts.length} thing${alerts.length === 1 ? '' : 's'} to sort out on this bus.` : undefined}
            icon={AlertTriangle}
            bodyClassName={alerts.length ? 'p-0' : undefined}
          >
            {alerts.length === 0 ? (
              <p className="flex items-center gap-2 text-[11px] text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="size-4" /> Nothing needs attention — papers, seats and crew are in order.
              </p>
            ) : (
              <ul className="divide-y divide-border/60">
                {alerts.map((alert, index) => (
                  <li key={index}>
                    <button
                      type="button"
                      onClick={() => changeTab(alert.tab)}
                      className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left hover:bg-muted/30"
                    >
                      <span
                        className={cn(
                          'size-2 shrink-0 rounded-full',
                          alert.tone === 'destructive' ? 'bg-destructive' : 'bg-amber-500',
                        )}
                        aria-hidden
                      />
                      <span className="flex-1 text-foreground">{alert.text}</span>
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        {TABS.find((t) => t.value === alert.tab)?.label}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
            <Panel title="Routes & runs" description="Where this bus goes this year, and today's state of each run." icon={RouteIcon} bodyClassName="p-0">
              {routes.length === 0 ? (
                <p className="px-4 py-8 text-center text-[11px] text-muted-foreground">Not on any route this year.</p>
              ) : (
                <ul className="divide-y divide-border/60">
                  {routes.map((route) => {
                    const routeRuns = todayRuns.filter((r) => r.run.routeId === route.id);
                    return (
                      <li key={route.id} className="space-y-2 px-4 py-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Link href={`/transport/routes/${route.id}`} className="font-semibold text-primary-strong hover:underline">
                            {route.name}
                            {route.code && <span className="ml-1 font-mono text-muted-foreground">({route.code})</span>}
                          </Link>
                          <span className="text-[11px] text-muted-foreground">
                            {TRANSPORT_DIRECTION_LABELS[route.direction] ?? route.direction} · {route.stopCount} stop
                            {route.stopCount === 1 ? '' : 's'}
                            {route.totalDistanceKm ? ` · ${route.totalDistanceKm} km` : ''}
                            {!route.isDefaultBus && ' · on loan for a run'}
                          </span>
                        </div>
                        {routeRuns.length === 0 ? (
                          <p className="text-[11px] text-muted-foreground">No trips set up on this route yet.</p>
                        ) : (
                          routeRuns.map(({ run, state, trips: runTrips }) => (
                            <div key={run.serviceId} className="flex items-center justify-between gap-2 rounded-md bg-muted/30 px-2.5 py-1.5">
                              <span className="min-w-0 truncate">
                                <span className="font-semibold text-foreground">{SHIFT_LABELS[run.shift]}</span>
                                <span className="text-muted-foreground">
                                  {' '}· {run.driverId ? (crewById.get(run.driverId)?.name ?? '—') : 'no driver'}
                                  {runTrips[0]?.startTime ? ` · started ${clock(runTrips[0].startTime)}` : ''}
                                </span>
                              </span>
                              <RunStateBadge state={state} />
                            </div>
                          ))
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>

            <div className="space-y-5">
              <Panel title="Crew" description="Drivers and attendants on this bus's runs." icon={UserRound} bodyClassName="p-0">
                {crew.length === 0 ? (
                  <p className="px-4 py-8 text-center text-[11px] text-muted-foreground">No crew assigned.</p>
                ) : (
                  <ul className="divide-y divide-border/60">
                    {crew.map((member) => {
                      const licence = member.licenceExpiry ? documentHealth(member.licenceExpiry, 30) : null;
                      return (
                        <li key={member.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                          <div className="min-w-0">
                            <p className="font-semibold text-foreground">
                              {member.name}{' '}
                              <span className="font-normal text-muted-foreground">
                                · {member.isAttendant ? 'Attendant' : 'Driver'}
                              </span>
                            </p>
                            <p className="flex flex-wrap items-center gap-x-3 text-[11px] text-muted-foreground">
                              {member.phone && (
                                <a href={`tel:${member.phone}`} className="inline-flex items-center gap-1 font-mono hover:text-primary-strong">
                                  <Phone className="size-3" /> {member.phone}
                                </a>
                              )}
                              {member.emergencyContact && <span>Emergency {member.emergencyContact}</span>}
                              {!member.isAttendant && (
                                <span className="inline-flex items-center gap-1 font-mono">
                                  <IdCard className="size-3" /> {member.licenceNo || '—'}
                                </span>
                              )}
                            </p>
                          </div>
                          {licence && !member.isAttendant && (
                            <Badge variant="outline" className={cn('px-2 py-0.5 text-[10px]', BAND_STYLES[licence.band])}>
                              Licence · {licence.label}
                            </Badge>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Panel>

              <Panel title="Latest" icon={Gauge}>
                <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <Fact
                    label="Last refill"
                    value={fuelSummary.last ? formatDate(fuelSummary.last.fuelingDate) : '—'}
                    hint={
                      fuelSummary.last
                        ? `${fuelSummary.last.litres.toFixed(1)} L · ${formatRupees(fuelSummary.last.cost)}`
                        : 'None recorded'
                    }
                  />
                  <Fact
                    label="Last service"
                    value={serviceSummary.last ? formatDate(serviceSummary.last.serviceDate) : '—'}
                    hint={
                      serviceSummary.last
                        ? `${serviceSummary.last.serviceType}${serviceSummary.kmSinceLast !== null ? ` · ${formatNumber(serviceSummary.kmSinceLast)} km ago` : ''}`
                        : 'None recorded'
                    }
                  />
                  <Fact
                    label="Last trip"
                    value={trips[0] ? formatDate(trips[0].tripDate) : '—'}
                    hint={
                      trips[0]
                        ? `${trips[0].serviceName ?? 'Trip'} · ${TRIP_STATUS_LABELS[trips[0].status]}`
                        : `None in ${TRIP_WINDOW_DAYS} days`
                    }
                  />
                </dl>
                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Papers</span>
                  <Badge variant="outline" className={cn('px-2 py-0.5 text-[10px]', BAND_STYLES[papers.band])}>
                    {BAND_LABELS[papers.band]}
                  </Badge>
                  <span className="text-[11px] text-muted-foreground">
                    {papers.onFile} of {VEHICLE_DOCUMENT_TYPES.length} on file
                  </span>
                </div>
              </Panel>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="seats">
          <VehicleSeats capacity={capacity} loads={loads} canEdit={canEdit} />
        </TabsContent>

        <TabsContent value="trips">
          <VehicleTrips
            routes={routes}
            runs={runs}
            trips={trips}
            crew={crew}
            today={today}
            todayWeekday={todayWeekday}
          />
        </TabsContent>

        <TabsContent value="fuel">
          <VehicleFuel fuel={fuel} today={today} />
        </TabsContent>

        <TabsContent value="service">
          <VehicleService service={service} today={today} odometerKm={odometer?.km ?? null} />
        </TabsContent>

        <TabsContent value="documents">
          <VehicleDocumentsPanel
            vehicleId={vehicle.id}
            schoolId={vehicle.school_id}
            documents={documents}
            canEdit={canEdit}
          />
        </TabsContent>

        <TabsContent value="details">
          <VehicleDetailsManager vehicle={vehicle} photoUrl={photoUrl} canEdit={canEdit} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
