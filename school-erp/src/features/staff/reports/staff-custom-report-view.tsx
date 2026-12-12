'use client';

import { ChevronDown, RotateCcw } from '@/components/icon-set';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  STAFF_REPORT_FIELD_CATEGORIES,
  type ReportField,
} from '@/features/staff/report-fields';
import { StaffReportDetailView } from './report-detail-view';
import type { StaffFilterOptions } from './queries';

/**
 * The staff custom report: the shared shell, with a column picker above it.
 *
 * ── What went ──────────────────────────────────────────────────────────────
 * The builder this replaces was a Generate button over a wall of checkboxes.
 * Nothing appeared until it was pressed; pressing it with no field ticked
 * raised a browser `alert()`; a failure raised a second `alert()` reading
 * 'Failed to generate report from database' with no indication of what failed.
 * It had no filters at all — the accordion section headed 'Select Filter' held
 * the sentence 'Filters (e.g. Department, Designation) can be added here.' — so
 * the only report it could produce was every employee in the school. And the
 * blue it painted the selected chips was `#0052cc`, a hex literal that is the
 * same blue in dark mode, where nothing else on the page is.
 *
 * The picker now redraws the table as fields are ticked, the way the filters
 * redraw it as they are changed, and both go through the same request. Tick
 * nothing and you get the five columns that identify an employee rather than an
 * empty table — a report with no columns is not a state worth rendering.
 */

/** The columns the report opens with. Also what Reset returns to. */
const DEFAULT_FIELDS = ['employee_no', 'first_name', 'last_name', 'department', 'designation'];

interface StaffCustomReportViewProps {
  filterOptions: StaffFilterOptions;
  title: string;
}

export function StaffCustomReportView({ filterOptions, title }: StaffCustomReportViewProps) {
  const [selected, setSelected] = useState<string[]>(DEFAULT_FIELDS);

  // Keyed on the joined string rather than the array, so the shell refetches
  // when the selection changes and not when React hands back a new array with
  // the same contents in it.
  const extraParams = useMemo(() => ({ fields: selected.join(',') }), [selected]);

  const toggle = (id: string) =>
    setSelected((current) =>
      current.includes(id) ? current.filter((field) => field !== id) : [...current, id],
    );

  const toggleGroup = (fields: ReportField[]) => {
    const ids = fields.map((field) => field.id);
    const allOn = ids.every((id) => selected.includes(id));
    setSelected((current) =>
      allOn
        ? current.filter((id) => !ids.includes(id))
        : Array.from(new Set([...current, ...ids])),
    );
  };

  return (
    <StaffReportDetailView
      reportId="custom-report"
      filterOptions={filterOptions}
      title={title}
      extraParams={extraParams}
      aside={
        <div className="rounded-none border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
            <div className="min-w-0">
              <h2 className="leading-tight font-medium">Columns</h2>
              <p className="text-sm text-muted-foreground">
                Tick what you want in the table. It redraws as you go.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant="secondary" className="tabular-nums">
                {selected.length} selected
              </Badge>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setSelected(DEFAULT_FIELDS)}
                disabled={sameAsDefault(selected)}
              >
                <RotateCcw className="size-4" aria-hidden /> Reset
              </Button>
            </div>
          </div>

          <div className="divide-y">
            {STAFF_REPORT_FIELD_CATEGORIES.map((group) => (
              <FieldGroup
                key={group.key}
                title={group.key}
                fields={group.fields}
                selected={selected}
                onToggle={toggle}
                onToggleAll={() => toggleGroup(group.fields)}
              />
            ))}
          </div>
        </div>
      }
    />
  );
}

const sameAsDefault = (selected: string[]) =>
  selected.length === DEFAULT_FIELDS.length && DEFAULT_FIELDS.every((id) => selected.includes(id));

/**
 * One category of fields, open by default on the two that identify somebody.
 *
 * Collapsed sections rather than one long wall: the catalogue is now generated
 * from the staff form, so it is forty-odd fields and grows whenever the form
 * does.
 */
function FieldGroup({
  title,
  fields,
  selected,
  onToggle,
  onToggleAll,
}: {
  title: string;
  fields: ReportField[];
  selected: string[];
  onToggle: (id: string) => void;
  onToggleAll: () => void;
}) {
  const [open, setOpen] = useState(title === 'Employment' || title === 'Personal');
  const chosen = fields.filter((field) => selected.includes(field.id)).length;

  return (
    <div>
      <div className="flex items-center gap-2 px-4 py-2.5">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="flex flex-1 items-center gap-2 text-left text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <ChevronDown
            className={cn('size-4 text-muted-foreground transition-transform', !open && '-rotate-90')}
            aria-hidden
          />
          {title}
          <span className="text-xs text-muted-foreground tabular-nums">
            {chosen}/{fields.length}
          </span>
        </button>
        <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={onToggleAll}>
          {chosen === fields.length ? 'None' : 'All'}
        </Button>
      </div>

      {open && (
        <div className="grid gap-2 px-4 pb-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-fill-4">
          {fields.map((field) => {
            const checked = selected.includes(field.id);
            return (
              <button
                key={field.id}
                type="button"
                onClick={() => onToggle(field.id)}
                aria-pressed={checked}
                className={cn(
                  'flex items-center gap-2.5 rounded-md border px-3 py-2 text-left text-sm transition-colors',
                  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  checked
                    ? 'border-primary/45 bg-primary-subtle text-primary-subtle-foreground'
                    : 'bg-background hover:bg-accent/40',
                )}
              >
                <Tick checked={checked} />
                <span className="truncate">{field.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Tick({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors',
        checked ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-background',
      )}
    >
      {checked && (
        <svg viewBox="0 0 12 10" fill="none" className="size-3">
          <path
            d="M1.5 5L4.5 8L10.5 1.5"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
    </span>
  );
}
