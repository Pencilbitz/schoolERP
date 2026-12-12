'use client';

import { Fragment, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  Layers,
  Plus,
  UserRound,
  Users,
} from '@/components/icons';

import { Meter } from '@/components/shared/board-atoms';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import {
  ALL_SECTIONS,
  type MappingRow,
  type MappingWorkspace,
} from '@/features/academic-setup/teacher-mapping-types';

import { AllocateSubjectsDialog } from './AllocateSubjectsDialog';
import { MappingDrawer } from './MappingDrawer';
import { TeacherPicker } from './TeacherPicker';
import { useMappingWrites } from './useMappingWrites';

/**
 * The school, from the top.
 *
 * The grid this replaces was a matrix of every subject across the top and every
 * section down the side, which stopped being readable at about nine subjects
 * and got three things wrong underneath:
 *
 *  - a class with no sections vanished from it entirely — the class list was
 *    filtered to classes that had sections, so a school that had not split its
 *    senior classes saw nothing at all;
 *  - a whole-class subject was counted once per section, so a class with no
 *    sections counted it zero times and the completion figure read "0 / 0"
 *    for a subject that was staffed;
 *  - the class teacher, promised in the legend, appeared nowhere.
 *
 * A class is now a card, and a section is a row of it carrying the two things a
 * school actually asks of this screen: who is the class teacher, and how many
 * of this section's subjects have a teacher.
 */
export function ClassSectionView({
  data,
  rows,
}: {
  data: MappingWorkspace;
  rows: MappingRow[];
}) {
  const { pending, setClassTeachers } = useMappingWrites();

  const [search, setSearch] = useState('');
  const [gapsOnly, setGapsOnly] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [drawer, setDrawer] = useState<{ classId: string; sectionId: string | null } | null>(null);
  const [allocateFor, setAllocateFor] = useState<string | null>(null);

  /** Every class, with its sections and the rows that belong to each. */
  const classes = useMemo(() => {
    const needle = search.trim().toLowerCase();

    return data.classes
      .map((cls) => {
        const sections = data.sections.filter((section) => section.class_id === cls.id);
        const classRows = rows.filter((row) => row.classId === cls.id);
        const wholeClassRows = classRows.filter((row) => row.wholeClass);

        return {
          ...cls,
          sections: sections.map((section) => {
            // A section's subjects are its own, plus the ones the class holds
            // for every section — which is what its teachers actually teach.
            const own = classRows.filter((row) => row.sectionId === section.id);
            const all = [...own, ...wholeClassRows];
            return {
              ...section,
              rows: all,
              staffed: all.filter((row) => row.mapped).length,
            };
          }),
          wholeClassRows,
          total: classRows.length,
          staffed: classRows.filter((row) => row.mapped).length,
          missingClassTeacher: sections.filter((section) => !section.class_teacher_id).length,
        };
      })
      .filter(
        (cls) =>
          !needle ||
          cls.name.toLowerCase().includes(needle) ||
          cls.sections.some((section) => `${cls.name} ${section.name}`.toLowerCase().includes(needle)),
      )
      /* "Anything outstanding" is one question with two answers — a subject
         with nobody on it, or a section with no class teacher — and a school
         scanning fourteen classes for either is reading two columns at once.
         The filter asks it once. */
      .filter(
        (cls) => !gapsOnly || cls.staffed < cls.total || cls.missingClassTeacher > 0,
      );
  }, [data.classes, data.sections, rows, search, gapsOnly]);

  const staffById = useMemo(() => new Map(data.staff.map((person) => [person.id, person])), [data.staff]);

  const outstanding = classes.filter(
    (cls) => cls.staffed < cls.total || cls.missingClassTeacher > 0,
  ).length;

  return (
    <section className="surface-card overflow-hidden">
      {/* ---- The head band -------------------------------------------------
          One card holding every class, rather than fourteen cards holding one
          each. A collapsed class is a ROW — the same fact repeated down a
          column, which is what a reader scanning for gaps is doing — and
          fourteen separate planes put 10px of page background between every
          pair of them, so the column never reads as a column. */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-border bg-gradient-to-br from-primary-subtle/40 to-transparent px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <p className="text-sm font-semibold">Every class, top to bottom</p>
          <p className="text-xs text-muted-foreground">
            Open a class for its sections, their class teachers, and the subjects each one still
            has nobody on.
          </p>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-3">
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Find a class or section"
            aria-label="Find a class or section"
            className="h-9 w-full max-w-xs sm:w-56"
          />
          <div className="flex items-center gap-2">
            <Switch id="gaps-only" size="sm" checked={gapsOnly} onCheckedChange={setGapsOnly} />
            <Label htmlFor="gaps-only" className="text-sm font-normal text-muted-foreground">
              Only with gaps
              <span className="ml-1 tabular-nums opacity-70">{outstanding}</span>
            </Label>
          </div>

          {/* Opening fourteen classes one at a time to read down a column was
              fourteen clicks and a scroll position that moved under each one.
              The toggle acts on what is CURRENTLY listed, so "only with gaps"
              plus "expand all" is the whole of a staffing review in two
              presses. */}
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5 text-muted-foreground"
            onClick={() =>
              setExpanded((current) => {
                const anyClosed = classes.some((cls) => !current[cls.id]);
                const next = { ...current };
                for (const cls of classes) next[cls.id] = anyClosed;
                return next;
              })
            }
          >
            <ChevronsUpDown className="size-4" aria-hidden />
            {classes.some((cls) => !expanded[cls.id]) ? 'Expand all' : 'Collapse all'}
          </Button>
        </div>
      </div>

      <div className="divide-y divide-border">
        {classes.map((cls) => {
          const isOpen = expanded[cls.id] ?? false;
          const complete = cls.total > 0 && cls.staffed === cls.total;

          return (
            <div key={cls.id}>
              {/* ---- The class --------------------------------------------- */}
              <button
                type="button"
                onClick={() => setExpanded((current) => ({ ...current, [cls.id]: !isOpen }))}
                className={cn(
                  'flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left transition-colors sm:px-5',
                  isOpen ? 'bg-surface/50' : 'hover:bg-accent/30',
                )}
              >
                {isOpen ? (
                  <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                ) : (
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                )}

                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate font-semibold">{cls.name}</span>
                    {cls.sections.length === 0 && (
                      <Badge variant="ghost" className="text-[11px]">
                        No sections
                      </Badge>
                    )}
                  </span>
                  {/* The class-teacher gap rides in the meta line, not as a
                      badge beside the name. Ten of fourteen classes have one,
                      and a warning chip on ten of fourteen rows is not a
                      warning — it is the background, and the four rows that do
                      NOT have it stop being the ones that stand out. */}
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                    <span>
                      {cls.sections.length} section{cls.sections.length === 1 ? '' : 's'} ·{' '}
                      {cls.total} subject allocation{cls.total === 1 ? '' : 's'}
                    </span>
                    {cls.missingClassTeacher > 0 && (
                      <span className="flex items-center gap-1 text-warning-foreground">
                        <span className="size-1.5 rounded-full bg-warning" aria-hidden />
                        {cls.missingClassTeacher} without a class teacher
                      </span>
                    )}
                  </span>
                </span>

                {/* The bar carries the ranking and the badge carries the
                    figures. Two numbers alone make the eye divide before it can
                    compare, which down fourteen rows is the whole reading. */}
                <span className="flex shrink-0 items-center gap-3">
                  {cls.total === 0 ? (
                    <Badge variant="ghost">No subjects</Badge>
                  ) : (
                    <>
                      <Meter done={cls.staffed} total={cls.total} className="hidden w-24 sm:flex" />
                      <Badge variant={complete ? 'success' : 'warning'}>
                        {cls.staffed} / {cls.total} staffed
                      </Badge>
                    </>
                  )}
                </span>
              </button>

              {/* ---- Its sections ------------------------------------------ */}
              {isOpen && (
                <div className="border-t border-border">
                  {cls.total === 0 ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
                      <p className="text-sm text-muted-foreground">
                        {cls.name} does not teach any subject yet, so there is nothing to map.
                      </p>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!data.canEdit}
                        onClick={() => setAllocateFor(cls.id)}
                        className="gap-1.5"
                      >
                        <Plus className="size-4" aria-hidden />
                        Allocate subjects
                      </Button>
                    </div>
                  ) : (
                    <>
                    {/* ── Wide: a table ─────────────────────────────────── */}
                    <table className="hidden w-full text-sm md:table">
                      {/* Small-caps eyebrows, the same head the app's `Table`
                          primitive draws — this one is hand-rolled because the
                          rows carry live pickers, and it should not read as a
                          different KIND of table for that. */}
                      <thead className="bg-surface/60 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                        <tr>
                          <th className="px-4 py-2 text-left">Section</th>
                          <th className="px-4 py-2 text-left">Class teacher</th>
                          <th className="px-4 py-2 text-left">Second class teacher</th>
                          <th className="px-4 py-2 text-left">Subjects</th>
                          <th className="px-4 py-2 text-right">
                            <span className="sr-only">Actions</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {/* Whole-class subjects sit above the sections they cover. */}
                        {cls.wholeClassRows.length > 0 && (
                          <tr className="bg-primary-subtle/20">
                            <td className="px-4 py-2.5">
                              <span className="flex items-center gap-2 font-medium">
                                <Layers className="size-3.5 text-muted-foreground" aria-hidden />
                                {ALL_SECTIONS}
                              </span>
                              <span className="mt-0.5 block text-xs text-muted-foreground">
                                One set of teachers for every section
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-muted-foreground" colSpan={2}>
                              Set per section, below
                            </td>
                            <td className="px-4 py-2.5">
                              <SubjectSummary rows={cls.wholeClassRows} />
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setDrawer({ classId: cls.id, sectionId: null })}
                              >
                                Map subjects
                              </Button>
                            </td>
                          </tr>
                        )}

                        {cls.sections.map((section) => (
                          <Fragment key={section.id}>
                            <tr className="transition-colors hover:bg-accent/20">
                              <td className="px-4 py-2.5">
                                <span className="flex items-center gap-2 font-medium">
                                  <Users className="size-3.5 text-muted-foreground" aria-hidden />
                                  {section.name}
                                </span>
                              </td>
                              <td className="px-4 py-2 align-middle">
                                <TeacherPicker
                                  staff={data.staff}
                                  value={section.class_teacher_id}
                                  onChange={(staffId) =>
                                    setClassTeachers(
                                      section.id,
                                      staffId,
                                      // Dropping the first class teacher cannot
                                      // leave a deputy for nobody — the schema
                                      // refuses it, so the pair moves together.
                                      staffId ? section.assistant_class_teacher_id : null,
                                    )
                                  }
                                  disabled={!data.canEdit || pending}
                                  placeholder="Name a class teacher"
                                  variant={section.class_teacher_id ? 'ghost' : 'dashed'}
                                  className={cn(
                                    'max-w-52',
                                    section.class_teacher_id &&
                                      'font-medium text-info-strong hover:text-info-strong',
                                  )}
                                />
                              </td>
                              <td className="px-4 py-2 align-middle">
                                <TeacherPicker
                                  staff={data.staff.filter(
                                    (person) => person.id !== section.class_teacher_id,
                                  )}
                                  value={section.assistant_class_teacher_id}
                                  onChange={(staffId) =>
                                    setClassTeachers(section.id, section.class_teacher_id, staffId)
                                  }
                                  disabled={!data.canEdit || pending || !section.class_teacher_id}
                                  placeholder={
                                    section.class_teacher_id ? 'Add a second' : 'Class teacher first'
                                  }
                                  variant="dashed"
                                  className="max-w-52"
                                />
                              </td>
                              <td className="px-4 py-2.5">
                                <SubjectSummary rows={section.rows} />
                              </td>
                              <td className="px-4 py-2.5 text-right">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() =>
                                    setDrawer({ classId: cls.id, sectionId: section.id })
                                  }
                                >
                                  Map subjects
                                </Button>
                              </td>
                            </tr>
                          </Fragment>
                        ))}

                        {cls.sections.length === 0 && cls.wholeClassRows.length === 0 && (
                          <tr>
                            <td colSpan={5} className="px-4 py-4 text-sm text-muted-foreground">
                              This class has no sections and no whole-class subjects.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>

                    {/* ── Narrow: the same sections, stacked ─────────────
                        A five-column table carrying two live teacher pickers
                        made a 723px page in a 390px window — the whole page
                        scrolled sideways, which is the one thing a layout is
                        not allowed to do. Stacked, because the pickers want
                        the full width anyway. */}
                    <ul className="divide-y divide-border md:hidden">
                      {cls.wholeClassRows.length > 0 && (
                        <li className="space-y-2 bg-primary-subtle/20 px-4 py-3">
                          <div className="flex items-center justify-between gap-2">
                            <p className="flex items-center gap-2 font-medium">
                              <Layers className="size-3.5 text-muted-foreground" aria-hidden />
                              {ALL_SECTIONS}
                            </p>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setDrawer({ classId: cls.id, sectionId: null })}
                            >
                              Map subjects
                            </Button>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            One set of teachers for every section
                          </p>
                          <SubjectSummary rows={cls.wholeClassRows} />
                        </li>
                      )}

                      {cls.sections.map((section) => (
                        <li key={section.id} className="space-y-2.5 px-4 py-3">
                          <div className="flex items-center justify-between gap-2">
                            <p className="flex items-center gap-2 font-medium">
                              <Users className="size-3.5 text-muted-foreground" aria-hidden />
                              {section.name}
                            </p>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setDrawer({ classId: cls.id, sectionId: section.id })}
                            >
                              Map subjects
                            </Button>
                          </div>

                          <SubjectSummary rows={section.rows} />

                          <div className="grid gap-2">
                            <TeacherPicker
                              staff={data.staff}
                              value={section.class_teacher_id}
                              onChange={(staffId) =>
                                setClassTeachers(
                                  section.id,
                                  staffId,
                                  staffId ? section.assistant_class_teacher_id : null,
                                )
                              }
                              disabled={!data.canEdit || pending}
                              placeholder="Name a class teacher"
                              variant={section.class_teacher_id ? 'ghost' : 'dashed'}
                              className={cn(
                                'w-full',
                                section.class_teacher_id &&
                                  'font-medium text-info-strong hover:text-info-strong',
                              )}
                            />
                            <TeacherPicker
                              staff={data.staff.filter(
                                (person) => person.id !== section.class_teacher_id,
                              )}
                              value={section.assistant_class_teacher_id}
                              onChange={(staffId) =>
                                setClassTeachers(section.id, section.class_teacher_id, staffId)
                              }
                              disabled={!data.canEdit || pending || !section.class_teacher_id}
                              placeholder={
                                section.class_teacher_id ? 'Add a second' : 'Class teacher first'
                              }
                              variant="dashed"
                              className="w-full"
                            />
                          </div>
                        </li>
                      ))}

                      {cls.sections.length === 0 && cls.wholeClassRows.length === 0 && (
                        <li className="px-4 py-4 text-sm text-muted-foreground">
                          This class has no sections and no whole-class subjects.
                        </li>
                      )}
                    </ul>
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {classes.length === 0 && (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground sm:px-5">
            {gapsOnly && search.trim().length === 0
              ? 'Every class is fully staffed and every section has a class teacher.'
              : `No class matches “${search}”.`}
          </p>
        )}
      </div>

      {drawer && (
        <MappingDrawer
          open
          onOpenChange={(next) => !next && setDrawer(null)}
          data={data}
          rows={rows}
          classId={drawer.classId}
          sectionId={drawer.sectionId}
          staffById={staffById}
        />
      )}

      {allocateFor !== null && (
        <AllocateSubjectsDialog
          open
          onOpenChange={(next) => !next && setAllocateFor(null)}
          data={data}
          presetClassId={allocateFor}
        />
      )}
    </section>
  );
}

/**
 * How a section's subjects stand, in one line.
 *
 * The names of the unstaffed ones are shown rather than only a count: "3 of 11"
 * makes somebody open the drawer to find out which three, and the answer fits
 * here.
 */
function SubjectSummary({ rows }: { rows: MappingRow[] }) {
  const missing = rows.filter((row) => !row.mapped);

  if (rows.length === 0) {
    return <span className="text-xs text-muted-foreground">No subjects</span>;
  }

  return (
    <span className="block">
      <span className="flex items-center gap-2">
        <span
          className={cn(
            'size-2 shrink-0 rounded-full',
            missing.length === 0 ? 'bg-success' : 'bg-warning',
          )}
          aria-hidden
        />
        <span className="tabular-nums">
          {rows.length - missing.length} of {rows.length} staffed
        </span>
      </span>
      {missing.length > 0 && (
        <span className="mt-0.5 flex items-start gap-1.5 text-xs text-muted-foreground">
          <UserRound className="mt-0.5 size-3 shrink-0" aria-hidden />
          <span className="line-clamp-1">
            Nobody on {missing.map((row) => row.subjectName).join(', ')}
          </span>
        </span>
      )}
    </span>
  );
}
