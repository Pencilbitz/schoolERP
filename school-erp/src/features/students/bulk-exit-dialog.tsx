'use client';

import { Loader2, LogOut } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { notifyActionFailure } from '@/components/feedback/notice';
import { exitRollFor, initiateExitsBulk, type ExitCandidate } from '@/features/students/actions';
import type { ClassOption } from '@/features/students/student-filters';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

/**
 * Marking a group as leaving in one act.
 *
 * ── Why one date and one reason for all of them ────────────────────────────
 * That is what makes it one act. A class closing, a family of four moving city,
 * a batch finishing — all of them share the day and the sentence. Anything that
 * differs per child is the signal that these are separate requests, and the
 * register takes those one at a time already.
 *
 * ── Why this writes requests and nothing else ──────────────────────────────
 * Same as raising one: nobody comes off the roll here. Every child stays in
 * every class list and stays billable until a certificate is actually issued,
 * one at a time, by somebody looking at that child's balance. The dialog says
 * so, because "Mark as leaving" on thirty children sounds final and a clerk who
 * believes it is will not use it at all.
 */
export function BulkExitDialog({ classes }: { classes: ClassOption[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [className, setClassName] = useState('');
  const [sections, setSections] = useState<string[]>([]);
  const [loaded, setLoaded] = useState<{ key: string; roll: ExitCandidate[] }>({
    key: '',
    roll: [],
  });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [leavingDate, setLeavingDate] = useState(new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState('');
  const [pending, startTransition] = useTransition();

  const sectionOptions = classes.find((row) => row.name === className)?.sections ?? [];
  const rollKey = className ? `${className}|${sections.join(',')}` : '';
  const roll = loaded.key === rollKey ? loaded.roll : [];
  const loading = Boolean(className) && loaded.key !== rollKey;
  const available = roll.filter((student) => !student.inProgress);
  const chosen = available.filter((student) => picked.has(student.id));

  useEffect(() => {
    if (!open || !className) return;
    let live = true;
    void exitRollFor({ className, sections }).then((result) => {
      if (!live) return;
      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }
      setLoaded({ key: `${className}|${sections.join(',')}`, roll: result.data });
      // Nobody is ticked to begin with. A bulk letter is normally the whole
      // class; a bulk exit almost never is, and a dialog that arrives with
      // forty children pre-selected for removal is one wrong click from a
      // register nobody can unpick.
      setPicked(new Set());
    });
    return () => {
      live = false;
    };
  }, [open, className, sections]);

  function submit() {
    if (chosen.length === 0 || reason.trim().length < 3) return;
    startTransition(async () => {
      const result = await initiateExitsBulk({
        student_ids: chosen.map((student) => student.id),
        leaving_date: leavingDate,
        reason: reason.trim(),
      });

      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }

      toast.success(
        result.data.skipped > 0
          ? `${result.data.created} raised. ${result.data.skipped} already had an exit in progress.`
          : `${result.data.created} exit${result.data.created === 1 ? '' : 's'} raised.`,
      );
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setClassName('');
          setSections([]);
          setLoaded({ key: '', roll: [] });
          setPicked(new Set());
          setReason('');
        }
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <LogOut className="size-4" aria-hidden />
          Several at once
        </Button>
      </DialogTrigger>

      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Raise exits for several students</DialogTitle>
          <DialogDescription>
            This records the requests and nothing else. Everyone ticked stays on the roll, in every
            class list and billable, until a certificate is issued for them one at a time.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label>Class</Label>
              <Select
                value={className}
                onValueChange={(value) => {
                  setClassName(value);
                  setSections([]);
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Pick a class" />
                </SelectTrigger>
                <SelectContent>
                  {classes.map((row) => (
                    <SelectItem key={row.id} value={row.name}>
                      {row.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label>Sections</Label>
              <div className="flex flex-wrap items-center gap-3 rounded-md border border-input px-3 py-2">
                {sectionOptions.length === 0 ? (
                  <span className="text-sm text-muted-foreground">
                    {className ? 'This class has no sections.' : 'Pick a class first.'}
                  </span>
                ) : (
                  sectionOptions.map((section) => (
                    // Tick and text are siblings, never nested: Radix renders
                    // the Checkbox as a <button>, and a <label> wrapping one
                    // forwards each activation back into it until the tab
                    // stops answering. See `Tickable` in board-atoms.
                    <div
                      key={section.id}
                      className="flex items-center gap-1.5 text-sm"
                    >
                      <Checkbox
                        id={`bulk-exit-section-${section.id}`}
                        checked={sections.includes(section.name)}
                        onCheckedChange={(value) =>
                          setSections((current) =>
                            value === true
                              ? [...current, section.name]
                              : current.filter((name) => name !== section.name),
                          )
                        }
                      />
                      <label
                        htmlFor={`bulk-exit-section-${section.id}`}
                        className="cursor-pointer"
                      >
                        {section.name}
                      </label>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {className && (
            <div className="rounded-lg border border-border">
              <div className="flex items-center gap-3 border-b border-border p-2.5">
                <div className="flex items-center gap-2 text-sm">
                  <Checkbox
                    id="bulk-exit-everyone"
                    checked={
                      picked.size === available.length && available.length > 0
                    }
                    onCheckedChange={(value) =>
                      setPicked(
                        value === true
                          ? new Set(available.map((student) => student.id))
                          : new Set(),
                      )
                    }
                  />
                  <label htmlFor="bulk-exit-everyone" className="cursor-pointer">
                    Everyone in this class
                  </label>
                </div>
                <span className="text-sm text-muted-foreground">
                  {loading ? 'Reading the roll…' : `${chosen.length} of ${available.length} ticked`}
                </span>
              </div>

              <ul className="max-h-56 divide-y divide-border overflow-y-auto">
                {roll.map((student) => (
                  <li key={student.id}>
                    <div
                      className={cn(
                        'flex items-center gap-3 p-2.5',
                        student.inProgress
                          ? 'cursor-not-allowed opacity-60'
                          : 'hover:bg-accent/40',
                      )}
                    >
                      <Checkbox
                        id={`bulk-exit-student-${student.id}`}
                        checked={picked.has(student.id)}
                        disabled={student.inProgress}
                        onCheckedChange={(value) =>
                          setPicked((current) => {
                            const next = new Set(current);
                            if (value === true) next.add(student.id);
                            else next.delete(student.id);
                            return next;
                          })
                        }
                      />
                      <label
                        htmlFor={`bulk-exit-student-${student.id}`}
                        className={cn('min-w-0 flex-1', !student.inProgress && 'cursor-pointer')}
                      >
                        <span className="block truncate text-sm font-medium">{student.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {student.inProgress
                            ? 'An exit is already in progress'
                            : [student.admissionNo, student.classSection]
                                .filter(Boolean)
                                .join(' · ')}
                        </span>
                      </label>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="bulk-leaving-date">
                Last day at school<span className="text-destructive"> *</span>
              </Label>
              <Input
                id="bulk-leaving-date"
                type="date"
                value={leavingDate}
                onChange={(event) => setLeavingDate(event.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="bulk-reason">
                Reason<span className="text-destructive"> *</span>
              </Label>
              <Textarea
                id="bulk-reason"
                rows={2}
                maxLength={300}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="Batch completing Class X."
              />
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button
            onClick={submit}
            disabled={pending || chosen.length === 0 || reason.trim().length < 3}
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Raise {chosen.length > 0 ? chosen.length : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
