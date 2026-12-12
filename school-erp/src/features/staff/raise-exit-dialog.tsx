'use client';

import { Loader2, LogOut, Search } from '@/components/icons';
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
import { notifyActionFailure } from '@/components/feedback/notice';
import { findStaffCandidates, type StaffCandidate } from '@/features/staff/letter-actions';
import { initiateStaffExit } from '@/features/staff/exit-actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

/**
 * Recording that somebody has resigned.
 *
 * ── Why this writes a request and nothing else ─────────────────────────────
 * A resignation is not a departure. The person serving notice is on the
 * timetable tomorrow, in the staffroom, and on payroll — and stays there until
 * somebody relieves them on their last day, which is a separate act in the
 * register. The dialog says so, because "Raise a resignation" sounds final and
 * a clerk who believes it is will not open it at all.
 *
 * ── Why one at a time ──────────────────────────────────────────────────────
 * There is no bulk here, unlike the children's exits. A class finishing is one
 * act with one date; three teachers leaving in a term is three separate
 * decisions with three notice periods, and a dialog that took them together
 * would be inviting somebody to give them all the same last day.
 */
export function RaiseStaffExitDialog({ person = null }: { person?: StaffCandidate | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');
  const [results, setResults] = useState<StaffCandidate[]>([]);
  const [chosen, setChosen] = useState<StaffCandidate | null>(person);
  const [lastDay, setLastDay] = useState('');
  const [reason, setReason] = useState('');
  const [destination, setDestination] = useState('');
  const [searching, setSearching] = useState(false);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(async () => {
      if (term.trim().length < 2) {
        setResults([]);
        return;
      }
      setSearching(true);
      const result = await findStaffCandidates({ q: term.trim(), department: null });
      setSearching(false);
      setResults(result.ok ? result.data : []);
      if (!result.ok) notifyActionFailure(result);
    }, 300);

    return () => clearTimeout(timer);
  }, [term, open]);

  function submit() {
    if (!chosen || !lastDay || reason.trim().length < 3) return;
    startTransition(async () => {
      const result = await initiateStaffExit({
        staff_id: chosen.id,
        last_working_day: lastDay,
        reason: reason.trim(),
        destination: destination.trim(),
      });

      if (toastResult(result, `Recorded. ${chosen.name} stays on the staff until relieved.`)) {
        setOpen(false);
        setChosen(person);
        setTerm('');
        setReason('');
        setDestination('');
        router.refresh();
      }
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          // Back to whoever this dialog was opened for. On the register that is
          // nobody, and the search box returns; on a record it is that person,
          // who is the only one the button on their page can mean.
          setChosen(person);
          setTerm('');
          setResults([]);
          setReason('');
          setDestination('');
        }
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant={person ? 'outline' : 'default'}>
          <LogOut className="size-4" aria-hidden />
          {person ? 'Resignation' : 'Raise a resignation'}
        </Button>
      </DialogTrigger>

      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Record a resignation</DialogTitle>
          <DialogDescription>
            This records the request and nothing else. They stay on the staff, on the timetable and
            on payroll until somebody relieves them — which is a separate step, on their last day.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="exit-staff-search">
              Who is leaving<span className="text-destructive"> *</span>
            </Label>
            {chosen ? (
              <div className="flex items-center gap-3 rounded-lg border border-primary/40 bg-primary/5 p-3">
                <Avatar className="size-9">
                  <AvatarFallback className="text-xs">
                    {chosen.name
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((part) => part.charAt(0).toUpperCase())
                      .join('')}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{chosen.name}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {[chosen.employeeNo, chosen.role].filter(Boolean).join(' · ') || '—'}
                  </p>
                </div>
                {!person && (
                  <Button variant="ghost" size="sm" onClick={() => setChosen(null)}>
                    Change
                  </Button>
                )}
              </div>
            ) : (
              <>
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground"
                    aria-hidden
                  />
                  <Input
                    id="exit-staff-search"
                    className="pl-8"
                    value={term}
                    placeholder="Name or employee number"
                    onChange={(event) => setTerm(event.target.value)}
                  />
                </div>

                <div className="max-h-40 overflow-y-auto rounded-lg border border-border">
                  {searching ? (
                    <p className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
                      <Loader2 className="size-4 animate-spin" aria-hidden /> Searching…
                    </p>
                  ) : results.length === 0 ? (
                    <p className="p-3 text-sm text-muted-foreground">
                      {term.trim().length >= 2
                        ? 'Nobody on the staff matches.'
                        : 'Type a name or an employee number.'}
                    </p>
                  ) : (
                    <ul className="divide-y divide-border">
                      {results.map((person) => (
                        <li key={person.id}>
                          <button
                            type="button"
                            className="w-full p-2.5 text-left text-sm transition-colors hover:bg-accent/40"
                            onClick={() => setChosen(person)}
                          >
                            <span className="block truncate font-medium">{person.name}</span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {[person.employeeNo, person.role].filter(Boolean).join(' · ') || '—'}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="last-working-day">
                Last working day<span className="text-destructive"> *</span>
              </Label>
              <Input
                id="last-working-day"
                type="date"
                value={lastDay}
                onChange={(event) => setLastDay(event.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="exit-destination">Going to</Label>
              <Input
                id="exit-destination"
                value={destination}
                maxLength={160}
                placeholder="Another school, higher study, retirement…"
                onChange={(event) => setDestination(event.target.value)}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="exit-reason">
              Reason<span className="text-destructive"> *</span>
            </Label>
            <Textarea
              id="exit-reason"
              rows={2}
              maxLength={300}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Relocating with family."
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button
            onClick={submit}
            disabled={pending || !chosen || !lastDay || reason.trim().length < 3}
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Record it
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
