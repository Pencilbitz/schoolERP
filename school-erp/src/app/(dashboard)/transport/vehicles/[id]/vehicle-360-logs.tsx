'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  ArrowRight,
  FileCheck2,
  FileX2,
  Fuel,
  Gauge,
  IndianRupee,
  Receipt,
  Wrench,
} from '@/components/icon-set';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { StatCard } from '@/components/shared/stat-card';
import type { BusFuelFill, BusServiceVisit } from '@/features/transport/vehicle-360';
import { summariseFuel, summariseService } from '@/features/transport/vehicle-360-math';
import { formatDate, formatNumber, formatRupees } from '@/lib/format';
import { Panel } from './vehicle-360-shared';

const PAGE = 25;

/* -------------------------------------------------------------------------- */
/* Fuel                                                                        */
/* -------------------------------------------------------------------------- */

export function VehicleFuel({ fuel, today }: { fuel: BusFuelFill[]; today: string }) {
  const summary = useMemo(() => summariseFuel(fuel, today), [fuel, today]);
  const [shown, setShown] = useState(PAGE);
  const rows = fuel.slice(0, shown);

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Fuel this month"
          value={formatRupees(summary.monthSpend)}
          hint={`${formatNumber(Math.round(summary.monthLitres * 10) / 10)} L over ${summary.monthFills} fill${summary.monthFills === 1 ? '' : 's'}`}
          icon={IndianRupee}
          tone="primary"
          index={0}
        />
        <StatCard
          label="Average mileage"
          value={summary.mileage !== null ? `${summary.mileage.toFixed(2)} km/L` : '—'}
          hint={summary.mileage !== null ? 'Between fills with odometer readings' : 'Needs two fills with odometer readings'}
          icon={Gauge}
          tone="info"
          index={1}
        />
        <StatCard
          label="Running cost"
          value={summary.costPerKm !== null ? `₹${summary.costPerKm.toFixed(2)}/km` : '—'}
          hint={summary.ratePerLitre !== null ? `At ₹${summary.ratePerLitre.toFixed(2)} a litre on average` : 'No fills yet'}
          icon={Fuel}
          tone="neutral"
          index={2}
        />
        <StatCard
          label="Spent on fuel, all time"
          value={formatRupees(summary.totalSpend)}
          hint={`${formatNumber(Math.round(summary.totalLitres))} L across ${fuel.length} fill${fuel.length === 1 ? '' : 's'}`}
          icon={Receipt}
          tone="neutral"
          index={3}
        />
      </div>

      <Panel
        title="Refills"
        description="Every refill of this bus, newest first. Mileage is measured from the fill before."
        icon={Fuel}
        bodyClassName="p-0"
        actions={
          <Button asChild size="sm" variant="outline" className="h-8 gap-1 text-xs">
            <Link href="/transport/fuel-log">
              Add or edit in Fuel log <ArrowRight className="size-3.5" />
            </Link>
          </Button>
        }
      >
        {fuel.length === 0 ? (
          <p className="px-4 py-10 text-center text-[11px] text-muted-foreground">
            No refills recorded for this bus yet.
          </p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="bg-muted/40">
                  <tr className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    <th scope="col" className="px-4 py-2.5">Date</th>
                    <th scope="col" className="px-4 py-2.5">Bill no</th>
                    <th scope="col" className="px-4 py-2.5 text-right">Odometer</th>
                    <th scope="col" className="px-4 py-2.5 text-right">Litres</th>
                    <th scope="col" className="px-4 py-2.5 text-right">Amount</th>
                    <th scope="col" className="px-4 py-2.5 text-right">₹ / L</th>
                    <th scope="col" className="px-4 py-2.5 text-right">Mileage</th>
                    <th scope="col" className="px-4 py-2.5">Station</th>
                    <th scope="col" className="px-4 py-2.5">Bill</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {rows.map((fill) => (
                    <tr key={fill.id} className="hover:bg-muted/20">
                      <td className="whitespace-nowrap px-4 py-2.5 font-mono text-foreground">
                        {formatDate(fill.fuelingDate)}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-muted-foreground">{fill.billNo || '—'}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-muted-foreground">
                        {fill.odometer !== null ? formatNumber(fill.odometer) : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-foreground">{fill.litres.toFixed(2)}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold text-foreground">
                        {formatRupees(fill.cost)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-muted-foreground">
                        {fill.litres > 0 ? (fill.cost / fill.litres).toFixed(2) : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-foreground">
                        {fill.mileage !== null ? `${fill.mileage.toFixed(2)} km/L` : '—'}
                      </td>
                      <td className="max-w-[12rem] truncate px-4 py-2.5 text-muted-foreground" title={fill.station}>
                        {fill.station}
                      </td>
                      <td className="px-4 py-2.5">
                        {fill.hasReceipt ? (
                          <Badge variant="success" className="gap-1 px-1.5 py-0 text-[10px]">
                            <FileCheck2 className="size-3" /> Attached
                          </Badge>
                        ) : fill.notDocumented ? (
                          <Badge variant="warning" className="gap-1 px-1.5 py-0 text-[10px]">
                            <FileX2 className="size-3" /> Not documented
                          </Badge>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {fuel.length > shown && (
              <div className="border-t border-border/60 p-2 text-center">
                <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={() => setShown((n) => n + PAGE)}>
                  Show {Math.min(PAGE, fuel.length - shown)} more of {fuel.length - shown}
                </Button>
              </div>
            )}
          </>
        )}
      </Panel>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Service                                                                     */
/* -------------------------------------------------------------------------- */

export function VehicleService({
  service,
  today,
  odometerKm,
}: {
  service: BusServiceVisit[];
  today: string;
  odometerKm: number | null;
}) {
  const summary = useMemo(() => summariseService(service, today, odometerKm), [service, today, odometerKm]);
  const [shown, setShown] = useState(PAGE);
  const rows = service.slice(0, shown);

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Last service"
          value={summary.last ? formatDate(summary.last.serviceDate) : 'Never'}
          hint={
            summary.last
              ? `${summary.last.serviceType} · ${summary.daysSinceLast === 0 ? 'today' : `${summary.daysSinceLast} days ago`}`
              : 'No workshop visit recorded'
          }
          icon={Wrench}
          tone="primary"
          index={0}
        />
        <StatCard
          label="Driven since"
          value={summary.kmSinceLast !== null ? `${formatNumber(summary.kmSinceLast)} km` : '—'}
          hint={
            summary.kmSinceLast !== null
              ? 'Latest odometer reading minus the last service reading'
              : 'Needs an odometer reading at the service and since'
          }
          icon={Gauge}
          tone="info"
          index={1}
        />
        <StatCard
          label="Workshop spend, last 12 months"
          value={formatRupees(summary.yearSpend)}
          hint={`${summary.yearVisits} visit${summary.yearVisits === 1 ? '' : 's'}`}
          icon={IndianRupee}
          tone="neutral"
          index={2}
        />
        <StatCard
          label="Workshop spend, all time"
          value={formatRupees(summary.totalSpend)}
          hint={`${service.length} visit${service.length === 1 ? '' : 's'} on record`}
          icon={Receipt}
          tone="neutral"
          index={3}
        />
      </div>

      <Panel
        title="Workshop visits"
        description="Every service, repair and part replaced on this bus, newest first."
        icon={Wrench}
        bodyClassName="p-0"
        actions={
          <Button asChild size="sm" variant="outline" className="h-8 gap-1 text-xs">
            <Link href="/transport/logs">
              Add or edit in Service log <ArrowRight className="size-3.5" />
            </Link>
          </Button>
        }
      >
        {service.length === 0 ? (
          <p className="px-4 py-10 text-center text-[11px] text-muted-foreground">
            No workshop visits recorded for this bus yet.
          </p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="bg-muted/40">
                  <tr className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    <th scope="col" className="px-4 py-2.5">Date</th>
                    <th scope="col" className="px-4 py-2.5">Log no</th>
                    <th scope="col" className="px-4 py-2.5">Work done</th>
                    <th scope="col" className="px-4 py-2.5 text-right">Odometer</th>
                    <th scope="col" className="px-4 py-2.5 text-right">Cost</th>
                    <th scope="col" className="px-4 py-2.5">Workshop</th>
                    <th scope="col" className="px-4 py-2.5">Invoice</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {rows.map((visit) => (
                    <tr key={visit.id} className="align-top hover:bg-muted/20">
                      <td className="whitespace-nowrap px-4 py-2.5 font-mono text-foreground">
                        {formatDate(visit.serviceDate)}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-muted-foreground">{visit.logNo || '—'}</td>
                      <td className="max-w-[20rem] px-4 py-2.5">
                        <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                          {visit.serviceType}
                        </Badge>
                        {visit.description && (
                          <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground" title={visit.description}>
                            {visit.description}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-muted-foreground">
                        {visit.odometer !== null ? formatNumber(visit.odometer) : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold text-foreground">
                        {formatRupees(visit.cost)}
                      </td>
                      <td className="max-w-[12rem] truncate px-4 py-2.5 text-muted-foreground" title={visit.station}>
                        {visit.station}
                      </td>
                      <td className="px-4 py-2.5">
                        {visit.hasInvoice ? (
                          <Badge variant="success" className="gap-1 px-1.5 py-0 text-[10px]">
                            <FileCheck2 className="size-3" /> On file
                          </Badge>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {service.length > shown && (
              <div className="border-t border-border/60 p-2 text-center">
                <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={() => setShown((n) => n + PAGE)}>
                  Show {Math.min(PAGE, service.length - shown)} more of {service.length - shown}
                </Button>
              </div>
            )}
          </>
        )}
      </Panel>
    </div>
  );
}
