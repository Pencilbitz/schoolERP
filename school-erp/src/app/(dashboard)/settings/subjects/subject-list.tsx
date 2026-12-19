'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';

import {
  AlertTriangle,
  Layers,
  Library,
  ListOrdered,
  Pencil,
  Plus,
  Search,
  Trash2,
} from '@/components/icons';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { deleteSubject, updateSubject } from '@/features/academic-setup/actions';
import {
  SUBJECT_KIND_LABELS,
  SUBJECT_TYPE_LABELS,
  subjectDefaults,
  subjectKind,
  type SubjectKind,
} from '@/features/academic-setup/subject-fields';
import type { ClassSubjectView } from '@/features/academic-setup/constants';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { ClassRow, SubjectRow } from '@/types/database';
import { SubjectDialog } from './subject-dialog';
import { ChipStrip, Figure, IconButton, KindBadge, TablePager } from './shared';

/**
 * The school's subject list, with the classes each one reaches.
 *
 * ── Why the classes are a column here ─────────────────────────────────────
 * This used to be a flat master list — name, type, graded, active — and the
 * question it could not answer was the only one worth opening it for: "did we
 * actually give this to anybody". A subject with no class is not an inactive
 * subject and not a mistake the screen showed; it was simply absent from every
 * other screen in the product, invisibly.
 *
 * So the allocation is a column and "given to no class" is a filter, which
 * turns a setup audit from thirteen visits to a second screen into a glance.
 */
export function SubjectList({
  subjects,
  classes,
  mappings,
  canEdit,
  onGoToMapping,
}: {
  subjects: SubjectRow[];
  classes: ClassRow[];
  mappings: ClassSubjectView[];
  canEdit: boolean;
  /** Jumps to the sibling tab, where the sequence lives. */
  onGoToMapping: () => void;
}) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<'all' | SubjectKind>('all');
  const [gapsOnly, setGapsOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);
  const [editing, setEditing] = useState<SubjectRow | null>(null);
  const [creating, setCreating] = useState(false);
  /**
   * Bumped whenever a subject dialog is OPENED, and folded into its `key`.
   *
   * The dialog is a form plus a class tick list, and both have to start from
   * the record being opened. Remounting on open is what guarantees that; the
   * alternative — resetting the form from an effect — shows one frame of the
   * previously opened subject, and on the create dialog that frame is whatever
   * somebody typed and cancelled a minute ago. Closing does not bump it, so the
   * dialog stays mounted long enough to fade out.
   */
  const [dialogNonce, setDialogNonce] = useState(0);
  const [deleting, setDeleting] = useState<SubjectRow | null>(null);
  const [busy, startBusy] = useTransition();

  /** The order the classes are read in, so chips read as a recognisable band. */
  const classRank = useMemo(
    () => new Map(classes.map((cls, index) => [cls.id, index])),
    [classes],
  );

  /**
   * Which classes each subject reaches, and which of those cannot be dropped.
   *
   * A section-scoped allocation still means "this class studies it" for the
   * purposes of the chip — the distinction between a whole-class row and three
   * section rows belongs on the mapping tab, where it changes what you can do.
   * It does mean the tick for that class must not be editable from here, so a
   * section row locks its class: unticking it would be a one-click way to
   * collapse a deliberate per-section split.
   */
  const reach = useMemo(() => {
    const byClass = new Map<string, Set<string>>();
    const locked = new Map<string, Record<string, string>>();

    for (const row of mappings) {
      if (!byClass.has(row.subject_id)) byClass.set(row.subject_id, new Set());
      byClass.get(row.subject_id)!.add(row.class_id);

      if (row.section_id) {
        const held = locked.get(row.subject_id) ?? {};
        held[row.class_id] =
          `${row.class_name} maps this subject section by section. Change it on the Class mapping tab.`;
        locked.set(row.subject_id, held);
      }
    }

    return { byClass, locked };
  }, [mappings]);

  const described = useMemo(
    () =>
      subjects.map((subject) => {
        const allocated = [...(reach.byClass.get(subject.id) ?? [])];
        const classIds = allocated
          .filter((id) => classRank.has(id))
          .sort((a, b) => (classRank.get(a) ?? 0) - (classRank.get(b) ?? 0));
        const names = classIds.map(
          (id) => classes.find((cls) => cls.id === id)?.name ?? 'Class',
        );
        return {
          subject,
          classIds,
          // Other years' classes: not shown, but saved back untouched.
          otherYearClassIds: allocated.filter((id) => !classRank.has(id)),
          names,
          locked: reach.locked.get(subject.id) ?? {},
          kind: subjectKind(subject.subject_type),
        };
      }),
    [subjects, reach, classRank, classes],
  );

  const counts = useMemo(
    () => ({
      total: subjects.length,
      scholastic: described.filter((row) => row.kind === 'scholastic').length,
      coScholastic: described.filter((row) => row.kind === 'co_scholastic').length,
      orphans: described.filter((row) => row.classIds.length === 0).length,
      inactive: subjects.filter((row) => !row.is_active).length,
    }),
    [subjects, described],
  );

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return described.filter((row) => {
      if (kind !== 'all' && row.kind !== kind) return false;
      if (gapsOnly && row.classIds.length > 0) return false;
      if (!needle) return true;
      return (
        row.subject.name.toLowerCase().includes(needle) ||
        (row.subject.code ?? '').toLowerCase().includes(needle) ||
        row.names.join(' ').toLowerCase().includes(needle)
      );
    });
  }, [described, query, kind, gapsOnly]);

  /* A filter that shortens the list can leave the reader on a page that no
     longer exists, and an empty table under "Page 4" reads as no results at
     all. Clamped during render rather than reset from an effect: the effect
     would paint the empty page once before correcting it, which is the flicker
     it was meant to prevent. */
  const total = rows.length;
  const pageCount = Math.max(1, Math.ceil(total / perPage));
  const current = Math.min(page, pageCount);
  const from = total === 0 ? 0 : (current - 1) * perPage + 1;
  const to = Math.min(current * perPage, total);
  const visible = rows.slice(from - 1, to);

  const toggleActive = (subject: SubjectRow, next: boolean) =>
    startBusy(async () => {
      const result = await updateSubject(subject.id, {
        ...subjectDefaults(subject),
        is_active: next,
      });
      if (
        toastResult(
          result,
          next ? `${subject.name} is active again.` : `${subject.name} switched off.`,
        )
      ) {
        router.refresh();
      }
    });

  const editingRow = described.find((row) => row.subject.id === editing?.id);

  const openCreate = () => {
    setDialogNonce((value) => value + 1);
    setCreating(true);
  };

  const openEdit = (subject: SubjectRow) => {
    setDialogNonce((value) => value + 1);
    setEditing(subject);
  };

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Figure
          icon={Library}
          tone="primary"
          value={counts.total}
          label={counts.total === 1 ? 'subject' : 'subjects'}
          hint={
            counts.inactive > 0 ? `${counts.inactive} switched off` : 'all of them are active'
          }
        />
        <Figure
          icon={Layers}
          tone="info"
          value={counts.scholastic}
          label={SUBJECT_KIND_LABELS.scholastic.toLowerCase()}
          hint="core, language and elective subjects"
        />
        <Figure
          icon={ListOrdered}
          tone="warning"
          value={counts.coScholastic}
          label={SUBJECT_KIND_LABELS.co_scholastic.toLowerCase()}
          hint="graded, but never totalled"
        />
        <Figure
          icon={AlertTriangle}
          tone={counts.orphans > 0 ? 'destructive' : 'success'}
          value={counts.orphans}
          label="given to no class"
          hint={
            counts.orphans > 0
              ? 'invisible to exams and timetables'
              : 'every subject reaches a class'
          }
        />
      </div>

      <section className="surface-card overflow-hidden">
        <div
          className="h-[3px] w-full hidden"
          aria-hidden
        />

        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <p className="text-sm font-semibold">Every subject this school teaches</p>
            <p className="text-xs text-muted-foreground">
              One list, read by exams, the timetable and every report card. The order here is the
              school-wide default; a class can set its own on the Class mapping tab.
            </p>
          </div>

          {canEdit && (
            <Button size="sm" className="ml-auto" onClick={openCreate}>
              <Plus className="size-4" aria-hidden />
              New subject
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 border-y border-border bg-surface/40 px-4 py-3 sm:px-5">
          <div className="relative w-full max-w-sm">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search subjects, codes and classes"
              aria-label="Search subjects"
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

          <div className="flex items-center gap-2">
            <Switch id="gaps-only" size="sm" checked={gapsOnly} onCheckedChange={setGapsOnly} />
            <Label htmlFor="gaps-only" className="text-sm font-normal text-muted-foreground">
              Only unallocated
            </Label>
          </div>
        </div>

        {total === 0 ? (
          <div className="p-4 sm:p-5">
            <EmptyState
              icon={Library}
              title={
                subjects.length === 0
                  ? 'No subjects yet'
                  : gapsOnly
                    ? 'Every subject reaches a class'
                    : 'Nothing matches'
              }
              description={
                subjects.length === 0
                  ? 'Add the subjects this school teaches. Exams, timetables and report cards all read from this list — and each one can be handed to its classes as you create it.'
                  : gapsOnly
                    ? 'Switch the filter off to see the whole list.'
                    : 'Clear the search, or widen the kind filter.'
              }
              action={
                canEdit && subjects.length === 0 ? (
                  <Button onClick={openCreate}>
                    <Plus className="size-4" aria-hidden />
                    New subject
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
                    <TableHead className="w-16 px-4 sm:px-5">Seq</TableHead>
                    <TableHead>Subject</TableHead>
                    <TableHead>Kind</TableHead>
                    <TableHead>Totals</TableHead>
                    <TableHead className="w-full">Classes</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="px-4 text-right sm:px-5">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>

                <TableBody>
                  {visible.map(({ subject, names }) => (
                    <TableRow key={subject.id}>
                      <TableCell className="px-4 py-2.5 text-sm tabular-nums text-muted-foreground sm:px-5">
                        {subject.sort_order}
                      </TableCell>

                      <TableCell className="py-2.5">
                        <p className="font-medium">{subject.name}</p>
                        {subject.code && (
                          <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                            {subject.code}
                          </p>
                        )}
                      </TableCell>

                      <TableCell className="py-2.5">
                        <KindBadge type={subject.subject_type} />
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {SUBJECT_TYPE_LABELS[subject.subject_type]}
                        </p>
                      </TableCell>

                      <TableCell className="py-2.5 text-sm">
                        {subject.is_graded ? (
                          <Badge variant="success">Counts</Badge>
                        ) : (
                          <Badge variant="secondary">Excluded</Badge>
                        )}
                      </TableCell>

                      <TableCell className="py-2.5 whitespace-normal">
                        {/* A subject reaching nothing is the row somebody came
                            here to fix, so it says so rather than printing a
                            dash that reads as "not applicable". */}
                        {names.length === 0 ? (
                          <button
                            type="button"
                            onClick={onGoToMapping}
                            className="cursor-pointer"
                          >
                            <Badge variant="destructive">
                              <AlertTriangle aria-hidden />
                              No class
                            </Badge>
                          </button>
                        ) : (
                          <ChipStrip items={names} empty="No class" />
                        )}
                      </TableCell>

                      <TableCell className="py-2.5">
                        <div className="flex items-center gap-2.5">
                          <Switch
                            checked={subject.is_active}
                            disabled={!canEdit || busy}
                            onCheckedChange={(next) => toggleActive(subject, next)}
                            aria-label={`${subject.name} is ${subject.is_active ? 'active' : 'switched off'}`}
                          />
                          <span className="text-sm text-muted-foreground">
                            {subject.is_active ? 'Active' : 'Off'}
                          </span>
                        </div>
                      </TableCell>

                      <TableCell className="px-4 py-2.5 sm:px-5">
                        <div className="flex items-center justify-end gap-0.5">
                          {canEdit && (
                            <>
                              <IconButton
                                icon={Pencil}
                                label={`Edit ${subject.name}`}
                                onClick={() => openEdit(subject)}
                              />
                              <IconButton
                                icon={Trash2}
                                label={`Delete ${subject.name}`}
                                destructive
                                disabled={busy}
                                onClick={() => setDeleting(subject)}
                              />
                            </>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            {/* ── Narrow: the same rows, stacked ────────────────────────── */}
            <ul className="divide-y divide-border md:hidden">
              {visible.map(({ subject, names }) => (
                <li key={subject.id} className="space-y-2 px-4 py-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium">{subject.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {SUBJECT_TYPE_LABELS[subject.subject_type]}
                        {subject.code ? ` · ${subject.code}` : ''}
                      </p>
                    </div>
                    {canEdit && (
                      <div className="flex shrink-0 items-center gap-0.5">
                        <IconButton
                          icon={Pencil}
                          label={`Edit ${subject.name}`}
                          onClick={() => openEdit(subject)}
                        />
                        <IconButton
                          icon={Trash2}
                          label={`Delete ${subject.name}`}
                          destructive
                          disabled={busy}
                          onClick={() => setDeleting(subject)}
                        />
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <KindBadge type={subject.subject_type} />
                    {!subject.is_graded && <Badge variant="secondary">Excluded</Badge>}
                    {!subject.is_active && <Badge variant="outline">Off</Badge>}
                  </div>

                  <ChipStrip items={names} empty="Given to no class" />
                </li>
              ))}
            </ul>
          </>
        )}

        <TablePager
          page={current}
          pageCount={pageCount}
          perPage={perPage}
          from={from}
          to={to}
          total={total}
          onPage={setPage}
          onPerPage={setPerPage}
        />
      </section>

      <SubjectDialog
        key={`create-${dialogNonce}`}
        open={creating}
        onOpenChange={setCreating}
        subject={null}
        classes={classes}
        allocatedClassIds={[]}
        lockedClassIds={{}}
      />

      <SubjectDialog
        key={`edit-${dialogNonce}`}
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        subject={editing}
        classes={classes}
        allocatedClassIds={editingRow?.classIds ?? []}
        otherYearClassIds={editingRow?.otherYearClassIds ?? []}
        lockedClassIds={editingRow?.locked ?? {}}
      />

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete “${deleting?.name}”?`}
        description="The subject is removed from every class that studies it, along with the marks entered against it. Switching the subject off instead keeps the history and removes it from next year's lists."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (!deleting) return;
          const result = await deleteSubject(deleting.id);
          if (toastResult(result, `${deleting.name} deleted.`)) {
            setDeleting(null);
            router.refresh();
          }
        }}
      />
    </div>
  );
}
