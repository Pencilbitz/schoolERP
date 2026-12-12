'use client';

import { useMemo, useState } from 'react';

import { Check, ChevronsUpDown, UserRoundX } from '@/components/icons';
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
import { PersonAvatar } from '@/features/leave/person-avatar';
import { cn } from '@/lib/utils';

export interface ManagerOption {
  id: string;
  name: string;
  employeeNo: string | null;
  department: string | null;
}

/**
 * Choosing who somebody reports to.
 *
 * A search box rather than a `<select>`, because the list is every active
 * employee — a hundred-odd names in a school of any size, which is the length
 * at which a native dropdown becomes a scroll rather than a choice. The whole
 * list is already in the browser (the roster this screen renders), so filtering
 * is local and there is no request behind a keystroke.
 *
 * `excludeId` takes the person being mapped out of their own manager list: the
 * database refuses that write, and offering a name that cannot be chosen is a
 * worse way to say so than not offering it.
 */
export function ManagerPicker({
  managers,
  value,
  onChange,
  excludeId,
  allowNone = true,
  placeholder = 'Choose a manager',
  emptyLabel,
  disabled,
  className,
}: {
  managers: ManagerOption[];
  value: string | null;
  onChange: (id: string | null) => void;
  excludeId?: string;
  /** Offer "Reports to nobody" — the answer for a principal, and the unmapping. */
  allowNone?: boolean;
  placeholder?: string;
  /**
   * What an empty picker says, when "reports to nobody" is not what it means
   * yet — a dialog whose manager field is waiting on a department above it
   * would otherwise read as a deliberate choice of nobody.
   */
  emptyLabel?: string;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);

  const options = useMemo(
    () => managers.filter((row) => row.id !== excludeId),
    [managers, excludeId],
  );
  const chosen = options.find((row) => row.id === value) ?? null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className={cn('h-auto w-full justify-between gap-2 py-2 font-normal', className)}
        >
          {chosen ? (
            <span className="flex min-w-0 items-center gap-2">
              <PersonAvatar name={chosen.name} className="size-6 text-[0.625rem]" />
              <span className="min-w-0 text-left">
                <span className="block truncate text-sm font-medium">{chosen.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {chosen.employeeNo ?? 'No employee number'}
                  {chosen.department ? ` · ${chosen.department}` : ''}
                </span>
              </span>
            </span>
          ) : (
            <span className="flex items-center gap-2 text-muted-foreground">
              <UserRoundX className="size-4 shrink-0" aria-hidden />
              {emptyLabel ?? (allowNone ? 'Reports to nobody' : placeholder)}
            </span>
          )}
          <ChevronsUpDown className="size-4 shrink-0 opacity-50" aria-hidden />
        </Button>
      </PopoverTrigger>

      <PopoverContent
        className="w-(--radix-popover-trigger-width) p-0"
        align="start"
      >
        <Command>
          <CommandInput placeholder="Search by name or number…" />
          <CommandList>
            <CommandEmpty>Nobody active matches that.</CommandEmpty>

            {allowNone && (
              <CommandGroup>
                <CommandItem
                  value="reports to nobody none clear"
                  onSelect={() => {
                    onChange(null);
                    setOpen(false);
                  }}
                >
                  <UserRoundX className="size-4 text-muted-foreground" aria-hidden />
                  <span className="flex-1">Reports to nobody</span>
                  {value === null && <Check className="size-4" aria-hidden />}
                </CommandItem>
              </CommandGroup>
            )}

            <CommandGroup heading="Active staff">
              {options.map((row) => (
                <CommandItem
                  // Searched on, not shown: cmdk matches against this string, so
                  // the employee number has to be in it for a school that knows
                  // its people by number rather than by name.
                  key={row.id}
                  value={`${row.name} ${row.employeeNo ?? ''} ${row.department ?? ''}`}
                  onSelect={() => {
                    onChange(row.id);
                    setOpen(false);
                  }}
                >
                  <PersonAvatar name={row.name} className="size-6 text-[0.625rem]" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">{row.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {row.employeeNo ?? 'No employee number'}
                      {row.department ? ` · ${row.department}` : ''}
                    </p>
                  </div>
                  {value === row.id && <Check className="size-4 shrink-0" aria-hidden />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
