'use client';

import { Loader2, Search } from '@/components/icon-set';
import { useEffect, useState } from 'react';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import type { ActionResult } from '@/lib/actions/types';
import { initials } from '@/lib/format';

export interface DisciplineStudent {
  id: string;
  fullName: string;
  admissionNo: string | null;
  className: string | null;
  section: string | null;
}

/**
 * Search-by-name picker for tagging students to an incident. Modeled on
 * `@/features/chat/contact-picker.tsx`'s `ContactPicker` — one pick per open,
 * the caller accumulates the chip list and passes already-picked ids back in
 * via `excludeIds`, same as `new-group-dialog.tsx` does for chat members.
 */
export function StudentPicker({
  open,
  onOpenChange,
  searchStudents,
  onPick,
  excludeIds,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  searchStudents: (query: string) => Promise<ActionResult<DisciplineStudent[]>>;
  onPick: (student: DisciplineStudent) => void;
  excludeIds?: string[];
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<DisciplineStudent[]>([]);
  const [loading, setLoading] = useState(false);

  const trimmed = query.trim();
  const active = trimmed.length >= 2;

  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      const result = await searchStudents(trimmed);
      setResults(result.ok ? result.data : []);
      setLoading(false);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [trimmed, active, searchStudents]);

  const visible = (active ? results : []).filter((student) => !excludeIds?.includes(student.id));
  const busy = active && loading;

  return (
    <CommandDialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) setQuery('');
      }}
      title="Add student"
      description="Search students by name or admission number"
      commandProps={{ shouldFilter: false }}
    >
      <CommandInput placeholder="Search by name…" value={query} onValueChange={setQuery} />
      <CommandList>
        {busy && (
          <div className="flex items-center justify-center py-6">
            <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />
          </div>
        )}
        {!busy && active && visible.length === 0 && (
          <CommandEmpty>No student matches “{trimmed}”.</CommandEmpty>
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
                    {[student.className, student.section].filter(Boolean).join(' - ') || 'No class'}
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
