'use client';

import { useMemo, useState } from 'react';

import {
  Activity,
  Download,
  Eye,
  FileSpreadsheet,
  LogIn,
  LogOut,
  Printer,
  Search,
  Sparkles,
} from '@/components/icons';
import { EmptyState } from '@/components/shared/states';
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
import { PAGE_LABELS } from '@/lib/auth/permissions';
import { toCsv, downloadCsv } from '@/lib/csv';
import { formatDateTime, titleCase } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { ActivityLogRow, ActivityAction } from '@/types/database';
import { PersonCell, TablePager, WhenCell } from './shared';

/**
 * What people looked at, printed and took a copy of.
 *
 * ── Why this list is worth a tab of its own ───────────────────────────────
 * The Changes tab answers "who altered the data". This one answers the
 * question a data-protection complaint actually starts with — "who LOOKED at
 * it, and who took a copy off the premises". A read leaves no trace in
 * `audit_logs` by design, so exports, prints and searches are recorded here
 * instead.
 *
 * It filters in the browser rather than the URL: the window is the most recent
 * few hundred entries, the whole window is already on the page, and a round
 * trip per keystroke to re-sort three hundred rows would be slower than the
 * `filter` below by an order of magnitude.
 */

const ACTION_ICONS: Record<ActivityAction, typeof Eye> = {
  login: LogIn,
  logout: LogOut,
  view: Eye,
  export: FileSpreadsheet,
  print: Printer,
  download: Download,
  search: Search,
  /* 0619 — a question put to the assistant. It is a read like the four above
     it, and the detail column holds the question. */
  assistant_ask: Sparkles,
};

/** Past tense, and said as the act rather than as the log level. */
const ACTION_LABELS: Record<ActivityAction, string> = {
  login: 'Signed in',
  logout: 'Signed out',
  view: 'Viewed',
  export: 'Exported',
  print: 'Printed',
  download: 'Downloaded',
  search: 'Searched',
  assistant_ask: 'Asked the assistant',
};

/** The two that mean data left the building. */
const TAKEAWAY: ActivityAction[] = ['export', 'download'];

export function ActivityBoard({ rows }: { rows: ActivityLogRow[] }) {
  const [query, setQuery] = useState('');
  const [action, setAction] = useState<'all' | 'takeaway'>('all');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (action === 'takeaway' && !TAKEAWAY.includes(row.action)) return false;
      if (!needle) return true;
      return [row.actor_name, row.detail, row.page_key, ACTION_LABELS[row.action]]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(needle));
    });
  }, [rows, query, action]);

  const total = filtered.length;
  const pageCount = Math.max(1, Math.ceil(total / perPage));
  const current = Math.min(page, pageCount);
  const from = total === 0 ? 0 : (current - 1) * perPage + 1;
  const to = Math.min(current * perPage, total);
  const visible = filtered.slice(from - 1, to);

  const takeaways = rows.filter((row) => TAKEAWAY.includes(row.action)).length;

  const exportCsv = () =>
    downloadCsv(
      `activity-${new Date().toISOString().slice(0, 10)}.csv`,
      toCsv(
        ['When', 'What', 'Detail', 'Screen', 'Who', 'From'],
        filtered.map((row) => [
          formatDateTime(row.created_at),
          ACTION_LABELS[row.action],
          row.detail ?? '',
          screenName(row.page_key),
          row.actor_name ?? 'System',
          row.ip_address ?? '',
        ]),
      ),
    );

  return (
    <section className="surface-card overflow-hidden">
      <div
        className="h-[3px] w-full bg-gradient-to-r from-info via-info/60 to-info/5"
        aria-hidden
      />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 bg-gradient-to-br from-info-subtle/50 to-transparent px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <p className="text-sm font-semibold">What people looked at and took away</p>
          <p className="text-xs text-muted-foreground">
            Exports, prints, downloads and searches. {takeaways > 0
              ? `${takeaways} of the ${rows.length} entries below took a copy of data off the system.`
              : 'Nothing in this window took a copy of data off the system.'}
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
            placeholder="A person, a screen, a detail"
            aria-label="Search activity"
            className="h-9 pl-9"
          />
        </div>

        <div
          className="inline-flex h-9 items-center gap-1 rounded-md border border-border bg-surface p-1"
          role="tablist"
          aria-label="Which activity"
        >
          {(
            [
              ['all', 'Everything'],
              ['takeaway', 'Copies taken'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={action === key}
              onClick={() => {
                setAction(key);
                setPage(1);
              }}
              className={cn(
                'cursor-pointer rounded-[0.3rem] px-3 py-1 text-sm font-medium transition-colors',
                action === key
                  ? 'bg-card text-foreground shadow-[var(--elevation-1)]'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {total === 0 ? (
        <div className="p-4 sm:p-5">
          <EmptyState
            icon={Activity}
            title={rows.length === 0 ? 'No activity recorded' : 'Nothing matches'}
            description={
              rows.length === 0
                ? 'Exports, prints, downloads and searches appear here as people make them.'
                : 'Clear the search, or switch back to everything.'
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
                  <TableHead className="w-40">What</TableHead>
                  <TableHead>Detail</TableHead>
                  <TableHead className="w-48">Screen</TableHead>
                  <TableHead className="w-52">Who</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((row) => {
                  const Icon = ACTION_ICONS[row.action] ?? Eye;
                  return (
                    <TableRow key={row.id}>
                      <TableCell className="px-4 py-2.5 align-top text-muted-foreground sm:px-5">
                        <WhenCell at={row.created_at} />
                      </TableCell>
                      <TableCell className="py-2.5 align-top">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset whitespace-nowrap',
                            TAKEAWAY.includes(row.action)
                              ? 'bg-warning-subtle text-warning-foreground ring-warning/40'
                              : 'bg-muted text-muted-foreground ring-border',
                          )}
                        >
                          <Icon className="size-3.5 shrink-0" aria-hidden />
                          {ACTION_LABELS[row.action]}
                        </span>
                      </TableCell>
                      <TableCell className="py-2.5 align-top text-sm">
                        {row.detail ?? '—'}
                      </TableCell>
                      <TableCell className="py-2.5 align-top text-sm text-muted-foreground">
                        {screenName(row.page_key)}
                      </TableCell>
                      <TableCell className="py-2.5 align-top">
                        <PersonCell name={row.actor_name} sub={row.ip_address ?? undefined} />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>

          <ul className="divide-y divide-border md:hidden">
            {visible.map((row) => {
              const Icon = ACTION_ICONS[row.action] ?? Eye;
              return (
                <li key={row.id} className="space-y-2 px-4 py-3">
                  <div className="flex items-center gap-2">
                    <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="text-sm font-medium">{ACTION_LABELS[row.action]}</span>
                    <span className="ml-auto text-xs text-muted-foreground">
                      {formatDateTime(row.created_at)}
                    </span>
                  </div>
                  <p className="text-sm text-muted-foreground">{row.detail ?? '—'}</p>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground">
                      {screenName(row.page_key)}
                    </span>
                    <PersonCell name={row.actor_name} sub={row.ip_address ?? undefined} />
                  </div>
                </li>
              );
            })}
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
 * The screen an entry happened on, in the words of the menu.
 *
 * `page_key` is `fee_collection`, and printing that raw makes the column look
 * like a stack trace. `PAGE_LABELS` is what the navigation and the permission
 * screens already call it, so the three agree.
 */
function screenName(pageKey: string | null): string {
  if (!pageKey) return '—';
  const known = (PAGE_LABELS as Record<string, string | undefined>)[pageKey];
  return known ?? titleCase(pageKey.replace(/_/g, ' '));
}
