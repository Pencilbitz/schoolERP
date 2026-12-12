'use client';

import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';

import {
  ArrowRight,
  Check,
  Copy,
  Download,
  FileSearch,
  Filter,
  History,
  Loader2,
  Search,
  X,
} from '@/components/icons';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectGroup,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { exportAuditCsv } from '@/features/audit/actions';
import {
  AUDIT_ACTION_LABELS,
  AUDIT_ACTIONS,
  AUDIT_MODULE_LABELS,
  AUDIT_MODULES,
  auditModule,
  auditTypeLabel,
  type AuditModuleKey,
} from '@/features/audit/catalogue';
import type { AuditActor, AuditFilters, AuditPage } from '@/features/audit/queries';
import { useTransition } from '@/hooks/use-transition';
import { downloadCsv } from '@/lib/csv';
import { toastResult } from '@/lib/forms';
import { formatDateTime, titleCase } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { AuditAction, AuditLogRow } from '@/types/database';
import {
  ActionChip,
  Fact,
  MODULE_ICONS,
  PersonCell,
  SeverityBadge,
  TablePager,
  WhenCell,
} from './shared';
import { ALL, PERIODS, type AuditQuery } from './query';

/**
 * The change trail — what was altered, by whom, and what it looked like before.
 *
 * ── Why the filters are six controls and not four ─────────────────────────
 * The screen used to offer Action, Record type, From and To. Two of those are
 * the two nobody reaches for first. An administrator arrives at an audit screen
 * holding one of three questions — "what happened to the fees", "what did this
 * person do", "what happened on Tuesday" — and the old bar could answer the
 * third, half of the first (if you knew which nine of twenty-nine table names
 * were fee tables) and none of the second.
 *
 * So: a MODULE above the record type, a WHO, and a free-text search over the
 * record name and the recorded sentence. The date range keeps a preset list
 * because "last 7 days" was five clicks and two date pickers.
 */
export function ChangesBoard({
  page,
  entityTypes,
  actors,
  query,
  filters,
  onQuery,
  busy,
}: {
  page: AuditPage;
  entityTypes: string[];
  actors: AuditActor[];
  query: AuditQuery;
  /** The same filter object the table was built from, so the export cannot
      quietly differ from what the reader is looking at. */
  filters: AuditFilters;
  onQuery: (patch: Partial<AuditQuery>) => void;
  busy: boolean;
}) {
  const [selected, setSelected] = useState<AuditLogRow | null>(null);
  const [exporting, startExport] = useTransition();

  /* The search box types locally and lands in the URL a beat later. Pushing on
     every keystroke re-runs the server query per character, and each answer
     that arrives out of order repaints the table under the cursor.

     The box is also pulled back into line when the URL changes under it — the
     "Clear all" button empties `q`, and a search term left sitting in an input
     that is no longer filtering anything is the worst of both. That happens
     during RENDER rather than in an effect: adjusting state from an effect
     paints the stale value for one frame first, and React's own guidance (and
     the lint rule behind it) is to compare against the last seen value here. */
  const [draft, setDraft] = useState(query.q);
  const [lastPushed, setLastPushed] = useState(query.q);
  if (lastPushed !== query.q) {
    setLastPushed(query.q);
    setDraft(query.q);
  }

  useEffect(() => {
    if (draft === query.q) return;
    const timer = setTimeout(() => onQuery({ q: draft, page: 1 }), 350);
    return () => clearTimeout(timer);
  }, [draft, query.q, onQuery]);

  /**
   * The record types on offer, grouped by module — and narrowed to the chosen
   * one. A "Sub module" list that still offers all twenty-nine types after a
   * module is picked is not a narrowing, it is a second copy of the first list.
   */
  const grouped = useMemo(() => {
    const byModule = new Map<AuditModuleKey, string[]>();
    for (const type of entityTypes) {
      const key = auditModule(type);
      if (query.module !== ALL && key !== query.module) continue;
      byModule.set(key, [...(byModule.get(key) ?? []), type]);
    }
    return AUDIT_MODULES.filter((module) => byModule.has(module.key)).map((module) => ({
      ...module,
      types: byModule
        .get(module.key)!
        .sort((a, b) => auditTypeLabel(a).localeCompare(auditTypeLabel(b))),
    }));
  }, [entityTypes, query.module]);

  /** Modules that actually occur in this school's trail. */
  const modulesPresent = useMemo(() => {
    const present = new Set(entityTypes.map(auditModule));
    return AUDIT_MODULES.filter((module) => present.has(module.key));
  }, [entityTypes]);

  const chips = activeChips(query, actors);

  /**
   * The export asks the server again rather than writing out the fifty rows on
   * screen — the reader's filter matches `page.total`, not `page.rows.length`,
   * and a button labelled with the first number that produced the second would
   * be a lie in a file somebody files.
   */
  const exportCsv = () =>
    startExport(async () => {
      const data = toastResult(await exportAuditCsv(filters));
      if (!data) return;

      if (data.rows === 0) {
        toast.info('There is nothing to export, because no change matches these filters.');
        return;
      }

      downloadCsv(`audit-trail-${new Date().toISOString().slice(0, 10)}.csv`, data.csv);
      toast.success(
        data.capped
          ? `${data.rows.toLocaleString('en-IN')} rows exported — the most recent that fit. Narrow the period to reach the rest.`
          : `${data.rows.toLocaleString('en-IN')} rows exported.`,
      );
    });

  return (
    <section className="surface-card overflow-hidden">
      <div
        className="h-[3px] w-full bg-gradient-to-r from-primary via-primary/60 to-primary/5"
        aria-hidden
      />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 bg-gradient-to-br from-primary-subtle/50 to-transparent px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <p className="text-sm font-semibold">Every change made to a record</p>
          <p className="text-xs text-muted-foreground">
            Append-only. Nothing on this list can be edited or removed from the app — including by
            the person who made it.
          </p>
        </div>

        <Button
          size="sm"
          variant="outline"
          className="ml-auto"
          onClick={exportCsv}
          disabled={exporting || page.total === 0}
        >
          {exporting ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <Download className="size-4" aria-hidden />
          )}
          Export these {page.total > 0 ? page.total.toLocaleString('en-IN') : ''} rows
        </Button>
      </div>

      {/* ── The filter bar ─────────────────────────────────────────────── */}
      <div className="space-y-3 border-y border-border bg-surface/40 px-4 py-3.5 sm:px-5">
        {/* Seven columns at `xl`, because the search box spans two of them and
            six left the last control — Who — stranded on a row of its own. */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-7">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="audit-search" className="text-xs text-muted-foreground">
              Search
            </Label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                id="audit-search"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="A student, a receipt number, a person…"
                className="h-9 pl-9"
              />
              {busy && (
                <Loader2
                  className="absolute top-1/2 right-3 size-4 -translate-y-1/2 animate-spin text-muted-foreground"
                  aria-hidden
                />
              )}
            </div>
          </div>

          <FilterSelect
            id="audit-period"
            label="Period"
            value={query.period}
            display={PERIODS.find((period) => period.key === query.period)?.label ?? 'Any time'}
            onChange={(value) => onQuery({ period: value as AuditQuery['period'], page: 1 })}
          >
            {PERIODS.map((period) => (
              <SelectItem key={period.key} value={period.key}>
                {period.label}
              </SelectItem>
            ))}
          </FilterSelect>

          <FilterSelect
            id="audit-module"
            label="Module"
            value={query.module}
            display={
              query.module === ALL ? 'Every module' : AUDIT_MODULE_LABELS[query.module]
            }
            onChange={(value) =>
              // Changing the module invalidates the record type under it —
              // leaving "Fee receipt" selected while switching to Library is
              // how a filter bar produces a permanently empty table.
              onQuery({ module: value as AuditQuery['module'], entity: ALL, page: 1 })
            }
          >
            <SelectItem value={ALL}>Every module</SelectItem>
            {modulesPresent.map((module) => {
              const Icon = MODULE_ICONS[module.key];
              return (
                <SelectItem key={module.key} value={module.key}>
                  <Icon className="size-4 text-muted-foreground" aria-hidden />
                  {module.label}
                </SelectItem>
              );
            })}
          </FilterSelect>

          <FilterSelect
            id="audit-entity"
            label="Record type"
            value={query.entity}
            display={query.entity === ALL ? 'Every record' : auditTypeLabel(query.entity)}
            onChange={(value) => onQuery({ entity: value, page: 1 })}
          >
            <SelectItem value={ALL}>Every record</SelectItem>
            {grouped.map((module, index) => (
              <SelectGroup key={module.key}>
                {index > 0 && <SelectSeparator />}
                <SelectLabel>{module.label}</SelectLabel>
                {module.types.map((type) => (
                  <SelectItem key={type} value={type}>
                    {auditTypeLabel(type)}
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
          </FilterSelect>

          <FilterSelect
            id="audit-action"
            label="What happened"
            value={query.action}
            display={
              query.action === ALL
                ? 'Anything'
                : AUDIT_ACTION_LABELS[query.action as AuditAction]
            }
            onChange={(value) => onQuery({ action: value as AuditQuery['action'], page: 1 })}
          >
            <SelectItem value={ALL}>Anything</SelectItem>
            {AUDIT_ACTIONS.map((action) => (
              <SelectItem key={action} value={action}>
                {AUDIT_ACTION_LABELS[action]}
              </SelectItem>
            ))}
          </FilterSelect>

          <FilterSelect
            id="audit-actor"
            label="Who"
            value={query.actor}
            display={
              query.actor === ALL
                ? 'Anyone'
                : (actors.find((actor) => actor.id === query.actor)?.name ?? 'Anyone')
            }
            onChange={(value) => onQuery({ actor: value, page: 1 })}
          >
            <SelectItem value={ALL}>Anyone</SelectItem>
            {actors.map((actor) => (
              <SelectItem key={actor.id} value={actor.id}>
                {actor.name}
                {actor.role && (
                  <span className="text-muted-foreground">
                    · {titleCase(actor.role.replace(/_/g, ' '))}
                  </span>
                )}
              </SelectItem>
            ))}
          </FilterSelect>
        </div>

        {/* The two date fields exist only when the period is a custom one. A
            preset that silently ignored a stale date in these boxes would be a
            filter bar that lies about what it is filtering. */}
        {query.period === 'custom' && (
          <div className="grid gap-3 sm:grid-cols-2 lg:max-w-md">
            <div className="space-y-1.5">
              <Label htmlFor="audit-from" className="text-xs text-muted-foreground">
                From
              </Label>
              <Input
                id="audit-from"
                type="date"
                className="h-9"
                value={query.from}
                onChange={(event) => onQuery({ from: event.target.value, page: 1 })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="audit-to" className="text-xs text-muted-foreground">
                To
              </Label>
              <Input
                id="audit-to"
                type="date"
                className="h-9"
                value={query.to}
                onChange={(event) => onQuery({ to: event.target.value, page: 1 })}
              />
            </div>
          </div>
        )}

        {/* ── What is actually applied ──────────────────────────────────
            Six controls can hold a filter the reader has forgotten about, and
            "no results" then reads as "nothing happened" rather than "you are
            still looking at one person in one module in March". Each chip is
            the thing itself and its own off switch. */}
        {chips.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <Filter className="size-3.5" aria-hidden />
              Showing only
            </span>
            {chips.map((chip) => (
              <button
                key={chip.key}
                type="button"
                onClick={() => onQuery({ ...chip.clear, page: 1 })}
                className="cursor-pointer"
                aria-label={`Remove the ${chip.label} filter`}
              >
                <Badge variant="secondary" className="gap-1 font-normal hover:bg-accent">
                  {chip.label}
                  <X className="size-3" aria-hidden />
                </Badge>
              </button>
            ))}
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-xs"
              onClick={() =>
                onQuery({
                  q: '',
                  module: ALL,
                  entity: ALL,
                  action: ALL,
                  actor: ALL,
                  period: 'all',
                  from: '',
                  to: '',
                  page: 1,
                })
              }
            >
              Clear all
            </Button>
          </div>
        )}
      </div>

      {page.rows.length === 0 ? (
        <div className="p-4 sm:p-5">
          <EmptyState
            icon={chips.length > 0 ? FileSearch : History}
            title={chips.length > 0 ? 'Nothing matches these filters' : 'Nothing recorded yet'}
            description={
              chips.length > 0
                ? 'Widen the period, or clear a filter above. The trail itself is complete — this is only what got through the filters.'
                : 'Changes to students, staff, fees, exams and settings are written here as they happen.'
            }
            className="border-0 bg-transparent"
          />
        </div>
      ) : (
        <>
          {/* ── Wide: a table ───────────────────────────────────────────── */}
          <div className={cn('hidden md:block', busy && 'opacity-60 transition-opacity')}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-44 px-4 sm:px-5">When</TableHead>
                  <TableHead className="w-40">Module</TableHead>
                  <TableHead className="w-52">What happened</TableHead>
                  <TableHead>Record</TableHead>
                  <TableHead className="w-52">Who</TableHead>
                  <TableHead className="w-20 px-4 text-right sm:px-5">
                    <span className="sr-only">Detail</span>
                  </TableHead>
                </TableRow>
              </TableHeader>

              <TableBody>
                {page.rows.map((row) => {
                  const area = auditModule(row.entity_type);
                  const Icon = MODULE_ICONS[area];
                  return (
                    <TableRow key={row.id}>
                      <TableCell className="px-4 py-2.5 align-top text-muted-foreground sm:px-5">
                        <WhenCell at={row.created_at} />
                      </TableCell>

                      <TableCell className="py-2.5 align-top">
                        <span className="inline-flex items-center gap-1.5 text-sm">
                          <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                          {AUDIT_MODULE_LABELS[area]}
                        </span>
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          {auditTypeLabel(row.entity_type)}
                        </p>
                      </TableCell>

                      <TableCell className="py-2.5 align-top">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <ActionChip action={row.action} />
                          <SeverityBadge entityType={row.entity_type} action={row.action} />
                        </div>
                      </TableCell>

                      <TableCell className="min-w-0 py-2.5 align-top">
                        <p className="truncate font-medium">
                          {row.entity_label ?? auditTypeLabel(row.entity_type)}
                        </p>
                        {/* The sentence the trail recorded, which for an audited
                            action already carries the reason somebody gave. */}
                        <p className="line-clamp-2 text-sm text-muted-foreground">
                          {row.summary ?? changeSummary(row)}
                        </p>
                      </TableCell>

                      <TableCell className="py-2.5 align-top">
                        <PersonCell name={row.actor_name} role={row.actor_role} />
                      </TableCell>

                      <TableCell className="px-4 py-2.5 text-right align-top sm:px-5">
                        <Button variant="ghost" size="sm" onClick={() => setSelected(row)}>
                          View
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>

          {/* ── Narrow: the same rows, stacked ──────────────────────────── */}
          <ul className={cn('divide-y divide-border md:hidden', busy && 'opacity-60')}>
            {page.rows.map((row) => {
              const area = auditModule(row.entity_type);
              const Icon = MODULE_ICONS[area];
              return (
                <li key={row.id}>
                  <button
                    type="button"
                    onClick={() => setSelected(row)}
                    className="w-full cursor-pointer space-y-2 px-4 py-3 text-left hover:bg-accent/30"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <ActionChip action={row.action} />
                      <SeverityBadge entityType={row.entity_type} action={row.action} />
                      <span className="ml-auto text-xs text-muted-foreground">
                        {formatDateTime(row.created_at)}
                      </span>
                    </div>

                    <div className="min-w-0">
                      <p className="truncate font-medium">
                        {row.entity_label ?? auditTypeLabel(row.entity_type)}
                      </p>
                      <p className="line-clamp-2 text-sm text-muted-foreground">
                        {row.summary ?? changeSummary(row)}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Icon className="size-3.5" aria-hidden />
                        {AUDIT_MODULE_LABELS[area]} · {auditTypeLabel(row.entity_type)}
                      </span>
                      <PersonCell name={row.actor_name} role={row.actor_role} />
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>

          <TablePager
            page={page.page}
            pageCount={page.pageCount}
            perPage={page.perPage}
            from={(page.page - 1) * page.perPage + 1}
            to={Math.min(page.page * page.perPage, page.total)}
            total={page.total}
            onPage={(next) => onQuery({ page: next })}
            onPerPage={(next) => onQuery({ per: next, page: 1 })}
          />
        </>
      )}

      <ChangeDetailDialog row={selected} onClose={() => setSelected(null)} />
    </section>
  );
}

/** A labelled select. Six of them in a row is six copies of the same eight lines. */
function FilterSelect({
  id,
  label,
  value,
  display,
  onChange,
  children,
}: {
  id: string;
  label: string;
  value: string;
  /** Rendered as `SelectValue`'s children — a trigger left to resolve its own
      label paints blank until the content mounts, app-wide. */
  display: string;
  onChange: (value: string) => void;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="h-9 w-full">
          <SelectValue>{display}</SelectValue>
        </SelectTrigger>
        <SelectContent>{children}</SelectContent>
      </Select>
    </div>
  );
}

function activeChips(
  query: AuditQuery,
  actors: AuditActor[],
): Array<{ key: string; label: string; clear: Partial<AuditQuery> }> {
  const chips: Array<{ key: string; label: string; clear: Partial<AuditQuery> }> = [];

  if (query.q.trim()) {
    chips.push({ key: 'q', label: `“${query.q.trim()}”`, clear: { q: '' } });
  }
  if (query.module !== ALL) {
    chips.push({
      key: 'module',
      label: AUDIT_MODULE_LABELS[query.module],
      clear: { module: ALL, entity: ALL },
    });
  }
  if (query.entity !== ALL) {
    chips.push({ key: 'entity', label: auditTypeLabel(query.entity), clear: { entity: ALL } });
  }
  if (query.action !== ALL) {
    chips.push({
      key: 'action',
      label: AUDIT_ACTION_LABELS[query.action as AuditAction],
      clear: { action: ALL },
    });
  }
  if (query.actor !== ALL) {
    chips.push({
      key: 'actor',
      label: actors.find((actor) => actor.id === query.actor)?.name ?? 'One person',
      clear: { actor: ALL },
    });
  }
  if (query.period !== 'all') {
    const preset = PERIODS.find((period) => period.key === query.period);
    chips.push({
      key: 'period',
      label:
        query.period === 'custom'
          ? `${query.from || 'any'} → ${query.to || 'now'}`
          : (preset?.label ?? 'A period'),
      clear: { period: 'all', from: '', to: '' },
    });
  }

  return chips;
}

/** What to say when the trail recorded no sentence of its own. */
function changeSummary(row: AuditLogRow): string {
  const fields = changedFields(row);
  if (fields.length === 0) return 'No further detail was recorded.';
  const names = fields.slice(0, 3).map((field) => titleCase(field.replace(/_/g, ' ')));
  const rest = fields.length > 3 ? ` and ${fields.length - 3} more` : '';
  return `${names.join(', ')}${rest}`;
}

/**
 * The fields that actually moved.
 *
 * The union of both sides' keys is NOT the answer. `with-audit` says the trail
 * keeps only the keys that differ, and for an audited action that holds — but
 * roughly forty entity types still call `recordAudit()` directly, and several
 * of them hand it whole row snapshots. Counting the union there prints "18
 * fields changed" over a row where one did, and lists seventeen identical
 * before-and-after pairs under it.
 */
function changedFields(row: AuditLogRow): string[] {
  const before = row.changes?.before ?? {};
  const after = row.changes?.after ?? {};
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((key) => !same(before[key], after[key]))
    .sort();
}

/** Structural, because a jsonb value may be an object or an array. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null || b == null) return a == null && b == null;
  if (typeof a === 'object' || typeof b === 'object') {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  return false;
}

/**
 * One entry, whole.
 *
 * ── What this used to show, and why it was not enough ─────────────────────
 * A title, a one-line subtitle with the actor and an IP squeezed onto the end
 * after a dot, and a three-column before/after grid. The subtitle was doing the
 * work of five separate facts, so none of them could be read at a glance and
 * the record's own id — the thing you quote when you ring somebody about it —
 * was not shown at all.
 *
 * Facts are a grid now, and the diff draws the direction of travel rather than
 * two columns the reader has to align by eye.
 */
function ChangeDetailDialog({ row, onClose }: { row: AuditLogRow | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);

  const before = row?.changes?.before ?? {};
  const after = row?.changes?.after ?? {};
  const keys = row ? changedFields(row) : [];
  const area = row ? auditModule(row.entity_type) : 'other';
  const Icon = MODULE_ICONS[area];

  return (
    <Dialog open={Boolean(row)} onOpenChange={(open) => !open && onClose()}>
      {/* `sm:max-w-3xl`, not `max-w-3xl`: the dialog's own base rule is
          `sm:max-w-lg`, and an unprefixed width loses to it at every width
          that matters — the panel renders at 512px and the diff wraps. */}
      <DialogContent className="sm:max-w-3xl">
        {row && (
          <>
            <DialogHeader icon={Icon}>
              <DialogTitle>
                {row.entity_label ?? auditTypeLabel(row.entity_type)}
              </DialogTitle>
              <DialogDescription>
                {auditTypeLabel(row.entity_type)} · recorded {formatDateTime(row.created_at)}
              </DialogDescription>
            </DialogHeader>

            <div className="max-h-[70vh] space-y-5 overflow-y-auto">
              {/* What kind of entry this is — on the white body, not the band,
                  where the outline badge would be dark ink on colour. */}
              <div className="flex flex-wrap items-center gap-2">
                <ActionChip action={row.action} />
                <SeverityBadge entityType={row.entity_type} action={row.action} />
                <Badge variant="outline" className="gap-1.5 font-normal">
                  <Icon className="size-3.5" aria-hidden />
                  {AUDIT_MODULE_LABELS[area]}
                </Badge>
              </div>
              {row.summary && (
                <p className="rounded-md border border-border bg-surface/60 px-3 py-2.5 text-sm">
                  {row.summary}
                </p>
              )}

              <div className="grid gap-4 rounded-md border border-border px-3 py-3 sm:grid-cols-2 lg:grid-cols-4">
                <Fact label="Who" value={row.actor_name ?? 'System'} />
                <Fact
                  label="Role"
                  value={row.actor_role ? titleCase(row.actor_role.replace(/_/g, ' ')) : '—'}
                />
                <Fact label="From" value={row.ip_address ?? 'Not recorded'} />
                <Fact label="When" value={formatDateTime(row.created_at)} />
                <div className="sm:col-span-2 lg:col-span-4">
                  <Fact label="Device" value={row.user_agent ?? 'Not recorded'} mono />
                </div>
              </div>

              {row.entity_id && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span className="font-medium tracking-wide uppercase">Record id</span>
                  <code className="rounded bg-muted px-1.5 py-0.5 font-mono">{row.entity_id}</code>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 gap-1 px-2"
                    onClick={() => {
                      void navigator.clipboard.writeText(row.entity_id ?? '');
                      setCopied(true);
                    }}
                  >
                    {copied ? (
                      <Check className="size-3.5 text-success-strong" aria-hidden />
                    ) : (
                      <Copy className="size-3.5" aria-hidden />
                    )}
                    {copied ? 'Copied' : 'Copy'}
                  </Button>
                </div>
              )}

              <div className="space-y-2">
                <p className="text-sm font-semibold">
                  {keys.length === 0
                    ? 'Field detail'
                    : `${keys.length} field${keys.length === 1 ? '' : 's'} changed`}
                </p>

                {keys.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No field-level detail was recorded for this change. The trail keeps a before and
                    after only where the action supplies one — the line above is what it recorded.
                  </p>
                ) : (
                  <div className="overflow-hidden rounded-md border border-border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-56">Field</TableHead>
                          <TableHead>Was</TableHead>
                          <TableHead className="w-10" />
                          <TableHead>Became</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {keys.map((key) => (
                          <TableRow key={key}>
                            <TableCell className="align-top font-medium">
                              {titleCase(key.replace(/_/g, ' '))}
                            </TableCell>
                            <TableCell className="align-top text-sm text-muted-foreground line-through decoration-muted-foreground/40">
                              {renderValue(before[key])}
                            </TableCell>
                            <TableCell className="align-top">
                              <ArrowRight className="size-4 text-muted-foreground" aria-hidden />
                            </TableCell>
                            <TableCell className="align-top text-sm font-medium">
                              {renderValue(after[key])}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function renderValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'object') return JSON.stringify(value, null, 1);
  return String(value);
}
