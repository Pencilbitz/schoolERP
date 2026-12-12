'use client';

import { useState, useMemo, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Search, X, Filter, Check, ChevronsUpDown, RotateCcw, SlidersHorizontal, Loader2 } from '@/components/icon-set';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

export interface ClassOption {
  id: string;
  name: string;
  /** Keyed by section *name* — `students.section` is text, not a row id. */
  sections: { id: string; name: string }[];
}

export interface AcademicYearOption {
  id: string;
  name: string;
  is_active: boolean;
}

const ALL = '__all__';

/**
 * "Every academic year", which is not the same answer as "no opinion".
 *
 * Left alone, the year comes from the sidebar, as it does on every screen in
 * the ERP. That is what `ALL` means here — defer. Looking *across* years is a
 * deliberate, more expensive thing to ask for, so it gets its own value and its
 * own URL parameter (`allyears=1`) rather than being the accidental result of
 * clearing a dropdown.
 */
const EVERY_YEAR = '__every__';

interface StudentFiltersProps {
  classes: ClassOption[];
  academicYears?: AcademicYearOption[];
  sessionName: string | null;
}

export function StudentFilters({
  classes,
  academicYears = [],
  sessionName,
}: StudentFiltersProps) {
  const router = useRouter();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);

  // 1. APPLIED FILTERS (Read from URL search parameters - actually executed filters)
  const appliedSearch = params.get('q') ?? '';
  const appliedClass = params.get('class') ?? ALL;
  const appliedSection = params.get('section') ?? ALL;
  const appliedYear = params.get('allyears') === '1' ? EVERY_YEAR : (params.get('year') ?? ALL);
  const appliedGender = params.get('gender') ?? ALL;
  // Absent means active — the page assumes the same, so the two never disagree.
  const appliedStatus = params.get('status') ?? 'active';
  const appliedNeeds = params.get('needs') ?? ALL;

  // 2. PENDING FILTERS (Selected by user, not yet submitted)
  const [pendingSearch, setPendingSearch] = useState(appliedSearch);
  const [pendingClass, setPendingClass] = useState(appliedClass);
  const [pendingSection, setPendingSection] = useState(appliedSection);
  const [pendingYear, setPendingYear] = useState(appliedYear);
  const [pendingGender, setPendingGender] = useState(appliedGender);
  const [pendingStatus, setPendingStatus] = useState(appliedStatus);
  const [pendingNeeds, setPendingNeeds] = useState(appliedNeeds);

  // Synchronize pending state whenever URL searchParams change externally
  useEffect(() => {
    setPendingSearch(appliedSearch);
    setPendingClass(appliedClass);
    setPendingSection(appliedSection);
    setPendingYear(appliedYear);
    setPendingGender(appliedGender);
    setPendingStatus(appliedStatus);
    setPendingNeeds(appliedNeeds);
  }, [
    appliedSearch,
    appliedClass,
    appliedSection,
    appliedYear,
    appliedGender,
    appliedStatus,
    appliedNeeds,
  ]);

  const selectedClassIds = useMemo(
    () => (pendingClass === ALL || !pendingClass ? [] : pendingClass.split(',').map((c) => c.trim()).filter(Boolean)),
    [pendingClass],
  );

  /**
   * Sections offered across every selected class, deduplicated by name.
   *
   * Selecting IV and V and then filtering to "A" means both classes' A, which
   * is exactly what the query does — one `section = 'A'` against text. Offering
   * "A" twice would suggest otherwise.
   */
  const availableSections = useMemo(() => {
    if (selectedClassIds.length === 0) return [];
    const seen = new Map<string, { id: string; name: string }>();
    for (const id of selectedClassIds) {
      for (const section of classes.find((c) => c.id === id)?.sections ?? []) {
        if (!seen.has(section.name)) seen.set(section.name, section);
      }
    }
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }, [classes, selectedClassIds]);

  // Nothing resets the section when this list changes, because nothing needs
  // to: the only way to change it is the class dropdown, and its `onChange`
  // clears the section in the same update.

  // Check if pending filters differ from applied filters
  const isDirty = useMemo(() => {
    return (
      pendingSearch !== appliedSearch ||
      pendingClass !== appliedClass ||
      pendingSection !== appliedSection ||
      pendingYear !== appliedYear ||
      pendingGender !== appliedGender ||
      pendingStatus !== appliedStatus ||
      pendingNeeds !== appliedNeeds
    );
  }, [
    pendingSearch,
    appliedSearch,
    pendingClass,
    appliedClass,
    pendingSection,
    appliedSection,
    pendingYear,
    appliedYear,
    pendingGender,
    appliedGender,
    pendingStatus,
    appliedStatus,
    pendingNeeds,
    appliedNeeds,
  ]);

  // Handle SUBMIT: Takes all pending filter values and applies them together to URL
  function handleSubmit(overrides?: Record<string, string | null>) {
    const next = new URLSearchParams(params.toString());

    const draft: Record<string, string | null> = {
      q: pendingSearch.trim() || null,
      class: pendingClass !== ALL ? pendingClass : null,
      section: pendingSection !== ALL ? pendingSection : null,
      // The two year answers write different parameters; whichever is chosen,
      // the other has to be cleared or a stale one silently wins.
      year: pendingYear !== ALL && pendingYear !== EVERY_YEAR ? pendingYear : null,
      allyears: pendingYear === EVERY_YEAR ? '1' : null,
      gender: pendingGender !== ALL ? pendingGender : null,
      // Active is the default the page assumes, so it is expressed by absence;
      // everything else — including `__all__` — is written out.
      status: pendingStatus !== 'active' ? pendingStatus : null,
      needs: pendingNeeds !== ALL ? pendingNeeds : null,
      ...overrides,
    };

    Object.entries(draft).forEach(([key, val]) => {
      if (val) {
        next.set(key, val);
      } else {
        next.delete(key);
      }
    });

    // Reset pagination to page 1 on filter submission
    next.delete('page');

    startTransition(() => {
      router.push(`?${next.toString()}`);
    });
  }

  // Handle CLEAR / RESET: Resets all pending and applied filters back to default
  function handleClear() {
    setPendingSearch('');
    setPendingClass(ALL);
    setPendingSection(ALL);
    setPendingYear(ALL);
    setPendingGender(ALL);
    setPendingStatus('active');
    setPendingNeeds(ALL);

    startTransition(() => {
      router.push('?');
    });
  }

  // Handle removing an individual applied filter chip
  function removeAppliedChip(key: string) {
    const next = new URLSearchParams(params.toString());
    next.delete(key);
    if (key === 'class') next.delete('section');
    if (key === 'year') next.delete('allyears');
    next.delete('page');

    if (key === 'q') setPendingSearch('');
    if (key === 'class') {
      setPendingClass(ALL);
      setPendingSection(ALL);
    }
    if (key === 'section') setPendingSection(ALL);
    if (key === 'year') setPendingYear(ALL);
    if (key === 'gender') setPendingGender(ALL);
    if (key === 'status') setPendingStatus('active');
    if (key === 'needs') setPendingNeeds(ALL);

    startTransition(() => {
      router.push(`?${next.toString()}`);
    });
  }

  // Build list of currently applied filter chips
  const activeChips = useMemo(() => {
    const chips: { key: string; label: string; displayValue: string }[] = [];

    if (appliedSearch) {
      chips.push({ key: 'q', label: 'Search', displayValue: `“${appliedSearch}”` });
    }
    if (appliedClass !== ALL) {
      // Multi-select, so the chip names them — up to the point where naming
      // them is longer than counting them.
      const names = appliedClass
        .split(',')
        .map((id) => classes.find((c) => c.id === id.trim())?.name ?? id.trim())
        .filter(Boolean);
      chips.push({
        key: 'class',
        label: names.length > 1 ? 'Classes' : 'Class',
        displayValue: names.length > 3 ? `${names.length} selected` : names.join(', '),
      });
    }
    if (appliedSection !== ALL) {
      chips.push({ key: 'section', label: 'Section', displayValue: appliedSection });
    }
    if (appliedYear === EVERY_YEAR) {
      chips.push({ key: 'year', label: 'Academic Year', displayValue: 'All years' });
    } else if (appliedYear !== ALL) {
      const yr = academicYears.find((y) => y.id === appliedYear);
      chips.push({ key: 'year', label: 'Academic Year', displayValue: yr?.name ?? appliedYear });
    }
    if (appliedGender !== ALL) {
      chips.push({ key: 'gender', label: 'Gender', displayValue: appliedGender });
    }
    if (appliedStatus !== 'active') {
      chips.push({
        key: 'status',
        label: 'Status',
        displayValue:
          appliedStatus === 'inactive' ? 'Inactive' : appliedStatus === ALL ? 'All statuses' : appliedStatus,
      });
    }
    if (appliedNeeds !== ALL) {
      chips.push({
        key: 'needs',
        label: 'Admission Type',
        displayValue: appliedNeeds === '1' ? 'Special Needs' : 'Regular',
      });
    }

    return chips;
  }, [
    appliedSearch,
    appliedClass,
    appliedSection,
    appliedYear,
    appliedGender,
    appliedStatus,
    appliedNeeds,
    classes,
    academicYears,
  ]);

  const hasAppliedFilters = activeChips.length > 0;

  const yearOptions = useMemo(
    () => [
      { value: ALL, label: sessionName ? `Session in view — ${sessionName}` : 'Session in view' },
      ...academicYears.map((y) => ({ value: y.id, label: y.is_active ? `${y.name} (Active)` : y.name })),
      { value: EVERY_YEAR, label: 'All academic years' },
    ],
    [academicYears, sessionName],
  );

  return (
    <div className="space-y-3">
      {/* Mobile Filter Trigger Button */}
      <div className="flex items-center justify-between lg:hidden">
        <Button
          variant="outline"
          size="sm"
          onClick={() => setMobileFilterOpen(!mobileFilterOpen)}
          className="gap-2 font-medium"
          aria-expanded={mobileFilterOpen}
        >
          <SlidersHorizontal className="size-4" />
          Filters {hasAppliedFilters && `(${activeChips.length})`}
        </Button>
        {hasAppliedFilters && (
          <Button variant="ghost" size="sm" onClick={handleClear} className="text-xs text-muted-foreground">
            Clear
          </Button>
        )}
      </div>

      {/* Main Filter Panel */}
      <div
        className={cn(
          'rounded-none border border-border/80 bg-card p-4 shadow-xs transition-all',
          !mobileFilterOpen && 'hidden lg:block'
        )}
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
          <div className="flex items-center gap-2">
            <Filter className="size-4 text-primary-strong" />
            <h3 className="text-sm font-semibold text-foreground">Filters</h3>
          </div>
          <span className="text-xs text-muted-foreground">
            {isDirty ? 'Unapplied changes — press Submit to update the list' : 'Select filter values and press Submit'}
          </span>
        </div>

        {/* Filter Input Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSubmit();
          }}
          className="space-y-4"
        >
          {/*
            Seven controls, and search is worth two of them. That is eight
            units — so the track count has to divide eight or the last row
            ends ragged. Four does; the previous `xl:grid-cols-7` did not, and
            left the Section box orphaned on a line of its own.
          */}
          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {/* Search Student Input */}
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs font-medium text-muted-foreground">Search Student</Label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="search"
                  value={pendingSearch}
                  onChange={(e) => setPendingSearch(e.target.value)}
                  placeholder="Search name, admission no, parent…"
                  className="h-9 pl-9 text-xs"
                />
                {pendingSearch && (
                  <button
                    type="button"
                    onClick={() => setPendingSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-3.5" />
                    <span className="sr-only">Clear search</span>
                  </button>
                )}
              </div>
            </div>

            {/* Class Dropdown (Multi-Select Checkboxes) */}
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-muted-foreground">Class</Label>
              <MultiSelectClassDropdown
                classes={classes}
                selectedClassIds={selectedClassIds}
                onChange={(selectedIds) => {
                  setPendingClass(selectedIds.length === 0 ? ALL : selectedIds.join(','));
                  setPendingSection(ALL);
                }}
              />
            </div>

            {/* Section Dropdown */}
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-muted-foreground">Section</Label>
              <SearchableSelect
                placeholder={selectedClassIds.length === 0 ? 'Pick a class first' : 'Select Section'}
                searchPlaceholder="Search section…"
                value={pendingSection}
                disabled={selectedClassIds.length === 0 || availableSections.length === 0}
                options={[
                  { value: ALL, label: 'All Sections' },
                  ...availableSections.map((s) => ({ value: s.id, label: s.name })),
                ]}
                onChange={(val) => setPendingSection(val)}
              />
            </div>

            {/* Academic Year Dropdown */}
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-muted-foreground">Academic Year</Label>
              <SearchableSelect
                placeholder="Session in view"
                searchPlaceholder="Search year…"
                value={pendingYear}
                options={yearOptions}
                onChange={(val) => setPendingYear(val)}
              />
            </div>

            {/* Gender Dropdown */}
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-muted-foreground">Gender</Label>
              <SearchableSelect
                placeholder="Select Gender"
                searchPlaceholder="Search gender…"
                value={pendingGender}
                options={[
                  { value: ALL, label: 'All Genders' },
                  { value: 'Male', label: 'Male' },
                  { value: 'Female', label: 'Female' },
                  { value: 'Other', label: 'Other' },
                ]}
                onChange={(val) => setPendingGender(val)}
              />
            </div>

            {/* Student Status Dropdown */}
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-muted-foreground">Student Status</Label>
              <SearchableSelect
                placeholder="Select Status"
                searchPlaceholder="Search status…"
                value={pendingStatus}
                options={[
                  { value: 'active', label: 'Active' },
                  { value: 'inactive', label: 'Inactive' },
                  { value: ALL, label: 'All Statuses' },
                ]}
                onChange={(val) => setPendingStatus(val)}
              />
            </div>

            {/* Admission Type — a filter like the rest, so it sits with them
                rather than loose in the button row. */}
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-muted-foreground">Admission Type</Label>
              <SearchableSelect
                placeholder="All Admission Types"
                searchPlaceholder="Filter type…"
                value={pendingNeeds}
                options={[
                  { value: ALL, label: 'All Admission Types' },
                  { value: '0', label: 'Regular Admissions' },
                  { value: '1', label: 'With Special Needs' },
                ]}
                onChange={(val) => setPendingNeeds(val)}
              />
            </div>
          </div>

          {/* Action Footer Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/40 pt-3">
            {sessionName ? (
              <span className="text-xs text-muted-foreground">
                Current session: <strong className="font-medium text-foreground">{sessionName}</strong>
              </span>
            ) : (
              <span />
            )}

            {/* Clear & Primary Submit Buttons */}
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleClear}
                className="h-9 gap-1.5 text-xs font-medium"
              >
                <RotateCcw className="size-3.5 text-muted-foreground" />
                Clear
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={pending}
                className="h-9 gap-1.5 px-5 text-xs font-semibold shadow-sm transition-all"
              >
                {pending ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin" />
                    Submitting…
                  </>
                ) : (
                  <>
                    <Filter className="size-3.5" />
                    Submit
                  </>
                )}
              </Button>
            </div>
          </div>
        </form>
      </div>

      {/* Applied Filters Section */}
      {hasAppliedFilters && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border/60 bg-muted/40 px-3.5 py-2.5">
          <span className="text-xs font-semibold text-foreground">Applied Filters:</span>
          {activeChips.map((chip) => (
            <Badge
              key={chip.key}
              variant="outline"
              className="gap-1.5 bg-background py-1 pr-1.5 pl-2.5 text-xs font-normal shadow-xs"
            >
              <span className="text-muted-foreground">{chip.label}:</span>
              <strong className="font-semibold text-foreground">{chip.displayValue}</strong>
              <button
                type="button"
                onClick={() => removeAppliedChip(chip.key)}
                className="rounded-full p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                title={`Remove ${chip.label} filter`}
              >
                <X className="size-3" />
                <span className="sr-only">Remove {chip.label} filter</span>
              </button>
            </Badge>
          ))}
          <Button
            variant="ghost"
            size="sm"
            onClick={handleClear}
            className="ml-auto h-7 text-xs text-muted-foreground transition-colors hover:text-destructive"
          >
            Clear All
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * Multi-select class picker.
 *
 * Rows are a real `Checkbox` with a `<label>` beside it rather than divs with
 * an `onClick`: the previous hand-drawn boxes were unreachable by keyboard and
 * announced as nothing, and their hard-coded `blue-600` / `slate-300` / white
 * background sat outside the palette, so they were the one control on the page
 * that did not follow the theme.
 *
 * Beside it, and not around it. A `<label>` WRAPPING the Checkbox froze the
 * tab: Radix renders it as a `<button>`, so the label forwarded each
 * activation straight back into the control it contained and the two bounced
 * until the main thread stopped answering. Paired by `id`/`htmlFor` the label
 * forwards once, to something that is not its descendant, and the row still
 * ticks when its name is clicked. See `Tickable` in
 * components/shared/board-atoms.
 */
function MultiSelectClassDropdown({
  classes,
  selectedClassIds,
  onChange,
}: {
  classes: ClassOption[];
  selectedClassIds: string[];
  onChange: (selectedIds: string[]) => void;
}) {
  const [open, setOpen] = useState(false);

  const allSelected = classes.length > 0 && classes.every((c) => selectedClassIds.includes(c.id));
  const someSelected = selectedClassIds.length > 0 && !allSelected;

  const toggleAll = () => onChange(allSelected ? [] : classes.map((c) => c.id));

  const toggleClass = (id: string) =>
    onChange(
      selectedClassIds.includes(id)
        ? selectedClassIds.filter((item) => item !== id)
        : [...selectedClassIds, id],
    );

  const buttonText = useMemo(() => {
    if (selectedClassIds.length === 0) return 'All Classes';
    if (selectedClassIds.length === 1) {
      return classes.find((c) => c.id === selectedClassIds[0])?.name ?? selectedClassIds[0];
    }
    return `${selectedClassIds.length} Classes Selected`;
  }, [selectedClassIds, classes]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            'flex h-9 w-full items-center justify-between rounded-md border bg-background px-3 text-xs transition-colors',
            'hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            selectedClassIds.length > 0
              ? 'border-primary/50 font-medium text-foreground'
              : 'border-input font-normal text-muted-foreground'
          )}
        >
          <span className="truncate">{buttonText}</span>
          <ChevronsUpDown className="size-3.5 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="overflow-hidden p-0"
        align="start"
        style={{ width: 'var(--radix-popover-trigger-width)', minWidth: '220px' }}
      >
        {classes.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-muted-foreground">
            No classes have students on this roll yet.
          </p>
        ) : (
          <>
            {/* Select All Row */}
            <div className="flex items-center gap-3 border-b border-border/60 px-3 py-2.5 transition-colors select-none hover:bg-accent/50">
              <Checkbox
                id="class-filter-all"
                checked={allSelected ? true : someSelected ? 'indeterminate' : false}
                onCheckedChange={toggleAll}
              />
              <label
                htmlFor="class-filter-all"
                className="min-w-0 flex-1 cursor-pointer text-xs font-semibold text-foreground"
              >
                Select All
              </label>
              {selectedClassIds.length > 0 && (
                <Badge variant="default" className="ml-auto px-1.5 py-0 text-[0.65rem] tabular-nums">
                  {selectedClassIds.length}/{classes.length}
                </Badge>
              )}
            </div>

            {/* Class List */}
            <div className="max-h-64 overflow-y-auto py-1">
              {classes.map((cls) => {
                const isChecked = selectedClassIds.includes(cls.id);
                return (
                  <div
                    key={cls.id}
                    className={cn(
                      'flex items-center gap-3 px-3 py-2 transition-colors select-none hover:bg-accent/50',
                      isChecked && 'bg-primary-subtle/40'
                    )}
                  >
                    <Checkbox
                      id={`class-filter-${cls.id}`}
                      checked={isChecked}
                      onCheckedChange={() => toggleClass(cls.id)}
                    />
                    <label
                      htmlFor={`class-filter-${cls.id}`}
                      className={cn(
                        'min-w-0 flex-1 cursor-pointer truncate text-xs',
                        isChecked ? 'font-semibold text-foreground' : 'font-medium text-foreground'
                      )}
                    >
                      {cls.name}
                    </label>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

/**
 * Reusable Modern Searchable Select Dropdown Component
 */
interface SearchableSelectOption {
  value: string;
  label: string;
}

function SearchableSelect({
  placeholder,
  searchPlaceholder,
  value,
  options,
  onChange,
  disabled = false,
  className,
}: {
  placeholder: string;
  searchPlaceholder: string;
  value: string;
  options: SearchableSelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);

  const selectedOption = options.find((opt) => opt.value === value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className={cn(
            'h-9 w-full justify-between border-input bg-background px-3 text-xs font-normal hover:bg-accent/50',
            !selectedOption && 'text-muted-foreground',
            className
          )}
        >
          <span className="truncate">
            {selectedOption ? selectedOption.label : placeholder}
          </span>
          <ChevronsUpDown className="ml-2 size-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      {/* Matches the trigger rather than a fixed 14rem — the year option
          "Session in view — 2026-27" was being clipped by the old width. */}
      <PopoverContent
        className="p-0"
        align="start"
        style={{ width: 'var(--radix-popover-trigger-width)', minWidth: '14rem' }}
      >
        <Command>
          <CommandInput placeholder={searchPlaceholder} className="h-8 text-xs" />
          <CommandList className="max-h-60 overflow-y-auto">
            <CommandEmpty className="py-3 text-center text-xs text-muted-foreground">
              No results found.
            </CommandEmpty>
            <CommandGroup>
              {options.map((opt) => (
                <CommandItem
                  key={opt.value}
                  value={opt.label}
                  onSelect={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className="flex cursor-pointer items-center justify-between gap-2 py-2 text-xs"
                >
                  <span className={cn('truncate', opt.value === value && 'font-semibold text-primary-strong')}>
                    {opt.label}
                  </span>
                  {opt.value === value && <Check className="size-3.5 shrink-0 text-primary-strong" />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
