'use client';

import { RotateCcw, Search, SlidersHorizontal } from '@/components/icon-set';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { RAISED_AS_LABELS, TICKET_PRIORITIES } from '@/features/helpdesk/vocabulary';
import type { TicketStatusOption } from '@/features/helpdesk/vocabulary';
import { useDebouncedCallback } from '@/lib/hooks/use-debounced-callback';

const ALL = '__all__';

/** Everything this bar owns. Clearing means clearing exactly these and no more. */
const OWNED = ['q', 'status', 'priority', 'queue', 'category', 'agent', 'department', 'door', 'from', 'to'] as const;

export interface FilterOption {
  id: string;
  label: string;
}

/**
 * The desk's filters, in the address bar.
 *
 * URL-driven rather than component state, so "show me every overdue transport
 * ticket for the Accounts department" is a link somebody can paste into an email
 * instead of a screenshot with instructions under it.
 *
 * Every control carries a LABEL rather than relying on its placeholder. A
 * placeholder disappears the moment the control has a value — precisely when the
 * reader most needs to know what "Palladam" was answering — and a bar of ten
 * becomes a row of orphaned values nobody can read back.
 *
 * `tab` is deliberately NOT in `OWNED`. It is the bucket the reader is standing
 * in, not a filter they set here, and clearing the filters must not also throw
 * them off the Overdue tab they were working down.
 */
export function TicketFilters({
  basePath = '/helpdesk',
  statuses,
  queues,
  categories,
  staff,
  departments,
  current,
}: {
  basePath?: string;
  statuses: readonly TicketStatusOption[];
  queues: FilterOption[];
  categories: FilterOption[];
  staff: FilterOption[];
  departments: FilterOption[];
  current: Partial<Record<(typeof OWNED)[number], string | null>>;
}) {
  const router = useRouter();
  const params = useSearchParams();

  const activeCount = OWNED.filter((key) => params.get(key)).length;
  // The less-used filters fold away, as they do on the phone — but stay open
  // whenever one of them is already narrowing the list.
  const MORE = ['category', 'department', 'door', 'from', 'to'] as const;
  const moreActive = MORE.filter((key) => params.get(key)).length;
  const [showMore, setShowMore] = useState(moreActive > 0);

  function set(mutate: (next: URLSearchParams) => void) {
    // Built from the CURRENT url rather than from scratch, so the tab this bar is
    // sitting on survives every change made in it.
    const next = new URLSearchParams(params.toString());
    mutate(next);
    router.replace(next.toString() ? `${basePath}?${next.toString()}` : basePath, {
      scroll: false,
    });
  }

  const setOrClear = (key: string, value: string) =>
    set((next) => (value === ALL ? next.delete(key) : next.set(key, value)));

  /*
   * The search box is debounced, and the others are not.
   *
   * A select produces one value per click and should navigate on it. A text field
   * produces one per keystroke, and routing on each turns "Palladam" into nine
   * server round trips of which eight are thrown away — and on a slow connection
   * the eighth answer can land after the ninth and repaint the list for "Pallada".
   */
  const setSearch = useDebouncedCallback((value: string) => {
    set((next) => (value.trim() ? next.set('q', value.trim()) : next.delete('q')));
  }, 350);

  return (
    <div className="space-y-2.5">
      {/* ── The search bar, the chat list's shape ── */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            id="ticket-search"
            aria-label="Search tickets"
            defaultValue={current.q ?? ''}
            placeholder="Search ticket number or subject"
            className="h-11 rounded-2xl bg-card pl-10"
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <Button
          type="button"
          variant={showMore || moreActive > 0 ? 'secondary' : 'outline'}
          className="h-11 shrink-0 rounded-2xl"
          onClick={() => setShowMore((on) => !on)}
          aria-expanded={showMore}
        >
          <SlidersHorizontal className="size-4" aria-hidden />
          <span className="hidden sm:inline">More filters</span>
          {moreActive > 0 && (
            <span className="rounded-full bg-primary px-1.5 text-[10px] font-semibold tabular-nums text-primary-foreground">
              {moreActive}
            </span>
          )}
        </Button>
      </div>

      {/* ── The chips: the four filters a desk reaches for ── */}
      <div className="flex flex-wrap items-center gap-2">
        <Picker
          id="ticket-status"
          label="Status"
          value={current.status}
          allLabel="Any status"
          options={statuses.map((status) => ({ id: status.slug, label: status.name }))}
          onChange={(value) => setOrClear('status', value)}
        />
        <Picker
          id="ticket-priority"
          label="Priority"
          value={current.priority}
          allLabel="Any priority"
          options={TICKET_PRIORITIES.map((p) => ({ id: p.value, label: p.label }))}
          onChange={(value) => setOrClear('priority', value)}
        />
        <Picker
          id="ticket-queue"
          label="Queue"
          value={current.queue}
          allLabel="Every queue"
          options={queues}
          onChange={(value) => setOrClear('queue', value)}
        />
        <Picker
          id="ticket-agent"
          label="Assigned to"
          value={current.agent}
          allLabel="Anybody"
          options={staff}
          onChange={(value) => setOrClear('agent', value)}
        />

        {activeCount > 0 && (
          <Button
            variant="ghost"
            size="sm"
            className="h-8 rounded-full"
            onClick={() => set((next) => OWNED.forEach((key) => next.delete(key)))}
          >
            <RotateCcw className="size-3.5" aria-hidden />
            Clear {activeCount}
          </Button>
        )}
      </div>

      {showMore && (
        <div className="surface-card grid gap-3 p-3 sm:grid-cols-2 lg:grid-cols-5">
          <Picker
            id="ticket-category"
            label="Category"
            value={current.category}
            allLabel="Every category"
            options={categories}
            onChange={(value) => setOrClear('category', value)}
            block
          />
          <Picker
            id="ticket-department"
            label="Department"
            value={current.department}
            allLabel="Every department"
            options={departments}
            onChange={(value) => setOrClear('department', value)}
            block
          />
          <Picker
            id="ticket-door"
            label="Raised by"
            value={current.door}
            allLabel="Anyone"
            options={Object.entries(RAISED_AS_LABELS).map(([id, label]) => ({ id, label }))}
            onChange={(value) => setOrClear('door', value)}
            block
          />
          <div className="space-y-1.5">
            <Label htmlFor="ticket-from" className="text-xs">
              Raised from
            </Label>
            <Input
              id="ticket-from"
              type="date"
              value={current.from ?? ''}
              onChange={(event) =>
                set((next) =>
                  event.target.value ? next.set('from', event.target.value) : next.delete('from'),
                )
              }
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ticket-to" className="text-xs">
              Raised to
            </Label>
            <Input
              id="ticket-to"
              type="date"
              value={current.to ?? ''}
              onChange={(event) =>
                set((next) =>
                  event.target.value ? next.set('to', event.target.value) : next.delete('to'),
                )
              }
            />
          </div>
        </div>
      )}
    </div>
  );
}

function Picker({
  id,
  label,
  value,
  allLabel,
  options,
  onChange,
  block = false,
}: {
  id: string;
  label: string;
  value: string | null | undefined;
  allLabel: string;
  options: FilterOption[];
  onChange: (value: string) => void;
  /** A labelled field in the folded panel, rather than a chip in the row. */
  block?: boolean;
}) {
  const selected = value ? options.find((option) => option.id === value)?.label : null;

  const select = (
    <Select value={value ?? ALL} onValueChange={onChange}>
      <SelectTrigger
        id={id}
        aria-label={label}
        className={
          block
            ? 'w-full'
            : `h-8 w-auto gap-1.5 rounded-full px-3 text-xs font-semibold ${
                value
                  ? 'border-primary bg-primary-subtle text-primary-subtle-foreground'
                  : 'bg-card text-muted-foreground'
              }`
        }
      >
        <SelectValue>{selected ?? (block ? allLabel : label)}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{allLabel}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.id} value={option.id}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  if (!block) return select;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      {select}
    </div>
  );
}
