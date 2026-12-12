import {
  ArrowLeftRight,
  Briefcase,
  Bus,
  CalendarClock,
  CircleSlash,
  Clock,
  Fuel,
  GraduationCap,
  IdCard,
  IndianRupee,
  MapPin,
  Milestone,
  Route,
  ScanLine,
  ShieldAlert,
  Signpost,
  TriangleAlert,
  Users,
  Wrench,
  ClipboardList,
} from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { ArrangeableDashboard, type ArrangeableWidget } from '@/components/dashboard/arrangeable';
import { BarList } from '@/components/dashboard/bar-list';
import { Funnel } from '@/components/dashboard/funnel';
import { ChartWell, DashField, GlassPanel, StatRow } from '@/components/dashboard/glass';
import { DashHero } from '@/components/dashboard/hero';
import { Meter } from '@/components/dashboard/meter';
import { MetricTile } from '@/components/dashboard/metric-tile';
import { STATUS } from '@/components/dashboard/palette';
import { RecordList } from '@/components/dashboard/record-list';
import { ShareBar } from '@/components/dashboard/share-bar';
import { StackedBars } from '@/components/dashboard/stacked-bars';
import { TrendArea } from '@/components/dashboard/trend-area';
import { compactMoney } from '@/components/dashboard/value-format';
import { PageHeader } from '@/components/shared/page-header';
import { TaskCards } from '@/components/shared/task-cards';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { getDashboardLayout } from '@/features/dashboard/layout';
import {
  EXPIRY_WARNING_DAYS,
  loadTransportDashboardAnalytics,
  TREND_MONTHS,
  WINDOW_DAYS,
} from '@/features/transport/dashboard-analytics';
import { requirePage } from '@/lib/auth/session';
import { formatCurrency, formatDate, formatNumber, titleCase } from '@/lib/format';

export const metadata: Metadata = { title: 'Transport dashboard' };

/**
 * The fleet, in one screen.
 *
 * ── Why compliance is the lead figure and not seat utilisation ──────────────
 * A route running at 60% is a commercial question the school can take its time
 * over. A bus whose insurance lapsed last week is a vehicle that must not leave
 * the gate, carrying children, with the school liable if it does. So the hero
 * counts lapsed and expiring papers, and everything about the fleet's shape sits
 * underneath it.
 *
 * Expiry is computed from `expiry_date` against today rather than read from the
 * stored `status` column, which is only as fresh as the last thing that wrote to
 * the row — a certificate that lapsed yesterday still reads `valid` until
 * something recalculates it, and a dashboard that repeats that is worse than one
 * that says nothing.
 *
 * ── Seats free is null, not zero ───────────────────────────────────────────
 * A bus with no capacity recorded has an unknown number of free seats, which is
 * not the same as none. Utilisation is measured only across vehicles that have a
 * capacity, and the count that do not is shown beside it so the figure can be
 * read for what it is.
 *
 * ── Three questions, in this order ─────────────────────────────────────────
 * Can the buses legally run (papers, crew, capacity), what has the fleet cost
 * (fuel, workshop, the rupees a kilometre), and has the fare been collected
 * (billed, paid, who owes). The money half is the same arithmetic the six
 * transport fee reports run — never a second resolution of the same fares, so
 * this page and the report the office prints cannot disagree.
 */
export default async function TransportDashboardPage() {
  await requirePage('transport');

  const [analytics, layout] = await Promise.all([
    loadTransportDashboardAnalytics(),
    getDashboardLayout('transport'),
  ]);

  const {
    routes,
    riders,
    capacity,
    overloaded,
    unstaffed,
    vehicles,
    drivers,
    expired,
    expiring,
    paperwork,
    costByMonth,
    fuel,
    workshop,
    running,
    distance,
    trips,
    services,
    scans,
    missedPickups,
    alertsRaised,
    stops,
    riderShape,
    staffRiders,
    feeSlabs,
    money,
  } = analytics;

  const activeRoutes = routes.filter((route) => route.is_active);
  const routeStops = routes.reduce((sum, route) => sum + route.stops, 0);
  const atRisk = expired.length + expiring.length;
  const runningCost = fuel.cost + workshop.cost;
  const collectedShare =
    money && money.billed > 0 ? Math.round((money.collected / money.billed) * 100) : null;

  const nothing = (title: string, description: string, icon = Bus) => (
    <EmptyState icon={icon} title={title} description={description} className="py-8" />
  );

  /** Every money panel says the same thing when the fare book would not resolve. */
  const noMoney = nothing(
    'The fare book did not resolve',
    'Transport fares are worked out from the stop pricing grid on every read. Open the transport fee reports to see what went wrong.',
    IndianRupee,
  );

  /*
   * ── Why the spans are what they are ─────────────────────────────────────
   *
   * The grid is twelve columns and a row that does not add up to twelve leaves
   * the remainder as bare page, which reads as a panel that failed to load
   * rather than as a design. Four rows did not.
   *
   * These are the DEFAULT arrangement — the one every school sees until
   * somebody resizes a panel — so they are the ones that have to tile. The
   * `defaultHidden` panels are excluded from the sum on purpose: they are off
   * until a reader turns one on, and a reader who does has the resize control
   * right there on its header.
   *
   * If you add a widget, add its span to the row it lands in and check the
   * total. The rows, in order: 3·3·3·3 / 3·3·3·3 / 4·4·4 / 4·4·4 / 8·4 / 6·6 / 6·6 /
   * 4·4·4 / 6·6 / 6·6 / 6·6 / 6·6 / 6·6 / 6·6 / 4·4·4.
   */
  const widgets: ArrangeableWidget[] = [
    /* ---- The figures ---------------------------------------------------- */

    {
      id: 'riders',
      title: 'Children riding',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={0}
          label="Children riding"
          value={formatNumber(riders)}
          icon={Users}
          tone="primary"
          href="/transport/assign"
          hint={`Across ${formatNumber(activeRoutes.length)} active routes and ${formatNumber(routeStops)} stops`}
        />
      ),
    },
    {
      id: 'fleet',
      title: 'Buses on the road',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={1}
          label="Buses on the road"
          value={formatNumber(vehicles.active)}
          icon={Bus}
          tone="info"
          href="/transport/vehicles"
          hint={
            vehicles.rented > 0
              ? `${formatNumber(vehicles.rented)} of them rented in`
              : vehicles.withGps > 0
                ? `${formatNumber(vehicles.withGps)} with GPS fitted`
                : 'No vehicle has GPS recorded'
          }
        />
      ),
    },
    {
      id: 'expired',
      title: 'Papers already lapsed',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={2}
          label="Papers already lapsed"
          value={formatNumber(expired.length)}
          icon={ShieldAlert}
          tone={expired.length > 0 ? 'destructive' : 'success'}
          hint={
            expired.length > 0
              ? 'That vehicle or driver must not run until it is renewed'
              : 'Every certificate on file is in date'
          }
        />
      ),
    },
    {
      id: 'expiring',
      title: 'Expiring within a month',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={3}
          label="Expiring within a month"
          value={formatNumber(expiring.length)}
          icon={CalendarClock}
          tone={expiring.length > 0 ? 'warning' : 'success'}
          hint={
            expiring.length > 0
              ? 'Renewable now, before they stop a bus'
              : `Nothing lapses in the next ${EXPIRY_WARNING_DAYS} days`
          }
        />
      ),
    },
    {
      id: 'outstanding',
      title: 'Fare outstanding',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={4}
          label="Fare outstanding"
          value={money ? formatCurrency(money.outstanding) : '—'}
          icon={IndianRupee}
          tone={money && money.outstanding > 0 ? 'destructive' : 'success'}
          href="/transport/reports"
          hint={
            !money
              ? 'The fare book did not resolve'
              : money.outstanding > 0
                ? `${formatNumber(money.defaulters)} riders owe it · ${formatCurrency(money.overdue)} already past its due date`
                : // Nothing owed and nothing ever charged both read zero here.
                  money.billed > 0
                  ? 'Every rider has settled what they were charged'
                  : 'No fare has been charged yet'
          }
        />
      ),
    },
    {
      id: 'collected',
      title: 'Fare collected',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={5}
          label="Fare collected"
          value={money ? formatCurrency(money.collected) : '—'}
          icon={Users}
          tone="success"
          href="/transport/reports"
          hint={
            money
              ? `${collectedShare ?? 0}% of the ${formatCurrency(money.billed)} billed this year`
              : 'The fare book did not resolve'
          }
        />
      ),
    },
    {
      id: 'fuel',
      title: 'Fuel spend',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={6}
          label="Fuel spend"
          value={formatCurrency(fuel.cost)}
          icon={Fuel}
          tone="warning"
          href="/transport/fuel-log"
          trend={costByMonth.map((month) => month.fuel)}
          hint={`${formatNumber(fuel.litres)} litres over ${formatNumber(fuel.fills)} fills in ${WINDOW_DAYS} days`}
        />
      ),
    },
    {
      id: 'workshop',
      title: 'Workshop spend',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={7}
          label="Workshop spend"
          value={formatCurrency(workshop.cost)}
          icon={Wrench}
          tone="info"
          href="/transport/logs"
          trend={costByMonth.map((month) => month.workshop)}
          hint={
            workshop.jobs > 0
              ? `${formatNumber(workshop.jobs)} ${workshop.jobs === 1 ? 'visit' : 'visits'} to a service station in ${WINDOW_DAYS} days`
              : `No bus has been serviced in ${WINDOW_DAYS} days`
          }
        />
      ),
    },
    {
      id: 'per-km',
      title: 'What a kilometre costs',
      span: 4,
      node: (
        <MetricTile
          className="h-full"
          index={8}
          label="What a kilometre costs"
          value={distance.costPerKm !== null ? formatCurrency(distance.costPerKm) : '—'}
          icon={Milestone}
          tone="neutral"
          href="/transport/fuel-log"
          hint={
            distance.km !== null
              ? `${formatNumber(distance.km)} km run, fuel and workshop together`
              : 'Two odometer readings on one bus are needed before a kilometre can be priced'
          }
        />
      ),
    },
    {
      id: 'drivers',
      title: 'Drivers on strength',
      span: 4,
      node: (
        <MetricTile
          className="h-full"
          index={9}
          label="Drivers on strength"
          value={formatNumber(drivers.active)}
          icon={IdCard}
          tone={drivers.licenceLapsed > 0 ? 'destructive' : 'neutral'}
          href="/transport/drivers"
          hint={
            drivers.licenceLapsed > 0
              ? `${formatNumber(drivers.licenceLapsed)} driving on a lapsed licence`
              : drivers.attendants > 0
                ? `${formatNumber(drivers.attendants)} of them are attendants`
                : 'No attendant is recorded'
          }
        />
      ),
    },
    {
      id: 'staff-riding',
      title: 'Staff on the bus',
      span: 4,
      node: (
        <MetricTile
          className="h-full"
          index={10}
          label="Staff on the bus"
          value={formatNumber(staffRiders.live)}
          icon={Briefcase}
          tone="neutral"
          href="/transport/assign"
          hint={
            staffRiders.live > 0
              ? 'Teachers and staff riding as passengers, not crew'
              : 'No staff member is down as a passenger'
          }
        />
      ),
    },
    {
      id: 'missed',
      title: 'Missed pickups open',
      span: 4,
      node: (
        <MetricTile
          className="h-full"
          index={11}
          label="Missed pickups open"
          value={formatNumber(missedPickups)}
          icon={TriangleAlert}
          tone={missedPickups > 0 ? 'destructive' : 'success'}
          href="/transport/logs"
          hint={
            missedPickups > 0
              ? 'A child was not picked up and nobody has closed it off'
              : alertsRaised > 0
                ? `${formatNumber(alertsRaised)} raised in ${WINDOW_DAYS} days, all resolved`
                : // The branch above is the "all resolved" case. This one is
                  // reached only when nothing was raised at all.
                  `No alert raised in ${WINDOW_DAYS} days`
          }
        />
      ),
    },
    {
      id: 'unstaffed',
      title: 'Routes that cannot run',
      span: 4,
      node: (
        <MetricTile
          className="h-full"
          index={12}
          label="Routes that cannot run"
          value={formatNumber(unstaffed.length)}
          icon={Route}
          tone={unstaffed.length > 0 ? 'warning' : 'success'}
          href="/transport"
          hint={
            unstaffed.length > 0
              ? 'No bus allotted, or a bus with no driver'
              : 'Every active route has a bus and a driver'
          }
        />
      ),
    },
    {
      id: 'unbillable',
      title: 'Stops that cannot bill',
      span: 4,
      node: (
        <MetricTile
          className="h-full"
          index={13}
          label="Stops that cannot bill"
          value={money ? formatNumber(money.gaps.length) : '—'}
          icon={CircleSlash}
          tone={money && money.gaps.length > 0 ? 'warning' : 'success'}
          href="/transport/reports"
          hint={
            !money
              ? 'The fare book did not resolve'
              : money.gaps.length > 0
                ? `${formatNumber(money.strandedRiders)} riders board there and are charged nothing`
                : 'Every stop with a rider on it can raise a fare'
          }
        />
      ),
    },

    /* ---- Can they run --------------------------------------------------- */

    {
      id: 'compliance',
      title: 'Papers to renew',
      span: 8,
      node: (
        <GlassPanel
          className="h-full"
          title="Papers to renew"
          description="See expired certificates first, then the ones due soon. The list uses the actual end date."
          tone="destructive"
          more={{ href: '/transport/vehicles', label: 'Vehicle register' }}
        >
          {atRisk > 0 ? (
            <RecordList
              items={[...expired, ...expiring].slice(0, 10).map((doc) => ({
                id: doc.id,
                title: `${doc.kind} · ${doc.owner}`,
                meta: `${doc.number} · expires ${formatDate(doc.expiresOn)}`,
                href: doc.ownerType === 'vehicle' ? '/transport/vehicles' : '/transport/drivers',
                trailing: (
                  <Badge variant={doc.daysLeft < 0 ? 'destructive' : 'secondary'}>
                    {doc.daysLeft < 0
                      ? `${formatNumber(Math.abs(doc.daysLeft))} days late`
                      : `${formatNumber(doc.daysLeft)} days left`}
                  </Badge>
                ),
              }))}
            />
          ) : (
            nothing(
              'Nothing needs renewing',
              `No certificate on file has lapsed or expires within ${EXPIRY_WARNING_DAYS} days.`,
              ShieldAlert,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'seats',
      title: 'Seats taken',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Seats taken"
          description="Riders against the seats the fleet actually has."
          tone="info"
          more={{ href: '/transport/assign', label: 'Route allocation' }}
        >
          <div className="space-y-4">
            {capacity > 0 ? (
              <Meter
                label="Fleet utilisation"
                ratio={riders / capacity}
                invert
                caption={`${formatNumber(riders)} riders against ${formatNumber(capacity)} seats`}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                No active vehicle has a capacity recorded, so there is nothing to measure the roll
                against.
              </p>
            )}
            <div className="space-y-0.5 border-t border-border/50 pt-3">
              <StatRow label="Active routes" value={formatNumber(activeRoutes.length)} href="/transport" />
              <StatRow label="Stops on them" value={formatNumber(routeStops)} href="/transport" />
              <StatRow
                label="Routes over capacity"
                value={formatNumber(overloaded.length)}
                hint={overloaded.length > 0 ? 'More riders than seats on the bus' : undefined}
                href="/transport"
              />
              <StatRow
                label="Buses with no capacity set"
                value={formatNumber(vehicles.noCapacity)}
                hint="Their free seats are unknown, not zero"
                href="/transport/vehicles"
              />
            </div>
          </div>
        </GlassPanel>
      ),
    },
    {
      id: 'paperwork',
      title: 'Papers on file, bus by bus',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Papers on file, bus by bus"
          description="This list only checks papers staff have added. To find missing papers, open the bus record."
          tone="warning"
          more={{ href: '/transport/vehicles', label: 'Compliance' }}
        >
          <div className="space-y-4">
            {vehicles.active > 0 ? (
              <Meter
                label="Buses with all six certificates"
                ratio={paperwork.complete / vehicles.active}
                caption={`${formatNumber(paperwork.complete)} of ${formatNumber(vehicles.active)} active buses have RC, insurance, fitness, pollution, permit and road tax on file`}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                No active vehicle is on file, so there is nothing to hold papers for.
              </p>
            )}
            <div className="space-y-0.5 border-t border-border/50 pt-3">
              <StatRow
                label="Partly papered"
                value={formatNumber(paperwork.partial)}
                hint="Some certificates on file, some never uploaded"
                href="/transport/vehicles"
              />
              <StatRow
                label="Nothing on file at all"
                value={formatNumber(paperwork.none)}
                hint={paperwork.none > 0 ? 'These buses cannot be shown to be legal' : undefined}
                href="/transport/vehicles"
              />
              <StatRow
                label="Drivers missing a paper"
                value={formatNumber(paperwork.driversIncomplete)}
                hint="Licence, police verification and medical fitness, and all three are required"
                href="/transport/drivers"
              />
            </div>
            {paperwork.missingByType.length > 0 && (
              <div className="border-t border-border/50 pt-3">
                <BarList
                  data={paperwork.missingByType.map((row) => ({
                    label: row.label,
                    value: row.value,
                    hint: `${row.value === 1 ? 'One bus' : `${formatNumber(row.value)} buses`} without it`,
                  }))}
                  format={formatNumber}
                  measure="Buses missing this certificate"
                />
              </div>
            )}
          </div>
        </GlassPanel>
      ),
    },
    {
      id: 'services',
      title: 'Services and their crew',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Services and their crew"
          description="A trip needs both a bus and a driver before it can run."
          tone="primary"
          more={{ href: '/transport', label: 'Services' }}
        >
          {services.total > 0 ? (
            <div className="space-y-4">
              <div className="space-y-0.5">
                <StatRow label="Services timetabled" value={formatNumber(services.active)} href="/transport" />
                <StatRow
                  label="No bus assigned"
                  value={formatNumber(services.noVehicle)}
                  hint={services.noVehicle > 0 ? 'Nothing is allotted to carry them' : undefined}
                  href="/transport"
                />
                <StatRow
                  label="No driver assigned"
                  value={formatNumber(services.noDriver)}
                  hint={services.noDriver > 0 ? 'A bus with nobody to drive it' : undefined}
                  href="/transport/drivers"
                />
                <StatRow
                  label="With no attendant"
                  value={formatNumber(services.noAttendant)}
                  hint="The second adult the law asks for"
                  href="/transport/drivers"
                />
              </div>
              {services.byShift.length > 0 && (
                <div className="border-t border-border/50 pt-3">
                  <ShareBar
                    data={services.byShift.map((row) => ({
                      name: titleCase(row.name),
                      value: row.value,
                    }))}
                    format="number"
                    measure="services"
                  />
                </div>
              )}
              {services.unrostered.length > 0 && (
                <div className="border-t border-border/50 pt-3">
                  <RecordList
                    items={services.unrostered.map((row) => ({
                      id: row.id,
                      title: row.title,
                      meta: row.meta,
                      href: '/transport',
                    }))}
                  />
                </div>
              )}
            </div>
          ) : (
            nothing(
              'No service is timetabled',
              'A route becomes a timetable when it has services on it. A morning run, an afternoon run, and the crew for each.',
              Clock,
            )
          )}
        </GlassPanel>
      ),
    },

    /* ---- What it carries ------------------------------------------------ */

    {
      id: 'load',
      title: 'Riders by route',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Riders by route"
          description="Which buses are full, and which are running half empty."
          tone="primary"
          more={{ href: '/transport', label: 'Route manager' }}
        >
          {routes.length > 0 ? (
            <BarList
              data={routes.map((route) => ({
                label: route.route_name,
                value: route.riders,
                hint:
                  route.capacity === null
                    ? `${formatNumber(route.stops)} stops · capacity not recorded`
                    : `${formatNumber(route.stops)} stops · ${formatNumber(route.capacity)} seats`,
              }))}
              format={formatNumber}
              measure="Riders by route"
            />
          ) : (
            nothing('No routes yet', 'Create a route and allot a bus to it.', Route)
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'busiest-stops',
      title: 'Busiest stops',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Busiest stops"
          description="Where the queue forms in the morning, showing the stops worth timing properly."
          tone="info"
          more={{ href: '/transport', label: 'Routes & stops' }}
        >
          {stops.load.length > 0 ? (
            <BarList
              data={stops.load}
              format={formatNumber}
              measure="Riders by stop"
            />
          ) : (
            nothing(
              'Nobody is assigned to a stop',
              'Assign a child to a stop and the load appears here.',
              Signpost,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'by-class',
      title: 'Riders by class',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Riders by class"
          description="The classes that actually travel on the buses."
          tone="neutral"
          more={{ href: '/transport/assign', label: 'Assignments' }}
        >
          {riderShape.byClass.length > 0 ? (
            <BarList
              data={riderShape.byClass.slice(0, 12)}
              format={formatNumber}
              measure="Riders by class"
            />
          ) : (
            nothing('No rider is on the bus', 'Assign a child to a stop to begin.', GraduationCap)
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'direction',
      title: 'Which way they ride',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Which way they ride"
          description="Both ways, morning only, or evening only, which is how a fare is often set."
          tone="info"
          more={{ href: '/transport/assign', label: 'Assignments' }}
        >
          {riderShape.byDirection.length > 0 ? (
            <ShareBar
              data={riderShape.byDirection.map((row) => ({
                name: row.name === 'both' ? 'Both ways' : titleCase(row.name),
                value: row.value,
              }))}
              format="number"
              measure="riders"
            />
          ) : (
            nothing('No rider is on the bus', 'Assign a child to a stop to begin.', ArrowLeftRight)
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'staff-riders',
      title: 'Staff riding the bus',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Staff riding the bus"
          description="People who ride the bus without working on it, such as a teacher who boards with the children."
          tone="neutral"
          more={{ href: '/transport/assign', label: 'Assignments' }}
        >
          {staffRiders.list.length > 0 ? (
            <div className="space-y-4">
              <RecordList
                items={staffRiders.list.map((row) => ({
                  id: row.id,
                  title: row.title,
                  meta: row.meta,
                  href: '/transport/assign',
                }))}
              />
              {staffRiders.byRoute.length > 1 && (
                <div className="border-t border-border/50 pt-3">
                  <BarList
                    data={staffRiders.byRoute}
                    format={formatNumber}
                    measure="Staff riders by route"
                  />
                </div>
              )}
            </div>
          ) : (
            nothing(
              'No staff member rides',
              'Staff are assigned to a stop the same way children are, from the route’s assign screen.',
              Briefcase,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'joining',
      title: 'Riders joining, month by month',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Riders joining, month by month"
          description={`When children came onto the bus across the last ${TREND_MONTHS} months, from the start date on each assignment.`}
          tone="success"
          more={{ href: '/transport/assign', label: 'Assignments' }}
        >
          <div className="space-y-4">
            {riderShape.joiningByMonth.some((month) => month.value > 0) ? (
              <ChartWell>
                <TrendArea data={riderShape.joiningByMonth} format="number" measure="Riders joining" />
              </ChartWell>
            ) : (
              nothing(
                'Nobody has joined in this window',
                'A new assignment appears here in the month it starts.',
                Users,
              )
            )}
            <div className="space-y-0.5 border-t border-border/50 pt-3">
              <StatRow
                label="Joined in the last 30 days"
                value={formatNumber(riderShape.joined)}
                href="/transport/assign"
              />
              <StatRow
                label="Rides that ended"
                value={formatNumber(riderShape.left)}
                hint="Their fare stops at the instalment they left in"
                href="/transport/assign"
              />
            </div>
          </div>
        </GlassPanel>
      ),
    },
    {
      id: 'trips',
      title: 'Trips run',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Trips run"
          description={`Every scheduled run of the last ${WINDOW_DAYS} days, by how it ended.`}
          tone="success"
          more={{ href: '/transport/logs', label: 'Trip log' }}
        >
          {Object.keys(trips).length > 0 ? (
            <ShareBar
              data={Object.entries(trips).map(([status, n]) => ({
                name: titleCase(status),
                value: n,
              }))}
              format="number"
              measure="trips"
            />
          ) : (
            nothing(
              'No trips recorded',
              'Trips appear here once services start running against a timetable.',
              MapPin,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'scans',
      title: 'Boarding scans',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Boarding scans"
          description={`How children were checked on and off across the last ${WINDOW_DAYS} days.`}
          tone="info"
          more={{ href: '/transport/logs', label: 'Trip log' }}
        >
          {scans.total > 0 ? (
            <div className="space-y-4">
              <ShareBar
                data={scans.byMethod.map((row) => ({
                  name: row.name === 'rfid' ? 'RFID card' : titleCase(row.name),
                  value: row.value,
                }))}
                format="number"
                measure="scans"
              />
              <div className="space-y-0.5 border-t border-border/50 pt-3">
                <StatRow label="Boardings" value={formatNumber(scans.boarded)} />
                <StatRow
                  label="Deboardings"
                  value={formatNumber(scans.total - scans.boarded)}
                  hint="A boarding with no matching deboarding means no one scanned the child off"
                />
              </div>
            </div>
          ) : (
            nothing(
              'Nothing has been scanned',
              'Boarding scans need a running trip and a card, biometric or app reader against it.',
              ScanLine,
            )
          )}
        </GlassPanel>
      ),
    },

    /* ---- What it costs -------------------------------------------------- */

    {
      id: 'running-trend',
      title: 'Running cost by month',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Running cost by month"
          description={`Diesel and the workshop together across the last ${TREND_MONTHS} months — the two bills that decide what a bus costs.`}
          tone="warning"
          more={{ href: '/transport/fuel-log', label: 'Fuel log' }}
        >
          {costByMonth.some((month) => month.fuel > 0 || month.workshop > 0) ? (
            <ChartWell>
              <StackedBars
                groups={costByMonth.map((month) => ({
                  label: month.label,
                  segments: [
                    { name: 'Fuel', value: month.fuel },
                    { name: 'Workshop', value: month.workshop },
                  ],
                }))}
                series={['Fuel', 'Workshop']}
                format={compactMoney}
                measure="Running cost"
              />
            </ChartWell>
          ) : (
            nothing(
              'Nothing has been spent',
              'Log a refill or a service visit and the months fill in.',
              Fuel,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'cost-per-bus',
      title: 'What each bus costs to run',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="What each bus costs to run"
          description={`Fuel plus workshop across the last ${WINDOW_DAYS} days, dearest first.`}
          tone="destructive"
          more={{ href: '/transport/vehicles', label: 'Vehicle register' }}
        >
          {running.length > 0 ? (
            <BarList
              data={running.map((bus) => ({
                label: bus.label,
                value: bus.total,
                hint: [
                  `${formatCurrency(bus.fuel)} fuel`,
                  bus.workshop > 0 ? `${formatCurrency(bus.workshop)} workshop` : null,
                  bus.costPerKm !== null ? `${formatCurrency(bus.costPerKm)}/km` : null,
                ]
                  .filter(Boolean)
                  .join(' · '),
              }))}
              format={formatCurrency}
              measure="Running cost by bus"
            />
          ) : (
            nothing(
              'No bill is on file',
              `Nothing has been spent on fuel or servicing in ${WINDOW_DAYS} days.`,
              Wrench,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'fuel-detail',
      title: 'At the pump',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="At the pump"
          description="Mileage uses the distance between two fuel stops and the amount of fuel bought at the second stop."
          tone="warning"
          more={{ href: '/transport/fuel-log', label: 'Fuel log' }}
        >
          {fuel.fills > 0 ? (
            <div className="space-y-4">
              <div className="space-y-0.5">
              <StatRow label="Litres bought" value={formatNumber(fuel.litres)} href="/transport/fuel-log" />
              <StatRow
                label="Average rate"
                value={fuel.ratePerLitre !== null ? `${formatCurrency(fuel.ratePerLitre)} a litre` : '—'}
                href="/transport/fuel-log"
              />
              <StatRow
                label="Fleet mileage"
                value={distance.kmPerLitre !== null ? `${distance.kmPerLitre} km a litre` : '—'}
                hint={
                  distance.kmPerLitre === null
                    ? 'Two odometer readings on one bus are needed before mileage can be worked out'
                    : undefined
                }
                href="/transport/fuel-log"
              />
              <StatRow
                label="Distance covered"
                value={distance.km !== null ? `${formatNumber(distance.km)} km` : '—'}
                href="/transport/fuel-log"
              />
              </div>

              {/* The four rows above are four different units and cannot be
                  compared with one another. This one is a share of the same
                  refills, and a share is what an auditor actually asks for. */}
              <div className="border-t border-border/50 pt-3">
                <Meter
                  label="Refills with a bill on file"
                  ratio={(fuel.fills - fuel.billsMissing) / Math.max(1, fuel.fills)}
                  caption={
                    fuel.billsMissing > 0
                      ? `${formatNumber(fuel.billsMissing)} of ${formatNumber(fuel.fills)} have neither a bill number nor a receipt`
                      : `All ${formatNumber(fuel.fills)} refills are documented`
                  }
                />
              </div>
            </div>
          ) : (
            nothing(
              'No refill in this window',
              `Nothing has been bought at a pump in ${WINDOW_DAYS} days.`,
              Fuel,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'workshop-types',
      title: 'Where the workshop money went',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Where the workshop money went"
          description="By the type of job, so you can see whether the fleet keeps paying for the same repair."
          tone="info"
          more={{ href: '/transport/logs', label: 'Service log' }}
        >
          {workshop.byType.length > 0 ? (
            <BarList
              data={workshop.byType}
              format={formatCurrency}
              measure="Workshop spend by job"
            />
          ) : (
            nothing(
              'No service recorded',
              `No bus has been to a service station in ${WINDOW_DAYS} days.`,
              Wrench,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'workshop-recent',
      title: 'Recently in the workshop',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Recently in the workshop"
          description="The last jobs booked against a bus, newest first."
          tone="neutral"
          more={{ href: '/transport/logs', label: 'Service log' }}
        >
          {workshop.recent.length > 0 ? (
            <RecordList
              items={workshop.recent.map((job) => ({
                id: job.id,
                title: job.title,
                meta: job.meta,
                href: '/transport/logs',
                trailing: <Badge variant="secondary">{formatCurrency(job.cost)}</Badge>,
              }))}
            />
          ) : (
            nothing(
              'No service recorded',
              `No bus has been to a service station in ${WINDOW_DAYS} days.`,
              Wrench,
            )
          )}
        </GlassPanel>
      ),
    },

    /* ---- Has the fare been collected ------------------------------------ */

    {
      id: 'money-route',
      title: 'The fare, route by route',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="The fare, route by route"
          description="Collected against still open, on the same arithmetic the transport fee reports run."
          tone="success"
          more={{ href: '/transport/reports', label: 'Fee reports' }}
        >
          {!money ? (
            noMoney
          ) : money.byRoute.length > 0 ? (
            <ChartWell>
              <StackedBars
                groups={money.byRoute.slice(0, 8).map((route) => ({
                  label: route.route,
                  segments: [
                    { name: 'Collected', value: route.collected },
                    { name: 'Outstanding', value: route.outstanding },
                  ],
                }))}
                series={['Collected', 'Outstanding']}
                format={compactMoney}
                measure="Transport fare"
              />
            </ChartWell>
          ) : (
            nothing(
              'No route is billing anything',
              'A route raises money once its stops are priced and children are assigned to them.',
              IndianRupee,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'instalments',
      title: 'Collected, instalment by instalment',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Collected, instalment by instalment"
          description="A quarter that stalled shows here before it shows anywhere else."
          tone="info"
          more={{ href: '/transport/reports', label: 'Fee reports' }}
        >
          {!money ? (
            noMoney
          ) : money.byInstalment.length > 0 ? (
            <div className="space-y-4">
              <ChartWell>
                <StackedBars
                  groups={money.byInstalment.map((row) => ({
                    label: row.name,
                    segments: [
                      { name: 'Collected', value: row.collected },
                      { name: 'Outstanding', value: row.outstanding },
                    ],
                  }))}
                  series={['Collected', 'Outstanding']}
                  format={compactMoney}
                  measure="Transport fare"
                />
              </ChartWell>
              {money.byInstalment.some((row) => row.behind) && (
                <p className="border-t border-border/50 pt-3 text-sm text-muted-foreground">
                  {formatNumber(money.byInstalment.filter((row) => row.behind).length)} instalment
                  {money.byInstalment.filter((row) => row.behind).length === 1 ? ' is' : 's are'} past
                  their due date with money still open on them.
                </p>
              )}
            </div>
          ) : (
            nothing(
              'Nothing is billed yet',
              'Price a stop for a class and the instalments it charges in appear here.',
              CalendarClock,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'defaulters',
      title: 'Riders carrying an unpaid fare',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Riders carrying an unpaid fare"
          description="The most overdue first, which is the list the office calls."
          tone="destructive"
          more={{ href: '/transport/reports', label: 'Defaulters report' }}
        >
          {!money ? (
            noMoney
          ) : money.topDue.length > 0 ? (
            <RecordList
              items={money.topDue.map((rider) => ({
                id: rider.studentId,
                title: rider.name,
                meta: [rider.className, rider.route, rider.stop].filter(Boolean).join(' · '),
                href: `/students/${rider.studentId}`,
                trailing: (
                  <Badge variant={rider.overdue > 0 ? 'destructive' : 'secondary'}>
                    {formatCurrency(rider.due)}
                  </Badge>
                ),
              }))}
            />
          ) : (
            nothing(
              'Every rider has settled',
              'Nobody is carrying an unpaid transport instalment.',
              IndianRupee,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'fare-gaps',
      title: 'Stops that cannot raise a fare',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Stops that cannot raise a fare"
          description="Pick the student&apos;s class and set the charge for the stop. When you save, SchoolRadar adds this charge to the list of fee items."
          tone="warning"
          more={{ href: '/transport/reports', label: 'Unbillable stops' }}
        >
          {!money ? (
            noMoney
          ) : money.gaps.length > 0 ? (
            <RecordList
              items={money.gaps.map((gap) => ({
                id: gap.stopId,
                title: `${gap.stop} · ${gap.route}`,
                meta: gap.issue,
                href: '/transport',
                trailing: (
                  <Badge variant={gap.riders > 0 ? 'destructive' : 'secondary'}>
                    {gap.riders > 0
                      ? `${formatNumber(gap.riders)} stranded`
                      : 'nobody yet'}
                  </Badge>
                ),
              }))}
            />
          ) : (
            nothing(
              'Every stop can bill',
              'Each stop with a rider on it has a price for their class and a fee head to charge it to.',
              Signpost,
            )
          )}
        </GlassPanel>
      ),
    },

    /* ---- What the records are missing ----------------------------------- */

    {
      id: 'gaps',
      title: 'What the records are missing',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="What the records are missing"
          description="Empty fields rather than incorrect numbers. These are the gaps that stop a screen from working."
          tone="neutral"
          more={{ href: '/transport', label: 'Routes & stops' }}
        >
          {/* Ranked bars, not a column of figures. Each row is a count of
              records somebody has to go and finish, so they share a unit and a
              baseline — which turns five separate facts into one answer: what
              to fix first. */}
          <BarList
            data={[
              {
                label: 'Stops with no fee head',
                value: stops.active - stops.withHead,
                hint: 'nothing can be charged',
                href: '/transport',
              },
              {
                label: 'Stops with no timings',
                value: stops.noPickupTime,
                hint: 'no parent can be told when',
                href: '/transport',
              },
              {
                label: 'Stops with no distance',
                value: stops.noDistance,
                hint: 'distance drives the slab',
                href: '/transport',
              },
              {
                label: 'Stops with no coordinates',
                value: stops.noCoordinates,
                hint: 'cannot go on a map',
                href: '/transport',
              },
              {
                label: 'Buses with no GPS',
                value: vehicles.active - vehicles.withGps,
                hint: 'no live position',
                href: '/transport/vehicles',
              },
            ].sort((a, b) => b.value - a.value)}
            format={formatNumber}
            measure="Records with a field left empty"
            slot={STATUS.warning}
          />
        </GlassPanel>
      ),
    },
    {
      id: 'readiness',
      title: 'Is the module ready',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Is the module ready"
          description="The settings that decide whether a rider can be billed and a bus tracked."
          tone="neutral"
          more={{ href: '/transport/fees/settings', label: 'Transport fee settings' }}
        >
          {/* "Ready" is a proportion, never a count: forty priced stops is
              excellent out of forty-two and a standing start out of four
              hundred. Each row is therefore drawn against its own denominator,
              and the count that has no denominator stays a figure. */}
          <div className="space-y-3">
            {money && (
              <Meter
                label="Stops priced for a class"
                ratio={(stops.active - money.gaps.length) / Math.max(1, stops.active)}
                caption={
                  money.gaps.length > 0
                    ? `${formatNumber(money.gaps.length)} of ${formatNumber(stops.active)} cannot charge anybody`
                    : 'Every active stop can raise a fare'
                }
              />
            )}
            <Meter
              label="Buses fitted with GPS"
              ratio={vehicles.withGps / Math.max(1, vehicles.active)}
              caption={`${formatNumber(vehicles.withGps)} of ${formatNumber(vehicles.active)} active buses report a live position`}
            />
            <Meter
              label="Vehicles still in service"
              ratio={vehicles.active / Math.max(1, vehicles.total)}
              caption={`${formatNumber(vehicles.active)} active of ${formatNumber(vehicles.total)} on file`}
            />
            <Meter
              label="Drivers still on the staff list"
              ratio={drivers.active / Math.max(1, drivers.total)}
              caption={`${formatNumber(drivers.active)} active of ${formatNumber(drivers.total)} on file`}
            />
            <div className="border-t border-border/50 pt-2">
              <StatRow
                label="Annual fee slabs"
                hint="The older whole-year slab, kept for schools that price that way"
                value={formatNumber(feeSlabs)}
                href="/transport/fees/settings"
              />
            </div>
          </div>
        </GlassPanel>
      ),
    },
    {
      id: 'roll',
      title: 'The roll in one column',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="The roll in one column"
          description="Who is on the bus, and how many of them the school is actually charging."
          tone="primary"
          more={{ href: '/transport/assign', label: 'Assignments' }}
        >
          {/* Riding → billed → settled is a funnel: nobody settles a fare
              that was never raised, so each stage is a subset of the one above
              and the drop between two bars is exactly the leak. Every share is
              against the riders, not against the stage before — "62% of riders
              have paid" is the sentence, and it survives comparison with last
              term. */}
          <div className="space-y-4">
            {money ? (
              <Funnel
                stages={[
                  { label: 'Riding today', value: money.riders, href: '/transport/assign' },
                  {
                    label: 'Billed something',
                    value: money.riders - money.unbilled,
                    href: '/transport/reports',
                  },
                  { label: 'Fully settled', value: money.settled, href: '/transport/reports' },
                ]}
                format={formatNumber}
                baseline={money.riders}
              />
            ) : (
              <StatRow
                label="Children riding today"
                value={formatNumber(riders)}
                href="/transport/assign"
              />
            )}

            <div className="space-y-0.5 border-t border-border/50 pt-3">
              <StatRow
                label="Staff riding today"
                value={formatNumber(staffRiders.live)}
                href="/transport/assign"
              />
              <StatRow
                label="Riders charged nothing at all"
                hint={money && money.unbilled > 0 ? 'No fare has been raised against them' : undefined}
                value={money ? formatNumber(money.unbilled) : '—'}
                href="/transport/reports"
              />
              <StatRow
                label="Riders in arrears"
                hint={
                  money && money.overdue > 0
                    ? `${formatCurrency(money.overdue)} past its due date`
                    : undefined
                }
                value={money ? formatNumber(money.defaulters) : '—'}
                href="/transport/reports"
              />
            </div>
          </div>
        </GlassPanel>
      ),
    },
  ];

  return (
    <DashField>
      <PageHeader
        title="Transport dashboard"
        description="See vehicle papers, passenger counts, running costs and bus fees received."
        breadcrumbs={[{ label: 'Transport Yard', href: '/transport' }, { label: 'Dashboard' }]}
      />
      <TaskCards
        label="Transport tasks"
        tasks={[
          { href: "/transport", title: "Bus routes", description: "Find a route and check its stops.", icon: Route, primary: true },
          { href: "/transport/reports", title: "Transport reports", description: "See reports on buses, costs and fares.", icon: ClipboardList },
        ]}
      />

      <DashHero
        label="Papers needing attention"
        value={formatNumber(atRisk)}
        icon={ShieldAlert}
        tone={expired.length > 0 ? 'destructive' : atRisk > 0 ? 'warning' : 'success'}
        caption={
          expired.length > 0
            ? `${formatNumber(expired.length)} certificates have already lapsed. A vehicle or driver whose papers are out of date must not run, and every one of them is currently allotted to a route.`
            : atRisk > 0
              ? `Nothing has lapsed. ${formatNumber(expiring.length)} certificates expire within ${EXPIRY_WARNING_DAYS} days and can be renewed now, before they stop a bus.`
              : `Every certificate on file is in date, and none expires within ${EXPIRY_WARNING_DAYS} days.`
        }
        facts={[
          { label: 'Children riding', value: formatNumber(riders) },
          { label: 'Active routes', value: formatNumber(activeRoutes.length) },
          { label: `Running cost, ${WINDOW_DAYS} days`, value: formatCurrency(runningCost) },
          {
            label: 'Fare outstanding',
            value: money ? formatCurrency(money.outstanding) : '—',
          },
        ]}
      />

      {overloaded.length > 0 && (
        <GlassPanel tone="destructive">
          <div className="flex flex-col gap-3 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="font-medium">
                {formatNumber(overloaded.length)}{' '}
                {overloaded.length === 1 ? 'route carries' : 'routes carry'} more children than the
                bus has seats
              </p>
              <p className="text-sm text-muted-foreground">
                {overloaded.map((route) => route.route_name).join(', ')} — either a larger vehicle
                or fewer riders, before somebody stands in the aisle.
              </p>
            </div>
            <Button asChild variant="outline">
              <Link href="/transport/assign">Review allocation</Link>
            </Button>
          </div>
        </GlassPanel>
      )}

      <ArrangeableDashboard storageKey="transport" widgets={widgets} saved={layout} />
    </DashField>
  );
}
