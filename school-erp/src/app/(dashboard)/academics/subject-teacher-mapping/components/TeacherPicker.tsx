'use client';

import { useMemo, useState } from 'react';
import { Check, ChevronsUpDown, UserPlus, X } from '@/components/icons';

import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import type { MappingStaff } from '@/features/academic-setup/teacher-mapping-types';

/**
 * One picker for every "who?" on this screen.
 *
 * There were three of these before — one in the grid, one in each drawer — and
 * they had already drifted: one searched names only, one filtered the assigned
 * people out of the list so you could not see who was already on the subject,
 * and all three invited the user to "Search Staff Name/Emp Id" while being
 * handed staff rows that carried no employee number at all. A school with two
 * teachers called Sunita Sharma could not tell them apart in any of them.
 *
 * The search value is built to include the employee number, the designation and
 * the department, because cmdk filters on `value` — which is what makes typing
 * "EMP014" or "science" find somebody.
 */
export function TeacherPicker({
  staff,
  value,
  onChange,
  placeholder = 'Assign teacher',
  emptyLabel = 'No staff found.',
  disabled,
  showEmployeeNo = false,
  /** Already on this subject in another role — offered, but marked. */
  taken = [],
  className,
  variant = 'outline',
}: {
  staff: MappingStaff[];
  value: string | null;
  onChange: (staffId: string | null) => void;
  placeholder?: string;
  emptyLabel?: string;
  disabled?: boolean;
  showEmployeeNo?: boolean;
  taken?: string[];
  className?: string;
  variant?: 'outline' | 'ghost' | 'dashed';
}) {
  const [open, setOpen] = useState(false);
  const selected = useMemo(
    () => staff.find((person) => person.id === value) ?? null,
    [staff, value],
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant={variant === 'dashed' ? 'ghost' : variant}
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className={cn(
            'h-8 w-full justify-between gap-1 px-2.5 text-xs font-normal',
            variant === 'dashed' && 'border border-dashed border-border hover:border-primary/50',
            !selected && 'text-muted-foreground',
            className,
          )}
        >
          <span className="truncate">
            {selected
              ? showEmployeeNo && selected.employee_no
                ? `${selected.name} · ${selected.employee_no}`
                : selected.name
              : placeholder}
          </span>
          <ChevronsUpDown className="size-3.5 shrink-0 opacity-50" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[280px] p-0" align="start">
        <Command
          filter={(itemValue, search) =>
            itemValue.toLowerCase().includes(search.toLowerCase()) ? 1 : 0
          }
        >
          <CommandInput placeholder="Name, employee no, department…" className="h-9" />
          <CommandList className="max-h-64">
            <CommandEmpty className="py-6 text-center text-sm text-muted-foreground">
              {emptyLabel}
            </CommandEmpty>
            <CommandGroup>
              {value && (
                <CommandItem
                  value="__clear__ remove clear none"
                  onSelect={() => {
                    onChange(null);
                    setOpen(false);
                  }}
                  className="gap-2 text-muted-foreground"
                >
                  <X className="size-3.5" aria-hidden />
                  Clear
                </CommandItem>
              )}
              {staff.map((person) => (
                <CommandItem
                  key={person.id}
                  value={[person.name, person.employee_no, person.designation, person.department]
                    .filter(Boolean)
                    .join(' ')}
                  onSelect={() => {
                    onChange(person.id === value ? null : person.id);
                    setOpen(false);
                  }}
                  className="gap-2"
                >
                  <Check
                    className={cn('size-3.5', person.id === value ? 'opacity-100' : 'opacity-0')}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{person.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {[person.employee_no, person.designation ?? person.department]
                        .filter(Boolean)
                        .join(' · ') || 'Staff'}
                    </span>
                  </span>
                  {taken.includes(person.id) && (
                    <span className="shrink-0 text-[11px] text-muted-foreground">on this subject</span>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/**
 * The same picker, adding one person to a list rather than replacing one.
 *
 * Kept apart from the single picker rather than folded into it with a `multi`
 * flag: the two have different empty states ("Assign teacher" against
 * "Add co-teacher"), and the multi one never shows a selection because the
 * chips beside it already do.
 */
export function AddTeacherButton({
  staff,
  onAdd,
  disabled,
  label = 'Add co-teacher',
  exclude = [],
}: {
  staff: MappingStaff[];
  onAdd: (staffId: string) => void;
  disabled?: boolean;
  label?: string;
  exclude?: string[];
}) {
  const [open, setOpen] = useState(false);
  const available = useMemo(
    () => staff.filter((person) => !exclude.includes(person.id)),
    [staff, exclude],
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          className="h-6 gap-1 rounded-full border border-dashed border-border px-2 text-xs font-normal text-muted-foreground hover:border-primary/50 hover:text-foreground"
        >
          <UserPlus className="size-3" aria-hidden />
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[280px] p-0" align="start">
        <Command
          filter={(itemValue, search) =>
            itemValue.toLowerCase().includes(search.toLowerCase()) ? 1 : 0
          }
        >
          <CommandInput placeholder="Name, employee no, department…" className="h-9" />
          <CommandList className="max-h-64">
            <CommandEmpty className="py-6 text-center text-sm text-muted-foreground">
              Everyone is already on this subject.
            </CommandEmpty>
            <CommandGroup>
              {available.map((person) => (
                <CommandItem
                  key={person.id}
                  value={[person.name, person.employee_no, person.designation, person.department]
                    .filter(Boolean)
                    .join(' ')}
                  onSelect={() => {
                    onAdd(person.id);
                    setOpen(false);
                  }}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{person.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {[person.employee_no, person.designation ?? person.department]
                        .filter(Boolean)
                        .join(' · ') || 'Staff'}
                    </span>
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/**
 * A named person on a row, with the way to take them off.
 *
 * `tone` is the one piece of colour this screen spends: the subject teacher is
 * the person whose name goes on the report card and whose register opens, and a
 * co-teacher is not. Drawn the same, they get confused, and the difference is
 * the difference between two people's access.
 */
export function TeacherChip({
  staff,
  onRemove,
  disabled,
  tone = 'primary',
  showEmployeeNo = false,
}: {
  staff: MappingStaff;
  onRemove?: () => void;
  disabled?: boolean;
  tone?: 'primary' | 'muted' | 'info';
  showEmployeeNo?: boolean;
}) {
  const tones = {
    primary: 'bg-primary-subtle text-primary-subtle-foreground ring-primary/20',
    muted: 'bg-muted text-muted-foreground ring-border',
    info: 'bg-info-subtle text-info-strong ring-info/25',
  } as const;

  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset',
        tones[tone],
      )}
    >
      <span className="truncate">
        {showEmployeeNo && staff.employee_no ? `${staff.name} · ${staff.employee_no}` : staff.name}
      </span>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          disabled={disabled}
          aria-label={`Remove ${staff.name}`}
          className="-mr-0.5 rounded-full p-0.5 opacity-60 transition-opacity hover:bg-background/60 hover:opacity-100 disabled:opacity-30"
        >
          <X className="size-3" aria-hidden />
        </button>
      )}
    </span>
  );
}
