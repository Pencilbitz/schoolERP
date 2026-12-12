'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';

import {
  ArrowLeft,
  Download,
  Fingerprint,
  Laptop,
  Loader2,
  LogIn,
  Monitor,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Smartphone,
} from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Figure, TablePager } from '@/components/shared/board-atoms';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState } from '@/components/shared/states';
import { PreviousPageLink } from '@/components/layout/previous-page-link';
import { registerDevice, revokeDevice, revokeOtherDevices } from '@/features/audit/actions';
import { useTransition } from '@/hooks/use-transition';
import { toCsv, downloadCsv } from '@/lib/csv';
import { useDeviceId } from '@/lib/device';
import { formatDate, formatDateTime, formatRelative, toISODate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { LoginHistoryRow, LoginStatus, UserDeviceRow } from '@/types/database';

/**
 * My login security — the two lists that answer "is anybody else in my
 * account", laid out the way the rest of the settings boards are.
 *
 * ── Why this screen owns its title and drops `PageHeader` ─────────────────
 * Its sibling — Settings → Audit — is the same three trails for the whole
 * school, and it wears a title card with the crown, the wash and the tinted
 * glyph. Two screens about the same tables should not introduce themselves in
 * two different registers; somebody who moves between them is comparing rows,
 * not re-learning a layout.
 *
 * ── Why a figure row on a page with two short tables ──────────────────────
 * The question people open this page with is not "list my devices", it is "how
 * many places am I signed in, and has anybody been refused as me". Both are
 * countable, and both were previously only answerable by counting rows by eye
 * — the refused ones scattered through a list that is overwhelmingly
 * successes. The tiles say it, and the Refused filter below gets you to the
 * rows without reading past the good ones.
 *
 * Nothing here reaches for `.glass`: `globals.css` reserves depth for the
 * dashboards and the settings hub. A work screen gets its richness from a
 * crown, a tinted chip and a wash.
 */

const STATUS_STYLE: Record<
  LoginStatus,
  { label: string; variant: 'success' | 'destructive' | 'warning' | 'secondary' }
> = {
  success: { label: 'Signed in', variant: 'success' },
  failed: { label: 'Refused', variant: 'destructive' },
  locked: { label: 'Locked out', variant: 'warning' },
  logout: { label: 'Signed out', variant: 'secondary' },
};

/** Refused or shut out — the two statuses that mean somebody did not get in. */
function failed(status: LoginStatus): boolean {
  return status === 'failed' || status === 'locked';
}

export function SecurityWorkspace({
  devices,
  logins,
  email,
}: {
  devices: UserDeviceRow[];
  logins: LoginHistoryRow[];
  /** The account being described, for the chip on the title card — this page
      is about one person and says so, because the school-wide version of it
      looks almost identical. */
  email: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const deviceId = useDeviceId();

  // Register this browser the first time it lands here, so it appears in its
  // own list and "sign out everywhere else" has something to compare against.
  useEffect(() => {
    if (!deviceId) return;
    if (devices.some((device) => device.device_id === deviceId)) return;

    let cancelled = false;
    registerDevice(deviceId).then((result) => {
      if (!cancelled && result.ok) router.refresh();
    });

    return () => {
      cancelled = true;
    };
  }, [deviceId, devices, router]);

  const active = devices.filter((device) => !device.revoked_at);
  const revoked = devices.length - active.length;
  const others = active.filter((device) => device.device_id !== deviceId);
  const troubled = logins.filter((row) => failed(row.status)).length;
  const lastSignIn = logins.find((row) => row.status === 'success') ?? null;

  return (
    <div className="space-y-5">
      {/* ── The title card ─────────────────────────────────────────────── */}
      <section className="surface-card overflow-hidden">
        <div
          className="h-[3px] w-full bg-gradient-to-r from-primary via-primary/60 to-primary/5"
          aria-hidden
        />

        <div className="flex flex-wrap items-start gap-4 bg-gradient-to-br from-primary-subtle/60 to-transparent px-4 py-4 sm:px-5">
          <Button
            asChild
            variant="ghost"
            size="icon"
            className="size-8 shrink-0 text-muted-foreground"
            aria-label="Back to the previous page"
          >
            <PreviousPageLink fallbackHref="/settings">
              <ArrowLeft className="size-5" aria-hidden />
            </PreviousPageLink>
          </Button>

          <span
            className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary-subtle text-primary-subtle-foreground"
            aria-hidden
          >
            <Fingerprint className="size-5" />
          </span>

          <div className="min-w-0 flex-1 space-y-1">
            <h1 className="text-xl font-semibold tracking-tight">My login security</h1>
            <p className="text-sm text-muted-foreground">
              Where your account is signed in, and every recent attempt to sign in as you. Signing a
              device out is immediate and needs nobody&rsquo;s approval.
            </p>
          </div>

          {/* `w-full` below `sm`, not just `shrink-0`: as a shrink-proof item on
              the same flex line, the chip left the title a ~60px column on a
              phone and "My login security" came out one word per line. Taking a
              line of its own is what gives the heading its width back. */}
          {email && (
            <span className="order-last inline-flex w-full items-center gap-1.5 rounded-md bg-surface/80 px-2.5 py-1 text-xs text-muted-foreground ring-1 ring-border ring-inset sm:order-none sm:w-auto sm:shrink-0">
              <ShieldCheck className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">{email}</span>
            </span>
          )}
        </div>
      </section>

      {/* ── The four figures ───────────────────────────────────────────── */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-fill-4">
        <Figure
          icon={Laptop}
          tone="primary"
          value={active.length}
          label={active.length === 1 ? 'device signed in' : 'devices signed in'}
          hint={
            others.length === 0
              ? 'this browser only'
              : `${others.length} besides this browser`
          }
        />
        <Figure
          icon={ShieldOff}
          tone="neutral"
          value={revoked}
          label={revoked === 1 ? 'device signed out' : 'devices signed out'}
          hint={revoked > 0 ? 'no longer have access' : 'nothing has been revoked'}
        />
        <Figure
          icon={ShieldAlert}
          tone={troubled > 0 ? 'destructive' : 'success'}
          value={troubled}
          label="refused attempts"
          hint={
            troubled > 0
              ? 'check the ones you do not recognise'
              : 'every attempt in view got in'
          }
        />
        <Figure
          icon={LogIn}
          tone="info"
          value={logins.length}
          label={logins.length === 1 ? 'attempt recorded' : 'attempts recorded'}
          hint={
            lastSignIn
              ? `last signed in ${formatRelative(lastSignIn.created_at)}`
              : 'nothing recorded yet'
          }
        />
      </div>

      <DevicesBoard
        devices={devices}
        deviceId={deviceId}
        others={others.length}
        pending={pending}
        onRevoke={(id) =>
          startTransition(async () => {
            const result = await revokeDevice(id);
            if (toastResult(result, 'Device signed out.')) router.refresh();
          })
        }
        onRevokeOthers={() =>
          startTransition(async () => {
            const result = await revokeOtherDevices(deviceId ?? '');
            if (toastResult(result, 'Other devices signed out.')) router.refresh();
          })
        }
      />

      <SignInsBoard rows={logins} />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Devices                                                                     */
/* -------------------------------------------------------------------------- */

function DevicesBoard({
  devices,
  deviceId,
  others,
  pending,
  onRevoke,
  onRevokeOthers,
}: {
  devices: UserDeviceRow[];
  deviceId: string | null;
  others: number;
  pending: boolean;
  onRevoke: (id: string) => void;
  onRevokeOthers: () => void;
}) {
  /**
   * Paged, because this list is not the handful it looks like in a fresh
   * tenant: a device row is per BROWSER PROFILE, not per machine, and an
   * account that has been signed into over a few weeks carries twenty of them.
   * Unpaged, the sign-in trail below — the half of the screen somebody came
   * here to read — started two screens down.
   *
   * `listDevices` has already sorted revoked ones last, so the first page is
   * always the devices that still have access.
   */
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);

  const total = devices.length;
  const pageCount = Math.max(1, Math.ceil(total / perPage));
  const current = Math.min(page, pageCount);
  const from = total === 0 ? 0 : (current - 1) * perPage + 1;
  const to = Math.min(current * perPage, total);
  const visible = devices.slice(from - 1, to);

  return (
    <section className="surface-card overflow-hidden">
      <div
        className="h-[3px] w-full bg-gradient-to-r from-primary via-primary/60 to-primary/5"
        aria-hidden
      />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 bg-gradient-to-br from-primary-subtle/40 to-transparent px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <p className="text-sm font-semibold">Devices signed in</p>
          <p className="text-xs text-muted-foreground">
            Signing a device out revokes its access the next time it makes a request.
          </p>
        </div>

        {others > 0 && (
          <ConfirmDialog
            title="Sign out everywhere else?"
            description={`${others} other ${
              others === 1 ? 'device' : 'devices'
            } will be signed out. This one stays signed in.`}
            confirmLabel="Sign them out"
            destructive
            onConfirm={onRevokeOthers}
            trigger={
              <Button size="sm" variant="outline" className="ml-auto" disabled={pending}>
                {pending ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <ShieldOff className="size-4" aria-hidden />
                )}
                Sign out everywhere else
              </Button>
            }
          />
        )}
      </div>

      {devices.length === 0 ? (
        <div className="border-t border-border p-4 sm:p-5">
          <EmptyState
            icon={Monitor}
            title="No devices recorded"
            description="This browser registers itself the first time you open this page."
            className="border-0 bg-transparent"
          />
        </div>
      ) : (
        <>
          <div className="hidden border-t border-border md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="px-4 sm:px-5">Device</TableHead>
                  <TableHead className="w-44">Last active</TableHead>
                  <TableHead className="w-36">From</TableHead>
                  <TableHead className="w-32 pr-4 text-right sm:pr-5">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((device) => {
                  const isCurrent = device.device_id === deviceId;
                  const revoked = Boolean(device.revoked_at);

                  return (
                    <TableRow
                      key={device.id}
                      className={cn(
                        revoked && 'opacity-60',
                        // The row somebody is reading this page from. Tinted
                        // rather than badged alone, so "sign this one out"
                        // cannot be misread as signing out a stranger.
                        isCurrent && !revoked && 'bg-primary-subtle/30',
                      )}
                    >
                      <TableCell className="min-w-0 px-4 py-2.5 align-top sm:px-5">
                        <DeviceName device={device} current={isCurrent} revoked={revoked} />
                      </TableCell>
                      <TableCell className="py-2.5 align-top text-muted-foreground">
                        <WhenCell at={device.last_seen_at} />
                      </TableCell>
                      <TableCell className="py-2.5 align-top font-mono text-xs text-muted-foreground">
                        {device.ip_address ?? '—'}
                      </TableCell>
                      <TableCell className="py-2.5 pr-4 text-right align-top sm:pr-5">
                        {revoked ? (
                          <span
                            className="text-xs text-muted-foreground"
                            suppressHydrationWarning
                          >
                            {formatRelative(device.revoked_at)}
                          </span>
                        ) : (
                          <RevokeButton
                            device={device}
                            current={isCurrent}
                            pending={pending}
                            onConfirm={() => onRevoke(device.id)}
                          />
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>

          <ul className="divide-y divide-border border-t border-border md:hidden">
            {visible.map((device) => {
              const isCurrent = device.device_id === deviceId;
              const revoked = Boolean(device.revoked_at);

              return (
                <li
                  key={device.id}
                  className={cn(
                    'space-y-2 px-4 py-3',
                    revoked && 'opacity-60',
                    isCurrent && !revoked && 'bg-primary-subtle/30',
                  )}
                >
                  <DeviceName device={device} current={isCurrent} revoked={revoked} />
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span suppressHydrationWarning>
                      {formatRelative(device.last_seen_at)}
                    </span>
                    <span className="font-mono">{device.ip_address ?? '—'}</span>
                  </div>
                  {!revoked && (
                    <RevokeButton
                      device={device}
                      current={isCurrent}
                      pending={pending}
                      onConfirm={() => onRevoke(device.id)}
                    />
                  )}
                </li>
              );
            })}
          </ul>

          {pageCount > 1 && (
            <TablePager
              page={current}
              pageCount={pageCount}
              perPage={perPage}
              from={from}
              to={to}
              total={total}
              onPage={setPage}
              onPerPage={(next) => {
                setPerPage(next);
                setPage(1);
              }}
            />
          )}
        </>
      )}
    </section>
  );
}

function DeviceName({
  device,
  current,
  revoked,
}: {
  device: UserDeviceRow;
  current: boolean;
  revoked: boolean;
}) {
  /**
   * `label` is already "Chrome on macOS" — `touchDevice` writes it from the
   * same user-agent this would re-read, so a browser-and-platform sub-line
   * printed the row's own title back at it, twice, on all twenty rows.
   *
   * First-seen is the fact that is missing and the one that matters: a device
   * whose label you recognise but which only appeared yesterday, from an
   * address you do not know, is exactly what this screen exists to surface.
   */
  const name = device.label ?? describe(device.user_agent) ?? 'Unknown device';
  const detail = `First seen ${formatDate(device.created_at)}`;

  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <span
        className={cn(
          'flex size-8 shrink-0 items-center justify-center rounded-lg',
          revoked
            ? 'bg-muted text-muted-foreground'
            : current
              ? 'bg-primary-subtle text-primary-subtle-foreground'
              : 'bg-muted text-muted-foreground',
        )}
        aria-hidden
      >
        <DeviceGlyph
          platform={device.platform}
          userAgent={device.user_agent}
          className="size-4"
        />
      </span>
      <div className="min-w-0">
        <p className="flex min-w-0 items-center gap-2 text-sm font-medium">
          <span className="truncate">{name}</span>
          {current && !revoked && (
            <Badge variant="secondary" className="shrink-0 font-normal">
              This device
            </Badge>
          )}
          {revoked && (
            <Badge variant="outline" className="shrink-0 font-normal">
              Signed out
            </Badge>
          )}
        </p>
        <p className="truncate text-xs text-muted-foreground" title={device.user_agent ?? undefined}>
          {detail}
        </p>
      </div>
    </div>
  );
}

function RevokeButton({
  device,
  current,
  pending,
  onConfirm,
}: {
  device: UserDeviceRow;
  current: boolean;
  pending: boolean;
  onConfirm: () => void;
}) {
  return (
    <ConfirmDialog
      title={current ? 'Sign this device out?' : 'Sign out this device?'}
      description={
        current
          ? 'You are using this device — you will need to sign in again.'
          : `${device.label ?? 'That device'} loses access on its next request.`
      }
      confirmLabel="Sign out"
      destructive
      onConfirm={onConfirm}
      trigger={
        <Button
          variant="ghost"
          size="sm"
          disabled={pending}
          className="text-muted-foreground hover:bg-destructive-subtle hover:text-destructive"
        >
          <ShieldOff className="size-4" aria-hidden />
          Sign out
        </Button>
      }
    />
  );
}

/* -------------------------------------------------------------------------- */
/* Sign-ins                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Every attempt to sign in as me.
 *
 * ── Why failures are a filter and not just a colour ───────────────────────
 * The list is overwhelmingly successes, and the row anybody opens this page
 * for is a failure — usually several in a row against one address. Tinting the
 * badge red and leaving them scattered through the good ones makes the reader
 * do the filtering by eye. One click does it instead, and the count sits on
 * the switch so a bad night is visible before you press anything.
 */
function SignInsBoard({ rows }: { rows: LoginHistoryRow[] }) {
  const [query, setQuery] = useState('');
  const [only, setOnly] = useState<'all' | 'trouble'>('all');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);

  const troubled = rows.filter((row) => failed(row.status)).length;

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (only === 'trouble' && !failed(row.status)) return false;
      if (!needle) return true;
      return [row.ip_address, row.reason, row.school_code, row.user_agent]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(needle));
    });
  }, [rows, query, only]);

  const total = filtered.length;
  const pageCount = Math.max(1, Math.ceil(total / perPage));
  const current = Math.min(page, pageCount);
  const from = total === 0 ? 0 : (current - 1) * perPage + 1;
  const to = Math.min(current * perPage, total);
  const visible = filtered.slice(from - 1, to);

  const exportCsv = () =>
    downloadCsv(
      `my-sign-ins-${toISODate(new Date())}.csv`,
      toCsv(
        ['When', 'Result', 'Why', 'From', 'Device'],
        filtered.map((row) => [
          formatDateTime(row.created_at),
          STATUS_STYLE[row.status].label,
          row.reason ?? '',
          row.ip_address ?? '',
          row.user_agent ?? '',
        ]),
      ),
    );

  return (
    <section className="surface-card overflow-hidden">
      <div
        className="h-[3px] w-full bg-gradient-to-r from-warning via-warning/60 to-warning/5"
        aria-hidden
      />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 bg-gradient-to-br from-warning-subtle/40 to-transparent px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <p className="text-sm font-semibold">Recent sign-in attempts</p>
          <p className="text-xs text-muted-foreground">
            Failed attempts are recorded too. An attempt you do not recognise is worth changing your
            password over.
          </p>
        </div>

        <Button
          size="sm"
          variant="outline"
          className="ml-auto"
          onClick={exportCsv}
          disabled={total === 0}
        >
          <Download className="size-4" aria-hidden />
          Export
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-y border-border bg-surface/40 px-4 py-3 sm:px-5">
        <div className="relative w-full max-w-sm">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(1);
            }}
            placeholder="An address, a browser, a reason"
            aria-label="Search sign-in attempts"
            className="h-9 pl-9"
          />
        </div>

        <div
          className="inline-flex h-9 items-center gap-1 rounded-md border border-border bg-surface p-1"
          role="tablist"
          aria-label="Which attempts"
        >
          {(
            [
              ['all', 'All attempts', rows.length],
              ['trouble', 'Refused & locked', troubled],
            ] as const
          ).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={only === key}
              onClick={() => {
                setOnly(key);
                setPage(1);
              }}
              className={cn(
                'cursor-pointer rounded-[0.3rem] px-3 py-1 text-sm font-medium transition-colors',
                only === key
                  ? 'bg-card text-foreground shadow-[var(--elevation-1)]'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {label}
              <span className="ml-1.5 text-xs tabular-nums opacity-70">{count}</span>
            </button>
          ))}
        </div>
      </div>

      {total === 0 ? (
        <div className="p-4 sm:p-5">
          <EmptyState
            icon={only === 'trouble' ? ShieldAlert : LogIn}
            title={
              rows.length === 0
                ? 'No sign-ins recorded yet'
                : only === 'trouble'
                  ? 'No refused attempts'
                  : 'Nothing matches'
            }
            description={
              rows.length === 0
                ? 'Successful and failed attempts to sign in as you appear here.'
                : only === 'trouble'
                  ? 'Nobody has been refused or locked out of your account in this window.'
                  : 'Clear the search to see the whole window.'
            }
            className="border-0 bg-transparent"
          />
        </div>
      ) : (
        <>
          <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-44 px-4 sm:px-5">When</TableHead>
                  <TableHead className="w-32">Result</TableHead>
                  <TableHead>Why</TableHead>
                  <TableHead className="w-36">From</TableHead>
                  <TableHead className="w-56 pr-4 sm:pr-5">Device</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="px-4 py-2.5 align-top text-muted-foreground sm:px-5">
                      <WhenCell at={row.created_at} />
                    </TableCell>
                    <TableCell className="py-2.5 align-top">
                      <Badge variant={STATUS_STYLE[row.status].variant} className="font-normal">
                        {STATUS_STYLE[row.status].label}
                      </Badge>
                    </TableCell>
                    {/* The reason separates "wrong password" from "this account
                        is disabled", which are different problems. Tinted by
                        the STATUS, not by its own presence: the column also
                        carries notes on successful sign-ins, and painting those
                        red made every clean row on the screen look like a
                        failure. */}
                    <TableCell className="min-w-0 py-2.5 align-top">
                      <p
                        className={cn(
                          'truncate text-sm',
                          failed(row.status) ? 'text-destructive' : 'text-muted-foreground',
                        )}
                      >
                        {row.reason ?? (row.school_code ? `School ${row.school_code}` : '—')}
                      </p>
                    </TableCell>
                    <TableCell className="py-2.5 align-top font-mono text-xs text-muted-foreground">
                      {row.ip_address ?? '—'}
                    </TableCell>
                    <TableCell className="py-2.5 pr-4 align-top sm:pr-5">
                      <DeviceCell userAgent={row.user_agent} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <ul className="divide-y divide-border md:hidden">
            {visible.map((row) => (
              <li key={row.id} className="space-y-1.5 px-4 py-3">
                <div className="flex items-center gap-2">
                  <Badge variant={STATUS_STYLE[row.status].variant} className="font-normal">
                    {STATUS_STYLE[row.status].label}
                  </Badge>
                  <span className="ml-auto text-xs text-muted-foreground">
                    {formatDateTime(row.created_at)}
                  </span>
                </div>
                {row.reason && (
                  <p
                    className={cn(
                      'text-xs',
                      failed(row.status) ? 'text-destructive' : 'text-muted-foreground',
                    )}
                  >
                    {row.reason}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                  <span className="font-mono">{row.ip_address ?? '—'}</span>
                  <DeviceCell userAgent={row.user_agent} />
                </div>
              </li>
            ))}
          </ul>

          <TablePager
            page={current}
            pageCount={pageCount}
            perPage={perPage}
            from={from}
            to={to}
            total={total}
            onPage={setPage}
            onPerPage={(next) => {
              setPerPage(next);
              setPage(1);
            }}
          />
        </>
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Cells                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * A moment, exactly and approximately.
 *
 * `suppressHydrationWarning` because the two renders are seconds apart and the
 * second line is a clock: the server said "58 seconds ago" and the browser,
 * hydrating a moment later, says "1 minute ago". React treats that as a
 * corrupted tree and REGENERATES the page rather than patching one string.
 */
function WhenCell({ at }: { at: string }) {
  return (
    <div className="min-w-0">
      <p className="text-sm whitespace-nowrap">{formatDateTime(at)}</p>
      <p className="text-xs whitespace-nowrap text-muted-foreground" suppressHydrationWarning>
        {formatRelative(at)}
      </p>
    </div>
  );
}

/**
 * A user-agent string, read as a device.
 *
 * Deliberately crude — browser and platform, nothing more. A full UA parser is
 * a dependency and a maintenance burden for a column whose only job is to let
 * somebody say "that sign-in was not from my laptop". The raw string is still
 * there on hover and in the export for anyone who needs to be certain.
 */
function DeviceCell({ userAgent }: { userAgent: string | null }) {
  const detail = describe(userAgent);
  if (!detail) return <span className="text-xs text-muted-foreground">Not recorded</span>;

  return (
    <span
      className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
      title={userAgent ?? undefined}
    >
      <DeviceGlyph platform={null} userAgent={userAgent} className="size-3.5 shrink-0" />
      <span className="truncate">{detail}</span>
    </span>
  );
}

/** "Chrome on macOS", or null when there is nothing to read. */
function describe(userAgent: string | null): string | null {
  if (!userAgent) return null;

  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /OPR\//.test(userAgent)
      ? 'Opera'
      : /Chrome\//.test(userAgent)
        ? 'Chrome'
        : /Firefox\//.test(userAgent)
          ? 'Firefox'
          : /Safari\//.test(userAgent)
            ? 'Safari'
            : 'Browser';

  const platform = platformOf(userAgent);
  return platform ? `${browser} on ${platform}` : browser;
}

function platformOf(userAgent: string): string | null {
  if (/Windows/i.test(userAgent)) return 'Windows';
  if (/Macintosh|Mac OS/i.test(userAgent)) return 'macOS';
  if (/iPhone|iPad|iOS/i.test(userAgent)) return 'iOS';
  if (/Android/i.test(userAgent)) return 'Android';
  if (/Linux/i.test(userAgent)) return 'Linux';
  return null;
}

/**
 * The glyph for a device — the recorded platform first, since that is what the
 * device registered itself as, falling back to whatever the user-agent gives
 * away.
 *
 * Written as a component that PICKS a glyph rather than a helper that RETURNS
 * one: `const Icon = iconFor(...)` is a component created during render, which
 * `react-hooks/static-components` rejects and which would remount the glyph on
 * every re-render of the row.
 */
function DeviceGlyph({
  platform,
  userAgent,
  className,
}: {
  platform: string | null;
  userAgent: string | null;
  className?: string;
}) {
  const name = platform ?? (userAgent ? platformOf(userAgent) : null);

  if (name === 'Android' || name === 'iOS') {
    return <Smartphone className={className} aria-hidden />;
  }
  if (name === 'macOS' || name === 'Windows' || name === 'Linux') {
    return <Laptop className={className} aria-hidden />;
  }
  return <Monitor className={className} aria-hidden />;
}
