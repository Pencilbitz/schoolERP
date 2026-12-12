'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarDays, Copy, Loader2 } from '@/components/icons';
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
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { notifyActionFailure } from '@/components/feedback/notice';
import {
  copyTransportFromYear,
  type CopyYearTransportReport,
} from '@/features/transport/copy-year-actions';
import { useTransition } from '@/hooks/use-transition';

/**
 * Last year's yard, as this year's starting point.
 *
 * Scoping a route to an academic year (0551) made a new year correct and empty:
 * a school that created 2027-28 opened this screen and found nothing, having
 * had four routes the moment before. Without this dialog the scoping is a
 * regression dressed as a fix — rebuilding a yard by hand is an afternoon
 * reproducing something the database already knows.
 *
 * ── Why it counts before it writes ─────────────────────────────────────────
 * The copy is run twice: once with `dry_run` to say what WOULD happen, and
 * again to do it. Some of what it carries cannot be carried — a fee head,
 * class or instalment that this year does not have — and a person deciding
 * whether to copy should see "42 fares carried, 6 dropped" BEFORE they commit
 * to it, not discover it afterwards in the pricing grid.
 */

interface YearOption {
  id: string;
  name: string;
}

export function CopyRoutesDialog({
  years,
  currentYearName,
  variant = 'default',
}: {
  /** Every year but the one on screen — there is nothing to copy from itself. */
  years: YearOption[];
  currentYearName: string;
  /** `quiet` is the one that sits in the empty state rather than the toolbar. */
  variant?: 'default' | 'quiet';
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState('');
  const [includeFares, setIncludeFares] = useState(true);
  const [includeTrips, setIncludeTrips] = useState(true);
  const [preview, setPreview] = useState<CopyYearTransportReport | null>(null);
  const [pending, startTransition] = useTransition();

  const chosen = years.find((row) => row.id === from);

  function run(dryRun: boolean) {
    if (!from) return;
    startTransition(async () => {
      const result = await copyTransportFromYear({
        from_session_id: from,
        include_fares: includeFares,
        include_trips: includeTrips,
        dry_run: dryRun,
      });

      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }

      if (dryRun) {
        setPreview(result.data);
        return;
      }

      const { routes, stops } = result.data;
      toast.success(
        routes.copied === 0
          ? 'Every route from that year is already here.'
          : `${routes.copied} route${routes.copied === 1 ? '' : 's'} and ${stops.copied} stop${
              stops.copied === 1 ? '' : 's'
            } copied into ${currentYearName}.`,
      );
      setOpen(false);
      setPreview(null);
      setFrom('');
      router.refresh();
    });
  }

  if (years.length === 0) return null;

  return (
    <>
      <Button
        onClick={() => setOpen(true)}
        size="sm"
        variant="outline"
        className={
          variant === 'quiet'
            ? 'mt-4 h-9 gap-1.5 font-semibold text-xs rounded-xl border-emerald-300 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-400 dark:hover:bg-emerald-950/40'
            : 'h-10 gap-1.5 font-semibold text-xs rounded-xl border-border/80'
        }
      >
        <Copy className="size-3.5" />
        Copy From Year
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg overflow-hidden p-0 gap-0">
          <DialogHeader icon={CalendarDays} className="shrink-0">
            <DialogTitle>Copy routes into {currentYearName}</DialogTitle>
            <DialogDescription>
              Routes, their stops and their trips, as {currentYearName} starts with them. Riders
              are not copied — next year&apos;s children are put on the bus once they are enrolled.
            </DialogDescription>
          </DialogHeader>

          <div className="px-6 py-5 space-y-5">
            <div className="space-y-2">
              <Label className="text-xs font-semibold">Copy from</Label>
              <Select
                value={from}
                onValueChange={(value) => {
                  setFrom(value);
                  setPreview(null);
                }}
              >
                <SelectTrigger className="h-10 rounded-xl text-xs">
                  {/* The label as children: a bare `SelectValue` renders blank
                      on this Radix version across the whole app. */}
                  <SelectValue placeholder="Pick a year">{chosen?.name}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {years.map((row) => (
                    <SelectItem key={row.id} value={row.id} className="text-xs">
                      {row.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-3">
              <ToggleRow
                label="Carry the fares across"
                hint="Each stop's fee head and its price, re-matched to this year's heads by name."
                checked={includeFares}
                onChange={(value) => {
                  setIncludeFares(value);
                  setPreview(null);
                }}
              />
              <ToggleRow
                label="Carry the trips across"
                hint="Morning and afternoon runs, with their time at every stop."
                checked={includeTrips}
                onChange={(value) => {
                  setIncludeTrips(value);
                  setPreview(null);
                }}
              />
            </div>

            {preview && <Preview report={preview} />}
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs rounded-xl"
              disabled={!from || pending}
              onClick={() => run(true)}
            >
              {pending && !preview ? <Loader2 className="size-3.5 animate-spin" /> : null}
              Preview
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white"
              disabled={!from || pending}
              onClick={() => run(false)}
            >
              {pending ? <Loader2 className="size-3.5 animate-spin" /> : <Copy className="size-3.5" />}
              Copy
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function ToggleRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  /*
   * The switch is a SIBLING of the text, not a child of a <label> wrapping it.
   * A Switch inside its own label re-fires the click it just handled and the
   * page locks up — the same trap 42 other files in this repo still carry.
   */
  return (
    <div className="flex items-start justify-between gap-4 rounded-xl border border-border/70 px-3.5 py-3">
      <div className="space-y-0.5">
        <p className="text-xs font-semibold text-foreground">{label}</p>
        <p className="text-[11px] text-muted-foreground leading-snug">{hint}</p>
      </div>
      <Switch checked={checked} onCheckedChange={onChange} className="mt-0.5 shrink-0" />
    </div>
  );
}

function Preview({ report }: { report: CopyYearTransportReport }) {
  const lines: { label: string; value: string; muted?: boolean }[] = [
    { label: 'Routes', value: `${report.routes.copied}` },
    { label: 'Stops', value: `${report.stops.copied}` },
  ];

  if (report.routes.skippedExisting > 0) {
    lines.push({
      label: 'Already here',
      value: `${report.routes.skippedExisting} route${report.routes.skippedExisting === 1 ? '' : 's'}`,
      muted: true,
    });
  }
  if (report.trips.copied > 0) {
    lines.push({ label: 'Trips', value: `${report.trips.copied}` });
  }
  if (report.fares.headsLinked > 0 || report.fares.pricesCopied > 0) {
    lines.push({ label: 'Priced stops', value: `${report.fares.headsLinked}` });
    lines.push({ label: 'Fare cells', value: `${report.fares.pricesCopied}` });
  }

  const dropped = report.fares.headsDropped + report.fares.pricesDropped;

  return (
    <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/30 px-3.5 py-3 space-y-2">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-400">
        What copying from {report.fromYearName} would do
      </p>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
        {lines.map((line) => (
          <div key={line.label} className="flex items-baseline justify-between gap-2">
            <dt className="text-[11px] text-muted-foreground">{line.label}</dt>
            <dd
              className={`text-xs font-semibold tabular-nums ${
                line.muted ? 'text-muted-foreground' : 'text-foreground'
              }`}
            >
              {line.value}
            </dd>
          </div>
        ))}
      </dl>
      {dropped > 0 && (
        <p className="text-[11px] text-amber-700 dark:text-amber-400 leading-snug">
          {dropped} fare {dropped === 1 ? 'setting has' : 'settings have'} no counterpart in this
          year — the fee head, class or instalment does not exist here yet. Those stops are copied
          unpriced rather than priced against last year&apos;s rows.
        </p>
      )}
    </div>
  );
}
