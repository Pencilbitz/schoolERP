'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Briefcase,
  Bus,
  Calendar,
  Clock,
  Copy,
  Edit2,
  History,
  IndianRupee,
  Loader2,
  Mail,
  MapPin,
  Phone,
  Plus,
  Save,
  Trash2,
} from '@/components/icon-set';
import { Button } from '@/components/ui/button';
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
import { StatTile } from '@/features/transport/assign-ui';
import { assignStaffRider, endStaffRide } from '@/features/transport/staff-assign-actions';
import { toast } from 'sonner';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';
import { PreviousPageLink } from '@/components/layout/previous-page-link';
import { PreviousPageLabel } from '@/components/layout/nav-trail';
import { notifyActionFailure } from '@/components/feedback/notice';

/** Today, from the local calendar — `toISOString()` serialises IST midnight as
 *  yesterday, and a ride that starts a day early is a ride on the wrong roll. */
const localToday = () => new Date().toLocaleDateString('en-CA');

interface StopOption {
  id: string;
  name: string;
  pickupTime: string;
  dropTime: string;
}

interface RouteGroup {
  routeId: string;
  routeName: string;
  stops: StopOption[];
}

/** One recorded ride, with the stop and route it was joined to. */
export interface StaffRide {
  id: string;
  stop_id: string;
  direction: string;
  starts_on: string;
  ends_on: string | null;
  change_reason: string | null;
  notes: string | null;
  stop: {
    name: string | null;
    pickup_time: string | null;
    drop_time: string | null;
    route: { name: string | null; code: string | null } | null;
  } | null;
}

/**
 * A staff member's bus service.
 *
 * The student screen next door is mostly about money — a fee card, a fare per
 * instalment, a preview of what a stop change does to the bill. None of that
 * exists here and none of it is stubbed out: staff ride free (0294), so this
 * screen is the assignment data and nothing else.
 */
export function StaffAssignDetail({
  staff,
  activeAssignment,
  historyAssignments,
  routeStopsMap,
  canEdit,
}: {
  staff: {
    id: string;
    first_name: string;
    last_name: string | null;
    employee_no: string | null;
    email: string | null;
    phone: string | null;
    department: string | null;
    designation: string | null;
    status: string | null;
  };
  activeAssignment: StaffRide | null;
  historyAssignments: StaffRide[];
  routeStopsMap: RouteGroup[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [assignDialogOpen, setAssignDialogOpen] = useState(false);
  const [endDialogOpen, setEndDialogOpen] = useState(false);

  const [pickupEnabled, setPickupEnabled] = useState(true);
  const [pickupRouteId, setPickupRouteId] = useState('');
  const [pickupStopId, setPickupStopId] = useState('');

  const [dropEnabled, setDropEnabled] = useState(true);
  const [dropRouteId, setDropRouteId] = useState('');
  const [dropStopId, setDropStopId] = useState('');

  const [startsOn, setStartsOn] = useState(localToday());
  const [changeReason, setChangeReason] = useState('');
  const [endsOnDate, setEndsOnDate] = useState(localToday());

  const pickupStops = routeStopsMap.find((r) => r.routeId === pickupRouteId)?.stops ?? [];
  const dropStops = routeStopsMap.find((r) => r.routeId === dropRouteId)?.stops ?? [];
  const selectedPickupStop = pickupStops.find((s) => s.id === pickupStopId) ?? null;
  const selectedDropStop = dropStops.find((s) => s.id === dropStopId) ?? null;

  /** The stop actually recorded — pick-up wins, as it does on save. */
  const boardingStopId = pickupEnabled ? pickupStopId : dropEnabled ? dropStopId : '';

  const activeStop = activeAssignment?.stop;
  const staffName = `${staff.first_name} ${staff.last_name || ''}`.trim();
  const initials =
    `${staff.first_name?.charAt(0) ?? ''}${staff.last_name?.charAt(0) ?? ''}`.toUpperCase();

  const directionLabel =
    activeAssignment?.direction === 'both'
      ? 'Pick-up & drop'
      : activeAssignment?.direction === 'pickup'
      ? 'Pick-up only'
      : activeAssignment?.direction === 'drop'
      ? 'Drop only'
      : '—';

  const handleOpenAssign = () => {
    const activeRouteId = routeStopsMap.find((r) =>
      r.stops.some((s) => s.id === activeAssignment?.stop_id),
    )?.routeId;
    const defaultRoute = activeRouteId || routeStopsMap[0]?.routeId || '';

    setPickupEnabled(activeAssignment ? activeAssignment.direction !== 'drop' : true);
    setPickupRouteId(defaultRoute);
    setPickupStopId(activeAssignment?.stop_id || '');

    setDropEnabled(activeAssignment ? activeAssignment.direction !== 'pickup' : true);
    setDropRouteId(defaultRoute);
    setDropStopId(activeAssignment?.stop_id || '');

    setStartsOn(activeAssignment?.starts_on || localToday());
    setChangeReason('');
    setAssignDialogOpen(true);
  };

  const handleCopyToDrop = () => {
    setDropEnabled(pickupEnabled);
    setDropRouteId(pickupRouteId);
    setDropStopId(pickupStopId);
    toast.success('Copied pick-up details to drop');
  };

  const handleCopyToPickup = () => {
    setPickupEnabled(dropEnabled);
    setPickupRouteId(dropRouteId);
    setPickupStopId(dropStopId);
    toast.success('Copied drop details to pick-up');
  };

  const handleSaveAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pickupEnabled && !dropEnabled) {
      toast.error('Turn on at least pick-up or drop.');
      return;
    }
    if (!boardingStopId) {
      toast.error('Pick the stop this staff member boards at.');
      return;
    }

    const direction: 'pickup' | 'drop' | 'both' =
      pickupEnabled && dropEnabled ? 'both' : pickupEnabled ? 'pickup' : 'drop';

    startTransition(async () => {
      // Closed on the day the new one starts, so the two runs meet without
      // overlapping — the same rule the student path uses.
      if (activeAssignment) {
        const endRes = await endStaffRide({ id: activeAssignment.id, ends_on: startsOn });
        if (!endRes.ok) {
          notifyActionFailure(endRes, { title: 'Could not close the current service.' });
          return;
        }
      }

      const res = await assignStaffRider({
        staff_id: staff.id,
        stop_id: boardingStopId,
        direction,
        starts_on: startsOn,
        change_reason: changeReason || null,
        notes: null,
      });

      if (!res.ok) {
        notifyActionFailure(res, { title: 'Could not save the service.' });
        return;
      }

      toast.success('Transport service saved. Staff ride free, so nothing is charged.');
      setAssignDialogOpen(false);
      router.refresh();
    });
  };

  const handleEndAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeAssignment) return;

    startTransition(async () => {
      const res = await endStaffRide({ id: activeAssignment.id, ends_on: endsOnDate });
      if (res.ok) {
        toast.success('Transport service ended.');
        setEndDialogOpen(false);
        router.refresh();
      } else {
        notifyActionFailure(res, { title: 'Could not end the service.' });
      }
    });
  };

  return (
    <div className="space-y-6 pb-24">
      {/* 1. Header Card */}
      <div className="p-6 border border-border/80 bg-card rounded-xl shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="size-16 rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center text-emerald-600 text-xl font-extrabold shrink-0">
              {initials || <Bus className="size-8" />}
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="text-xl font-extrabold text-foreground tracking-tight">
                  {staffName}
                </h1>
                <span className="font-mono text-xs font-bold px-2.5 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">
                  {staff.employee_no || 'STAFF'}
                </span>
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
                <span className="font-medium">{staff.designation || 'Staff'}</span>
                {activeAssignment && (
                  <>
                    <span className="text-border">|</span>
                    <span className="font-medium">{directionLabel}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          {canEdit && (
            <div className="flex flex-wrap items-center gap-2.5">
              {activeAssignment && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setEndsOnDate(localToday());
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
          )}
        </div>

        {/* Contact strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 2xl:grid-fill-3 gap-3 border-t border-border/60 pt-4">
          <div className="flex items-center gap-2 p-2 rounded-xl bg-muted/30 border border-border/40">
            <Phone className="size-4 text-emerald-600 shrink-0" />
            <div className="min-w-0">
              <div className="text-[10px] text-muted-foreground font-semibold">Contact</div>
              <div className="text-xs font-mono font-semibold text-foreground truncate">
                {staff.phone || '—'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 p-2 rounded-xl bg-muted/30 border border-border/40">
            <Mail className="size-4 text-emerald-600 shrink-0" />
            <div className="min-w-0">
              <div className="text-[10px] text-muted-foreground font-semibold">Email</div>
              <div className="text-xs font-semibold text-foreground truncate" title={staff.email ?? undefined}>
                {staff.email || '—'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 p-2 rounded-xl bg-muted/30 border border-border/40">
            <Briefcase className="size-4 text-emerald-600 shrink-0" />
            <div className="min-w-0">
              <div className="text-[10px] text-muted-foreground font-semibold">Department</div>
              <div className="text-xs font-semibold text-foreground truncate">
                {staff.department || '—'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 2. The live service. Six tiles where the student screen has six —
             but the last one states the absence of a fare rather than one. */}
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
          <StatTile icon={IndianRupee} colour="rose" label="Transport Fee" value="Not charged" />
        </div>
      ) : (
        <div className="py-12 text-center border border-dashed border-border rounded-xl bg-card">
          <Bus className="size-10 text-muted-foreground/40 mx-auto mb-2" />
          <h4 className="text-sm font-semibold text-foreground">Not on a bus</h4>
          <p className="text-xs text-muted-foreground mt-1">
            Assign a stop to put this staff member on a route. Staff travel free, so nothing is charged.
          </p>
          {canEdit && (
            <Button
              type="button"
              onClick={handleOpenAssign}
              size="sm"
              className="mt-4 h-9 px-4 font-semibold text-xs bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl shadow-sm gap-2"
            >
              <Plus className="size-4" />
              Assign Service
            </Button>
          )}
        </div>
      )}

      {/* 3. Said once, plainly, so nobody goes looking for a fee card */}
      <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/30 p-4">
        <IndianRupee className="mt-0.5 size-4 shrink-0 text-emerald-600" />
        <p className="text-xs text-muted-foreground">
          <span className="font-extrabold text-foreground">Staff ride free.</span> There is no fare, no instalments, and nothing on a fee card for this service.
          Only the stop and the dates.
        </p>
      </div>

      {/* 4. Service history */}
      <div className="border border-border/80 bg-card rounded-xl shadow-xs overflow-hidden">
        <div className="flex items-center gap-2 px-5 py-4 border-b border-border/60">
          <History className="size-4 text-emerald-600" />
          <div>
            <h3 className="text-sm font-bold text-foreground">Service History</h3>
            <p className="text-[11px] text-muted-foreground">
              Every stop this staff member has ridden from, newest first.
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

      <PreviousPageLink
        fallbackHref="/transport/assign"
        className="inline-block text-xs font-semibold text-emerald-600 hover:text-emerald-700 hover:underline"
      >
        {'\u2190 '}
        <PreviousPageLabel fallback="Back to Assign Transport Service" />
      </PreviousPageLink>

      {/* 5. Assign / change dialog — stops and dates, and nothing else */}
      <Dialog open={assignDialogOpen} onOpenChange={setAssignDialogOpen}>
        {/* `sm:` — the DialogContent base ships `sm:max-w-lg`, which beats a
            bare `max-w-*` above 640px and squashes the form to 512px. */}
        <DialogContent className="sm:max-w-3xl max-h-[92vh] flex flex-col bg-white dark:bg-slate-900 border border-border shadow-2xl rounded-2xl p-0 overflow-hidden text-xs">
          <DialogHeader icon={Bus} className="shrink-0">
            <DialogTitle>
              {activeAssignment ? 'Change Transport Service' : 'Assign Transport Service'}
            </DialogTitle>
            <DialogDescription>
              Pick the stops and the date. Staff ride free, so there is no fare to work out.
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={handleSaveAssignment}
            id="staff-assign-form"
            className="flex-1 overflow-y-auto px-6 py-5 space-y-5"
          >
            <div className="space-y-4">
              <div className="flex items-center gap-2 border-b border-border/60 pb-3">
                <MapPin className="size-4 text-emerald-600" />
                <div>
                  <h3 className="text-sm font-bold text-foreground">Stops</h3>
                  <p className="text-[11px] text-muted-foreground">
                    Where this staff member boards in the morning and gets off in the evening.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <StaffStopCard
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
                />
                <StaffStopCard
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
                />
              </div>
            </div>

            <div className="space-y-4">
              <div className="flex items-center gap-2 border-b border-border/60 pb-3">
                <Calendar className="size-4 text-emerald-600" />
                <div>
                  <h3 className="text-sm font-bold text-foreground">Scheduling</h3>
                  <p className="text-[11px] text-muted-foreground">
                    From when this staff member rides.
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-border/80 bg-card shadow-xs p-4 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
                        : 'The first day this staff member boards.'}
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold text-foreground">
                      Reason for the change
                    </Label>
                    <Textarea
                      value={changeReason}
                      onChange={(e) => setChangeReason(e.target.value)}
                      rows={2}
                      maxLength={200}
                      placeholder="Moved house, route rescheduled, own request…"
                      className="min-h-0 resize-none text-xs rounded-xl border-border/80 focus-visible:ring-1 focus-visible:border-emerald-500"
                    />
                  </div>
                </div>
              </div>
            </div>

            <p className="flex items-start gap-1.5 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/30 p-3 text-[11px] leading-relaxed text-muted-foreground">
              <IndianRupee className="mt-0.5 size-3 shrink-0 text-emerald-600" />
              <span>
                Nothing is billed for this. Saving records the stop and the dates only — no fare, no
                instalments, nothing on a fee card.
              </span>
            </p>
          </form>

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
              form="staff-assign-form"
              size="sm"
              disabled={isPending || !boardingStopId}
              className="h-9 text-xs font-semibold px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm gap-1.5"
            >
              {isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <>
                  <Save className="size-3.5" />
                  Save Service
                </>
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* 6. End service dialog */}
      <Dialog open={endDialogOpen} onOpenChange={setEndDialogOpen}>
        <DialogContent className="sm:max-w-lg max-h-[92vh] flex flex-col bg-white dark:bg-slate-900 border border-border shadow-2xl rounded-2xl p-0 overflow-hidden text-xs">
          <DialogHeader icon={AlertTriangle} tone="destructive" className="shrink-0">
            <DialogTitle>
              End Transport Service
            </DialogTitle>
            <DialogDescription>
              The ride is closed on this date and kept as history. Nothing is refunded, because
              nothing was charged.
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={handleEndAssignment}
            id="staff-end-form"
            className="flex-1 overflow-y-auto px-6 py-5"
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
                Riding since{' '}
                <span className="font-mono font-semibold text-foreground">
                  {activeAssignment?.starts_on || '—'}
                </span>
                . The last day cannot be before that.
              </p>
            </div>
          </form>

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
              form="staff-end-form"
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

/**
 * The student screen's stop card without the "handed over to" field — that
 * question is about releasing a child to an adult, and it does not arise for
 * the adult.
 */
function StaffStopCard({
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
  routes: RouteGroup[];
  stops: StopOption[];
  timeOf: (stop: StopOption) => string;
  selectedStop: StopOption | null;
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
            <SelectTrigger
              aria-label={`${title} route`}
              className="h-10 text-xs rounded-xl border-border/80"
            >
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
              </span>
            )}
          </div>
          <Select value={stopId} onValueChange={onStopChange} disabled={!routeId}>
            <SelectTrigger
              aria-label={`${title} stop`}
              className="h-10 text-xs rounded-xl border-border/80"
            >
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
      </div>
    </div>
  );
}
