'use client';

import { Loader2, Search, UserRound, X } from '@/components/icon-set';
import { useEffect, useState } from 'react';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Label } from '@/components/ui/label';
import { searchStudentsForHealth, type HealthStudent } from '@/features/health/actions';
import { initials } from '@/lib/format';

/**
 * "Which child is this about?" — the one field the clinic's forms need that the
 * student file's forms do not.
 *
 * A health form opened from a child's record already knows the answer, so this
 * renders nothing there: every dialog in this module takes an optional
 * `student`, and when the caller supplies one the field disappears rather than
 * asking a question that has already been answered. That is what lets one form
 * serve both places instead of two forms drifting apart.
 *
 * Search rather than a dropdown, because a school with 1,800 children on the
 * roll cannot be a `<select>`, and because the nurse knows the name — not the
 * class, not the admission number, not the position in a list.
 */
export function StudentField({
  student,
  onChange,
  disabled,
}: {
  student: HealthStudent | null;
  onChange: (student: HealthStudent | null) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="space-y-1.5">
      <Label>
        Student<span className="text-destructive"> *</span>
      </Label>

      {student ? (
        <div className="flex items-center gap-3 rounded-md border border-border px-3 py-2">
          <Avatar size="sm">
            <AvatarFallback>{initials(student.fullName)}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{student.fullName}</p>
            <p className="truncate text-xs text-muted-foreground">
              {student.admissionNo ?? 'No admission number'}
              {' · '}
              {[student.className, student.section].filter(Boolean).join(' — ') || 'No class'}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={() => onChange(null)}
            aria-label="Choose a different student"
          >
            <X className="size-4" aria-hidden />
          </Button>
        </div>
      ) : (
        <Button
          type="button"
          variant="outline"
          className="w-full justify-start font-normal text-muted-foreground"
          disabled={disabled}
          onClick={() => setOpen(true)}
        >
          <UserRound className="size-4" aria-hidden />
          Search for a student…
        </Button>
      )}

      <StudentSearchDialog
        open={open}
        onOpenChange={setOpen}
        onPick={(picked) => {
          onChange(picked);
          setOpen(false);
        }}
      />
    </div>
  );
}

/**
 * The search itself. Modelled on `features/discipline/student-picker.tsx` —
 * one pick per open, debounced, two characters before anything is asked of the
 * server. Kept as its own component in this module rather than imported from
 * Discipline: the two happen to look alike today, and a shared component named
 * after one module is how it stops being safe to change either.
 */
function StudentSearchDialog({
  open,
  onOpenChange,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (student: HealthStudent) => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<HealthStudent[]>([]);
  const [loading, setLoading] = useState(false);

  const trimmed = query.trim();
  const active = trimmed.length >= 2;

  useEffect(() => {
    // No clearing here: `visible` below derives from `active`, so a query that
    // shrinks back under two characters shows nothing without a second render.
    if (!active) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      const result = await searchStudentsForHealth(trimmed);
      // The reader may have typed on while this was in flight; a slower earlier
      // query must not overwrite a faster later one's results.
      if (!cancelled) {
        setResults(result.ok ? result.data : []);
        setLoading(false);
      }
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmed, active]);

  const visible = active ? results : [];
  const busy = active && loading;

  return (
    <CommandDialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) setQuery('');
      }}
      title="Find a student"
      description="Search by name or admission number"
      commandProps={{ shouldFilter: false }}
    >
      <CommandInput placeholder="Search by name or admission number…" value={query} onValueChange={setQuery} />
      <CommandList>
        {busy && (
          <div className="flex items-center justify-center py-6">
            <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />
          </div>
        )}
        {!busy && active && visible.length === 0 && (
          <CommandEmpty>No student on the roll matches &ldquo;{trimmed}&rdquo;.</CommandEmpty>
        )}
        {!busy && !active && (
          <div className="flex items-center gap-2 px-4 py-6 text-sm text-muted-foreground">
            <Search className="size-4 shrink-0" aria-hidden />
            Type at least two characters.
          </div>
        )}
        {!busy && visible.length > 0 && (
          <CommandGroup heading="Students">
            {visible.map((student) => (
              <CommandItem key={student.id} value={student.id} onSelect={() => onPick(student)}>
                <Avatar size="sm">
                  <AvatarFallback>{initials(student.fullName)}</AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <p className="truncate">{student.fullName}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {student.admissionNo ?? 'No admission number'}
                    {' · '}
                    {[student.className, student.section].filter(Boolean).join(' — ') || 'No class'}
                  </p>
                </div>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </CommandDialog>
  );
}
