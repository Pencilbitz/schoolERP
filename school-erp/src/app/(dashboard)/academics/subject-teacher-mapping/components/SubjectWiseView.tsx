'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Layers,
  Search,
  UserRound,
} from '@/components/icons';

import { Meter, Tickable } from '@/components/shared/board-atoms';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import {
  ALL_SECTIONS,
  groupRowsBySubject,
  type MappingRow,
  type MappingWorkspace,
} from '@/features/academic-setup/teacher-mapping-types';

import { AllocateSubjectsDialog } from './AllocateSubjectsDialog';
import { AddTeacherButton, TeacherChip, TeacherPicker } from './TeacherPicker';
import { useMappingWrites, withAssistant, withoutTeacher } from './useMappingWrites';

/**
 * One subject, across the whole school.
 *
 * The third axis, and the one a head of department actually asks along: "who
 * takes English, and where has nobody got it?" It could be answered before only
 * by expanding fourteen classes in the class view and holding the answer in your
 * head, or by filtering the Quick tab to one subject — which shows the rows but
 * not the shape of them, because that table is sorted by class and has no idea
 * the subject is the question.
 *
 * ── What it can report that no other tab can ──────────────────────────────
 * A subject the school has created and given to nobody. Every other view is
 * built from allocations, so a subject with none of them simply is not there —
 * the commonest reason this screen looks broken, and the one it could never name.
 */
export function SubjectWiseView({ data, rows }: { data: MappingWorkspace; rows: MappingRow[] }) {
  const { pending, setTeachers } = useMappingWrites();

  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<'all' | 'scholastic' | 'co_scholastic' | 'elective'>('all');
  const [gapsOnly, setGapsOnly] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  /** A subject nobody teaches, being given to a class from this very row. */
  const [allocating, setAllocating] = useState<string | null>(null);

  const groups = useMemo(() => {
    const needle = search.trim().toLowerCase();

    return groupRowsBySubject(data, rows)
      .filter(
        (group) =>
          !needle ||
          group.subject.name.toLowerCase().includes(needle) ||
          (group.subject.code ?? '').toLowerCase().includes(needle) ||
          group.teachers.some((person) => person.name.toLowerCase().includes(needle)),
      )
      .filter((group) => {
        if (kind === 'all') return true;
        if (kind === 'co_scholastic') return group.subject.subject_type === 'co_scholastic';
        if (kind === 'scholastic') return group.subject.subject_type !== 'co_scholastic';
        // An elective is a fact about the ALLOCATION, not the subject — a school
        // can offer the same subject compulsorily to one class and as a choice to
        // another — so it is asked of the rows rather than of the subject.
        return group.rows.some((row) => row.isElective);
      })
      /* "Outstanding" is two answers to one question: a subject with an
         unstaffed allocation, or a subject no class has been given at all. */
      .filter((group) => !gapsOnly || group.staffed < group.rows.length || group.rows.length === 0);
  }, [data, rows, search, kind, gapsOnly]);

  const outstanding = useMemo(
    () =>
      groupRowsBySubject(data, rows).filter(
        (group) => group.staffed < group.rows.length || group.rows.length === 0,
      ).length,
    [data, rows],
  );

  /** The subject taught in the most places, as the scale the bars are read on. */
  const widest = Math.max(1, ...groupRowsBySubject(data, rows).map((group) => group.rows.length));

  return (
    <section className="surface-card overflow-hidden">
      {/* ---- The head band ------------------------------------------------- */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-border bg-gradient-to-br from-primary-subtle/40 to-transparent px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <p className="text-sm font-semibold">Every subject, across the school</p>
          <p className="text-xs text-muted-foreground">
            Where each subject is taught, who takes it, and the classes that have no teacher on them.
          </p>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-52">
            <Search
              className="absolute top-2.5 left-2.5 size-4 text-muted-foreground"
              aria-hidden
            />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Subject, code or teacher"
              aria-label="Find a subject"
              className="h-9 pl-9 sm:w-56"
            />
          </div>

          <Select value={kind} onValueChange={(value) => setKind(value as typeof kind)}>
            <SelectTrigger size="sm" className="w-40">
              <SelectValue>
                {kind === 'all'
                  ? 'Every kind'
                  : kind === 'scholastic'
                    ? 'Scholastic'
                    : kind === 'co_scholastic'
                      ? 'Co-scholastic'
                      : 'Electives'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Every kind</SelectItem>
              <SelectItem value="scholastic">Scholastic</SelectItem>
              <SelectItem value="co_scholastic">Co-scholastic</SelectItem>
              <SelectItem value="elective">Electives</SelectItem>
            </SelectContent>
          </Select>

          <Tickable on={gapsOnly} className="w-auto" onToggle={() => setGapsOnly((on) => !on)}>
            <span className="whitespace-nowrap text-muted-foreground">
              Only with gaps
              <span className="ml-1 tabular-nums opacity-70">{outstanding}</span>
            </span>
          </Tickable>
        </div>
      </div>

      <div className="divide-y divide-border">
        {groups.map((group) => {
          const isOpen = expanded[group.subject.id] ?? false;
          const complete = group.rows.length > 0 && group.staffed === group.rows.length;

          return (
            <div key={group.subject.id}>
              {/* ---- The subject's own row -----------------------------------
                  A `div` with the toggle INSIDE it rather than one big button,
                  because an unallocated subject carries an Allocate button and a
                  button inside a button is invalid markup the browser resolves by
                  moving one of them somewhere you did not put it. The toggle
                  still spans everything to the left of the actions, so the whole
                  readable part of the row remains clickable. */}
              <div
                className={cn(
                  'flex items-center gap-3 px-4 py-3 transition-colors sm:px-5',
                  isOpen ? 'bg-surface/50' : group.rows.length > 0 && 'hover:bg-accent/30',
                )}
              >
              <button
                type="button"
                onClick={() =>
                  setExpanded((current) => ({ ...current, [group.subject.id]: !isOpen }))
                }
                disabled={group.rows.length === 0}
                aria-expanded={group.rows.length === 0 ? undefined : isOpen}
                className={cn(
                  'flex min-w-0 flex-1 items-center gap-3 text-left',
                  group.rows.length === 0 ? 'cursor-default' : 'cursor-pointer',
                )}
              >
                {group.rows.length === 0 ? (
                  <BookOpen className="size-4 shrink-0 text-muted-foreground/50" aria-hidden />
                ) : isOpen ? (
                  <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                ) : (
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                )}

                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="truncate font-semibold">{group.subject.name}</span>
                    {group.subject.code && (
                      <span className="text-xs text-muted-foreground">{group.subject.code}</span>
                    )}
                    {group.subject.subject_type === 'co_scholastic' && (
                      <Badge variant="ghost" className="text-[11px]">
                        Co-scholastic
                      </Badge>
                    )}
                    {!group.subject.is_active && (
                      <Badge variant="secondary" className="text-[11px]">
                        Inactive
                      </Badge>
                    )}
                  </span>

                  <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                    {group.rows.length === 0 ? (
                      <span className="text-warning-foreground">
                        No class has been given this subject
                      </span>
                    ) : (
                      <>
                        <span>
                          {group.classes} class{group.classes === 1 ? '' : 'es'} ·{' '}
                          {group.rows.length} allocation{group.rows.length === 1 ? '' : 's'} ·{' '}
                          {group.teachers.length} teacher{group.teachers.length === 1 ? '' : 's'}
                        </span>
                        {group.staffed < group.rows.length && (
                          <span className="flex items-center gap-1 text-warning-foreground">
                            <span className="size-1.5 rounded-full bg-warning" aria-hidden />
                            {group.rows.length - group.staffed} with nobody on it
                          </span>
                        )}
                      </>
                    )}
                  </span>
                </span>
              </button>

                <span className="flex shrink-0 items-center gap-3">
                  {group.rows.length === 0 ? (
                    /* An action, not a label. This row is the one state only
                       this view can report — "the subject exists and nobody
                       teaches it" — and the repair is one dialog away, so
                       sending the reader to find it themselves wastes the only
                       screen that knew. */
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={!data.canEdit}
                      onClick={() => setAllocating(group.subject.id)}
                    >
                      Allocate to a class
                    </Button>
                  ) : (
                    <>
                      {/* Against the widest subject, not against its own total:
                          the reading here is "is this subject everywhere or in
                          one class", which is a comparison between subjects. The
                          staffing figure is the badge beside it. */}
                      <Meter
                        done={group.rows.length}
                        total={widest}
                        tone="primary"
                        className="hidden w-20 sm:flex"
                      />
                      <Badge variant={complete ? 'success' : 'warning'}>
                        {group.staffed} / {group.rows.length} staffed
                      </Badge>
                    </>
                  )}
                </span>
              </div>

              {/* ---- Where it is taught ------------------------------------ */}
              {isOpen && group.rows.length > 0 && (
                <div className="border-t border-border">
                  {/* ── Wide: a table ───────────────────────────────────── */}
                  <table className="hidden w-full text-sm md:table">
                    <thead className="bg-surface/60 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                      <tr>
                        <th className="px-4 py-2 text-left">Class</th>
                        <th className="px-4 py-2 text-left">Section</th>
                        <th className="min-w-52 px-4 py-2 text-left">Subject teacher</th>
                        <th className="min-w-48 px-4 py-2 text-left">Co-teachers</th>
                        <th className="px-4 py-2 text-right">Periods</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {group.rows.map((row) => (
                        <tr key={row.allocationId} className="hover:bg-accent/20">
                          <td className="px-4 py-2 font-medium whitespace-nowrap">
                            {row.className}
                          </td>
                          <td className="px-4 py-2 whitespace-nowrap text-muted-foreground">
                            {row.wholeClass ? (
                              <span className="inline-flex items-center gap-1 text-xs">
                                <Layers className="size-3" aria-hidden />
                                {ALL_SECTIONS}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5">
                                {row.sectionName}
                                {row.classTeacher && (
                                  <span
                                    title={`Class teacher: ${row.classTeacher.name}`}
                                    className="inline-flex items-center gap-0.5 text-[11px] text-info-strong"
                                  >
                                    <UserRound className="size-3" aria-hidden />
                                    {row.classTeacher.name}
                                  </span>
                                )}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2">
                            <TeacherPicker
                              staff={data.staff}
                              value={row.primary[0]?.id ?? null}
                              onChange={(staffId) =>
                                setTeachers(
                                  row.allocationId,
                                  staffId,
                                  row.assistants
                                    .map((person) => person.id)
                                    .filter((id) => id !== staffId),
                                )
                              }
                              disabled={!data.canEdit || pending}
                              placeholder="Nobody yet"
                              taken={row.assistants.map((person) => person.id)}
                              variant={row.mapped ? 'ghost' : 'dashed'}
                            />
                          </td>
                          <td className="px-4 py-2">
                            <div className="flex flex-wrap items-center gap-1">
                              {row.assistants.map((person) => (
                                <TeacherChip
                                  key={person.id}
                                  staff={person}
                                  tone="muted"
                                  disabled={!data.canEdit || pending}
                                  onRemove={() => {
                                    const next = withoutTeacher(row, person.id);
                                    setTeachers(row.allocationId, next.primary, next.assistants);
                                  }}
                                />
                              ))}
                              <AddTeacherButton
                                staff={data.staff}
                                exclude={[
                                  ...row.assistants.map((person) => person.id),
                                  ...row.primary.map((person) => person.id),
                                ]}
                                disabled={!data.canEdit || pending}
                                label={row.assistants.length === 0 ? 'Add' : '+'}
                                onAdd={(staffId) => {
                                  const next = withAssistant(row, staffId);
                                  setTeachers(row.allocationId, next.primary, next.assistants);
                                }}
                              />
                            </div>
                          </td>
                          <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">
                            {row.weeklyPeriods || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  {/* ── Narrow: the same rows, stacked ──────────────────
                      A five-column table carrying a live picker and a chip
                      strip does not fit 390px, and the page — not the table —
                      is what scrolls sideways when it tries. */}
                  <ul className="divide-y divide-border md:hidden">
                    {group.rows.map((row) => (
                      <li key={row.allocationId} className="space-y-2 px-4 py-3">
                        <p className="flex items-center gap-2 text-sm font-medium">
                          {row.className}
                          <span className="font-normal text-muted-foreground">
                            {row.wholeClass ? ALL_SECTIONS : row.sectionName}
                          </span>
                        </p>
                        <TeacherPicker
                          staff={data.staff}
                          value={row.primary[0]?.id ?? null}
                          onChange={(staffId) =>
                            setTeachers(
                              row.allocationId,
                              staffId,
                              row.assistants
                                .map((person) => person.id)
                                .filter((id) => id !== staffId),
                            )
                          }
                          disabled={!data.canEdit || pending}
                          placeholder="Nobody yet"
                          taken={row.assistants.map((person) => person.id)}
                          variant={row.mapped ? 'outline' : 'dashed'}
                          className="w-full"
                        />
                        <div className="flex flex-wrap items-center gap-1">
                          {row.assistants.map((person) => (
                            <TeacherChip
                              key={person.id}
                              staff={person}
                              tone="muted"
                              disabled={!data.canEdit || pending}
                              onRemove={() => {
                                const next = withoutTeacher(row, person.id);
                                setTeachers(row.allocationId, next.primary, next.assistants);
                              }}
                            />
                          ))}
                          <AddTeacherButton
                            staff={data.staff}
                            exclude={[
                              ...row.assistants.map((person) => person.id),
                              ...row.primary.map((person) => person.id),
                            ]}
                            disabled={!data.canEdit || pending}
                            label={row.assistants.length === 0 ? 'Add co-teacher' : '+'}
                            onAdd={(staffId) => {
                              const next = withAssistant(row, staffId);
                              setTeachers(row.allocationId, next.primary, next.assistants);
                            }}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          );
        })}

        {groups.length === 0 && (
          <div className="px-4 py-10 text-center sm:px-5">
            <p className="text-sm text-muted-foreground">
              {data.subjects.length === 0 ? (
                <>
                  This school has no subjects yet.{' '}
                  <Link href="/settings/subjects" className="text-primary underline">
                    Create the subject list
                  </Link>{' '}
                  and they appear here.
                </>
              ) : gapsOnly && search.trim().length === 0 ? (
                'Every subject is allocated and fully staffed.'
              ) : (
                `No subject matches those filters.`
              )}
            </p>
          </div>
        )}
      </div>

      {allocating && (
        <AllocateSubjectsDialog
          open
          onOpenChange={(next) => !next && setAllocating(null)}
          data={data}
          presetSubjectIds={[allocating]}
        />
      )}
    </section>
  );
}
