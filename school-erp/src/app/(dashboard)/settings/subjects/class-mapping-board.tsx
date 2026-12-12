'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useForm, type Resolver } from 'react-hook-form';

import {
  ArrowDown,
  ArrowUp,
  CheckCheck,
  Layers,
  ListOrdered,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserCog,
  Users,
} from '@/components/icons';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { ManagedFields, type ManagedField } from '@/components/shared/managed-fields';
import { EmptyState } from '@/components/shared/states';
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
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { removeClassSubject, reorderClassSubjects, updateClassSubject } from '@/features/academic-setup/actions';
import { allocateSubjects } from '@/features/academic-setup/teacher-mapping-actions';
import { classSubjectSchema, type ClassSubjectInput } from '@/features/academic-setup/schema';
import {
  SUBJECT_KIND_LABELS,
  SUBJECT_TYPE_LABELS,
  subjectKind,
  type SubjectKind,
} from '@/features/academic-setup/subject-fields';
import type { ClassSubjectView, StaffOption } from '@/features/academic-setup/constants';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult, toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { ClassRow, SectionRow, SubjectRow } from '@/types/database';
import { Figure, KindBadge, IconButton, Tickable } from './shared';

/**
 * Which subjects a class studies, in the order it studies them.
 *
 * ── Why this is one class at a time and not a flat list of every row ──────
 * The screen this replaces was a single table of every allocation in the
 * school — a hundred and eighty rows across thirteen classes, searchable and
 * sortable and answering nobody's question. Nobody comes here asking "show me
 * every class-subject pair". They come asking one of two things: "what does
 * Grade VI study" and "in what order does it print".
 *
 * Both are questions about ONE class, so the class is the frame and everything
 * else is a column inside it. That is also what makes the sequence editable at
 * all: `sort_order` is only meaningful within a class, and a control for it on
 * a mixed list would be reordering rows against neighbours they never print
 * beside.
 *
 * ── Why the order is saved by a button and not by each arrow ──────────────
 * Moving a subject three places is three clicks, and three round trips would
 * be three chances to end up with an order neither the screen nor the database
 * agrees on. The arrows reorder locally; Save sends the whole list, so the
 * write is one statement of intent and pressing it twice changes nothing.
 */

/** The wide table's columns, as `is this the mobile card` pairs. */
type Scope = 'whole' | 'sections';

export function ClassMappingBoard({
  mappings,
  classes,
  sections,
  subjects,
  teachers,
  activeSessionId,
  canEdit,
}: {
  mappings: ClassSubjectView[];
  classes: ClassRow[];
  sections: SectionRow[];
  subjects: SubjectRow[];
  teachers: StaffOption[];
  activeSessionId: string | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [classId, setClassId] = useState(classes[0]?.id ?? '');
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<'all' | SubjectKind>('all');
  const [adding, setAdding] = useState(false);
  /**
   * Bumped every time Add subjects is pressed, and folded into the dialog's
   * `key` below.
   *
   * The dialog holds a scope, a section list, a tick list and two numbers, and
   * all four are about the class it was opened on — so each open has to start
   * blank. Remounting on OPEN rather than clearing them from an effect keeps
   * the component mounted through the close, which is what lets the close
   * animation play instead of the dialog disappearing mid-fade.
   */
  const [addNonce, setAddNonce] = useState(0);
  const [editing, setEditing] = useState<ClassSubjectView | null>(null);
  const [removing, setRemoving] = useState<ClassSubjectView | null>(null);
  const [busy, startBusy] = useTransition();

  /**
   * The local order, held only while it still describes the rows on screen.
   *
   * Keyed by the saved order it was made against rather than cleared from an
   * effect. A draft belongs to one class's one list: switch class, or let the
   * server send a changed list, and it is describing rows that are no longer
   * here — so the key stops matching and it is simply not used. An effect
   * doing the same clearing would paint one frame of the wrong order first.
   */
  const [draft, setDraft] = useState<{ key: string; ids: string[] } | null>(null);

  const countByClass = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of mappings) counts.set(row.class_id, (counts.get(row.class_id) ?? 0) + 1);
    return counts;
  }, [mappings]);

  /**
   * This class's rows, in saved order.
   *
   * Sorted by `sort_order` then name rather than trusting the query's order
   * alone: every row of a class that has never been reordered carries 0, and
   * an arbitrary tie-break there would shuffle the table on every refresh.
   */
  const saved = useMemo(
    () =>
      mappings
        .filter((row) => row.class_id === classId)
        .sort(
          (a, b) => a.sort_order - b.sort_order || a.subject_name.localeCompare(b.subject_name),
        ),
    [mappings, classId],
  );

  const savedKey = useMemo(() => saved.map((row) => row.id).join(','), [saved]);

  /**
   * The draft, but only while it is both applicable and different.
   *
   * `key !== savedKey` retires it: the class changed, or the server sent a new
   * list — including the new list that a successful save produces, which is
   * what makes the Save bar disappear at the moment the server agrees rather
   * than the moment the request was sent.
   *
   * `ids === savedKey` retires it too: moving a row down and back up again is
   * not an unsaved change, and leaving the bar up for it would teach a school
   * to press Save on nothing.
   */
  const pending =
    draft && draft.key === savedKey && draft.ids.join(',') !== savedKey ? draft.ids : null;

  const ordered = useMemo(() => {
    if (!pending) return saved;
    const byId = new Map(saved.map((row) => [row.id, row]));
    return pending
      .map((id) => byId.get(id))
      .filter((row): row is ClassSubjectView => !!row);
  }, [pending, saved]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return ordered.filter((row) => {
      if (kind !== 'all' && subjectKind(row.subject_type) !== kind) return false;
      if (!needle) return true;
      return (
        row.subject_name.toLowerCase().includes(needle) ||
        (row.subject_code ?? '').toLowerCase().includes(needle) ||
        (row.staff_name ?? '').toLowerCase().includes(needle)
      );
    });
  }, [ordered, query, kind]);

  const scholastic = ordered.filter((row) => subjectKind(row.subject_type) === 'scholastic').length;
  const unstaffed = ordered.filter((row) => !row.staff_name).length;
  const electives = ordered.filter((row) => row.is_elective).length;

  const currentClass = classes.find((cls) => cls.id === classId);
  const dirty = pending !== null;

  /**
   * Move a row one place.
   *
   * Acting on `ordered` and not on `visible`: a filtered table would otherwise
   * let a row jump over the three subjects hidden between it and its new
   * neighbour, which is a reorder nobody asked for and nobody can see. The
   * arrows are therefore disabled while a filter is on.
   */
  const move = (id: string, direction: -1 | 1) => {
    const ids = ordered.map((row) => row.id);
    const from = ids.indexOf(id);
    const to = from + direction;
    if (from < 0 || to < 0 || to >= ids.length) return;
    const next = [...ids];
    [next[from], next[to]] = [next[to], next[from]];
    setDraft({ key: savedKey, ids: next });
  };

  const saveOrder = () =>
    startBusy(async () => {
      const result = await reorderClassSubjects({
        class_id: classId,
        ordered_ids: ordered.map((row) => row.id),
      });
      /**
       * The draft is NOT cleared here.
       *
       * Clearing it makes the table fall back to `saved` — the order the
       * server last sent, which is the OLD one — for however long the refresh
       * takes, and in dev that is ten seconds of watching your reorder undo
       * itself. Leaving it is what holds the new order on screen; it retires
       * on its own when the refresh lands and `savedKey` becomes the order it
       * was describing.
       */
      if (toastResult(result, `Subject order saved for ${currentClass?.name ?? 'the class'}.`)) {
        router.refresh();
      }
    });

  const filtered = query.trim().length > 0 || kind !== 'all';

  const openAdd = () => {
    setAddNonce((value) => value + 1);
    setAdding(true);
  };

  if (classes.length === 0) {
    return (
      <section className="surface-card overflow-hidden">
        <EmptyState
          icon={Layers}
          title="No classes yet"
          description="Subjects are mapped onto classes, so there has to be a class first. Add them under Classes & Sections, then come back."
          action={
            <Button asChild>
              <Link href="/settings/classes">Classes &amp; Sections</Link>
            </Button>
          }
          className="border-0 bg-transparent"
        />
      </section>
    );
  }

  return (
    <div className="space-y-5">
      {/* ── Which class ───────────────────────────────────────────────────
          A chip rail rather than a dropdown: a school has between six and
          eighteen classes, the counts belong beside the names, and "which of
          these has nothing mapped" is a question a closed menu cannot answer. */}
      <section className="surface-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <p className="text-sm font-semibold">Pick a class</p>
            <p className="text-xs text-muted-foreground">
              The number beside each name is how many subjects it studies.
            </p>
          </div>
          {canEdit && (
            <Button size="sm" onClick={openAdd}>
              <Plus className="size-4" aria-hidden />
              Add subjects
            </Button>
          )}
        </div>

        <div className="flex flex-wrap gap-2 px-4 py-3 sm:px-5">
          {classes.map((cls) => {
            const count = countByClass.get(cls.id) ?? 0;
            const on = cls.id === classId;
            return (
              <button
                key={cls.id}
                type="button"
                onClick={() => setClassId(cls.id)}
                aria-pressed={on}
                className={cn(
                  'flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm font-medium transition-colors',
                  on
                    ? 'border-primary bg-primary-subtle text-primary-subtle-foreground'
                    : 'border-border text-muted-foreground hover:border-primary/40 hover:text-foreground',
                )}
              >
                {cls.name}
                <span
                  className={cn(
                    'rounded-full px-1.5 text-xs tabular-nums',
                    count === 0
                      ? 'bg-destructive-subtle text-destructive'
                      : on
                        ? 'bg-card/70'
                        : 'bg-muted',
                  )}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* ── What this class looks like at a glance ───────────────────────── */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-fill-4">
        <Figure
          icon={ListOrdered}
          tone="primary"
          value={ordered.length}
          label={ordered.length === 1 ? 'subject' : 'subjects'}
          hint={currentClass ? `studied by ${currentClass.name}` : ''}
        />
        <Figure
          icon={Layers}
          tone="info"
          value={scholastic}
          label="scholastic"
          hint={`${ordered.length - scholastic} co-scholastic`}
        />
        <Figure
          icon={UserCog}
          tone={unstaffed > 0 ? 'warning' : 'success'}
          value={unstaffed}
          label="without a teacher"
          hint={unstaffed > 0 ? 'nobody signs these off' : 'every subject is staffed'}
        />
        <Figure
          icon={Users}
          tone="neutral"
          value={electives}
          label={electives === 1 ? 'optional subject' : 'optional subjects'}
          hint={
            electives > 0
              ? 'pick who takes them on the Electives tab'
              : 'every subject is taken by the whole class'
          }
        />
      </div>

      {/* ── The class's subjects ─────────────────────────────────────────── */}
      <section className="surface-card overflow-hidden">
        <div
          className="h-[3px] w-full bg-gradient-to-r from-primary via-primary/60 to-primary/5"
          aria-hidden
        />

        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 bg-gradient-to-br from-primary-subtle/50 to-transparent px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <p className="text-sm font-semibold">
              {currentClass?.name ?? 'Class'} — subject sequence
            </p>
            <p className="text-xs text-muted-foreground">
              This order is what the mark sheet lists and what fills the report card&apos;s subject
              slots. Move a row with the arrows, then save.
            </p>
          </div>

          <div className="ml-auto flex items-center gap-2">
            {dirty && (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setDraft(null)}
                  disabled={busy}
                >
                  Discard
                </Button>
                <Button size="sm" onClick={saveOrder} disabled={busy}>
                  {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
                  Save order
                </Button>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 border-y border-border bg-surface/40 px-4 py-3 sm:px-5">
          <div className="relative w-full max-w-xs">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search subjects and teachers"
              aria-label="Search this class's subjects"
              className="h-9 pl-9"
            />
          </div>

          <div
            className="inline-flex h-9 items-center gap-1 rounded-md border border-border bg-surface p-1"
            role="tablist"
            aria-label="Which subjects"
          >
            {(
              [
                ['all', 'All'],
                ['scholastic', SUBJECT_KIND_LABELS.scholastic],
                ['co_scholastic', SUBJECT_KIND_LABELS.co_scholastic],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={kind === key}
                onClick={() => setKind(key)}
                className={cn(
                  'cursor-pointer rounded-[0.3rem] px-3 py-1 text-sm font-medium transition-colors',
                  kind === key
                    ? 'bg-card text-foreground shadow-[var(--elevation-1)]'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {filtered && (
            <p className="text-xs text-muted-foreground">
              Reordering is off while a filter is on, because a row would jump over what it cannot see.
            </p>
          )}
        </div>

        {ordered.length === 0 ? (
          <div className="p-4 sm:p-5">
            <EmptyState
              icon={ListOrdered}
              title={`${currentClass?.name ?? 'This class'} studies nothing yet`}
              description="Tick the subjects it takes and they land here in one go, each one appended to the end of the order."
              action={
                canEdit ? (
                  <Button onClick={openAdd}>
                    <Plus className="size-4" aria-hidden />
                    Add subjects
                  </Button>
                ) : undefined
              }
              className="border-0 bg-transparent"
            />
          </div>
        ) : (
          <>
            {/* ── Wide: a table ─────────────────────────────────────────── */}
            <div className="hidden md:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-20 px-4 sm:px-5">Seq</TableHead>
                    {/* `w-full` on ONE column and nothing on the rest is how a
                        table is told where to put its slack — without it the
                        last column takes it and the row actions drift to the
                        far edge, a hand's width from the row they act on. */}
                    <TableHead className="w-full">Subject</TableHead>
                    <TableHead>Kind</TableHead>
                    <TableHead>Applies to</TableHead>
                    <TableHead>Teacher</TableHead>
                    <TableHead className="px-4 text-right sm:px-5">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>

                <TableBody>
                  {visible.map((row) => {
                    const at = ordered.indexOf(row);
                    return (
                      <TableRow key={row.id}>
                        <TableCell className="px-4 py-2.5 sm:px-5">
                          <div className="flex items-center gap-1">
                            <span className="w-5 text-sm font-semibold tabular-nums text-muted-foreground">
                              {at + 1}
                            </span>
                            <div className="flex flex-col">
                              <Button
                                variant="ghost"
                                size="icon"
                                className="size-5 text-muted-foreground"
                                disabled={!canEdit || filtered || at === 0 || busy}
                                onClick={() => move(row.id, -1)}
                                aria-label={`Move ${row.subject_name} up`}
                              >
                                <ArrowUp className="size-3.5" aria-hidden />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="size-5 text-muted-foreground"
                                disabled={
                                  !canEdit || filtered || at === ordered.length - 1 || busy
                                }
                                onClick={() => move(row.id, 1)}
                                aria-label={`Move ${row.subject_name} down`}
                              >
                                <ArrowDown className="size-3.5" aria-hidden />
                              </Button>
                            </div>
                          </div>
                        </TableCell>

                        <TableCell className="py-2.5">
                          <div className="flex items-center gap-2">
                            <span className="font-medium">{row.subject_name}</span>
                            {row.is_elective && <Badge variant="outline">Elective</Badge>}
                            {!row.is_graded && <Badge variant="secondary">Not totalled</Badge>}
                          </div>
                          {row.subject_code && (
                            <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                              {row.subject_code}
                            </p>
                          )}
                        </TableCell>

                        <TableCell className="py-2.5">
                          <KindBadge type={row.subject_type} />
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {SUBJECT_TYPE_LABELS[row.subject_type]}
                          </p>
                        </TableCell>

                        <TableCell className="py-2.5 text-sm">
                          {row.section_name ? (
                            <Badge variant="secondary">Section {row.section_name}</Badge>
                          ) : (
                            <span className="text-muted-foreground">Whole class</span>
                          )}
                        </TableCell>

                        <TableCell className="py-2.5 text-sm">
                          {row.staff_name ?? (
                            <span className="text-muted-foreground">Unassigned</span>
                          )}
                        </TableCell>

                        <TableCell className="px-4 py-2.5 sm:px-5">
                          <div className="flex items-center justify-end gap-0.5">
                            {canEdit && (
                              <IconButton
                                icon={Pencil}
                                label={`Edit ${row.subject_name} for ${row.class_name}`}
                                onClick={() => setEditing(row)}
                              />
                            )}
                            {canEdit && (
                              <IconButton
                                icon={Trash2}
                                label={`Remove ${row.subject_name} from ${row.class_name}`}
                                destructive
                                disabled={busy}
                                onClick={() => setRemoving(row)}
                              />
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>

            {/* ── Narrow: the same rows, stacked ────────────────────────
                An eight-column table on a 390px phone is a horizontal scroll
                nobody discovers. */}
            <ul className="divide-y divide-border md:hidden">
              {visible.map((row) => {
                const at = ordered.indexOf(row);
                return (
                  <li key={row.id} className="space-y-2 px-4 py-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium">
                          <span className="mr-1.5 text-muted-foreground tabular-nums">
                            {at + 1}.
                          </span>
                          {row.subject_name}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {SUBJECT_TYPE_LABELS[row.subject_type]}
                          {row.section_name ? ` · Section ${row.section_name}` : ' · Whole class'}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                        {canEdit && (
                          <>
                            <IconButton
                              icon={ArrowUp}
                              label={`Move ${row.subject_name} up`}
                              disabled={filtered || at === 0 || busy}
                              onClick={() => move(row.id, -1)}
                            />
                            <IconButton
                              icon={ArrowDown}
                              label={`Move ${row.subject_name} down`}
                              disabled={filtered || at === ordered.length - 1 || busy}
                              onClick={() => move(row.id, 1)}
                            />
                            <IconButton
                              icon={Pencil}
                              label={`Edit ${row.subject_name}`}
                              onClick={() => setEditing(row)}
                            />
                            <IconButton
                              icon={Trash2}
                              label={`Remove ${row.subject_name} from ${row.class_name}`}
                              destructive
                              disabled={busy}
                              onClick={() => setRemoving(row)}
                            />
                          </>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <KindBadge type={row.subject_type} />
                      {row.is_elective && <Badge variant="outline">Elective</Badge>}
                      <span className="text-muted-foreground">
                        {row.staff_name ?? 'Unassigned'}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>

      <AddSubjectsDialog
        key={addNonce}
        open={adding}
        onOpenChange={setAdding}
        classId={classId}
        className={currentClass?.name ?? ''}
        sections={sections.filter((section) => section.class_id === classId)}
        subjects={subjects}
        allocated={saved}
      />

      <AllocationDialog
        row={editing}
        sections={sections.filter((section) => section.class_id === editing?.class_id)}
        teachers={teachers}
        activeSessionId={activeSessionId}
        onClose={() => setEditing(null)}
      />

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={`Remove ${removing?.subject_name} from ${removing?.class_name}?`}
        description="The class stops studying it. The subject itself stays in the list and every other class keeps it. If any mark has been entered for it here, the removal is refused rather than deleting those marks."
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          if (!removing) return;
          const result = await removeClassSubject(removing.id);
          if (
            toastResult(
              result,
              `${removing.subject_name} removed from ${removing.class_name}.`,
            )
          ) {
            setRemoving(null);
            router.refresh();
          }
        }}
      />
    </div>
  );
}

/**
 * Giving a class several subjects at once.
 *
 * ── Why this is a tick list and not a row at a time ───────────────────────
 * Because the old screen was a row at a time, and a senior class with fourteen
 * subjects across three sections was forty-two visits to a dialog. Nobody does
 * that; they do six of them and finish the rest in March, which is how a mark
 * sheet ends up missing Computer Science.
 *
 * The subjects are grouped by kind because a school adds them in kinds — the
 * scholastic list is one decision and the co-scholastic list is another — and
 * "select all" inside a group is the shape of the answer they arrived with.
 */
function AddSubjectsDialog({
  open,
  onOpenChange,
  classId,
  className,
  sections,
  subjects,
  allocated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  classId: string;
  className: string;
  sections: SectionRow[];
  subjects: SubjectRow[];
  allocated: ClassSubjectView[];
}) {
  const router = useRouter();
  const [pending, startSaving] = useTransition();
  const [scope, setScope] = useState<Scope>('whole');
  const [sectionIds, setSectionIds] = useState<string[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [isElective, setIsElective] = useState(false);

  /**
   * What this class already has, for the target being chosen.
   *
   * An allocated subject is shown ticked and disabled rather than hidden:
   * "why is Physics not in the list" is a worse question than seeing it greyed
   * with the reason beside it.
   */
  const taken = useMemo(() => {
    const targets: (string | null)[] = scope === 'sections' ? sectionIds : [null];
    const held = new Set<string>();
    for (const row of allocated) {
      for (const target of targets) {
        if ((row.section_id ?? null) === target) held.add(row.subject_id);
      }
    }
    return held;
  }, [allocated, scope, sectionIds]);

  const groups = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const matching = subjects
      .filter((subject) => subject.is_active)
      .filter(
        (subject) =>
          !needle ||
          subject.name.toLowerCase().includes(needle) ||
          (subject.code ?? '').toLowerCase().includes(needle),
      );

    return (['scholastic', 'co_scholastic'] as const).map((key) => ({
      key,
      label: SUBJECT_KIND_LABELS[key],
      rows: matching.filter((subject) => subjectKind(subject.subject_type) === key),
    }));
  }, [subjects, search]);

  const pickedSet = useMemo(() => new Set(picked), [picked]);

  const toggle = (id: string) =>
    setPicked((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );

  const toggleGroup = (ids: string[]) => {
    const free = ids.filter((id) => !taken.has(id));
    const allOn = free.length > 0 && free.every((id) => pickedSet.has(id));
    setPicked((current) =>
      allOn
        ? current.filter((id) => !free.includes(id))
        : [...new Set([...current, ...free])],
    );
  };

  const targetCount = scope === 'sections' ? sectionIds.length : 1;
  const newRows = picked.filter((id) => !taken.has(id)).length * targetCount;

  const ready =
    picked.length > 0 && (scope === 'whole' || sectionIds.length > 0) && !pending;

  const submit = () =>
    startSaving(async () => {
      const result = await allocateSubjects({
        class_id: classId,
        section_ids: scope === 'sections' ? sectionIds : [],
        subject_ids: picked,
        is_elective: isElective,
        /* Left to the schema's own 0. The timetable screen is where a school
           says how many periods a week a subject gets, and a number typed
           here would be the same answer given twice. */
        weekly_periods: 0,
      });

      if (!result.ok) {
        toastResult(result);
        return;
      }

      toastResult(
        result,
        result.data.created === 0
          ? 'Every one of those was already on the class'
          : `${result.data.created} subject${result.data.created === 1 ? '' : 's'} added to ${className}` +
              (result.data.skipped > 0 ? ` — ${result.data.skipped} already there` : ''),
      );
      onOpenChange(false);
      router.refresh();
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="shrink-0 px-5 py-4 text-left">
          <DialogTitle>Add subjects to {className || 'the class'}</DialogTitle>
          <DialogDescription>
            Each tick becomes one row, appended to the end of this class&apos;s sequence. The
            teacher is set afterwards, on the row.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
          <div className="space-y-2">
            <Label>Who takes it</Label>
            <RadioGroup
              value={scope}
              onValueChange={(value) => setScope(value as Scope)}
              className="grid gap-2 sm:grid-cols-2"
            >
              {/* A RadioGroupItem is no exception to the rule the tick rows
                  follow: Radix renders it as a `<button>` too, a button is a
                  labelable element, and a `<label>` that WRAPS one forwards the
                  click back at it — the two re-fire at each other until the
                  main thread stops answering. So the card is a plain `<div>`
                  and the text inside it is the `<label htmlFor>`, a sibling of
                  the control rather than its ancestor: it forwards exactly
                  once, and the whole wording is still the hit area. */}
              <div
                className={cn(
                  'flex items-start gap-3 rounded-lg border border-border p-3 text-sm transition-colors',
                  scope === 'whole'
                    ? 'border-primary/40 bg-primary-subtle/40'
                    : 'hover:bg-accent/30',
                )}
              >
                <RadioGroupItem value="whole" id="add-scope-whole" className="mt-0.5" />
                <label htmlFor="add-scope-whole" className="min-w-0 flex-1 cursor-pointer">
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
                  id="add-scope-sections"
                  className="mt-0.5"
                  disabled={sections.length === 0}
                />
                <label htmlFor="add-scope-sections" className="min-w-0 flex-1 cursor-pointer">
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
              <div className="grid gap-1 sm:grid-cols-3">
                {sections.map((section) => (
                  <Tickable
                    key={section.id}
                    on={sectionIds.includes(section.id)}
                    onToggle={() =>
                      setSectionIds((current) =>
                        current.includes(section.id)
                          ? current.filter((id) => id !== section.id)
                          : [...current, section.id],
                      )
                    }
                  >
                    <span className="truncate">{section.name}</span>
                  </Tickable>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label>Subjects</Label>
              <div className="relative w-52">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search subjects"
                  aria-label="Search subjects"
                  className="h-8 pl-8 text-sm"
                />
              </div>
            </div>

            <div className="max-h-72 space-y-4 overflow-y-auto rounded-lg border border-border p-3">
              {groups.map((group) => (
                <div key={group.key} className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-extrabold tracking-wide uppercase text-muted-foreground">
                      {group.label}
                      <span className="ml-1.5 font-medium tabular-nums opacity-70">
                        {group.rows.length}
                      </span>
                    </p>
                    {group.rows.length > 0 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 text-xs"
                        onClick={() => toggleGroup(group.rows.map((row) => row.id))}
                      >
                        <CheckCheck className="size-3.5" aria-hidden />
                        All
                      </Button>
                    )}
                  </div>

                  {group.rows.length === 0 ? (
                    <p className="px-2 py-2 text-sm text-muted-foreground">
                      No {group.label.toLowerCase()} subject
                      {search.trim() ? ` matches “${search}”` : ' defined yet'}.
                    </p>
                  ) : (
                    <div className="grid gap-0.5 sm:grid-cols-2">
                      {group.rows.map((subject) => {
                        const held = taken.has(subject.id);
                        return (
                          <Tickable
                            key={subject.id}
                            on={held || pickedSet.has(subject.id)}
                            disabled={held}
                            title={held ? 'Already on this class' : undefined}
                            onToggle={() => toggle(subject.id)}
                          >
                            <span className="flex-1 truncate">{subject.name}</span>
                            {subject.code && (
                              <span className="shrink-0 font-mono text-xs text-muted-foreground">
                                {subject.code}
                              </span>
                            )}
                            {held && (
                              <Badge variant="secondary" className="shrink-0 text-[11px]">
                                Added
                              </Badge>
                            )}
                          </Tickable>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5">
            <Label htmlFor="add-elective" className="text-sm font-normal">
              Optional subject
              <span className="block text-xs text-muted-foreground">
                Students choose it rather than all taking it. Who takes it is picked on the
                Electives tab, once these rows exist.
              </span>
            </Label>
            <Switch id="add-elective" checked={isElective} onCheckedChange={setIsElective} />
          </div>
        </div>

        <DialogFooter className="shrink-0 items-center justify-between gap-3 border-t border-border px-5 py-4 sm:justify-between">
          <p className="text-sm text-muted-foreground">
            {newRows > 0
              ? `${newRows} new row${newRows === 1 ? '' : 's'} will be created`
              : 'Nothing new selected yet'}
          </p>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={submit} disabled={!ready}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Add to class
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * One allocation's own answers — the teacher, the marks, the periods.
 *
 * The class and the subject are NOT fields. They are what the row IS, and a
 * dialog that let them be changed would turn "correct the pass mark" into a
 * way of moving a subject between classes, taking its marks with it.
 */
function AllocationDialog({
  row,
  sections,
  teachers,
  activeSessionId,
  onClose,
}: {
  row: ClassSubjectView | null;
  sections: SectionRow[];
  teachers: StaffOption[];
  activeSessionId: string | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startSaving] = useTransition();

  const fields = useMemo<ManagedField<ClassSubjectInput>[]>(
    () => [
      {
        name: 'staff_id',
        label: 'Teacher',
        type: 'select',
        options: teachers.map((teacher) => ({ value: teacher.id, label: teacher.name })),
        allowClear: true,
        clearLabel: 'Unassigned',
        description: 'Sight of this class’s register and mark sheet follows this name.',
      },
      {
        name: 'section_id',
        label: 'Applies to',
        type: 'select',
        options: sections.map((section) => ({
          value: section.id,
          label: `Section ${section.name}`,
        })),
        allowClear: true,
        clearLabel: 'The whole class',
        description: 'Set a section only when it needs its own teacher.',
      },
      /*
       * Marks, periods and the sequence number are NOT asked here.
       *
       * They are still columns, and the form still CARRIES them — `reset`
       * below seeds them from the row and they go back unchanged on save, so
       * dropping the inputs cannot quietly reset a school's figures to the
       * schema defaults. They are simply not this screen's questions: an
       * assessment states what its paper is out of, the timetable screen
       * states the periods, and the sequence is the arrows on the row, where
       * it is a position rather than a number to guess.
       */
      {
        name: 'is_elective',
        label: 'Optional subject',
        type: 'switch',
        description:
          'Students choose this rather than all taking it. Who takes it is set on the Electives tab.',
      },
    ],
    [teachers, sections],
  );

  const form = useForm<ClassSubjectInput>({
    resolver: zodResolver(classSubjectSchema) as Resolver<ClassSubjectInput>,
    defaultValues: {
      class_id: '',
      subject_id: '',
      section_id: '',
      staff_id: '',
      academic_session_id: activeSessionId ?? '',
      is_elective: false,
      max_marks: 100,
      pass_marks: 35,
      weekly_periods: 0,
      sort_order: 0,
    },
  });

  useEffect(() => {
    if (!row) return;
    form.reset({
      class_id: row.class_id,
      subject_id: row.subject_id,
      section_id: row.section_id ?? '',
      staff_id: row.staff_id ?? '',
      academic_session_id: activeSessionId ?? '',
      is_elective: row.is_elective,
      max_marks: row.max_marks,
      pass_marks: row.pass_marks,
      weekly_periods: row.weekly_periods,
      sort_order: row.sort_order,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row, activeSessionId]);

  const submit = form.handleSubmit((values) => {
    if (!row) return;
    startSaving(async () => {
      const result = await updateClassSubject(row.id, values);
      const saved = handleActionResult(form, result, {
        successMessage: `${row.subject_name} saved for ${row.class_name}.`,
      });
      if (saved === undefined) return;
      onClose();
      router.refresh();
    });
  });

  return (
    <Dialog open={row !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {row?.subject_name} for {row?.class_name}
          </DialogTitle>
          <DialogDescription>
            What this class does with the subject. The subject itself — its name, its code, whether
            it counts towards totals — is edited on the Subjects tab and applies everywhere.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={submit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <ManagedFields control={form.control} fields={fields} />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Save
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
