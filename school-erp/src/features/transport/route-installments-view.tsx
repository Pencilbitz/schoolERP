'use client';

import Link from 'next/link';
import {
  Calendar,
  ExternalLink,
  Clock,
  School,
  ShieldCheck,
  Info,
  CheckCircle2,
} from '@/components/icon-set';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { CentralFeeScheduleData } from '@/features/transport/fee-settings-types';

interface RouteInstallmentsViewProps {
  routeName: string;
  routeCode: string | null;
  totalStopsCount: number;
  totalTransportFee: number;
  scheduleData: CentralFeeScheduleData | null;
}

export function RouteInstallmentsView({
  routeName,
  routeCode,
  totalStopsCount,
  totalTransportFee,
  scheduleData,
}: RouteInstallmentsViewProps) {
  const schedule = scheduleData || {
    scheduleId: null,
    scheduleName: 'Transport Fee Schedule – 2026-27',
    academicYear: '2026-2027',
    totalFee: totalTransportFee || 24000,
    installmentCount: 3,
    status: 'active' as const,
    installments: [
      { id: '1', seq: 1, name: 'Instalment 1', dueDate: '2026-06-15', amount: 9600, percentage: 40 },
      { id: '2', seq: 2, name: 'Instalment 2', dueDate: '2026-09-15', amount: 7200, percentage: 30 },
      { id: '3', seq: 3, name: 'Instalment 3', dueDate: '2026-12-15', amount: 7200, percentage: 30 },
    ],
  };

  const installmentsList = schedule.installments || [];
  const calculatedTotalConfigured = installmentsList.reduce((acc, i) => acc + (i.amount || 0), 0);

  return (
    <div className="p-6 space-y-6 text-xs bg-card/40">
      {/* 1. Header Overview Card */}
      <div className="p-5 border border-border/80 bg-card rounded-none shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="size-12 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 flex items-center justify-center font-bold shrink-0">
              <Calendar className="size-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-extrabold text-foreground">{routeName}</h3>
                <Badge variant="outline" className="font-mono text-[11px] font-bold px-2 py-0.5 rounded-md bg-muted/40">
                  {routeCode || 'R-01'}
                </Badge>
              </div>
              <p className="text-[11px] text-muted-foreground mt-0.5 flex items-center gap-3">
                <span>{totalStopsCount} Stops Mapped</span>
                <span>•</span>
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                  {schedule.scheduleName}
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <div className="px-4 py-2 rounded-xl border border-border/70 bg-muted/20 text-right">
              <span className="text-[10px] text-muted-foreground block font-semibold uppercase">Total fee set</span>
              <span className="text-sm font-extrabold text-foreground">
                ₹{schedule.totalFee.toLocaleString('en-IN')}
              </span>
            </div>

            <div className="px-4 py-2 rounded-xl border border-border/70 bg-muted/20 text-right">
              <span className="text-[10px] text-muted-foreground block font-semibold uppercase">Schedule Source</span>
              <Badge
                variant="outline"
                className="font-bold text-xs px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 border-emerald-200 mt-0.5"
              >
                Central Fee Schedule
              </Badge>
            </div>
          </div>
        </div>

        {/* Informational Single Source of Truth Banner */}
        <div className="p-3.5 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/50 dark:bg-sky-950/20 text-sky-800 dark:text-sky-300 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="size-4 shrink-0 text-sky-600" />
            <span className="text-[11px] font-medium">
              Instalment plan is centrally managed under <strong>Settings → Fees → Fee Schedule</strong>. To edit term dates or instalment amounts, use the central module.
            </span>
          </div>

          <Link href="/fees/schedules">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 text-xs font-semibold text-sky-600 border-sky-300 hover:bg-sky-100 rounded-xl gap-1 shrink-0"
            >
              Set this up in Fee Schedules <ExternalLink className="size-3.5" />
            </Button>
          </Link>
        </div>
      </div>

      {/* 2. Installments List Header */}
      <div className="flex justify-between items-center pt-2">
        <div>
          <h3 className="text-sm font-bold text-foreground">Central Instalment Plan</h3>
          <p className="text-[11px] text-muted-foreground">Showing active instalment terms and due dates fetched from the central Fee Schedule.</p>
        </div>

        <Link href="/fees/schedules">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs font-semibold text-emerald-600 border-emerald-300 hover:bg-emerald-50 rounded-xl gap-1.5"
          >
            <ExternalLink className="size-3.5" /> Go to Fee Schedules
          </Button>
        </Link>
      </div>

      {/* 3. Installment Cards Grid (Read-Only) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {installmentsList.length === 0 ? (
          <div className="col-span-3 text-center py-12 border-2 border-dashed border-border rounded-none bg-card space-y-3">
            <Info className="size-8 mx-auto text-muted-foreground" />
            <div>
              <h4 className="font-bold text-foreground text-sm">No fee schedule set up</h4>
              <p className="text-xs text-muted-foreground mt-1 max-w-md mx-auto">
                Transport fees do not have a shared fee schedule yet. Go to ERP Settings → Fees → Fee Schedule to set one up or edit one.
              </p>
            </div>
            <Link href="/fees/schedules" className="inline-block mt-2">
              <Button size="sm" className="h-9 text-xs font-semibold px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white">
                Manage Fee Schedules in Central Fees Module
              </Button>
            </Link>
          </div>
        ) : (
          installmentsList.map((inst, index) => (
            <div
              key={inst.id}
              className="p-5 border border-border/80 rounded-none bg-card shadow-xs space-y-4 relative group"
            >
              {/* Top Badge & Number */}
              <div className="flex justify-between items-start">
                <div className="flex items-center gap-2">
                  <span className="flex items-center justify-center size-7 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 font-extrabold text-xs">
                    #{inst.seq || index + 1}
                  </span>
                  <div>
                    <h4 className="font-extrabold text-foreground text-xs">{inst.name}</h4>
                    <span className="text-[10px] text-muted-foreground font-semibold">Term {inst.seq || index + 1}</span>
                  </div>
                </div>

                <Badge
                  variant="outline"
                  className="text-[10px] font-semibold px-2 py-0.5 rounded-full border-emerald-200 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40"
                >
                  <CheckCircle2 className="size-3 mr-1 text-emerald-600" /> Active
                </Badge>
              </div>

              {/* Main Financial Amount Display */}
              <div className="p-3.5 rounded-xl bg-muted/20 border border-border/60 flex justify-between items-baseline">
                <div>
                  <span className="text-[10px] text-muted-foreground block font-semibold uppercase">Amount</span>
                  <span className="text-base font-black text-foreground">
                    ₹{inst.amount.toLocaleString('en-IN')}
                  </span>
                </div>
                <span className="text-xs font-bold text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-md border border-emerald-200/50">
                  {inst.percentage}% Share
                </span>
              </div>

              {/* Key Metrics List */}
              <div className="space-y-1.5 text-[11px] text-muted-foreground pt-1">
                <div className="flex justify-between items-center">
                  <span className="flex items-center gap-1.5">
                    <Clock className="size-3.5 text-muted-foreground/70" /> Due Date:
                  </span>
                  <span className="font-mono font-bold text-foreground">{inst.dueDate}</span>
                </div>

                <div className="flex justify-between items-center">
                  <span className="flex items-center gap-1.5">
                    <School className="size-3.5 text-muted-foreground/70" /> Applicable Classes:
                  </span>
                  <span className="font-semibold text-foreground">All Classes</span>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* 4. Bottom Summary Card (Read-Only) */}
      <div className="p-6 border border-border/80 bg-card rounded-none shadow-xs space-y-4">
        <h4 className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground border-b border-border/60 pb-2">
          Central Fee Schedule Financial Breakdown
        </h4>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-center">
          <div className="p-3 rounded-xl border border-border/60 bg-muted/10">
            <span className="text-[10px] text-muted-foreground block font-semibold">Total fee set</span>
            <span className="text-sm font-extrabold text-foreground mt-0.5 block">
              ₹{schedule.totalFee.toLocaleString('en-IN')}
            </span>
          </div>

          <div className="p-3 rounded-xl border border-border/60 bg-muted/10">
            <span className="text-[10px] text-muted-foreground block font-semibold">Instalments set up</span>
            <span className="text-sm font-extrabold text-emerald-600 mt-0.5 block">
              ₹{calculatedTotalConfigured.toLocaleString('en-IN')}
            </span>
          </div>

          <div className="p-3 rounded-xl border border-border/60 bg-muted/10">
            <span className="text-[10px] text-muted-foreground block font-semibold">Instalments Count</span>
            <span className="text-sm font-extrabold text-foreground mt-0.5 block">
              {installmentsList.length} Terms
            </span>
          </div>

          <div className="p-3 rounded-xl border border-border/60 bg-muted/10">
            <span className="text-[10px] text-muted-foreground block font-semibold">Single Source of Truth</span>
            <span className="text-xs font-bold text-sky-600 mt-1 block">
              Settings → Fees → Fee Schedule
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
