'use client';

import { FileText, Loader2, LogOut, Search, X } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  initiateExit,
  searchExitCandidates,
  type ExitCandidate,
} from '@/features/students/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { initials } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * Starting the exit process.
 *
 * ── Why this writes nothing except a request ────────────────────────────────
 * A parent asking about leaving is not a child who has left. The student stays
 * on the roll, in every class list and billable, until the certificate is
 * actually issued — because they are still at school on Monday.
 *
 * The dialog says so, because "Initiate exit" sounds final and a clerk who
 * believes it is will not open it at all.
 *
 * ── Why the student is optional ─────────────────────────────────────────────
 * Opened from a child's file, it already knows who. Opened from the exits
 * register, it asks — by name or admission number, because that is what the
 * parent at the counter says. One dialog serving both is what keeps the two
 * ways in from drifting apart.
 */
export function InitiateExitDialog({
  studentId,
  studentName,
}: {
  studentId?: string;
  studentName?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  const fixed = studentId ? { id: studentId, name: studentName ?? 'this student' } : null;
  const [picked, setPicked] = useState<ExitCandidate | null>(null);
  const student = fixed ?? (picked ? { id: picked.id, name: picked.name } : null);

  const [leavingDate, setLeavingDate] = useState(new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState('');
  const [destination, setDestination] = useState('');

  function reset() {
    setReason('');
    setDestination('');
    setPicked(null);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        {fixed ? (
          <Button size="sm" variant="outline">
            <LogOut className="size-4" aria-hidden />
            Initiate exit
          </Button>
        ) : (
          <Button size="sm">
            <FileText className="size-4" aria-hidden />
            Initiate TC
          </Button>
        )}
      </DialogTrigger>

      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {fixed ? `Start the exit process for ${fixed.name}` : 'Initiate a transfer certificate'}
          </DialogTitle>
          <DialogDescription>
            This records the request and nothing else. {student?.name ?? 'The student'} stays on
            the roll, in every class list and billable, until a transfer certificate is issued —
            which is a separate act, after somebody has approved this.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          {!fixed && (
            <ExitStudentField picked={picked} onChange={setPicked} disabled={pending} />
          )}

          <div className="space-y-1.5">
            <Label htmlFor="leaving-date">
              Last day at school<span className="text-destructive"> *</span>
            </Label>
            <input
              id="leaving-date"
              type="date"
              value={leavingDate}
              onChange={(event) => setLeavingDate(event.target.value)}
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
            />
            <p className="text-xs text-muted-foreground">
              The day they stop attending, which is rarely today.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="exit-reason">
              Reason<span className="text-destructive"> *</span>
            </Label>
            <Textarea
              id="exit-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={2}
              maxLength={300}
              placeholder="Family relocating to Bengaluru."
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="exit-destination">Moving to (optional)</Label>
            <input
              id="exit-destination"
              value={destination}
              onChange={(event) => setDestination(event.target.value)}
              maxLength={160}
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button
            disabled={pending || !student || reason.trim().length < 3 || !leavingDate}
            onClick={() => {
              if (!student) return;
              startTransition(async () => {
                const done = toastResult(
                  await initiateExit({
                    student_id: student.id,
                    leaving_date: leavingDate,
                    reason: reason.trim(),
                    destination: destination.trim(),
                  }),
                  'Exit started — it now needs approving.',
                );
                if (done) {
                  setOpen(false);
                  reset();
                  router.refresh();
                }
              });
            }}
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Start the exit
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * "Which child?" — inline rather than a second dialog stacked on this one.
 *
 * Search, not a dropdown: a school with 1,800 children cannot be a `<select>`,
 * and the clerk knows the name, not the position in a list. Children already
 * part-way out are listed and greyed with the reason, never silently missing —
 * a search that finds nobody reads as a spelling mistake, not as "there is
 * already an exit for her".
 */
function ExitStudentField({
  picked,
  onChange,
  disabled,
}: {
  picked: ExitCandidate | null;
  onChange: (student: ExitCandidate | null) => void;
  disabled?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ExitCandidate[]>([]);
  const [loading, setLoading] = useState(false);

  const trimmed = query.trim();
  const active = trimmed.length >= 2;

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      const result = await searchExitCandidates(trimmed);
      // A slower earlier query must not overwrite a faster later one.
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

  if (picked) {
    return (
      <div className="space-y-1.5">
        <Label>
          Student<span className="text-destructive"> *</span>
        </Label>
        <div className="flex items-center gap-3 rounded-md border border-border px-3 py-2">
          <Avatar size="sm">
            <AvatarFallback>{initials(picked.name)}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{picked.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {[picked.admissionNo ?? 'No admission number', picked.classSection ?? 'No class'].join(
                ' · ',
              )}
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
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <Label htmlFor="exit-student-search">
        Student<span className="text-destructive"> *</span>
      </Label>
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          id="exit-student-search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search by name or admission number…"
          autoComplete="off"
          disabled={disabled}
          className="pl-8"
        />
        {active && loading && (
          <Loader2
            className="absolute right-2.5 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground"
            aria-hidden
          />
        )}
      </div>

      {!active ? (
        <p className="text-xs text-muted-foreground">Type at least two characters.</p>
      ) : !loading && visible.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No student on the roll matches &ldquo;{trimmed}&rdquo;.
        </p>
      ) : (
        visible.length > 0 && (
          <ul className="max-h-56 divide-y divide-border overflow-y-auto rounded-md border border-border">
            {visible.map((student) => (
              <li key={student.id}>
                <button
                  type="button"
                  disabled={student.inProgress || disabled}
                  onClick={() => {
                    onChange(student);
                    setQuery('');
                  }}
                  className={cn(
                    'flex w-full items-center gap-3 p-2.5 text-left',
                    student.inProgress ? 'cursor-not-allowed opacity-60' : 'hover:bg-accent/40',
                  )}
                >
                  <Avatar size="sm">
                    <AvatarFallback>{initials(student.name)}</AvatarFallback>
                  </Avatar>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{student.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {student.inProgress
                        ? 'An exit is already in progress'
                        : [student.admissionNo, student.classSection].filter(Boolean).join(' · ') ||
                          'No class'}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )
      )}
    </div>
  );
}
