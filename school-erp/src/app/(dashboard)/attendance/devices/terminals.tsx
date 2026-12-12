'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import {
  Activity,
  BookOpen,
  Check,
  Copy,
  Fingerprint,
  KeyRound,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  ScanFace,
  ShieldCheck,
  Clock,
  Power,
  Settings2,
  Eraser,
  Trash2,
  Upload,
  Users,
} from '@/components/icon-set';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Form } from '@/components/ui/form';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState } from '@/components/shared/states';
import { SwitchField, TextField } from '@/components/shared/form-fields';
import {
  createDevice,
  deleteDevice,
  pushRoll,
  restoreTemplates,
  rotateDeviceSecret,
  runDeviceAdminCommand,
  syncDevice,
  updateDevice,
  updateDeviceOptions,
} from '@/features/attendance/biometric-actions';
import {
  deviceOptionsSchema,
  deviceSchema,
  type DeviceInput,
  type DeviceOptionsInput,
} from '@/features/attendance/schema';
import type { ConnectionSession, DeviceState, DeviceSummary } from '@/features/attendance/biometric';
import { useTransition } from '@/hooks/use-transition';
import { formatDateTime, formatNumber, formatRelative } from '@/lib/format';
import { handleActionResult, toastResult } from '@/lib/forms';

/**
 * The hardware: what is on the wall, and what each unit is holding.
 *
 * ── Why the address is spelled out in parts ────────────────────────────────
 * eSSL firmware does not ask for a URL. It asks for a server address and a
 * port, and builds `/iclock/cdata` itself. A school handed a full URL pastes
 * the whole thing into the address field, the device appends its path to that,
 * and the terminal then talks to an endpoint that does not exist — silently,
 * because it has no screen to complain on. So the parts are shown separately
 * and labelled with the field each one goes in.
 *
 * ── Why the instructions moved off this tab ────────────────────────────────
 * They grew. The menu path, the diagrams, what a working connection looks like
 * and what each failure state means are now the Setup guide, which is a tab of
 * its own — and this screen was the wrong place for them the moment a school
 * with four working terminals had to scroll past an installation manual to see
 * that one of them had stopped. What stays here is the two values somebody
 * standing at a device needs to read off a phone.
 */

const BLANK: DeviceInput = { serial_no: '', label: '', is_active: true };

/**
 * Four words, because "connected" is not a yes or no.
 *
 * A healthy terminal polls this server every ten seconds, so silence is
 * measurable rather than ambiguous. `Idle` and `Not responding` are kept apart
 * because they ask for different things from the person reading them: one is
 * "check the network", the other is "walk over and look at it". A single green
 * dot is how a school finds out in March that a terminal stopped in November.
 */
const STATE: Record<DeviceState, { label: string; variant: 'secondary' | 'success' | 'warning' | 'destructive' }> = {
  off: { label: 'Switched off', variant: 'secondary' },
  online: { label: 'Connected', variant: 'success' },
  idle: { label: 'Idle', variant: 'warning' },
  silent: { label: 'Not responding', variant: 'destructive' },
};

/** A count beside its icon, dimmed to nothing when there is nothing to say. */
function Stat({
  icon: Icon,
  value,
  label,
}: {
  icon: typeof Fingerprint;
  value: number;
  label: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 ${value > 0 ? 'text-foreground' : 'text-muted-foreground/60'}`}
      title={label}
    >
      <Icon className="size-3.5" />
      <span className="tabular-nums">{formatNumber(value)}</span>
    </span>
  );
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-7 gap-1.5 px-2 text-xs"
      onClick={() => {
        void navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      aria-label={`Copy ${label}`}
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      {copied ? 'Copied' : 'Copy'}
    </Button>
  );
}

/** One connection value, with the button that gets it onto a phone. */
function Value({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <div className="flex items-center gap-1">
        <p className="truncate font-mono text-sm font-medium text-foreground">{value}</p>
        <CopyButton value={value} label={label} />
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/**
 * A stretch of time, in the words somebody would use out loud.
 *
 * Rounded to the unit that carries the meaning rather than shown in full: a
 * terminal that has been up for `4h 12m` is up, and the seconds on the end are
 * a stopwatch nobody asked for. Under a minute stays in seconds, because at
 * that scale "0m" would read as nothing at all — and a session that short is
 * the interesting one, a device reconnecting in a loop.
 */
function duration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`;
  const days = Math.floor(hours / 24);
  return hours % 24 === 0 ? `${days}d` : `${days}d ${hours % 24}h`;
}

/**
 * The last twenty-four hours, one block an hour.
 *
 * ── Why a strip and not a percentage ───────────────────────────────────────
 * "97% up" and "up all night, down for the first period" are the same number
 * and completely different facts. The one a school needs is the second: an
 * outage that overlapped the morning bell is a register with no first punch for
 * half the school, and an outage at 3am is nothing at all. A percentage cannot
 * tell those apart, and it is the shape of the gap — where it falls in the day
 * — that decides whether anybody has to do anything.
 *
 * Partial hours are drawn partial rather than rounded to on or off, so a
 * terminal dropping every twenty minutes looks visibly different from one that
 * never moved.
 */
function UptimeStrip({ hours, label }: { hours: number[]; label: string }) {
  return (
    <div className="flex items-end gap-px" role="img" aria-label={label} title={label}>
      {hours.map((fraction, index) => (
        <span
          key={index}
          className={`h-4 w-full rounded-[1px] ${
            fraction > 0.98
              ? 'bg-success'
              : fraction > 0.5
                ? 'bg-success/55'
                : fraction > 0
                  ? 'bg-warning'
                  : 'bg-border'
          }`}
        />
      ))}
    </div>
  );
}

/**
 * Whether it is up, since when, and how the day has gone.
 *
 * This replaced a bare "Last heard from 12 seconds ago", which answers the only
 * question a single timestamp can and is silent about the one that matters
 * after the fact. A gate that went down during first period looks perfectly
 * healthy by lunchtime on that reading — the column has been overwritten four
 * hundred times since.
 */
function Connection({ device }: { device: DeviceSummary }) {
  const up = device.state === 'online';
  const percent = Math.round((device.uptimeSeconds / (24 * 60 * 60)) * 100);
  const everSeen = device.lastSeenAt !== null;

  /**
   * How long the current stretch has run, taken from the server rather than
   * from `Date.now()`.
   *
   * Reading the clock during render is impure — the number would change on any
   * re-render for reasons unrelated to the data, which is exactly what React's
   * purity rule exists to stop. The server already measured this stretch
   * against the same instant it measured everything else on the page, so the
   * card stays internally consistent as well as pure.
   */
  const openSession = device.sessions.find((session) => !session.endedAt);

  return (
    <div className="space-y-1.5 rounded-md border border-border px-2.5 py-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="inline-flex items-center gap-1.5 text-xs">
          <span
            className={`size-1.5 rounded-full ${
              up
                ? 'bg-success'
                : device.state === 'idle'
                  ? 'bg-warning'
                  : device.state === 'off'
                    ? 'bg-muted-foreground/50'
                    : 'bg-destructive'
            }`}
            aria-hidden
          />
          {up && openSession ? (
            <span className="text-foreground" title={`Since ${formatDateTime(openSession.onlineAt)}`}>
              Online for <span className="font-medium">{duration(openSession.seconds)}</span>
            </span>
          ) : !everSeen ? (
            <span className="text-muted-foreground">Has never called in</span>
          ) : (
            <span className="text-foreground">
              {device.state === 'off' ? 'Switched off' : 'Offline'} since{' '}
              <span className="font-medium" title={formatDateTime(device.offlineSince ?? device.lastSeenAt)}>
                {formatRelative(device.offlineSince ?? device.lastSeenAt)}
              </span>
            </span>
          )}
        </span>

        {everSeen && (
          <span className="text-xs text-muted-foreground tabular-nums">
            {percent}% of 24h
            {device.dropouts > 0 && (
              <span className="text-warning-foreground">
                {' · '}
                {device.dropouts} {device.dropouts === 1 ? 'drop' : 'drops'}
              </span>
            )}
          </span>
        )}
      </div>

      {everSeen && (
        <>
          <UptimeStrip
            hours={device.hours}
            label={`Online ${percent}% of the last 24 hours`}
          />
          <div className="flex justify-between text-[10px] text-muted-foreground">
            <span>24h ago</span>
            <span>now</span>
          </div>
        </>
      )}
    </div>
  );
}

/** The stretches themselves, for somebody working out what happened on Tuesday. */
function History({ device, onClose }: { device: DeviceSummary | null; onClose: () => void }) {
  return (
    <Dialog open={Boolean(device)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Connection history &mdash; {device?.label}</DialogTitle>
          <DialogDescription>
            Every stretch this platform spent online, newest first. A stretch ends at the
            last moment the device was heard from. These platforms cannot
            announce that they are going, so that time is the honest end of
            it, rather than whenever somebody noticed the silence.
          </DialogDescription>
        </DialogHeader>

        {device && device.sessions.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            Nothing recorded yet. A stretch appears the first time this platform calls in.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {device?.sessions.map((session: ConnectionSession) => (
              <li key={session.id} className="flex items-start justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">
                    {formatDateTime(session.onlineAt)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {session.endedAt ? (
                      <>
                        until {formatDateTime(session.endedAt)}
                        {session.endedBy === 'switched_off'
                          ? ' — switched off here'
                          : ' — stopped responding'}
                      </>
                    ) : (
                      'still connected'
                    )}
                  </p>
                </div>
                {/*
                  A stretch with no length is not a zero-second connection, it
                  is a terminal that called in once and was never heard from
                  again — the shape of a device on a link that comes up, manages
                  one poll, and drops. "0s" reads as a broken number; this reads
                  as the fault it actually is.
                */}
                <span
                  className={`shrink-0 text-xs tabular-nums ${
                    session.endedAt ? 'text-muted-foreground' : 'font-medium text-success-strong'
                  }`}
                >
                  {session.endedAt && session.seconds < 2 ? 'one call' : duration(session.seconds)}
                </span>
              </li>
            ))}
          </ul>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function Terminals({
  devices,
  origin,
  canEdit,
}: {
  devices: DeviceSummary[];
  origin: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [dialog, setDialog] = useState<{ open: boolean; device: DeviceSummary | null }>({
    open: false,
    device: null,
  });
  const [confirm, setConfirm] = useState<DeviceSummary | null>(null);
  const [advanced, setAdvanced] = useState<DeviceSummary | null>(null);
  /** Erasing a platform is confirmed on its own, never in the same click. */
  const [wipe, setWipe] = useState<DeviceSummary | null>(null);
  const [history, setHistory] = useState<DeviceSummary | null>(null);
  const [pending, startTransition] = useTransition();

  const form = useForm<DeviceInput>({
    resolver: zodResolver(deviceSchema),
    defaultValues: BLANK,
  });

  const options = useForm<DeviceOptionsInput>({
    resolver: zodResolver(deviceOptionsSchema),
    defaultValues: {
      poll_seconds: 10,
      error_delay_seconds: 30,
      transaction_interval: 1,
      realtime: true,
      accept_user_sync: true,
      timezone_offset: '',
    },
  });

  /**
   * `useWatch` rather than `options.watch`, which returns a function the React
   * Compiler cannot memoize around — it skips the whole component when it sees
   * one. Same value, same library, none of that.
   */
  const realtime = useWatch({ control: options.control, name: 'realtime' });

  function openAdvanced(device: DeviceSummary) {
    options.reset({
      poll_seconds: device.poll_seconds,
      error_delay_seconds: device.error_delay_seconds,
      transaction_interval: device.transaction_interval,
      realtime: device.realtime,
      accept_user_sync: device.accept_user_sync,
      // Null is "leave the platform's clock alone" and must render as empty,
      // not as 0 — zero is UTC, which would move every register by five and a
      // half hours.
      timezone_offset: device.timezone_offset ?? '',
    });
    setAdvanced(device);
  }

  function saveOptions(values: DeviceOptionsInput) {
    if (!advanced) return;
    startTransition(async () => {
      const result = await updateDeviceOptions(advanced.id, values);
      if (
        handleActionResult(options, result, {
          successMessage: 'Saved. The platform picks this up on its next call.',
        }) !== undefined
      ) {
        setAdvanced(null);
        router.refresh();
      }
    });
  }

  function admin(device: DeviceSummary, kind: 'reboot' | 'set_clock' | 'clear_users', done: string) {
    startTransition(async () => {
      const result = await runDeviceAdminCommand(device.id, kind);
      if (toastResult(result, done)) router.refresh();
    });
  }

  /**
   * Keep the connection badges honest.
   *
   * Everything on this page is computed on the server at render, so without
   * this "Connected" means "was connected when you opened the tab" — which is
   * the one thing somebody staring at this screen is trying to find out, and
   * the one thing a stale badge gets wrong. A terminal polls every ten seconds,
   * so half a minute is the slowest refresh that still answers the question.
   *
   * Held back while a dialog is open or an action is in flight: a refresh mid-
   * edit re-renders the form underneath somebody who is typing in it.
   */
  const busy =
    dialog.open ||
    Boolean(confirm) ||
    Boolean(advanced) ||
    Boolean(wipe) ||
    Boolean(history) ||
    pending;

  useEffect(() => {
    if (busy) return;
    const timer = setInterval(() => router.refresh(), 30_000);
    return () => clearInterval(timer);
  }, [busy, router]);

  function open(device: DeviceSummary | null) {
    form.reset(
      device
        ? { serial_no: device.serial_no, label: device.label, is_active: device.is_active }
        : BLANK,
    );
    setDialog({ open: true, device });
  }

  function submit(values: DeviceInput) {
    startTransition(async () => {
      const result = dialog.device
        ? await updateDevice(dialog.device.id, values)
        : await createDevice(values);

      if (handleActionResult(form, result, { successMessage: 'Platform saved' }) !== undefined) {
        setDialog({ open: false, device: null });
        router.refresh();
      }
    });
  }

  const url = new URL(origin);

  return (
    <div className="space-y-6">
      {/*
        The connection details, compressed.

        The full version — the device menu path, the diagrams, what each field
        does and what it looks like when it worked — lives on the Setup guide
        tab. What stays here is the two values somebody standing at a terminal
        needs to read off a screen, because walking back to a desk to change
        tabs is exactly when a port gets mistyped.
      */}
      <Card>
        <CardContent className="flex flex-wrap items-end justify-between gap-4 p-4">
          <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
            <Value
              label="Server address"
              value={url.hostname}
              hint="On the device: Menu → Comm. → Cloud Server Setting"
            />
            <Value
              label="Port"
              value={url.port || (url.protocol === 'https:' ? '443' : '80')}
              hint={url.protocol === 'https:' ? 'Turn on HTTPS at the device too' : 'Leave every other field alone'}
            />
          </div>
          <Button variant="outline" size="sm" asChild>
            <Link href="/attendance/devices?tab=guide">
              <BookOpen className="size-4" /> Full setup guide
            </Link>
          </Button>
        </CardContent>
      </Card>

      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Registered platforms</h2>
          <p className="text-xs text-muted-foreground">
            A platform that is not on this list is refused, so nothing files itself. Add the serial
            printed on the device, then type the address above into it.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canEdit && devices.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() =>
                startTransition(async () => {
                  const result = await pushRoll(null);
                  toastResult(
                    result,
                    result.ok
                      ? `${formatNumber(result.data.queued)} queued across every platform.`
                      : undefined,
                  );
                  router.refresh();
                })
              }
            >
              <Upload className="size-4" /> Send everybody
            </Button>
          )}
          {canEdit && (
            <Button size="sm" onClick={() => open(null)}>
              <Plus className="size-4" /> Add platform
            </Button>
          )}
        </div>
      </div>

      {devices.length === 0 ? (
        <EmptyState
          title="No platforms registered"
          description="Add the serial number printed on each eSSL device. It is on a sticker underneath or behind the device. Until the serial is registered here, everything that device sends is rejected."
          action={
            <Button variant="outline" asChild>
              <Link href="/attendance/devices?tab=guide">
                <BookOpen className="size-4" /> Read the setup guide
              </Link>
            </Button>
          }
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {devices.map((device) => (
            <Card key={device.id} className="overflow-hidden">
              <CardContent className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-foreground">{device.label}</p>
                    <p className="font-mono text-xs text-muted-foreground">{device.serial_no}</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge variant={STATE[device.state].variant}>
                      {STATE[device.state].label}
                    </Badge>
                    {canEdit && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="size-7">
                            <MoreHorizontal className="size-4" />
                            <span className="sr-only">Platform actions</span>
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            onSelect={() =>
                              startTransition(async () => {
                                const result = await syncDevice(device.id);
                                if (
                                  toastResult(
                                    result,
                                    'Queued. The platform will send its people and templates on its next check-in.',
                                  )
                                )
                                  router.refresh();
                              })
                            }
                          >
                            <RefreshCw className="size-4" /> Sync from this platform
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() =>
                              startTransition(async () => {
                                const result = await pushRoll(device.id);
                                // The count only exists on success, so the
                                // message is built before the toast rather than
                                // by branching around two calls to it.
                                toastResult(
                                  result,
                                  result.ok
                                    ? `${formatNumber(result.data.queued)} queued for this platform.`
                                    : undefined,
                                );
                                router.refresh();
                              })
                            }
                          >
                            <Upload className="size-4" /> Send everybody again
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() =>
                              startTransition(async () => {
                                const result = await restoreTemplates(device.id);
                                toastResult(
                                  result,
                                  result.ok
                                    ? result.data.queued === 0
                                      ? 'Nothing to restore — this platform already holds every stored fingerprint and face.'
                                      : `${formatNumber(result.data.queued)} stored fingerprint(s) and face(s) queued for this platform.`
                                    : undefined,
                                );
                                router.refresh();
                              })
                            }
                          >
                            <ShieldCheck className="size-4" /> Restore fingerprints from another
                            platform
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => setHistory(device)}>
                            <Activity className="size-4" /> Connection history
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => open(device)}>
                            <Pencil className="size-4" /> Edit
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => openAdvanced(device)}>
                            <Settings2 className="size-4" /> Advanced settings
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() =>
                              startTransition(async () => {
                                const result = await rotateDeviceSecret(device.id);
                                if (toastResult(result, 'A new secret was issued')) router.refresh();
                              })
                            }
                          >
                            <KeyRound className="size-4" /> Issue a new secret
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => setConfirm(device)}
                          >
                            <Trash2 className="size-4" /> Remove
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </div>
                </div>

                <Connection device={device} />

                {/*
                  "Last heard from" used to lead this list and no longer does:
                  the block above says whether it is up and for how long, which
                  is the same fact stated better. What is left here is the four
                  things that block cannot say.
                */}
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                  <div>
                    <dt className="text-muted-foreground">Punches filed</dt>
                    <dd className="font-medium text-foreground">
                      {formatNumber(device.punch_count)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Last punch</dt>
                    <dd
                      className="font-medium text-foreground"
                      title={device.last_punch_at ? formatDateTime(device.last_punch_at) : undefined}
                    >
                      {device.last_punch_at ? formatRelative(device.last_punch_at) : 'None yet'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Last full sync</dt>
                    <dd
                      className="font-medium text-foreground"
                      title={device.last_sync_at ? formatDateTime(device.last_sync_at) : undefined}
                    >
                      {device.last_sync_at ? formatRelative(device.last_sync_at) : 'Never'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Waiting to be sent</dt>
                    <dd className="font-medium text-foreground">
                      {device.queued > 0 ? formatNumber(device.queued) : 'Nothing'}
                    </dd>
                  </div>
                </dl>

                {/*
                  What the terminal is actually holding. Separated from the facts
                  above because these are the numbers somebody checks when a
                  finger is refused, and burying them in a definition list of
                  timestamps makes them read as trivia.
                */}
                <div className="flex items-center gap-4 rounded-md bg-muted/50 px-2.5 py-2 text-xs">
                  <Stat icon={Users} value={device.peopleOnDevice} label="People on this platform" />
                  <Stat
                    icon={Fingerprint}
                    value={device.fingerprints}
                    label="Fingerprints registered"
                  />
                  <Stat icon={ScanFace} value={device.faces} label="Faces registered" />
                  {device.user_count !== null &&
                    device.user_count !== device.peopleOnDevice && (
                      <span
                        className="ml-auto text-warning-foreground"
                        title="The platform reports holding more people than it has sent us. Sync it."
                      >
                        device says {formatNumber(device.user_count)}
                      </span>
                    )}
                </div>

                {device.peopleOnDevice > 0 &&
                  device.fingerprints === 0 &&
                  device.faces === 0 && (
                    <p className="rounded-md bg-muted px-2.5 py-1.5 text-xs text-muted-foreground">
                      Everybody&rsquo;s name is on this terminal but no finger or face is registered
                      on it. Enrol them at the device — or, if this replaced a failed unit,{' '}
                      <span className="font-medium text-foreground">
                        Restore fingerprints from another platform
                      </span>{' '}
                      copies what the other devices already hold.
                    </p>
                  )}

                {device.unclaimed > 0 && (
                  <p className="rounded-md bg-warning-subtle px-2.5 py-1.5 text-xs text-warning-foreground">
                    {formatNumber(device.unclaimed)}{' '}
                    {device.unclaimed === 1 ? 'number is' : 'numbers are'} enrolled on this platform
                    but mapped to nobody here — each one a finger that still works and belongs to
                    no one.{' '}
                    <Link href="/attendance/devices?tab=held" className="font-medium underline">
                      See what this platform holds
                    </Link>
                    .
                  </p>
                )}

                {device.failed > 0 && (
                  <p className="rounded-md bg-destructive-subtle px-2.5 py-1.5 text-xs text-destructive">
                    {formatNumber(device.failed)}{' '}
                    {device.failed === 1 ? 'instruction was' : 'instructions were'} refused or never
                    acknowledged. Sending everybody again is usually the fix.
                  </p>
                )}

                {device.state === 'idle' && (
                  <p className="rounded-md bg-warning-subtle px-2.5 py-1.5 text-xs text-warning-foreground">
                    Nothing for a few minutes. A healthy platform calls in every ten seconds, so
                    this is usually the network rather than the device.
                  </p>
                )}

                {device.state === 'silent' && (
                  <p className="rounded-md bg-destructive-subtle px-2.5 py-1.5 text-xs text-destructive">
                    Nothing since{' '}
                    {device.last_seen_at ? formatDateTime(device.last_seen_at) : 'it was added'}.
                    Check the device is powered on and can reach the network — nothing queued for it
                    will arrive until it does.
                  </p>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <History device={history} onClose={() => setHistory(null)} />

      <Dialog
        open={dialog.open}
        onOpenChange={(open) => setDialog((current) => ({ ...current, open }))}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{dialog.device ? 'Edit platform' : 'Add platform'}</DialogTitle>
            <DialogDescription>
              The serial is printed on the device, usually on a sticker underneath or behind it.
            </DialogDescription>
          </DialogHeader>

          <Form {...form}>
            <form onSubmit={form.handleSubmit(submit)} className="space-y-4">
              <TextField
                control={form.control}
                name="label"
                label="Where it is"
                placeholder="Main gate"
                required
                description="The name the office would use for this device."
              />
              <TextField
                control={form.control}
                name="serial_no"
                label="Serial number"
                placeholder="CJXK231160123"
                required
              />
              <SwitchField
                control={form.control}
                name="is_active"
                label="Accepting punches"
                description="Switch off to make this platform stop filing without deleting what it has already recorded."
              />

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDialog({ open: false, device: null })}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={pending}>
                  {dialog.device ? 'Save' : 'Add platform'}
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      {/*
        Advanced settings.

        Two halves, deliberately separated by a rule: what the terminal is TOLD
        (settings it reads back on its next handshake, all reversible) and what
        the terminal is ASKED TO DO right now (one-off acts, one of them
        destructive). Mixing them would put "Erase everything" next to a number
        field, one stray click apart.
      */}
      <Dialog open={Boolean(advanced)} onOpenChange={(open) => !open && setAdvanced(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Advanced &mdash; {advanced?.label}</DialogTitle>
            <DialogDescription>
              How this platform behaves. Settings are read by the device on its next call, so a
              change reaches a connected platform within seconds and an unplugged one when it comes
              back.
            </DialogDescription>
          </DialogHeader>

          <Form {...options}>
            <form onSubmit={options.handleSubmit(saveOptions)} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  control={options.control}
                  name="poll_seconds"
                  label="Call in every"
                  type="number"
                  min={1}
                  max={3600}
                  required
                  description="In seconds. This sets how quickly anything queued here reaches the device, and how much of the school's internet connection the device uses during the day."
                />
                <TextField
                  control={options.control}
                  name="error_delay_seconds"
                  label="Retry after a failure"
                  type="number"
                  min={5}
                  max={3600}
                  required
                  description="Seconds to wait when a call fails. Longer than the poll, by nature."
                />
              </div>

              <SwitchField
                control={options.control}
                name="realtime"
                label="Send each punch as it happens"
                description="If this is off, the platform stores punches and uploads them in batches. This is easier on a slow connection, but the register can run behind by up to one batch."
              />

              {!realtime && (
                <TextField
                  control={options.control}
                  name="transaction_interval"
                  label="Batch upload every"
                  type="number"
                  min={1}
                  max={1440}
                  required
                  description="Minutes between batched uploads. Only used when the setting above is off."
                />
              )}

              <SwitchField
                control={options.control}
                name="accept_user_sync"
                label="Accept people and fingerprints from this platform"
                description="If this is off, user records and fingerprint data are not uploaded to this server. Use it if your school has decided fingerprint data must not leave the platform. Attendance still arrives either way, and anything already received is kept."
              />

              <TextField
                control={options.control}
                name="timezone_offset"
                label="Force the device timezone"
                type="number"
                step="0.5"
                min={-12}
                max={14}
                placeholder="Leave blank"
                description="Almost always leave this blank. Then the platform keeps whatever was set on it at the wall. The platform's clock decides which day a punch belongs to. A wrong value here can move a whole afternoon onto the wrong date. India is 5.5, and most of this firmware accepts whole hours only."
              />

              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setAdvanced(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={pending}>
                  Save settings
                </Button>
              </DialogFooter>
            </form>
          </Form>

          <div className="mt-2 border-t border-border pt-4">
            <h3 className="text-sm font-semibold text-foreground">Ask the platform to do something</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              One-off instructions. Each is queued and collected on the next call, like everything
              else here.
            </p>

            <div className="mt-3 space-y-2">
              <div className="flex items-start justify-between gap-3 rounded-md border border-border p-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">Set the clock</p>
                  <p className="text-xs text-muted-foreground">
                    Sets the platform to the school&rsquo;s current time. Do this when punches
                    arrive with a big time difference. The platform clock
                    decides which day a punch belongs to.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() => advanced && admin(advanced, 'set_clock', 'Clock update queued.')}
                >
                  <Clock className="size-4" /> Set
                </Button>
              </div>

              <div className="flex items-start justify-between gap-3 rounded-md border border-border p-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">Restart</p>
                  <p className="text-xs text-muted-foreground">
                    The platform reboots and is unavailable for a minute or two. Nothing is lost.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() => advanced && admin(advanced, 'reboot', 'Restart queued.')}
                >
                  <Power className="size-4" /> Restart
                </Button>
              </div>

              <div className="flex items-start justify-between gap-3 rounded-md border border-destructive/40 bg-destructive-subtle p-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-destructive">Erase everything on it</p>
                  <p className="text-xs text-destructive">
                    Removes every person and every fingerprint from the device. Names and stored
                    fingerprints can be sent back from here afterwards. But
                    any punch the platform has not yet uploaded is gone for
                    good.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={pending}
                  onClick={() => {
                    const target = advanced;
                    setAdvanced(null);
                    setWipe(target);
                  }}
                >
                  <Eraser className="size-4" /> Erase
                </Button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(wipe)}
        onOpenChange={(open) => !open && setWipe(null)}
        title="Erase everything on this platform?"
        description={
          <>
            Every person and every fingerprint is removed from{' '}
            <span className="font-medium">{wipe?.label}</span>. Afterwards you can send the names
            back with <span className="font-medium">Send everybody</span> and the fingerprints with{' '}
            <span className="font-medium">Restore fingerprints from another platform</span> &mdash; but any punch this platform has recorded and not yet uploaded is lost.
            Those are attendance records nobody else has.
          </>
        }
        confirmLabel="Erase the platform"
        destructive
        onConfirm={async () => {
          if (!wipe) return;
          const result = await runDeviceAdminCommand(wipe.id, 'clear_users');
          if (toastResult(result, 'Erase queued. It runs on the platform\u2019s next call.'))
            router.refresh();
          setWipe(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(confirm)}
        onOpenChange={(open) => !open && setConfirm(null)}
        title="Remove this platform?"
        description={
          <>
            <span className="font-medium">{confirm?.label}</span> will stop being recognised, and anything it sends after that is dropped. The
            punches it already filed stay where they are — each one still
            records the serial that recorded it.
          </>
        }
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          if (!confirm) return;
          const result = await deleteDevice(confirm.id);
          if (toastResult(result, 'Platform removed')) router.refresh();
          setConfirm(null);
        }}
      />
    </div>
  );
}
