'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Search } from '@/components/icons';
import { toast } from 'sonner';

import { Tickable } from '@/components/shared/board-atoms';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { notifyActionFailure } from '@/components/feedback/notice';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';
import { allocateSubjects } from '@/features/academic-setup/teacher-mapping-actions';
import type { MappingWorkspace } from '@/features/academic-setup/teacher-mapping-types';

/**
 * Giving a class its subjects, from the screen that maps them.
 *
 * This is the answer to the commonest way this screen looked broken: a school
 * creates its subject list, opens Subject Teacher Mapping, and finds nothing —
 * because a subject is not mappable until a class teaches it, and that
 * allocation lived on a different screen entirely, one row at a time. A senior
 * class with fourteen subjects across three sections is forty-two visits to
 * that dialog. Here it is one.
 *
 * ── Whole class or section by section ─────────────────────────────────────
 * The choice is not cosmetic and the wording says what it does: a whole-class
 * allocation is ONE row with ONE set of teachers covering every section, which
 * is right for the subject the whole grade takes together and wrong the moment
 * 6A and 6B have different teachers. Section allocations are separate rows and
 * can be staffed independently.
 */
export function AllocateSubjectsDialog({
  open,
  onOpenChange,
  data,
  presetClassId,
  presetSubjectIds,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: MappingWorkspace;
  presetClassId?: string;
  /**
   * Opened from a subject that no class teaches, so that subject arrives ticked
   * and the only question left is which class.
   */
  presetSubjectIds?: string[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [classId, setClassId] = useState(presetClassId ?? '');
  const [scope, setScope] = useState<'whole' | 'sections'>('whole');
  const [sectionIds, setSectionIds] = useState<string[]>([]);
  const [subjectIds, setSubjectIds] = useState<string[]>(presetSubjectIds ?? []);
  const [search, setSearch] = useState('');
  const [isElective, setIsElective] = useState(false);
  const [periods, setPeriods] = useState('0');

  const sections = useMemo(
    () => data.sections.filter((section) => section.class_id === classId),
    [data.sections, classId],
  );

  /**
   * Which subjects this class already has, for the target being chosen.
   *
   * A subject already allocated is shown ticked and disabled rather than
   * hidden: "why is Physics not in the list" is a worse question than seeing it
   * greyed with the reason beside it.
   */
  const alreadyAllocated = useMemo(() => {
    const targets = scope === 'sections' ? sectionIds : [null];
    const taken = new Set<string>();
    for (const allocation of data.allocations) {
      if (allocation.class_id !== classId) continue;
      for (const target of targets) {
        if ((allocation.section_id ?? null) === target) taken.add(allocation.subject_id);
      }
    }
    return taken;
  }, [data.allocations, classId, scope, sectionIds]);

  const subjects = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return data.subjects
      .filter((subject) => subject.is_active)
      .filter(
        (subject) =>
          !needle ||
          subject.name.toLowerCase().includes(needle) ||
          (subject.code ?? '').toLowerCase().includes(needle),
      );
  }, [data.subjects, search]);

  const targetCount = scope === 'sections' ? sectionIds.length : 1;
  const newRows = subjectIds.filter((id) => !alreadyAllocated.has(id)).length * targetCount;

  const ready =
    Boolean(classId) &&
    subjectIds.length > 0 &&
    (scope === 'whole' || sectionIds.length > 0) &&
    !pending;

  const submit = () => {
    startTransition(async () => {
      const result = await allocateSubjects({
        class_id: classId,
        section_ids: scope === 'sections' ? sectionIds : [],
        subject_ids: subjectIds,
        is_elective: isElective,
        weekly_periods: Number(periods) || 0,
      });

      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }

      toast.success(
        result.data.created === 0
          ? 'Every one of those was already allocated'
          : `${result.data.created} subject allocation${result.data.created === 1 ? '' : 's'} added` +
              (result.data.skipped > 0 ? ` — ${result.data.skipped} already existed` : ''),
      );
      router.refresh();
      onOpenChange(false);
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="shrink-0 px-6 py-4 text-left">
          <DialogTitle>Allocate subjects to a class</DialogTitle>
          <DialogDescription>
            A subject becomes mappable once a class teaches it. Teachers are assigned afterwards, on
            this screen. The allocation is filed under{' '}
            {/* Named, because the class list is already scoped to it — a school
                that has switched year in the header must not have to infer which
                year they are about to allocate into. */}
            <strong>{data.year?.name ?? 'the selected academic year'}</strong>.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="allocate-class">Class</Label>
              <Select value={classId} onValueChange={setClassId}>
                <SelectTrigger id="allocate-class" className="w-full">
                  <SelectValue placeholder="Pick a class" />
                </SelectTrigger>
                <SelectContent>
                  {data.classes.map((cls) => (
                    <SelectItem key={cls.id} value={cls.id}>
                      {cls.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="allocate-periods">Periods a week</Label>
              <Input
                id="allocate-periods"
                type="number"
                min={0}
                max={40}
                value={periods}
                onChange={(event) => setPeriods(event.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label>Who takes it</Label>
            <RadioGroup
              value={scope}
              onValueChange={(value) => setScope(value as 'whole' | 'sections')}
              className="grid gap-2 sm:grid-cols-2"
            >
              {/* The card is a <div> and its text a SIBLING <label htmlFor>, not
                  a <label> wrapping the item. Radix renders a RadioGroupItem as
                  a <button>, a button is a labelable element, and a <label>
                  forwards activation to the control it wraps — so the button's
                  click bubbles to the label, the label re-fires it at the
                  button, and the two loop until the tab stops answering.
                  Pairing forwards once, to a control that is not the label's
                  descendant, so nothing comes back. */}
              <div
                className={cn(
                  'flex items-start gap-3 rounded-lg border border-border p-3 text-sm transition-colors',
                  scope === 'whole' ? 'border-primary/40 bg-primary-subtle/40' : 'hover:bg-accent/30',
                )}
              >
                <RadioGroupItem value="whole" id="allocate-scope-whole" className="mt-0.5" />
                <label htmlFor="allocate-scope-whole" className="min-w-0 flex-1 cursor-pointer">
                  <span className="font-medium">The whole class</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    One row, one set of teachers, covering every section
                  </span>
                </label>
              </div>
              <div
                className={cn(
                  'flex items-start gap-3 rounded-lg border border-border p-3 text-sm transition-colors',
                  scope === 'sections'
                    ? 'border-primary/40 bg-primary-subtle/40'
                    : 'hover:bg-accent/30',
                  sections.length === 0 && 'pointer-events-none opacity-50',
                )}
              >
                <RadioGroupItem
                  value="sections"
                  id="allocate-scope-sections"
                  className="mt-0.5"
                  disabled={sections.length === 0}
                />
                <label htmlFor="allocate-scope-sections" className="min-w-0 flex-1 cursor-pointer">
                  <span className="font-medium">Section by section</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {sections.length === 0
                      ? 'This class has no sections'
                      : 'A separate row per section, staffed independently'}
                  </span>
                </label>
              </div>
            </RadioGroup>
          </div>

          {scope === 'sections' && sections.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Sections</Label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() =>
                    setSectionIds(
                      sectionIds.length === sections.length
                        ? []
                        : sections.map((section) => section.id),
                    )
                  }
                >
                  {sectionIds.length === sections.length ? 'Clear all' : 'Select all'}
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">
                {sections.map((section) => {
                  const checked = sectionIds.includes(section.id);
                  return (
                    <Tickable
                      key={section.id}
                      on={checked}
                      onToggle={() =>
                        setSectionIds((current) =>
                          current.includes(section.id)
                            ? current.filter((id) => id !== section.id)
                            : [...current, section.id],
                        )
                      }
                      className={cn(
                        'w-auto gap-2 border px-3',
                        checked
                          ? 'border-primary/40 bg-primary-subtle/50 text-primary-subtle-foreground'
                          : 'border-border hover:bg-accent/30',
                      )}
                    >
                      {section.name}
                    </Tickable>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <Label>Subjects</Label>
              <div className="relative w-52">
                <Search
                  className="absolute top-2.5 left-2.5 size-3.5 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search subjects"
                  className="h-8 pl-8 text-sm"
                />
              </div>
            </div>

            <div className="max-h-64 space-y-1 overflow-y-auto rounded-lg border border-border p-2">
              {subjects.map((subject) => {
                const taken = alreadyAllocated.has(subject.id);
                const checked = taken || subjectIds.includes(subject.id);
                return (
                  <Tickable
                    key={subject.id}
                    on={checked}
                    disabled={taken}
                    onToggle={() =>
                      setSubjectIds((current) =>
                        current.includes(subject.id)
                          ? current.filter((id) => id !== subject.id)
                          : [...current, subject.id],
                      )
                    }
                  >
                    <span className="flex-1 truncate">{subject.name}</span>
                    {subject.code && (
                      <span className="text-xs text-muted-foreground">{subject.code}</span>
                    )}
                    {taken && (
                      <Badge variant="secondary" className="text-[11px]">
                        Already allocated
                      </Badge>
                    )}
                  </Tickable>
                );
              })}
              {subjects.length === 0 && (
                <p className="px-2 py-6 text-center text-sm text-muted-foreground">
                  No subject matches “{search}”.
                </p>
              )}
            </div>
          </div>

          {/* Paired, not wrapped — a Radix Switch is a <button> too, and a
              <label> around one loops activation between the two until the tab
              stops answering. */}
          <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2.5">
            <label htmlFor="allocate-elective" className="cursor-pointer text-sm">
              Elective
              <span className="block text-xs text-muted-foreground">
                Students choose it rather than all taking it
              </span>
            </label>
            <Switch id="allocate-elective" checked={isElective} onCheckedChange={setIsElective} />
          </div>
        </div>

        <DialogFooter className="shrink-0 items-center justify-between gap-3 border-t border-border px-6 py-4 sm:justify-between">
          <p className="text-sm text-muted-foreground">
            {newRows > 0
              ? `${newRows} new allocation${newRows === 1 ? '' : 's'} will be created`
              : 'Nothing new selected yet'}
          </p>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={submit} disabled={!ready}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Allocate
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
