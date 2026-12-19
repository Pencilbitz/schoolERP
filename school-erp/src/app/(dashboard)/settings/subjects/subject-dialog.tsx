'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm, useWatch, type Resolver } from 'react-hook-form';

import { CheckCheck, Info, Loader2, Search } from '@/components/icons';
import { ManagedFields } from '@/components/shared/managed-fields';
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
import { Form } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  createSubjectWithClasses,
  updateSubjectWithClasses,
} from '@/features/academic-setup/actions';
import {
  subjectWithClassesSchema,
  type SubjectWithClassesInput,
} from '@/features/academic-setup/schema';
import { SUBJECT_FIELDS, subjectDefaults } from '@/features/academic-setup/subject-fields';
import { useTransition } from '@/hooks/use-transition';
import type { ActionResult } from '@/lib/actions/types';
import { handleActionResult } from '@/lib/forms';
import { Tickable } from './shared';
import type { ClassRow, SubjectRow } from '@/types/database';

/**
 * A subject, and the classes that will study it, in one dialog.
 *
 * ── Why the class list is here and not on a second screen ─────────────────
 * Because a subject that no class teaches does not exist anywhere a school
 * would go looking for it. `subjects` is a name list; `class_subjects` is the
 * row the mark sheet, the timetable and the report card all hang off — so the
 * afternoon a school types its thirteen subjects and then finds the exam
 * builder empty is not a bug they can see, it is a question nobody asked them.
 *
 * It is asked here, as ticks, because the answer is nearly always "all of
 * them" or "the senior classes" and both are two seconds of clicking. Ticking
 * nothing is still a valid answer and still means something: a subject defined
 * now and allocated later, which is how a school that runs its mapping as a
 * separate job works.
 *
 * ── What unticking does ───────────────────────────────────────────────────
 * On an existing subject, unticking a class DELETES that allocation, and the
 * foreign keys behind it cascade — every mark ever entered for the subject in
 * that class would go with it. The server refuses that by name rather than
 * doing it quietly, and this dialog says so before the save: a class carrying
 * marks is ticked, disabled, and labelled with the count.
 */
export function SubjectDialog({
  open,
  onOpenChange,
  subject,
  classes,
  /** class id → how many classes already teach this subject, by class. */
  allocatedClassIds,
  otherYearClassIds = [],
  /** class id → why that allocation cannot be dropped, when it cannot. */
  lockedClassIds,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The subject being edited, or null to create one. */
  subject: SubjectRow | null;
  classes: ClassRow[];
  allocatedClassIds: string[];
  /**
   * Classes of other years that study this subject. The tick list does not show
   * them, and saving deletes whatever it is not sent, so they are sent back.
   */
  otherYearClassIds?: string[];
  lockedClassIds: Record<string, string>;
  onSaved?: () => void;
}) {
  const router = useRouter();
  const [pending, startSaving] = useTransition();
  const [search, setSearch] = useState('');

  /**
   * The shared subject fields, paired two to a row.
   *
   * `SUBJECT_FIELDS` leaves `wide` unset, which `ManagedFields` reads as "span
   * the grid" — right for the narrow dialog the Subjects screen used to be and
   * wrong here, where four full-width boxes push the class tick list below the
   * fold and the question this dialog exists to ask goes unseen. The switches
   * keep their full width: a label plus a control on one line is what makes
   * them read as settings rather than inputs.
   */
  const fields = useMemo(
    () =>
      SUBJECT_FIELDS.map((field) =>
        field.type === 'switch' ? field : { ...field, wide: false },
      ),
    [],
  );

  const defaults = useMemo<SubjectWithClassesInput>(
    () => ({ ...subjectDefaults(subject), class_ids: allocatedClassIds }),
    [subject, allocatedClassIds],
  );

  /**
   * Seeded once, because the caller remounts this on every open.
   *
   * `useForm` only re-seeds when it judges `defaultValues` to have changed, and
   * two "New subject" clicks in a row are the same object to it — which is how
   * the second one opens holding the first one's typing. A `reset` in an effect
   * fixes that and introduces a frame of the previous record; a `key` on the
   * caller's side fixes it with no frame and no effect at all.
   */
  const form = useForm<SubjectWithClassesInput>({
    resolver: zodResolver(subjectWithClassesSchema) as Resolver<SubjectWithClassesInput>,
    defaultValues: defaults,
  });

  /* `useWatch` rather than `form.watch`, which hands back a function the React
     Compiler cannot memoize — it bails out of optimising the whole component
     and warns that values derived from it may go stale. */
  const watched = useWatch({ control: form.control, name: 'class_ids' });
  const picked = useMemo(() => watched ?? [], [watched]);
  const pickedSet = useMemo(() => new Set(picked), [picked]);

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return classes;
    return classes.filter((cls) => cls.name.toLowerCase().includes(needle));
  }, [classes, search]);

  const setClasses = (next: string[]) =>
    form.setValue('class_ids', next, { shouldDirty: true });

  const toggle = (id: string) =>
    setClasses(pickedSet.has(id) ? picked.filter((value) => value !== id) : [...picked, id]);

  /* "Select all" acts on what is VISIBLE, not on every class. A reader who has
     filtered to "Grade" and presses it means those, and a button that quietly
     also ticked Nursery would be the kind of surprise that gets discovered on
     a mark sheet in December. Locked classes are already ticked and stay so. */
  const allVisiblePicked =
    visible.length > 0 && visible.every((cls) => pickedSet.has(cls.id));

  const toggleVisible = () => {
    if (allVisiblePicked) {
      const visibleIds = new Set(
        visible.filter((cls) => !lockedClassIds[cls.id]).map((cls) => cls.id),
      );
      setClasses(picked.filter((id) => !visibleIds.has(id)));
      return;
    }
    setClasses([...new Set([...picked, ...visible.map((cls) => cls.id)])]);
  };

  const added = picked.filter((id) => !allocatedClassIds.includes(id)).length;
  const dropped = allocatedClassIds.filter((id) => !pickedSet.has(id)).length;

  const submit = form.handleSubmit((values) => {
    startSaving(async () => {
      /* Widened on purpose: the two actions report different things — one
         returns the new id, the other the classes added and dropped — and this
         form needs neither, only whether it succeeded. */
      const result: ActionResult<unknown> = subject
        ? await updateSubjectWithClasses(subject.id, {
            ...values,
            class_ids: [...(values.class_ids ?? []), ...otherYearClassIds],
          })
        : await createSubjectWithClasses(values);

      const saved = handleActionResult(form, result, {
        successMessage: subject
          ? `${values.name} saved.`
          : added > 0
            ? `${values.name} added to ${added} class${added === 1 ? '' : 'es'}.`
            : `${values.name} added.`,
      });

      if (saved === undefined) return;
      onOpenChange(false);
      onSaved?.();
      router.refresh();
    });
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* `sm:max-w-2xl`, never a bare `max-w-2xl` — DialogContent's own base
          class is `sm:max-w-lg` and an unprefixed utility loses to it at every
          width above mobile, silently rendering this at 512px. */}
      <DialogContent className="flex max-h-[88vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="shrink-0 px-5 py-4 text-left">
          <DialogTitle>{subject ? `Edit ${subject.name}` : 'New subject'}</DialogTitle>
          <DialogDescription>
            The name, how it is graded, and which classes study it. A subject no class studies is
            invisible to exams, the timetable and report cards.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={submit} className="contents">
            <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <ManagedFields control={form.control} fields={fields} />
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <Label className="text-sm font-semibold">Classes that study it</Label>
                    <p className="text-xs text-muted-foreground">
                      Each tick makes one row on the Class mapping tab, added at the end of that
                      class&apos;s order.
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="relative w-40">
                      <Search
                        className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                        aria-hidden
                      />
                      <Input
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        placeholder="Find a class"
                        aria-label="Find a class"
                        className="h-8 pl-8 text-sm"
                      />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 text-xs"
                      disabled={visible.length === 0}
                      onClick={toggleVisible}
                    >
                      <CheckCheck className="size-3.5" aria-hidden />
                      {allVisiblePicked ? 'Clear' : 'All'}
                    </Button>
                  </div>
                </div>

                {classes.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
                    This school has no classes yet. Add them under Classes &amp; Sections, then come
                    back — the subject can be created now and allocated later.
                  </p>
                ) : (
                  <div className="max-h-56 overflow-y-auto rounded-lg border border-border p-2">
                    <div className="grid gap-1 sm:grid-cols-2">
                      {visible.map((cls) => {
                        const locked = lockedClassIds[cls.id];
                        return (
                          <Tickable
                            key={cls.id}
                            on={pickedSet.has(cls.id)}
                            disabled={Boolean(locked)}
                            title={locked}
                            onToggle={() => toggle(cls.id)}
                          >
                            <span className="flex-1 truncate">{cls.name}</span>
                            {locked && (
                              <Badge variant="secondary" className="shrink-0 text-[11px]">
                                In use
                              </Badge>
                            )}
                          </Tickable>
                        );
                      })}
                    </div>

                    {visible.length === 0 && (
                      <p className="px-2 py-6 text-center text-sm text-muted-foreground">
                        No class matches “{search}”.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>

            <DialogFooter className="shrink-0 items-center justify-between gap-3 border-t border-border px-5 py-4 sm:justify-between">
              {/* What pressing Save will actually do, in a sentence, before it
                  does it — an unticked class is a deletion and deletions are
                  not something a dialog should leave a reader to infer. */}
              <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                <Info className="size-3.5" aria-hidden />
                {added === 0 && dropped === 0
                  ? picked.length === 0
                    ? 'No class ticked — allocate it later'
                    : `${picked.length} class${picked.length === 1 ? '' : 'es'} unchanged`
                  : [
                      added > 0 ? `${added} class${added === 1 ? '' : 'es'} added` : '',
                      dropped > 0 ? `${dropped} removed` : '',
                    ]
                      .filter(Boolean)
                      .join(', ')}
              </p>

              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => onOpenChange(false)}
                  disabled={pending}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={pending}>
                  {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                  {subject ? 'Save subject' : 'Create subject'}
                </Button>
              </div>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
