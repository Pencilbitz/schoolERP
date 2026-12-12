'use client';

import { useMemo, useState } from 'react';

import { Download, Laptop, LogIn, Search, ShieldAlert, Smartphone } from '@/components/icons';
import { EmptyState } from '@/components/shared/states';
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
import { toCsv, downloadCsv } from '@/lib/csv';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { LoginHistoryRow, LoginStatus } from '@/types/database';
import { TablePager, WhenCell } from './shared';

/**
 * Who tried to get in.
 *
 * ── Why failures are a filter and not just a colour ───────────────────────
 * The list is overwhelmingly successes, and the row anybody opens this tab for
 * is a failure — usually several in a row against one address. Tinting the
 * badge red and leaving them scattered through four hundred green ones makes
 * the reader do the filtering by eye. One click does it instead, and the count
 * sits on the switch so a bad night is visible before you press anything.
 */

const STATUS_STYLE: Record<LoginStatus, { label: string; variant: 'success' | 'destructive' | 'warning' | 'secondary' }> = {
  success: { label: 'Signed in', variant: 'success' },
  failed: { label: 'Refused', variant: 'destructive' },
  locked: { label: 'Locked out', variant: 'warning' },
  logout: { label: 'Signed out', variant: 'secondary' },
};

/** Refused or shut out — the two statuses that mean somebody did not get in. */
function failed(status: LoginStatus): boolean {
  return status === 'failed' || status === 'locked';
}

export function SignInsBoard({ rows }: { rows: LoginHistoryRow[] }) {
  const [query, setQuery] = useState('');
  const [only, setOnly] = useState<'all' | 'trouble'>('all');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);

  const troubled = rows.filter((row) => failed(row.status)).length;

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (only === 'trouble' && !failed(row.status)) return false;
      if (!needle) return true;
      return [row.email, row.ip_address, row.reason, row.school_code]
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
      `sign-ins-${new Date().toISOString().slice(0, 10)}.csv`,
      toCsv(
        ['When', 'Result', 'Account', 'Why refused', 'From', 'Device'],
        filtered.map((row) => [
          formatDateTime(row.created_at),
          STATUS_STYLE[row.status].label,
          row.email ?? '',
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
          <p className="text-sm font-semibold">Every attempt to sign in</p>
          <p className="text-xs text-muted-foreground">
            Successes and failures alike, with the address each came from. Repeated refusals
            against one account are worth a second look.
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
            placeholder="An email address, or an IP"
            aria-label="Search sign-ins"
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
                ? 'No sign-ins recorded'
                : only === 'trouble'
                  ? 'No refused attempts'
                  : 'Nothing matches'
            }
            description={
              rows.length === 0
                ? 'Successful and failed sign-in attempts appear here.'
                : only === 'trouble'
                  ? 'Nobody has been refused or locked out in this window.'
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
                  <TableHead>Account</TableHead>
                  <TableHead className="w-40">From</TableHead>
                  <TableHead className="w-56">Device</TableHead>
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
                    <TableCell className="min-w-0 py-2.5 align-top">
                      <p className="truncate text-sm font-medium">{row.email ?? '—'}</p>
                      {/* The reason is the whole point of a refused row — it
                          separates "wrong password" from "this account is
                          disabled", which are different problems.

                          Tinted by the STATUS, not by its own presence: the
                          column also carries notes on successful sign-ins
                          ("Choosing between doors", for an account that belongs
                          to more than one school), and painting those red made
                          every clean sign-in on the screen look like a failure. */}
                      {row.reason && (
                        <p
                          className={cn(
                            'truncate text-xs',
                            failed(row.status) ? 'text-destructive' : 'text-muted-foreground',
                          )}
                        >
                          {row.reason}
                        </p>
                      )}
                      {row.school_code && !row.reason && (
                        <p className="truncate text-xs text-muted-foreground">
                          School {row.school_code}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="py-2.5 align-top font-mono text-xs text-muted-foreground">
                      {row.ip_address ?? '—'}
                    </TableCell>
                    <TableCell className="py-2.5 align-top">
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
                <p className="truncate text-sm font-medium">{row.email ?? '—'}</p>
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

/**
 * A user-agent string, read as a device.
 *
 * Deliberately crude — browser and platform, nothing more. A full UA parser is
 * a dependency and a maintenance burden for a column whose only job is to let
 * somebody say "that sign-in was not from my laptop". The raw string is still
 * there on hover and in the export for anyone who needs to be certain.
 */
function DeviceCell({ userAgent }: { userAgent: string | null }) {
  if (!userAgent) return <span className="text-xs text-muted-foreground">Not recorded</span>;

  const mobile = /Mobile|Android|iPhone|iPad/i.test(userAgent);
  const browser =
    /Edg\//.test(userAgent) ? 'Edge'
    : /OPR\//.test(userAgent) ? 'Opera'
    : /Chrome\//.test(userAgent) ? 'Chrome'
    : /Firefox\//.test(userAgent) ? 'Firefox'
    : /Safari\//.test(userAgent) ? 'Safari'
    : 'Browser';
  const platform =
    /Windows/i.test(userAgent) ? 'Windows'
    : /Macintosh|Mac OS/i.test(userAgent) ? 'macOS'
    : /iPhone|iPad|iOS/i.test(userAgent) ? 'iOS'
    : /Android/i.test(userAgent) ? 'Android'
    : /Linux/i.test(userAgent) ? 'Linux'
    : '';

  const Icon = mobile ? Smartphone : Laptop;

  return (
    <span
      className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
      title={userAgent}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate">
        {browser}
        {platform && ` on ${platform}`}
      </span>
    </span>
  );
}
