'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, CalendarDays, Copy, Loader2 } from '@/components/icons';
import { toast } from 'sonner';

import { Tickable } from '@/components/shared/board-atoms';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { notifyActionFailure } from '@/components/feedback/notice';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';
import { copyMappingFromYear } from '@/features/academic-setup/teacher-mapping-actions';
import type { CopyYearMappingReport } from '@/features/academic-setup/teacher-mapping-schema';
import type { MappingWorkspace } from '@/features/academic-setup/teacher-mapping-types';

/**
 * Last year's mapping, as this year's starting point.
 *
 * Scoping this screen to one academic year made a new year correct and empty —
 * and a school rolling over would otherwise have had to allocate every subject
 * to every class again and re-staff all of it, a day's work reproducing
 * something the database already knew. Without this dialog, the scoping is a
 * regression dressed as a fix.
 *
 * ── Why the preview comes from the server ─────────────────────────────────
 * The classes of the OTHER year are not on this screen — it only ever loads one
 * year — so the browser cannot work out what a copy would do. Rather than load a
 * second year's worth of data just to guess, the same action runs with
 * `dry_run` and reports what it would write. The preview is therefore produced
 * by the code that applies it and cannot drift from it, which is the failure mode
 * a hand-written preview always eventually has.
 */
export function CopyYearDialog({
  open,
  onOpenChange,
  data,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: MappingWorkspace;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [checking, setChecking] = useState(false);

  const others = data.years.filter((year) => year.id !== data.year?.id && year.classes > 0);

  const [fromId, setFromId] = useState(others[0]?.id ?? '');
  const [includeTeachers, setIncludeTeachers] = useState(true);
  const [includeClassTeachers, setIncludeClassTeachers] = useState(true);
  const [report, setReport] = useState<CopyYearMappingReport | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const preview = useCallback(
    async (
      source: string,
      teachers: boolean,
      classTeachers: boolean,
    ) => {
      if (!source) return;
      setChecking(true);
      setProblem(null);
      const result = await copyMappingFromYear({
        from_session_id: source,
        include_teachers: teachers,
        include_class_teachers: classTeachers,
        dry_run: true,
      });
      setChecking(false);
      if (result.ok) {
        setReport(result.data);
      } else {
        setReport(null);
        setProblem(result.error);
      }
    },
    [],
  );

  /**
   * Re-previewed whenever the answer would change.
   *
   * The two ticks change what is counted, not merely what is written, so a panel
   * that only refreshed on the year would show "128 teacher assignments" beside
   * an unticked box. `void` because an effect may not return a promise.
   */
  useEffect(() => {
    /* The server IS the external system here: what a copy would write cannot be
       known while rendering, because the other year's classes are not on this
       screen. This is the subscribe-to-an-external-store case the rule exists to
       allow, the same shape `status-lookup.tsx` and `application-page.tsx` use. */
    // eslint-disable-next-line react-hooks/set-state-in-effect -- see above
    void preview(fromId, includeTeachers, includeClassTeachers);
  }, [preview, fromId, includeTeachers, includeClassTeachers]);

  const sourceName = others.find((year) => year.id === fromId)?.name ?? 'that year';
  const nothing =
    report !== null &&
    report.allocations === 0 &&
    report.teacherLinks === 0 &&
    report.classTeachers === 0;

  const submit = () => {
    startTransition(async () => {
      const result = await copyMappingFromYear({
        from_session_id: fromId,
        include_teachers: includeTeachers,
        include_class_teachers: includeClassTeachers,
        dry_run: false,
      });

      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }

      const { allocations, teacherLinks, classTeachers, skippedAllocations } = result.data;
      toast.success(
        `${allocations} allocation${allocations === 1 ? '' : 's'}, ${teacherLinks} teacher ` +
          `assignment${teacherLinks === 1 ? '' : 's'} and ${classTeachers} class teacher` +
          `${classTeachers === 1 ? '' : 's'} copied from ${sourceName}` +
          (skippedAllocations > 0 ? ` — ${skippedAllocations} already existed` : ''),
      );
      router.refresh();
      onOpenChange(false);
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="shrink-0 px-6 py-4 text-left" icon={Copy}>
          <DialogTitle>
            Copy a mapping from another year
          </DialogTitle>
          <DialogDescription>
            Bring another year&apos;s subject allocations — and optionally its staffing — into{' '}
            {data.year?.name ?? 'this year'}. Nothing already here is overwritten.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {others.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
              This school has no other academic year with classes in it, so there is nothing to copy
              from.
            </p>
          ) : (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="copy-from">Copy from</Label>
                <Select value={fromId} onValueChange={setFromId}>
                  <SelectTrigger id="copy-from" className="w-full">
                    {/* The label is passed through as children: Radix only fills
                        `SelectValue` from a mounted `SelectItem`, and they live
                        inside `SelectContent`, unmounted until first opened. */}
                    <SelectValue>{sourceName}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {others.map((year) => (
                      <SelectItem key={year.id} value={year.id}>
                        {year.name} — {year.classes} class{year.classes === 1 ? '' : 'es'}
                        {year.isActive ? ' · current' : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1 rounded-lg border border-border p-2">
                <Tickable on={includeTeachers} onToggle={() => setIncludeTeachers((on) => !on)}>
                  <span>
                    Copy the subject teachers too
                    <span className="block text-xs text-muted-foreground">
                      Anyone who has since left the school is skipped and named below
                    </span>
                  </span>
                </Tickable>
                <Tickable
                  on={includeClassTeachers}
                  onToggle={() => setIncludeClassTeachers((on) => !on)}
                >
                  <span>
                    Copy the class teachers too
                    <span className="block text-xs text-muted-foreground">
                      Only onto sections that do not have one yet
                    </span>
                  </span>
                </Tickable>
              </div>

              {/* ---- What would happen -------------------------------------- */}
              <div className="space-y-3 rounded-lg border border-border bg-surface/40 p-4">
                <p className="flex items-center gap-2 text-sm font-semibold">
                  <CalendarDays className="size-4 text-muted-foreground" aria-hidden />
                  What this would do
                  {checking && (
                    <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-hidden />
                  )}
                </p>

                {problem && <p className="text-sm text-destructive">{problem}</p>}

                {report && (
                  <>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <Count value={report.matchedClasses} label="classes matched" />
                      <Count value={report.allocations} label="allocations added" tone="primary" />
                      <Count
                        value={report.teacherLinks}
                        label="teachers assigned"
                        tone={includeTeachers ? 'primary' : 'muted'}
                      />
                      <Count
                        value={report.classTeachers}
                        label="class teachers set"
                        tone={includeClassTeachers ? 'primary' : 'muted'}
                      />
                    </div>

                    {/* The skips are the reassurance, not a footnote: "nothing
                        already here is overwritten" is a promise, and this is the
                        number that shows it was kept. */}
                    {(report.skippedAllocations > 0 || report.skippedClassTeachers > 0) && (
                      <p className="text-xs text-muted-foreground">
                        {report.skippedAllocations > 0 &&
                          `${report.skippedAllocations} allocation${report.skippedAllocations === 1 ? '' : 's'} already here and left alone`}
                        {report.skippedAllocations > 0 && report.skippedClassTeachers > 0 && ' · '}
                        {report.skippedClassTeachers > 0 &&
                          `${report.skippedClassTeachers} section${report.skippedClassTeachers === 1 ? '' : 's'} already has a class teacher`}
                      </p>
                    )}

                    {report.unmatchedClasses.length > 0 && (
                      <p className="flex items-start gap-2 rounded-md bg-warning-subtle/40 px-2.5 py-2 text-xs text-warning-foreground">
                        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                        <span>
                          {/* Named, not counted: a school that renamed Grade 6 to
                              Class VI needs to know WHICH classes were skipped —
                              that is the whole repair. */}
                          No class of the same name in {data.year?.name ?? 'this year'} for{' '}
                          {report.unmatchedClasses.slice(0, 6).join(', ')}
                          {report.unmatchedClasses.length > 6 &&
                            ` and ${report.unmatchedClasses.length - 6} more`}
                          . Classes are matched by name, so rename or create them first if those
                          should be copied.
                        </span>
                      </p>
                    )}

                    {report.missingSections.length > 0 && (
                      <p className="flex items-start gap-2 rounded-md bg-warning-subtle/40 px-2.5 py-2 text-xs text-warning-foreground">
                        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                        <span>
                          {/* The arithmetic that would otherwise look like a
                              half-failed copy: a class with six subjects, five of
                              them a section's, copies as one row into a class
                              nobody has split yet. */}
                          {report.missingSections.slice(0, 6).join(', ')}
                          {report.missingSections.length > 6 &&
                            ` and ${report.missingSections.length - 6} more`}{' '}
                          {report.missingSections.length === 1 ? 'is a section' : 'are sections'}{' '}
                          {data.year?.name ?? 'this year'} does not have, so the subjects taught
                          there are not copied. Create the sections and run this again.
                        </span>
                      </p>
                    )}

                    {report.goneStaff.length > 0 && (
                      <p className="text-xs text-muted-foreground">
                        Not on the staff list any more, so their subjects come across unstaffed:{' '}
                        {report.goneStaff.slice(0, 5).join(', ')}
                        {report.goneStaff.length > 5 && ` and ${report.goneStaff.length - 5} more`}.
                      </p>
                    )}

                    {nothing && (
                      <p className="text-sm text-muted-foreground">
                        {report.matchedClasses === 0
                          ? 'No class in that year has a class of the same name in this one.'
                          : 'Everything in that year is already in this one.'}
                      </p>
                    )}
                  </>
                )}
              </div>
            </>
          )}
        </div>

        <DialogFooter className="shrink-0 items-center justify-end gap-2 border-t border-border px-6 py-4">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button
            onClick={submit}
            disabled={!fromId || pending || checking || nothing || !data.canEdit}
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Copy into {data.year?.name ?? 'this year'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Count({
  value,
  label,
  tone = 'muted',
}: {
  value: number;
  label: string;
  tone?: 'primary' | 'muted';
}) {
  return (
    <div>
      <p
        className={cn(
          'text-xl font-semibold tabular-nums',
          tone === 'primary' && value > 0 ? 'text-primary-strong' : 'text-foreground',
        )}
      >
        {value}
      </p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}
