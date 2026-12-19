'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Bus,
  Calendar,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Edit2,
  History,
  IndianRupee,
  Loader2,
  Lock,
  MapPin,
  Phone,
  Plus,
  Save,
  Trash2,
  User,
  Wallet,
} from '@/components/icon-set';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { notifyActionFailure } from '@/components/feedback/notice';
import { assignRider, endRide, getFeeSchedulesMatrixData } from '@/features/transport/actions';
import {
  previewTransportFeeChange,
  type FeePreviewResult,
} from '@/features/transport/fee-preview';
import { StatTile } from '@/features/transport/assign-ui';
import { toast } from 'sonner';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';
import { StatFace } from '@/components/shared/stat-card';

/** Rupees, the way every other money screen in the product prints them. */
const rupees = (value: number) =>
  `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

/** Today, from the local calendar — `toISOString()` serialises IST midnight as
 *  yesterday, and a fare that starts a day early is a fare somebody disputes. */
const localToday = () => new Date().toLocaleDateString('en-CA');

interface TransportFeeInstalment {
  id: string;
  headName: string;
  name: string;
  dueOn: string | null;
  amount: number;
  paid: number;
  waived: number;
  due: number;
  status: 'paid' | 'partial' | 'unpaid';
  overdue: boolean;
}

interface StudentAssignDetailProps {
  student: any;
  activeAssignment: any | null;
  historyAssignments: any[];
  routeStopsMap: {
    routeId: string;
    routeName: string;
    stops: {
      id: string;
      name: string;
      pickupTime: string;
      dropTime: string;
      feeTypeId: string | null;
    }[];
  }[];
  transportFee: {
    total: number;
    paid: number;
    outstanding: number;
    installments: TransportFeeInstalment[];
    problems: string[];
  };
}

export function StudentAssignDetail({
  student,
  activeAssignment,
  historyAssignments,
  routeStopsMap,
  transportFee,
}: StudentAssignDetailProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [assignDialogOpen, setAssignDialogOpen] = useState(false);
  const [endDialogOpen, setEndDialogOpen] = useState(false);
  const [feeCollapsed, setFeeCollapsed] = useState(false);

  // PICK UP
  const [pickupEnabled, setPickupEnabled] = useState(true);
  const [pickupRouteId, setPickupRouteId] = useState('');
  const [pickupStopId, setPickupStopId] = useState('');
  const [pickupPerson, setPickupPerson] = useState('Parent');

  // DROP
  const [dropEnabled, setDropEnabled] = useState(true);
  const [dropRouteId, setDropRouteId] = useState('');
  const [dropStopId, setDropStopId] = useState('');
  const [dropPerson, setDropPerson] = useState('Parent');

  // Scheduling & fee
  const [startsOn, setStartsOn] = useState(activeAssignment?.starts_on || localToday());
  const [feeSchedulesList, setFeeSchedulesList] = useState<
    { id: string; name: string; installments?: { id: string; name: string }[] }[]
  >([]);
  const [selectedFeeScheduleId, setSelectedFeeScheduleId] = useState('');
  const [effectiveInstallmentId, setEffectiveInstallmentId] = useState('');
  const [changeReason, setChangeReason] = useState('');

  const [endsOnDate, setEndsOnDate] = useState(localToday());

  // The preview, and whether it is still catching up with the form.
  const [preview, setPreview] = useState<FeePreviewResult | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewToken = useRef(0);

  /* The school's fee schedules. Fetched once; nothing here defaults anything. */
  useEffect(() => {
    void (async () => {
      const res = await getFeeSchedulesMatrixData();
      if (res.ok && res.data) setFeeSchedulesList(res.data.schedules || []);
    })();
  }, []);

  /*
   * The two dropdowns default by DERIVING, not by an effect writing state.
   *
   * They were seeded from the fetch — `setSelectedFeeScheduleId(schedules[0].id)`
   * — and both boxes still opened on "Select schedule" / "Select instalment"
   * with a schedule sitting right there in the list. An empty value is what
   * Radix shows the placeholder for, and the office then had to pick a
   * schedule by hand before the fee preview meant anything; worse, a save made
   * without noticing stored no boundary at all. Derived state cannot fall out
   * of step with the list it comes from, which is the whole bug.
   */
  const scheduleId = selectedFeeScheduleId || feeSchedulesList[0]?.id || '';

  const availableInstallments = useMemo(() => {
    const schedule = feeSchedulesList.find((s) => s.id === scheduleId);
    return schedule?.installments ?? [];
  }, [feeSchedulesList, scheduleId]);

  const instalmentId =
    availableInstallments.find((inst) => inst.id === effectiveInstallmentId)?.id ??
    availableInstallments[0]?.id ??
    '';

  const handleFeeScheduleChange = (nextScheduleId: string) => {
    setSelectedFeeScheduleId(nextScheduleId);
    const target = feeSchedulesList.find((s) => s.id === nextScheduleId);
    setEffectiveInstallmentId(target?.installments?.[0]?.id ?? '');
  };

  const pickupStops = useMemo(
    () => routeStopsMap.find((r) => r.routeId === pickupRouteId)?.stops ?? [],
    [routeStopsMap, pickupRouteId],
  );
  const dropStops = useMemo(
    () => routeStopsMap.find((r) => r.routeId === dropRouteId)?.stops ?? [],
    [routeStopsMap, dropRouteId],
  );
  const selectedPickupStop = pickupStops.find((s) => s.id === pickupStopId) ?? null;
  const selectedDropStop = dropStops.find((s) => s.id === dropStopId) ?? null;

  /** The stop the fare is actually billed against — pick-up wins, as it does on save. */
  const billedStopId = pickupEnabled ? pickupStopId : dropEnabled ? dropStopId : '';

  /*
   * The preview, run against the server as the form changes.
   *
   * Debounced rather than fired on a button, because a preview the clerk has
   * to remember to refresh is a preview that goes stale silently — and a stale
   * figure in this dialog is worse than none. The token guards against a slow
   * response for an old stop landing after a fast one for the new.
   */
  const runPreview = useCallback(
    async (input: { stopId: string | null; startsOn: string; instalmentId: string | null; endsOn?: string }) => {
      const token = ++previewToken.current;
      setPreviewing(true);
      setPreviewError(null);
      const res = await previewTransportFeeChange({
        studentId: student.id,
        stopId: input.stopId,
        startsOn: input.startsOn,
        effectiveInstallmentId: input.instalmentId,
        endsOn: input.endsOn ?? null,
      });
      if (token !== previewToken.current) return;
      setPreviewing(false);
      if (res.ok) setPreview(res.data);
      else {
        setPreview(null);
        setPreviewError(res.error || 'Could not work out the fee change.');
      }
    },
    [student.id],
  );

  useEffect(() => {
    if (!assignDialogOpen || !billedStopId || !startsOn) return;
    const timer = setTimeout(() => {
      void runPreview({
        stopId: billedStopId,
        startsOn,
        instalmentId: instalmentId || null,
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [assignDialogOpen, billedStopId, startsOn, instalmentId, runPreview]);

  useEffect(() => {
    if (!endDialogOpen || !activeAssignment) return;
    const timer = setTimeout(() => {
      void runPreview({
        stopId: null,
        startsOn: activeAssignment.starts_on,
        instalmentId: null,
        endsOn: endsOnDate,
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [endDialogOpen, endsOnDate, activeAssignment, runPreview]);

  const handleOpenAssign = () => {
    const activeRouteId = routeStopsMap.find((r) =>
      r.stops.some((s) => s.id === activeAssignment?.stop_id),
    )?.routeId;
    const defaultRoute = activeRouteId || routeStopsMap[0]?.routeId || '';

    setPickupEnabled(activeAssignment ? activeAssignment.direction !== 'drop' : true);
    setPickupRouteId(defaultRoute);
    setPickupStopId(activeAssignment?.stop_id || '');
    setPickupPerson('Parent');

    setDropEnabled(activeAssignment ? activeAssignment.direction !== 'pickup' : true);
    setDropRouteId(defaultRoute);
    setDropStopId(activeAssignment?.stop_id || '');
    setDropPerson('Parent');

    setStartsOn(activeAssignment?.starts_on || localToday());
    setChangeReason('');
    setPreview(null);
    setPreviewError(null);
    setAssignDialogOpen(true);
  };

  const handleCopyToDrop = () => {
    setDropEnabled(pickupEnabled);
    setDropRouteId(pickupRouteId);
    setDropStopId(pickupStopId);
    setDropPerson(pickupPerson);
    toast.success('Copied pick-up details to drop');
  };

  const handleCopyToPickup = () => {
    setPickupEnabled(dropEnabled);
    setPickupRouteId(dropRouteId);
    setPickupStopId(dropStopId);
    setPickupPerson(dropPerson);
    toast.success('Copied drop details to pick-up');
  };

  const handleSaveAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pickupEnabled && !dropEnabled) {
      toast.error('Turn on at least pick-up or drop.');
      return;
    }
    if (!billedStopId) {
      toast.error('Pick the stop this child boards at.');
      return;
    }

    const direction: 'pickup' | 'drop' | 'both' =
      pickupEnabled && dropEnabled ? 'both' : pickupEnabled ? 'pickup' : 'drop';

    startTransition(async () => {
      if (activeAssignment) {
        // Closed on the day the new one starts, so the two runs of instalments
        // meet without overlapping. The old stop keeps the quarters it was
        // ridden for — that is what `resolveTransportBilling` splits on.
        const endRes = await endRide({ id: activeAssignment.id, ends_on: startsOn });
        if (!endRes.ok) {
          notifyActionFailure(endRes, { title: 'Could not close the current service.' });
          return;
        }
      }

      const scheduleName =
        feeSchedulesList.find((s) => s.id === scheduleId)?.name ?? 'Transport schedule';
      const instalmentName =
        availableInstallments.find((i) => i.id === instalmentId)?.name ?? '—';

      const res = await assignRider({
        student_id: student.id,
        stop_id: billedStopId,
        direction,
        starts_on: startsOn,
        ends_on: null,
        fee_schedule_id: scheduleId || null,
        fee_effective_installment_id: instalmentId || null,
        change_reason: changeReason || null,
        notes: `Fee schedule: ${scheduleName} | Charged from: ${instalmentName}`,
      });

      if (!res.ok) {
        notifyActionFailure(res, { title: 'Could not save the assignment.' });
        return;
      }

      const delta = preview?.totals.delta ?? 0;
      toast.success(
        delta === 0
          ? 'Transport service saved. The fee is unchanged.'
          : `Transport service saved. The year's fee ${delta > 0 ? 'rises' : 'falls'} by ${rupees(Math.abs(delta))}.`,
      );
      setAssignDialogOpen(false);
      router.refresh();
    });
  };

  const handleEndAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeAssignment) return;

    startTransition(async () => {
      const res = await endRide({ id: activeAssignment.id, ends_on: endsOnDate });
      if (res.ok) {
        toast.success('Transport service ended. Instalments after that date are no longer charged.');
        setEndDialogOpen(false);
        router.refresh();
      } else {
        notifyActionFailure(res, { title: 'Could not end the service.' });
      }
    });
  };

  const activeStop = activeAssignment?.stop;
  const initials = `${student.first_name?.charAt(0) ?? ''}${student.last_name?.charAt(0) ?? ''}`;

  const directionLabel =
    activeAssignment?.direction === 'both'
      ? 'Pick-up & drop'
      : activeAssignment?.direction === 'pickup'
      ? 'Pick-up only'
      : activeAssignment?.direction === 'drop'
      ? 'Drop only'
      : '—';

  return (
    <div className="space-y-6 pb-24">
      {/* 1. Header Card — who this child is, and the two things you can do */}
      <div className="p-6 border border-border/80 bg-card rounded-xl shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-4">
            {/* Initials Box */}
            <div className="size-16 rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center text-emerald-600 text-xl font-extrabold shrink-0">
              {initials.toUpperCase() || <Bus className="size-8" />}
            </div>

            {/* Student Info */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="text-xl font-extrabold text-foreground tracking-tight">
                  {student.first_name} {student.last_name || ''}
                </h1>
                <Badge
                  variant="outline"
                  className="font-mono text-xs font-bold px-2.5 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800"
                >
                  {student.admission_no || 'No admission no.'}
                </Badge>
              </div>

              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <span
                    className={cn(
                      'block size-2 rounded-full',
                      activeAssignment ? 'animate-pulse bg-emerald-500' : 'bg-muted-foreground/40',
                    )}
                  />
                  <span className="font-semibold text-foreground">
                    {activeAssignment ? 'Riding' : 'Not on a bus'}
                  </span>
                </span>
                <span className="text-border">|</span>
                <span className="font-medium">
                  {student.class_name || '—'}
                  {student.section ? ` ${student.section}` : ''}
                </span>
                {activeAssignment && (
                  <>
                    <span className="text-border">|</span>
                    <span className="font-medium">{directionLabel}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Actions */}
          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              asChild
              variant="outline"
              size="sm"
              className="h-10 gap-1.5 font-semibold text-xs rounded-xl border-border/80"
            >
              <Link href={`/fees/collect/${student.id}`}>
                <Wallet className="size-4" />
                Collect Fee
              </Link>
            </Button>

            {activeAssignment && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setEndsOnDate(localToday());
                  setPreview(null);
                  setEndDialogOpen(true);
                }}
                className="h-10 gap-1.5 font-semibold text-xs rounded-xl border-rose-300 text-rose-600 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-400 dark:border-rose-900 dark:hover:bg-rose-950/40"
              >
                <Trash2 className="size-4" />
                End Service
              </Button>
            )}

            <Button
              type="button"
              onClick={handleOpenAssign}
              size="sm"
              className="h-10 px-4 font-semibold text-xs bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl shadow-sm gap-2"
            >
              {activeAssignment ? <Edit2 className="size-4" /> : <Plus className="size-4" />}
              {activeAssignment ? 'Change Stop' : 'Assign Service'}
            </Button>
          </div>
        </div>

        {/* Contact strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-border/60 pt-4">
          <div className="flex items-center gap-2 p-2 rounded-xl bg-muted/30 border border-border/40">
            <User className="size-4 text-emerald-600 shrink-0" />
            <div className="min-w-0">
              <div className="text-[10px] text-muted-foreground font-semibold">Parent</div>
              <div className="text-xs font-semibold text-foreground truncate">
                {student.father_name || student.guardian_name || '—'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 p-2 rounded-xl bg-muted/30 border border-border/40">
            <Phone className="size-4 text-emerald-600 shrink-0" />
            <div className="min-w-0">
              <div className="text-[10px] text-muted-foreground font-semibold">Contact</div>
              <div className="text-xs font-mono font-semibold text-foreground truncate">
                {student.phone || student.guardian_phone || '—'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 p-2 rounded-xl bg-muted/30 border border-border/40">
            <MapPin className="size-4 text-emerald-600 shrink-0" />
            <div className="min-w-0">
              <div className="text-[10px] text-muted-foreground font-semibold">Address</div>
              <div
                className="text-xs font-semibold text-foreground truncate"
                title={student.details?.address}
              >
                {student.details?.address || '—'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 2. The live service, as a tile row */}
      {activeAssignment ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 2xl:grid-fill-6 gap-4">
          <StatTile
            icon={Bus}
            colour="emerald"
            label="Route"
            value={activeStop?.route?.name || 'Not on a route'}
            hint={activeStop?.route?.code ? `No. ${activeStop.route.code}` : null}
          />
          <StatTile
            icon={MapPin}
            colour="blue"
            label="Boarding Stop"
            value={activeStop?.name || '—'}
          />
          <StatTile
            icon={ArrowUpRight}
            colour="orange"
            label="Pick-up"
            value={activeStop?.pickup_time || '—'}
            mono
          />
          <StatTile
            icon={ArrowDownLeft}
            colour="purple"
            label="Drop"
            value={activeStop?.drop_time || '—'}
            mono
          />
          <StatTile
            icon={Calendar}
            colour="cyan"
            label="Riding Since"
            value={activeAssignment.starts_on}
            mono
          />
          <StatTile
            icon={IndianRupee}
            colour="rose"
            label="Year's Fare"
            value={rupees(transportFee.total)}
          />
        </div>
      ) : (
        <div className="py-12 text-center border border-dashed border-border rounded-xl bg-card">
          <Bus className="size-10 text-muted-foreground/40 mx-auto mb-2" />
          <h4 className="text-sm font-semibold text-foreground">Not on a bus</h4>
          <p className="text-xs text-muted-foreground mt-1">
            Nothing is being charged for transport. Assign a stop to start the fare.
          </p>
          <Button
            type="button"
            onClick={handleOpenAssign}
            size="sm"
            className="mt-4 h-9 px-4 font-semibold text-xs bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl shadow-sm gap-2"
          >
            <Plus className="size-4" />
            Assign Service
          </Button>
        </div>
      )}

      {/* 3. What it costs — the same figures the counter will ask for */}
      <div className="border border-border/80 bg-card rounded-xl shadow-xs overflow-hidden">
        <button
          type="button"
          onClick={() => setFeeCollapsed(!feeCollapsed)}
          className="w-full flex items-center justify-between gap-3 px-5 py-4 text-left hover:bg-muted/10 transition-colors focus-visible:outline-none"
        >
          <div className="flex items-center gap-2">
            <IndianRupee className="size-4 text-emerald-600" />
            <div>
              <h3 className="text-sm font-bold text-foreground">Transport Fee</h3>
              <p className="text-[11px] text-muted-foreground">
                Exactly as it appears at the counter.
              </p>
            </div>
          </div>
          <ChevronDown
            className={cn(
              'size-4 text-muted-foreground transition-transform',
              feeCollapsed && '-rotate-90',
            )}
          />
        </button>

        {!feeCollapsed && (
          <div className="border-t border-border/60 p-5 space-y-4">
            {transportFee.problems.length > 0 && (
              <div className="space-y-1.5 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 p-3.5 text-xs text-amber-800 dark:text-amber-300">
                {transportFee.problems.map((line, idx) => (
                  <p key={idx} className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                    <span>{line}</span>
                  </p>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 2xl:grid-fill-3 gap-4">
              <StatTile
                icon={Wallet}
                colour="blue"
                label="Billed for the year"
                value={rupees(transportFee.total)}
                big
              />
              <StatTile
                icon={CheckCircle2}
                colour="emerald"
                label="Collected"
                value={rupees(transportFee.paid)}
                big
              />
              <StatTile
                icon={AlertTriangle}
                colour="rose"
                label="Still outstanding"
                value={rupees(transportFee.outstanding)}
                big
              />
            </div>

            {transportFee.installments.length === 0 ? (
              <div className="py-10 text-center border border-dashed border-border rounded-2xl bg-muted/10">
                <p className="text-xs text-muted-foreground">
                  No transport instalments on this child&apos;s fee card yet.
                </p>
              </div>
            ) : (
              <div className="border border-border/80 rounded-xl bg-card shadow-xs overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-border/85 bg-muted/40 font-semibold text-muted-foreground uppercase tracking-wider text-[11px]">
                        <th className="px-5 py-3.5">Instalment</th>
                        <th className="px-5 py-3.5">Charged For</th>
                        <th className="px-5 py-3.5">Due On</th>
                        <th className="px-5 py-3.5 text-right">Amount</th>
                        <th className="px-5 py-3.5 text-right">Paid</th>
                        <th className="px-5 py-3.5 text-right">Outstanding</th>
                        <th className="px-5 py-3.5 text-center w-32">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {transportFee.installments.map((inst) => (
                        <tr
                          key={`${inst.headName}-${inst.id}`}
                          className="hover:bg-muted/10 transition-colors"
                        >
                          <td className="px-5 py-3.5 font-semibold text-foreground">{inst.name}</td>
                          <td className="px-5 py-3.5 text-muted-foreground">
                            {inst.headName.replace(/^Transport Fee \((.*)\)$/, '$1')}
                          </td>
                          <td className="px-5 py-3.5 font-mono whitespace-nowrap text-muted-foreground">
                            {inst.dueOn || '—'}
                          </td>
                          <td className="px-5 py-3.5 text-right tabular-nums text-foreground">
                            {rupees(inst.amount)}
                          </td>
                          <td className="px-5 py-3.5 text-right tabular-nums font-semibold text-emerald-600">
                            {inst.paid > 0 ? rupees(inst.paid) : '—'}
                          </td>
                          <td className="px-5 py-3.5 text-right tabular-nums font-extrabold text-foreground">
                            {inst.due > 0 ? rupees(inst.due) : '—'}
                          </td>
                          <td className="px-5 py-3.5 text-center">
                            <StatusPill status={inst.status} overdue={inst.overdue} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {transportFee.outstanding > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/30 p-4">
                <p className="text-xs text-muted-foreground">
                  <span className="font-extrabold text-foreground">
                    {rupees(transportFee.outstanding)}
                  </span>{' '}
                  of transport fee is still collectable. It is on this child&apos;s fee card
                  alongside every other head.
                </p>
                <Button
                  asChild
                  size="sm"
                  className="h-9 px-4 font-semibold text-xs bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl shadow-sm gap-1.5"
                >
                  <Link href={`/fees/collect/${student.id}`}>
                    Collect It Now
                    <ArrowRight className="size-3.5" />
                  </Link>
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 4. What has changed, and when */}
      <div className="border border-border/80 bg-card rounded-xl shadow-xs overflow-hidden">
        <div className="flex items-center gap-2 px-5 py-4 border-b border-border/60">
          <History className="size-4 text-emerald-600" />
          <div>
            <h3 className="text-sm font-bold text-foreground">Service History</h3>
            <p className="text-[11px] text-muted-foreground">
              Every stop this child has ridden from, newest first.
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-border/85 bg-muted/40 font-semibold text-muted-foreground uppercase tracking-wider text-[11px]">
                <th className="px-5 py-3.5 w-28">State</th>
                <th className="px-5 py-3.5">Stop</th>
                <th className="px-5 py-3.5">Route</th>
                <th className="px-5 py-3.5 w-32">From</th>
                <th className="px-5 py-3.5 w-32">To</th>
                <th className="min-w-56 px-5 py-3.5">Reason / Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {!activeAssignment && historyAssignments.length === 0 && (
                <tr>
                  <td colSpan={6} className="text-center py-10 text-muted-foreground">
                    Nothing recorded yet.
                  </td>
                </tr>
              )}

              {activeAssignment && (
                <tr className="hover:bg-muted/10 transition-colors">
                  <td className="px-5 py-3.5">
                    <span className="inline-flex items-center rounded-full border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                      Riding
                    </span>
                  </td>
                  <td className="px-5 py-3.5 font-semibold text-foreground">
                    {activeAssignment.stop?.name || '—'}
                  </td>
                  <td className="px-5 py-3.5 text-foreground">
                    {activeAssignment.stop?.route?.name || '—'}
                  </td>
                  <td className="px-5 py-3.5 font-mono whitespace-nowrap text-muted-foreground">
                    {activeAssignment.starts_on}
                  </td>
                  <td className="px-5 py-3.5 font-mono whitespace-nowrap text-muted-foreground">—</td>
                  <td className="px-5 py-3.5 text-muted-foreground">
                    {activeAssignment.change_reason || activeAssignment.notes || '—'}
                  </td>
                </tr>
              )}

              {historyAssignments.map((row) => (
                <tr key={row.id} className="hover:bg-muted/10 transition-colors">
                  <td className="px-5 py-3.5">
                    <span className="inline-flex items-center rounded-full border border-border bg-muted px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      Ended
                    </span>
                  </td>
                  <td className="px-5 py-3.5 font-semibold text-foreground">
                    {row.stop?.name || '—'}
                  </td>
                  <td className="px-5 py-3.5 text-muted-foreground">
                    {row.stop?.route?.name || '—'}
                  </td>
                  <td className="px-5 py-3.5 font-mono whitespace-nowrap text-muted-foreground">{row.starts_on}</td>
                  <td className="px-5 py-3.5 font-mono whitespace-nowrap text-muted-foreground">
                    {row.ends_on || '—'}
                  </td>
                  <td className="px-5 py-3.5 text-muted-foreground">
                    {row.change_reason || row.notes || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 5. Assign / change dialog */}
      <Dialog open={assignDialogOpen} onOpenChange={setAssignDialogOpen}>
        {/* `sm:` — the DialogContent base ships `sm:max-w-lg`, and a bare
            `max-w-4xl` is a different tailwind-merge group, so it loses above
            640px and the form renders at 512px with the stop cards clipped. */}
        <DialogContent className="sm:max-w-4xl max-h-[92vh] flex flex-col bg-white dark:bg-slate-900 border border-border shadow-2xl rounded-2xl p-0 overflow-hidden text-xs">
          <DialogHeader icon={Bus} className="shrink-0">
            <DialogTitle>
              {activeAssignment ? 'Change Transport Service' : 'Assign Transport Service'}
            </DialogTitle>
            <DialogDescription>
              Pick the stops and the date. The fee change is worked out below before anything is
              saved.
            </DialogDescription>
          </DialogHeader>

          {/* Scrollable Form Body */}
          <form
            onSubmit={handleSaveAssignment}
            id="assign-service-form"
            className="flex-1 overflow-y-auto px-6 py-5 space-y-6"
          >
            {/* Stops */}
            <div className="space-y-4">
              <div className="flex items-center gap-2 border-b border-border/60 pb-3">
                <MapPin className="size-4 text-emerald-600" />
                <div>
                  <h3 className="text-sm font-bold text-foreground">Stops</h3>
                  <p className="text-[11px] text-muted-foreground">
                    Where this child boards in the morning and gets off in the evening.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <StopCard
                  tone="pickup"
                  title="Pick-up"
                  enabled={pickupEnabled}
                  onToggle={setPickupEnabled}
                  onCopy={handleCopyToDrop}
                  copyLabel="Copy to drop"
                  routeId={pickupRouteId}
                  onRouteChange={(val) => {
                    setPickupRouteId(val);
                    setPickupStopId('');
                  }}
                  stopId={pickupStopId}
                  onStopChange={setPickupStopId}
                  routes={routeStopsMap}
                  stops={pickupStops}
                  timeOf={(s) => s.pickupTime}
                  selectedStop={selectedPickupStop}
                  person={pickupPerson}
                  onPersonChange={setPickupPerson}
                  personLabel="Handed over to"
                />
                <StopCard
                  tone="drop"
                  title="Drop"
                  enabled={dropEnabled}
                  onToggle={setDropEnabled}
                  onCopy={handleCopyToPickup}
                  copyLabel="Copy to pick-up"
                  routeId={dropRouteId}
                  onRouteChange={(val) => {
                    setDropRouteId(val);
                    setDropStopId('');
                  }}
                  stopId={dropStopId}
                  onStopChange={setDropStopId}
                  routes={routeStopsMap}
                  stops={dropStops}
                  timeOf={(s) => s.dropTime}
                  selectedStop={selectedDropStop}
                  person={dropPerson}
                  onPersonChange={setDropPerson}
                  personLabel="Received by"
                />
              </div>
            </div>

            {/* Scheduling & fee */}
            <div className="space-y-4">
              <div className="flex items-center gap-2 border-b border-border/60 pb-3">
                <Calendar className="size-4 text-emerald-600" />
                <div>
                  <h3 className="text-sm font-bold text-foreground">Scheduling &amp; Fee</h3>
                  <p className="text-[11px] text-muted-foreground">
                    From when the child rides, and from which instalment the new fare applies.
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-border/80 bg-card shadow-xs p-4 space-y-3">
                {/* The three decisions on one line — the date the ride changes,
                    and the two that decide which instalment the new fare hits. */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold text-foreground">
                      Service Starts On <span className="text-destructive">*</span>
                    </Label>
                    <Input
                      type="date"
                      value={startsOn}
                      onChange={(e) => setStartsOn(e.target.value)}
                      className="h-10 text-xs rounded-xl border-border/80 focus-visible:ring-1 focus-visible:border-emerald-500"
                      required
                    />
                    <p className="text-[11px] leading-tight text-muted-foreground">
                      {activeAssignment
                        ? 'The current service is closed on this date and the new one begins.'
                        : 'The first day this child boards.'}
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold text-foreground">Payment Schedule</Label>
                    <Select value={scheduleId} onValueChange={handleFeeScheduleChange}>
                      <SelectTrigger className="h-10 text-xs rounded-xl border-border/80">
                        <SelectValue placeholder="Select schedule">
                          {feeSchedulesList.find((s) => s.id === scheduleId)?.name ??
                            'Select schedule'}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent className="max-h-52">
                        {feeSchedulesList.map((sch) => (
                          <SelectItem key={sch.id} value={sch.id} className="text-xs">
                            {sch.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold text-foreground">Charge From</Label>
                    <Select
                      value={instalmentId}
                      onValueChange={setEffectiveInstallmentId}
                      disabled={availableInstallments.length === 0}
                    >
                      <SelectTrigger className="h-10 text-xs rounded-xl border-border/80">
                        <SelectValue placeholder="Select instalment">
                          {availableInstallments.find((i) => i.id === instalmentId)?.name ??
                            'Select instalment'}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent className="max-h-52">
                        {availableInstallments.map((inst) => (
                          <SelectItem key={inst.id} value={inst.id} className="text-xs">
                            {inst.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <p className="flex items-start gap-1.5 rounded-xl border border-border/60 bg-muted/30 p-2.5 text-[11px] leading-relaxed text-muted-foreground">
                  <Lock className="mt-0.5 size-3 shrink-0 text-emerald-600" />
                  <span>
                    The new fare starts at this instalment. Instalments already paid keep the fare
                    they were paid at — the change moves forward past them.
                  </span>
                </p>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-foreground">
                    Reason for the change
                  </Label>
                  <Textarea
                    value={changeReason}
                    onChange={(e) => setChangeReason(e.target.value)}
                    rows={2}
                    maxLength={200}
                    placeholder="Moved house, route rescheduled, parent request…"
                    className="min-h-0 resize-none text-xs rounded-xl border-border/80 focus-visible:ring-1 focus-visible:border-emerald-500"
                  />
                </div>
              </div>
            </div>

            {/* The arithmetic, before it is committed */}
            <FeePreviewPanel
              preview={preview}
              loading={previewing}
              error={previewError}
              hasStop={Boolean(billedStopId)}
            />
          </form>

          {/* Sticky Dialog Footer */}
          <div className="px-6 py-4 border-t border-border/60 bg-muted/20 flex items-center justify-end gap-3 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setAssignDialogOpen(false)}
              className="h-9 text-xs px-4 rounded-xl font-medium"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="assign-service-form"
              size="sm"
              disabled={isPending || !billedStopId}
              className="h-9 text-xs font-semibold px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm gap-1.5"
            >
              {isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <>
                  <Save className="size-3.5" />
                  {preview && preview.totals.delta !== 0
                    ? `Save — fee ${preview.totals.delta > 0 ? '+' : '−'}${rupees(
                        Math.abs(preview.totals.delta),
                      )}`
                    : 'Save Service'}
                </>
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* 6. End service dialog */}
      <Dialog open={endDialogOpen} onOpenChange={setEndDialogOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[92vh] flex flex-col bg-white dark:bg-slate-900 border border-border shadow-2xl rounded-2xl p-0 overflow-hidden text-xs">
          <DialogHeader icon={AlertTriangle} tone="destructive" className="shrink-0">
            <DialogTitle>
              End Transport Service
            </DialogTitle>
            <DialogDescription>
              Instalments after the last riding date stop being charged. Everything already
              ridden — and every receipt that settled it — stays on the fee card.
            </DialogDescription>
          </DialogHeader>

          {/* Scrollable Form Body */}
          <form
            onSubmit={handleEndAssignment}
            id="end-service-form"
            className="flex-1 overflow-y-auto px-6 py-5 space-y-5"
          >
            <div className="rounded-xl border border-border/80 bg-card shadow-xs p-4 space-y-1.5">
              <Label className="text-xs font-semibold text-foreground">Last Day on the Bus</Label>
              <Input
                type="date"
                value={endsOnDate}
                onChange={(e) => setEndsOnDate(e.target.value)}
                className="h-10 max-w-xs text-xs rounded-xl border-border/80 focus-visible:ring-1 focus-visible:border-rose-500"
              />
              <p className="text-[11px] text-muted-foreground">
                The child keeps every instalment up to and including this date.
              </p>
            </div>

            <FeePreviewPanel
              preview={preview}
              loading={previewing}
              error={previewError}
              hasStop
              ending
            />
          </form>

          {/* Sticky Dialog Footer */}
          <div className="px-6 py-4 border-t border-border/60 bg-muted/20 flex items-center justify-end gap-3 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setEndDialogOpen(false)}
              className="h-9 text-xs px-4 rounded-xl font-medium"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="end-service-form"
              size="sm"
              disabled={isPending}
              className="h-9 text-xs font-semibold px-5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white shadow-sm gap-1.5"
            >
              {isPending ? <Loader2 className="size-4 animate-spin" /> : 'End Service'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ── small pieces ───────────────────────────────────────────────────────── */

function StatusPill({ status, overdue }: { status: string; overdue: boolean }) {
  const label =
    status === 'paid' ? 'Paid' : status === 'partial' ? 'Part paid' : overdue ? 'Overdue' : 'Unpaid';
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider',
        status === 'paid'
          ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-400'
          : status === 'partial'
          ? 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-400'
          : overdue
          ? 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-400'
          : 'border-border bg-muted text-muted-foreground',
      )}
    >
      {label}
    </span>
  );
}

interface StopOption {
  id: string;
  name: string;
  pickupTime: string;
  dropTime: string;
  feeTypeId: string | null;
}

function StopCard({
  tone,
  title,
  enabled,
  onToggle,
  onCopy,
  copyLabel,
  routeId,
  onRouteChange,
  stopId,
  onStopChange,
  routes,
  stops,
  timeOf,
  selectedStop,
  person,
  onPersonChange,
  personLabel,
}: {
  tone: 'pickup' | 'drop';
  title: string;
  enabled: boolean;
  onToggle: (value: boolean) => void;
  onCopy: () => void;
  copyLabel: string;
  routeId: string;
  onRouteChange: (value: string) => void;
  stopId: string;
  onStopChange: (value: string) => void;
  routes: { routeId: string; routeName: string }[];
  stops: StopOption[];
  timeOf: (stop: StopOption) => string;
  selectedStop: StopOption | null;
  person: string;
  onPersonChange: (value: string) => void;
  personLabel: string;
}) {
  const Icon = tone === 'pickup' ? ArrowUpRight : ArrowDownLeft;
  const iconBox =
    tone === 'pickup'
      ? 'bg-orange-100 dark:bg-orange-950/60 text-orange-600'
      : 'bg-purple-100 dark:bg-purple-950/60 text-purple-600';

  return (
    <div
      className={cn(
        'rounded-2xl border p-4 space-y-2.5 transition-colors',
        enabled
          ? 'border-border/80 bg-card shadow-xs hover:border-emerald-500/40'
          : 'border-border/60 bg-muted/30 opacity-70',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-b border-border/60 pb-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <Switch checked={enabled} onCheckedChange={onToggle} className="scale-90 shrink-0" />
          <div className={cn('size-8 rounded-xl flex items-center justify-center shrink-0', iconBox)}>
            <Icon className="size-4" />
          </div>
          <span className="truncate text-xs font-bold text-foreground">{title}</span>
        </div>

        {enabled && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onCopy}
            className="h-8 max-w-full px-2 rounded-lg shrink-0 gap-1.5 text-[11px] font-semibold text-muted-foreground hover:text-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
          >
            <Copy className="size-3.5 shrink-0" />
            <span className="truncate">{copyLabel}</span>
          </Button>
        )}
      </div>

      <div className={cn('space-y-2.5', !enabled && 'pointer-events-none opacity-50')}>
        <div className="space-y-1.5">
          <Label className="text-xs font-semibold text-foreground">Route</Label>
          <Select value={routeId} onValueChange={onRouteChange}>
            <SelectTrigger className="h-10 text-xs rounded-xl border-border/80">
              <SelectValue placeholder="Select route">
                {routes.find((r) => r.routeId === routeId)?.routeName ?? 'Select route'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent className="max-h-56">
              {routes.map((route) => (
                <SelectItem key={route.routeId} value={route.routeId} className="text-xs">
                  {route.routeName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label className="text-xs font-semibold text-foreground">Stop</Label>
            {selectedStop && (
              <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <Clock className="size-3" />
                <span className="font-mono font-semibold">{timeOf(selectedStop)}</span>
                {!selectedStop.feeTypeId && (
                  <span
                    title="This stop has no fee head, so its fare cannot be billed."
                    className="rounded-full border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/60 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400"
                  >
                    No fee head
                  </span>
                )}
              </span>
            )}
          </div>
          <Select value={stopId} onValueChange={onStopChange} disabled={!routeId}>
            <SelectTrigger className="h-10 text-xs rounded-xl border-border/80">
              <SelectValue placeholder="Select stop">
                {stops.find((s) => s.id === stopId)?.name ?? 'Select stop'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent className="max-h-56">
              {stops.map((stop) => (
                <SelectItem key={stop.id} value={stop.id} className="text-xs">
                  {stop.name} · {timeOf(stop)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label className="text-xs font-semibold text-foreground">{personLabel}</Label>
          <Select value={person} onValueChange={onPersonChange}>
            <SelectTrigger className="h-10 text-xs rounded-xl border-border/80">
              <SelectValue placeholder="Select">{person}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {['Parent', 'Father', 'Mother', 'Guardian', 'Self / Student', 'Authorised person'].map(
                (option) => (
                  <SelectItem key={option} value={option} className="text-xs">
                    {option}
                  </SelectItem>
                ),
              )}
            </SelectContent>
          </Select>
        </div>
      </div>
    </div>
  );
}

/**
 * The arithmetic, before it is committed.
 *
 * Every instalment of the year, what it costs now, what it would cost, and
 * which of them are closed because money has already been taken for them. The
 * two totals and the difference are stated in words as well as figures,
 * because "₹1,800" on its own does not say whether the family owes more or
 * less.
 */
function FeePreviewPanel({
  preview,
  loading,
  error,
  hasStop,
  ending,
}: {
  preview: FeePreviewResult | null;
  loading: boolean;
  error: string | null;
  hasStop: boolean;
  ending?: boolean;
}) {
  // A stop cleared out of the form must not leave the last figures standing —
  // the panel says so rather than showing arithmetic for a stop nobody picked.
  if (!hasStop) {
    return (
      <div className="rounded-2xl border border-dashed border-border bg-muted/10 py-10 text-center">
        <IndianRupee className="size-8 text-muted-foreground/40 mx-auto mb-2" />
        <p className="text-xs text-muted-foreground">
          Choose a stop to see what it does to this child&apos;s fee.
        </p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-start gap-2 rounded-2xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 p-4 text-xs text-rose-700 dark:text-rose-400">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" />
        <span>{error}</span>
      </div>
    );
  }

  if (loading && !preview) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-2xl border border-border/80 bg-muted/10 py-10 text-xs text-muted-foreground">
        <Loader2 className="size-4 animate-spin text-emerald-600" />
        Working out the fee change…
      </div>
    );
  }

  if (!preview) return null;

  const { totals, lines } = preview;
  const changed = lines.filter((line) => line.delta !== 0);
  const lockedCount = lines.filter((line) => line.locked).length;

  return (
    <div
      className={cn(
        'rounded-2xl border border-border/80 bg-muted/10 p-4 space-y-4 transition-opacity',
        loading && 'opacity-60',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-3">
        <div className="flex items-center gap-2">
          <IndianRupee className="size-4 text-emerald-600" />
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-foreground">
              {ending ? 'What Stops Being Charged' : 'What This Changes on the Fee'}
              {loading && <Loader2 className="size-3 animate-spin text-muted-foreground" />}
            </h3>
            <p className="text-[11px] text-muted-foreground">
              Nothing is saved until you press the button below.
            </p>
          </div>
        </div>

        {preview.currentStopName && preview.proposedStopName && (
          <span className="flex items-center gap-1.5 rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[11px] text-muted-foreground">
            <MapPin className="size-3 text-emerald-600" />
            {preview.currentStopName}
            <ArrowRight className="size-3" />
            <span className="font-bold text-foreground">{preview.proposedStopName}</span>
          </span>
        )}
      </div>

      {preview.problems.length > 0 && (
        <div className="space-y-1 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 p-3 text-[11px] text-amber-800 dark:text-amber-300">
          {preview.problems.map((line, idx) => (
            <p key={idx} className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 size-3 shrink-0" />
              <span>{line}</span>
            </p>
          ))}
        </div>
      )}

      {preview.boundaryMovedFrom && preview.effectiveFromName && (
        <p className="flex items-start gap-1.5 rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/40 p-3 text-[11px] text-blue-800 dark:text-blue-300">
          <Lock className="mt-0.5 size-3 shrink-0" />
          <span>
            {preview.boundaryMovedFrom} has already been paid, so the new fare starts at{' '}
            <strong>{preview.effectiveFromName}</strong> instead.
          </span>
        </p>
      )}

      {lines.length === 0 ? (
        <p className="py-4 text-center text-[11px] text-muted-foreground">
          Nothing is priced for this child&apos;s class on either stop, so no fee changes.
        </p>
      ) : (
        <div className="border border-border/80 rounded-xl bg-card shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[11px]">
              <thead>
                <tr className="border-b border-border/85 bg-muted/40 font-semibold text-muted-foreground uppercase tracking-wider text-[10px]">
                  <th className="px-3.5 py-2.5">Instalment</th>
                  <th className="px-3.5 py-2.5">Due On</th>
                  <th className="px-3.5 py-2.5 text-right">Now</th>
                  <th className="px-3.5 py-2.5 text-right">After</th>
                  <th className="px-3.5 py-2.5 text-right">Change</th>
                  <th className="px-3.5 py-2.5">State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {lines.map((line) => (
                  <tr
                    key={line.key}
                    className={cn(
                      'transition-colors',
                      line.delta !== 0 && 'bg-emerald-50/50 dark:bg-emerald-950/20',
                      line.locked && 'text-muted-foreground',
                    )}
                  >
                    <td className="px-3.5 py-2 font-semibold text-foreground">{line.name}</td>
                    <td className="px-3.5 py-2 font-mono whitespace-nowrap text-muted-foreground">
                      {line.dueOn || '—'}
                    </td>
                    <td className="px-3.5 py-2 text-right tabular-nums">
                      {line.currentAmount > 0 ? rupees(line.currentAmount) : '—'}
                    </td>
                    <td className="px-3.5 py-2 text-right font-bold tabular-nums text-foreground">
                      {line.proposedAmount > 0 ? rupees(line.proposedAmount) : '—'}
                    </td>
                    <td
                      className={cn(
                        'px-3.5 py-2 text-right font-bold tabular-nums',
                        line.delta > 0 && 'text-rose-600',
                        line.delta < 0 && 'text-emerald-600',
                      )}
                    >
                      {line.delta === 0
                        ? '—'
                        : `${line.delta > 0 ? '+' : '−'}${rupees(Math.abs(line.delta))}`}
                    </td>
                    <td className="px-3.5 py-2">
                      {line.locked ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-600">
                          <Lock className="size-3" />
                          Paid — locked
                        </span>
                      ) : line.proposedStop ? (
                        <span className="text-[10px] text-muted-foreground">
                          {line.proposedStop}
                        </span>
                      ) : (
                        <span className="text-[10px] text-muted-foreground">Not charged</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 2xl:grid-fill-4 gap-3">
        <Tile label="Year Now" value={rupees(totals.current)} />
        <Tile label="Year After" value={rupees(totals.proposed)} strong />
        <Tile
          label="Difference"
          value={
            totals.delta === 0
              ? 'No change'
              : `${totals.delta > 0 ? '+' : '−'}${rupees(Math.abs(totals.delta))}`
          }
          tone={totals.delta > 0 ? 'up' : totals.delta < 0 ? 'down' : undefined}
        />
        <Tile label="Left to Collect" value={rupees(totals.proposedDue)} />
      </div>

      <p className="text-[11px] leading-relaxed text-muted-foreground">
        {totals.delta === 0
          ? 'The year’s transport fee is unchanged by this.'
          : totals.delta > 0
          ? `Saving this raises the year’s transport fee by ${rupees(Math.abs(totals.delta))}, spread over ${changed.length} instalment${changed.length === 1 ? '' : 's'}.`
          : `Saving this lowers the year’s transport fee by ${rupees(Math.abs(totals.delta))}, across ${changed.length} instalment${changed.length === 1 ? '' : 's'}.`}
        {lockedCount > 0 &&
          ` ${lockedCount} instalment${lockedCount === 1 ? ' has' : 's have'} already been paid and ${lockedCount === 1 ? 'is' : 'are'} left exactly as ${lockedCount === 1 ? 'it is' : 'they are'}.`}{' '}
        The revised amounts appear on the fee card straight away, and are collected at{' '}
        <span className="font-semibold text-foreground">Fees → Collect</span>.
      </p>
    </div>
  );
}

function Tile({
  label,
  value,
  strong,
  tone,
}: {
  label: string;
  value: string;
  strong?: boolean;
  tone?: 'up' | 'down';
}) {
  return (
    <StatFace
      compact
      label={label}
      value={value}
      chip={tone === 'up' ? 'bg-destructive-subtle' : tone === 'down' ? 'bg-success-subtle' : 'bg-primary-subtle'}
      valueClassName={cn(
        'text-base',
        strong ? 'text-foreground' : 'text-foreground/90',
        tone === 'up' && 'text-destructive',
        tone === 'down' && 'text-success-strong',
      )}
    />
  );
}
