'use client';

import { RotateCcw, SlidersHorizontal } from '@/components/icon-set';
import { useRouter, useSearchParams } from 'next/navigation';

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
import { DUE_FILTERS, STAGE_FILTERS, TASK_PRIORITIES } from '@/features/tasks/vocabulary';
import { useDebouncedCallback } from '@/lib/hooks/use-debounced-callback';
import { cn } from '@/lib/utils';

const ALL = '__all__';

/** Everything this bar owns. `tab` is not one: clearing filters keeps you on your tab. */
const OWNED = ['q', 'stage', 'status', 'priority', 'project', 'person', 'due'] as const;

export interface TaskFilterOption {
  id: string;
  label: string;
}

/**
 * The list's filters, in the address bar — so "my overdue Annual Day tasks" is
 * a link somebody can bookmark.
 *
 * "Person" means the other end of the task from where the reader is standing:
 * on My tasks it is who ASSIGNED it; on the other tabs, who is DOING it. The
 * label says which.
 */
export function TaskFilters({
  statuses,
  projects,
  people,
  personLabel,
  current,
}: {
  statuses: TaskFilterOption[];
  projects: TaskFilterOption[];
  people: TaskFilterOption[];
  personLabel: string;
  current: Partial<Record<(typeof OWNED)[number], string | null>>;
}) {
  const router = useRouter();
  const params = useSearchParams();

  // `stage` is set by the segmented control, not the panel, so it is not
  // counted as one of the panel's "active" filters.
  const activeCount = OWNED.filter((key) => key !== 'stage' && params.get(key)).length;

  function set(mutate: (next: URLSearchParams) => void) {
    const next = new URLSearchParams(params.toString());
    mutate(next);
    const query = next.toString();
    router.replace(query ? `/tasks?${query}` : '/tasks', { scroll: false });
  }

  const setOrClear = (key: string, value: string) =>
    set((next) => (value === ALL ? next.delete(key) : next.set(key, value)));

  const setSearch = useDebouncedCallback((value: string) => {
    set((next) => (value.trim() ? next.set('q', value.trim()) : next.delete('q')));
  }, 350);

  const stage = current.stage ?? 'open';

  return (
    <div className="surface-card p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <p className="flex items-center gap-2 text-sm font-medium">
            <SlidersHorizontal className="size-4 text-muted-foreground" aria-hidden />
            Filters
            {activeCount > 0 && (
              <span className="rounded-full bg-primary-subtle px-2 py-0.5 text-xs font-semibold tabular-nums text-primary-subtle-foreground">
                {activeCount} active
              </span>
            )}
          </p>

          <div
            role="radiogroup"
            aria-label="Open or closed"
            className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5"
          >
            {STAGE_FILTERS.map((option) => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={stage === option.value}
                onClick={() =>
                  set((next) =>
                    option.value === 'open' ? next.delete('stage') : next.set('stage', option.value),
                  )
                }
                className={cn(
                  'rounded-md px-3 py-1 text-xs font-medium transition-colors',
                  stage === option.value
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        {activeCount > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => set((next) => OWNED.forEach((key) => key !== 'stage' && next.delete(key)))}
          >
            <RotateCcw className="size-4" aria-hidden />
            Clear
          </Button>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <div className="space-y-1.5 sm:col-span-2 lg:col-span-1 xl:col-span-1">
          <Label htmlFor="task-search" className="text-xs">
            Search
          </Label>
          <Input
            id="task-search"
            defaultValue={current.q ?? ''}
            placeholder="T-12 or a word in the title"
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>

        <Picker
          id="task-status"
          label="Status"
          value={current.status}
          allLabel="Any status"
          options={statuses}
          onChange={(value) => setOrClear('status', value)}
        />
        <Picker
          id="task-priority"
          label="Priority"
          value={current.priority}
          allLabel="Any priority"
          options={TASK_PRIORITIES.map((p) => ({ id: p.value, label: p.label }))}
          onChange={(value) => setOrClear('priority', value)}
        />
        <Picker
          id="task-project"
          label="Project"
          value={current.project}
          allLabel="Any project"
          options={projects}
          onChange={(value) => setOrClear('project', value)}
        />
        <Picker
          id="task-person"
          label={personLabel}
          value={current.person}
          allLabel="Anybody"
          options={people}
          onChange={(value) => setOrClear('person', value)}
        />
        <Picker
          id="task-due"
          label="Due"
          value={current.due}
          allLabel="Any date"
          options={DUE_FILTERS.map((d) => ({ id: d.value, label: d.label }))}
          onChange={(value) => setOrClear('due', value)}
        />
      </div>
    </div>
  );
}

/**
 * One labelled select. The label is `SelectValue`'s CHILD so the trigger is
 * never blank on first paint (see the help desk's filters for why).
 */
function Picker({
  id,
  label,
  value,
  allLabel,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: string | null | undefined;
  allLabel: string;
  options: TaskFilterOption[];
  onChange: (value: string) => void;
}) {
  const selected = value ? options.find((option) => option.id === value)?.label : null;

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <Select value={value ?? ALL} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue>{selected ?? allLabel}</SelectValue>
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
    </div>
  );
}
