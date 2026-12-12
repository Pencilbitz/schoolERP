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
import { INCIDENT_STATUS_LABELS, INCIDENT_STATUSES, SEVERITIES, SEVERITY_LABELS } from '@/features/discipline/schema';

const ALL = '__all__';

/** Everything this bar owns. Clearing means clearing exactly these. */
const OWNED = ['status', 'severity', 'type', 'class', 'section', 'from', 'to'] as const;

/**
 * URL-driven filters — the register's own state lives in the address bar, so a
 * link to "moderate incidents in 9-A this week" is a link, not a screenshot.
 *
 * Every control is labelled rather than relying on a placeholder. A placeholder
 * disappears the moment the control has a value, which is precisely when the
 * reader most needs to know what "9-A" was answering; on a bar of seven, the
 * result is a row of orphaned values nobody can read back.
 */
export function IncidentFilters({
  basePath = '/discipline',
  classes,
  incidentTypes,
  status,
  severity,
  typeId,
  className,
  section,
  from,
  to,
}: {
  basePath?: string;
  classes: string[];
  incidentTypes: { id: string; name: string }[];
  status: string | null;
  severity: string | null;
  typeId: string | null;
  className: string | null;
  section: string | null;
  from: string | null;
  to: string | null;
}) {
  const router = useRouter();
  const params = useSearchParams();

  const activeCount = OWNED.filter((key) => params.get(key)).length;

  function set(mutate: (next: URLSearchParams) => void) {
    // Built from the current URL, not from scratch, so the tab this bar is
    // sitting on survives every change made in it.
    const next = new URLSearchParams(params.toString());
    mutate(next);
    router.replace(next.toString() ? `${basePath}?${next.toString()}` : basePath, { scroll: false });
  }

  const setOrClear = (key: string, value: string) => set((next) => (value === ALL ? next.delete(key) : next.set(key, value)));
  const setText = (key: string, value: string) => set((next) => (value ? next.set(key, value) : next.delete(key)));

  return (
    <div className="rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-sm font-medium">
          <SlidersHorizontal className="size-4 text-muted-foreground" aria-hidden />
          Filters
          {activeCount > 0 && (
            <span className="rounded-full bg-primary-subtle px-2 py-0.5 text-xs font-semibold text-primary-subtle-foreground tabular-nums">
              {activeCount} active
            </span>
          )}
        </p>

        {activeCount > 0 && (
          <Button variant="ghost" size="sm" onClick={() => set((next) => OWNED.forEach((key) => next.delete(key)))}>
            <RotateCcw className="size-4" aria-hidden />
            Clear
          </Button>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-fill-4 xl:grid-cols-7">
        <Field label="Status">
          <Select value={status ?? ALL} onValueChange={(value) => setOrClear('status', value)}>
            <SelectTrigger className="w-full" aria-label="Filter by status">
              <SelectValue placeholder="Any status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Any status</SelectItem>
              {INCIDENT_STATUSES.map((key) => (
                <SelectItem key={key} value={key}>
                  {INCIDENT_STATUS_LABELS[key]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <Field label="Severity">
          <Select value={severity ?? ALL} onValueChange={(value) => setOrClear('severity', value)}>
            <SelectTrigger className="w-full" aria-label="Filter by severity">
              <SelectValue placeholder="Any severity" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Any severity</SelectItem>
              {SEVERITIES.map((key) => (
                <SelectItem key={key} value={key}>
                  {SEVERITY_LABELS[key]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <Field label="Type">
          <Select value={typeId ?? ALL} onValueChange={(value) => setOrClear('type', value)}>
            <SelectTrigger className="w-full" aria-label="Filter by incident type">
              <SelectValue placeholder="Any type" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Any type</SelectItem>
              {incidentTypes.map((type) => (
                <SelectItem key={type.id} value={type.id}>
                  {type.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <Field label="Class">
          <Select value={className ?? ALL} onValueChange={(value) => setOrClear('class', value)}>
            <SelectTrigger className="w-full" aria-label="Filter by class">
              <SelectValue placeholder="Every class" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Every class</SelectItem>
              {classes.map((name) => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <Field label="Section">
          <Input
            value={section ?? ''}
            onChange={(event) => setText('section', event.target.value)}
            placeholder="Any"
            className="h-9"
            aria-label="Filter by section"
          />
        </Field>

        <Field label="From">
          <Input
            type="date"
            value={from ?? ''}
            onChange={(event) => setText('from', event.target.value)}
            className="h-9"
            aria-label="From date"
          />
        </Field>

        <Field label="To">
          <Input
            type="date"
            value={to ?? ''}
            onChange={(event) => setText('to', event.target.value)}
            className="h-9"
            aria-label="To date"
          />
        </Field>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      {children}
    </div>
  );
}
