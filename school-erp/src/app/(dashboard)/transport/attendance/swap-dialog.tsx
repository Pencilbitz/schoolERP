'use client';

import { ArrowLeftRight, Bus, Loader2, User, Users } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { swapRunCrew, type SwapMode } from '@/features/transport/run-register-actions';
import {
  RUN_KIND_LABEL,
  type RunKind,
  type RunSummary,
  type SwapOption,
  type SwapOptions,
} from '@/features/transport/run-register';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

const MODES: { value: SwapMode; label: string; hint: string }[] = [
  { value: 'day', label: 'One day', hint: 'Only on the day you pick. The usual crew is back the next day.' },
  { value: 'range', label: 'From – to', hint: 'Every day between the two dates (up to 62 days), then back to usual.' },
  {
    value: 'permanent',
    label: 'Permanent',
    hint: 'Becomes the route’s usual bus / crew from the start date. Earlier days keep who actually ran them.',
  },
];

/**
 * Swap the bus, driver or attendant on a run — for a day, a date range, or
 * for good. Whatever is left on "Keep usual" is not touched.
 */
export function SwapDialog({
  open,
  onOpenChange,
  run,
  date,
  today,
  options,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  run: RunSummary;
  date: string;
  today: string;
  options: SwapOptions;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [mode, setMode] = useState<SwapMode>('day');
  const [kind, setKind] = useState<RunKind | 'both'>(run.kind);
  const [from, setFrom] = useState(date < today ? today : date);
  const [to, setTo] = useState(date < today ? today : date);
  const [vehicleId, setVehicleId] = useState('');
  const [driverId, setDriverId] = useState('');
  const [attendantId, setAttendantId] = useState('');
  const [reason, setReason] = useState('');

  const nothing = !vehicleId && !driverId && !attendantId;

  const save = () =>
    startTransition(async () => {
      const result = await swapRunCrew({
        routeId: run.routeId,
        kind,
        mode,
        from,
        to: mode === 'range' ? to : null,
        vehicleId: vehicleId || null,
        driverId: driverId || null,
        attendantId: attendantId || null,
        reason: reason.trim() || null,
      });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(
        mode === 'permanent'
          ? `${run.routeName}: usual crew changed from ${from}.`
          : `${run.routeName}: swap saved for ${result.data.count} run${result.data.count === 1 ? '' : 's'}.`,
      );
      onOpenChange(false);
      router.refresh();
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader icon={ArrowLeftRight}>
          <DialogTitle>Change bus / crew — {run.routeName}</DialogTitle>
          <DialogDescription>
            Usually {run.usualVehicleNo ?? run.vehicleNo ?? 'no bus'} ·{' '}
            {run.usualDriverName ?? run.driverName ?? 'no driver'} ·{' '}
            {run.usualAttendantName ?? run.attendantName ?? 'no attendant'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 text-sm">
          {/* ---- how long ------------------------------------------------ */}
          <div className="space-y-1.5">
            <div className="grid grid-cols-3 rounded-lg border p-0.5">
              {MODES.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => setMode(item.value)}
                  className={cn(
                    'rounded-md px-2 py-1.5 text-xs font-medium transition-colors',
                    mode === item.value ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{MODES.find((m) => m.value === mode)?.hint}</p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label={mode === 'day' ? 'Day' : mode === 'range' ? 'From' : 'Starting from'}>
              <Input
                type="date"
                value={from}
                min={mode === 'permanent' ? today : undefined}
                onChange={(event) => {
                  setFrom(event.target.value);
                  if (to < event.target.value) setTo(event.target.value);
                }}
              />
            </Field>
            {mode === 'range' ? (
              <Field label="To">
                <Input type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} />
              </Field>
            ) : (
              <Field label="Run">
                <KindPicker value={kind} onChange={setKind} />
              </Field>
            )}
          </div>
          {mode === 'range' && (
            <Field label="Run">
              <KindPicker value={kind} onChange={setKind} />
            </Field>
          )}

          {/* ---- who ----------------------------------------------------- */}
          <div className="space-y-3 rounded-lg border bg-muted/30 p-3">
            <CrewPick icon={Bus} label="Bus" value={vehicleId} onChange={setVehicleId} options={options.vehicles} usual={run.usualVehicleNo ?? run.vehicleNo} />
            <CrewPick icon={User} label="Driver" value={driverId} onChange={setDriverId} options={options.drivers} usual={run.usualDriverName ?? run.driverName} />
            <CrewPick icon={Users} label="Attendant" value={attendantId} onChange={setAttendantId} options={options.attendants} usual={run.usualAttendantName ?? run.attendantName} />
          </div>

          {mode !== 'permanent' && (
            <Field label="Reason (shown to parents and crew)">
              <Input
                value={reason}
                maxLength={140}
                placeholder="e.g. Bus in for service, driver on leave"
                onChange={(event) => setReason(event.target.value)}
              />
            </Field>
          )}

          <p className="text-xs text-muted-foreground">
            The new driver and attendant see this bus in their app on {mode === 'day' ? 'that day' : 'those days'} and
            mark its attendance; parents see the new bus and numbers.
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isPending}>
            Cancel
          </Button>
          <Button onClick={save} disabled={isPending || nothing}>
            {isPending && <Loader2 className="size-4 animate-spin" />}
            {mode === 'permanent' ? 'Change usual crew' : 'Save swap'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function KindPicker({ value, onChange }: { value: RunKind | 'both'; onChange: (value: RunKind | 'both') => void }) {
  const items: { value: RunKind | 'both'; label: string }[] = [
    { value: 'pickup', label: RUN_KIND_LABEL.pickup },
    { value: 'drop', label: RUN_KIND_LABEL.drop },
    { value: 'both', label: 'Both' },
  ];
  return (
    <div className="grid h-9 grid-cols-3 rounded-md border p-0.5">
      {items.map((item) => (
        <button
          key={item.value}
          type="button"
          onClick={() => onChange(item.value)}
          className={cn(
            'rounded text-xs font-medium',
            value === item.value ? 'bg-secondary text-foreground shadow-sm' : 'text-muted-foreground',
          )}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

function CrewPick({
  icon: Icon,
  label,
  value,
  onChange,
  options,
  usual,
}: {
  icon: typeof Bus;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: SwapOption[];
  usual: string | null;
}) {
  return (
    <div className="grid grid-cols-[88px_1fr] items-center gap-2">
      <span className="flex items-center gap-1.5 text-xs font-medium">
        <Icon className="size-3.5 text-muted-foreground" /> {label}
      </span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={cn(
          'h-9 w-full rounded-md border bg-background px-2 text-sm',
          value && 'border-warning ring-1 ring-warning/40',
        )}
      >
        <option value="">Keep usual{usual ? ` (${usual})` : ''}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}
