'use client';

import { useMemo, useState } from 'react';
import { Check, Layers, Search, UserRound, Zap } from '@/components/icons';

import { Tickable } from '@/components/shared/board-atoms';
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
  type MappingRow,
  type MappingWorkspace,
} from '@/features/academic-setup/teacher-mapping-types';

import { MappingPager } from './MappingPager';
import { AddTeacherButton, TeacherChip, TeacherPicker } from './TeacherPicker';
import { useMappingWrites, withAssistant, withPrimary, withoutTeacher } from './useMappingWrites';

/**
 * One teacher, mapped across a term's worth of subjects in a sitting.
 *
 * The screen this replaces called itself Quick Mapping and had no quick way to
 * do anything: picking a teacher on the left filtered the grid down to what
 * they already taught, which is the opposite of what somebody staffing a
 * timetable needs — they have chosen a person and want to see what is FREE.
 * Selecting a teacher here arms the grid: every row grows one button, and
 * clicking it puts that person on that subject.
 *
 * Three things the old grid claimed and did not do are also fixed. Its legend
 * promised a class teacher and showed none; its "Emp ID" checkbox toggled
 * nothing, because the staff rows it was handed carried no employee number; and
 * its "Co-scholastics" filter read `is_elective` off the allocation, which is a
 * different fact entirely — a co-scholastic subject is one whose `subject_type`
 * says so, and an elective is a subject students choose.
 */
export function QuickMappingView({
  data,
  rows,
}: {
  data: MappingWorkspace;
  rows: MappingRow[];
}) {
  const { pending, setTeachers } = useMappingWrites();

  const [armed, setArmed] = useState<string | null>(null);
  const [armedRole, setArmedRole] = useState<'primary' | 'assistant'>('primary');
  const [staffSearch, setStaffSearch] = useState('');

  const [classFilter, setClassFilter] = useState('all');
  const [sectionFilter, setSectionFilter] = useState('all');
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [unmappedOnly, setUnmappedOnly] = useState(false);
  const [coScholasticOnly, setCoScholasticOnly] = useState(false);
  const [showEmployeeNo, setShowEmployeeNo] = useState(false);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  /* ---- The left panel: who, and how much they already carry ------------- */
  const workload = useMemo(() => {
    const counts = new Map<string, { subjects: number; periods: number; names: string[] }>();
    for (const row of rows) {
      for (const person of [...row.primary, ...row.assistants]) {
        const entry = counts.get(person.id) ?? { subjects: 0, periods: 0, names: [] };
        entry.subjects += 1;
        entry.periods += row.weeklyPeriods;
        if (!entry.names.includes(row.subjectName)) entry.names.push(row.subjectName);
        counts.set(person.id, entry);
      }
    }

    const leading = new Map<string, string[]>();
    for (const section of data.sections) {
      const cls = data.classes.find((row) => row.id === section.class_id);
      const label = `${cls?.name ?? ''} ${section.name}`.trim();
      for (const id of [section.class_teacher_id, section.assistant_class_teacher_id]) {
        if (!id) continue;
        leading.set(id, [...(leading.get(id) ?? []), label]);
      }
    }

    const needle = staffSearch.trim().toLowerCase();

    return data.staff
      .map((person) => ({
        ...person,
        subjects: counts.get(person.id)?.subjects ?? 0,
        periods: counts.get(person.id)?.periods ?? 0,
        subjectNames: counts.get(person.id)?.names ?? [],
        leads: leading.get(person.id) ?? [],
      }))
      .filter(
        (person) =>
          !needle ||
          `${person.name} ${person.employee_no ?? ''} ${person.designation ?? ''}`
            .toLowerCase()
            .includes(needle),
      );
  }, [data.staff, data.sections, data.classes, rows, staffSearch]);

  /* ---- The right panel: what there is to map ---------------------------- */
  const sectionsOfClass = useMemo(
    () =>
      classFilter === 'all'
        ? data.sections
        : data.sections.filter((section) => section.class_id === classFilter),
    [data.sections, classFilter],
  );

  const filtered = useMemo(
    () =>
      rows.filter((row) => {
        if (classFilter !== 'all' && row.classId !== classFilter) return false;
        // A whole-class row belongs to every section of its class, so filtering
        // to one section must not hide the subject that section actually takes.
        if (sectionFilter !== 'all' && !row.wholeClass && row.sectionId !== sectionFilter) {
          return false;
        }
        if (sectionFilter !== 'all' && row.wholeClass) {
          const section = data.sections.find((candidate) => candidate.id === sectionFilter);
          if (!section || section.class_id !== row.classId) return false;
        }
        if (subjectFilter !== 'all' && row.subjectId !== subjectFilter) return false;
        if (unmappedOnly && row.mapped) return false;
        if (coScholasticOnly && !row.isCoScholastic) return false;
        return true;
      }),
    [rows, classFilter, sectionFilter, subjectFilter, unmappedOnly, coScholasticOnly, data.sections],
  );

  const shown = filtered.slice((page - 1) * pageSize, page * pageSize);
  const armedPerson = data.staff.find((person) => person.id === armed) ?? null;

  const assign = (row: MappingRow) => {
    if (!armedPerson) return;
    const next =
      armedRole === 'primary' ? withPrimary(row, armedPerson.id) : withAssistant(row, armedPerson.id);
    const displaced =
      armedRole === 'primary' && row.primary[0] && row.primary[0].id !== armedPerson.id
        ? row.primary[0]
        : null;

    setTeachers(
      row.allocationId,
      next.primary,
      next.assistants,
      displaced
        ? `${armedPerson.name} takes ${row.className} ${row.sectionName} ${row.subjectName} — ${displaced.name} replaced`
        : `${armedPerson.name} → ${row.className} ${row.sectionName} ${row.subjectName}`,
    );
  };

  return (
    <div className="space-y-3">
      {/* ---- Filters ------------------------------------------------------
          One row that wraps as a whole rather than three selects and three
          ticks competing for the same line. At 1440px the last tick — Employee
          no — used to sit past the card's right edge and be clipped by its own
          `overflow`, so a control that had been asked for twice was invisible
          at every width the app is actually used at. */}
      <div className="surface-card flex flex-wrap items-center gap-x-3 gap-y-2.5 p-2.5">
        <Select
          value={classFilter}
          onValueChange={(value) => {
            setClassFilter(value);
            setSectionFilter('all');
            setPage(1);
          }}
        >
          <SelectTrigger size="sm" className="w-36">
            <SelectValue placeholder="Class" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All classes</SelectItem>
            {data.classes.map((cls) => (
              <SelectItem key={cls.id} value={cls.id}>
                {cls.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={sectionFilter}
          onValueChange={(value) => {
            setSectionFilter(value);
            setPage(1);
          }}
        >
          <SelectTrigger size="sm" className="w-36">
            <SelectValue placeholder="Section" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All sections</SelectItem>
            {sectionsOfClass.map((section) => (
              <SelectItem key={section.id} value={section.id}>
                {classFilter === 'all'
                  ? `${data.classes.find((cls) => cls.id === section.class_id)?.name ?? ''} ${section.name}`
                  : section.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={subjectFilter}
          onValueChange={(value) => {
            setSubjectFilter(value);
            setPage(1);
          }}
        >
          <SelectTrigger size="sm" className="w-40">
            <SelectValue placeholder="Subject" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All subjects</SelectItem>
            {data.subjects.map((subject) => (
              <SelectItem key={subject.id} value={subject.id}>
                {subject.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {/* `Tickable`, not `<label><Checkbox/></label>`. Radix's checkbox
            renders a button, a label forwards activation to the control it
            wraps, and the two loop until the main thread stops answering — the
            page paints and then every script on it times out, which reads
            exactly like a dead server. All three of these were that shape. */}
        <div className="ml-auto flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
          <Tickable
            on={unmappedOnly}
            className="w-auto"
            onToggle={() => {
              setUnmappedOnly((value) => !value);
              setPage(1);
            }}
          >
            Only without a teacher
          </Tickable>
          <Tickable
            on={coScholasticOnly}
            className="w-auto"
            onToggle={() => {
              setCoScholasticOnly((value) => !value);
              setPage(1);
            }}
          >
            Co-scholastic only
          </Tickable>
          <Tickable
            on={showEmployeeNo}
            className="w-auto"
            onToggle={() => setShowEmployeeNo((value) => !value)}
          >
            Employee no
          </Tickable>
        </div>
      </div>

      <div className="grid items-start gap-3 lg:grid-cols-[300px_1fr]">
        {/* ---- Who -------------------------------------------------------- */}
        <div className="surface-card overflow-hidden">
          <div className="border-b border-border bg-gradient-to-br from-primary-subtle/40 to-transparent px-3 py-3">
            <p className="mb-2 flex items-baseline gap-1.5 text-sm font-semibold">
              Teachers
              <span className="text-xs font-normal text-muted-foreground tabular-nums">
                {workload.filter((person) => person.subjects === 0).length} on nothing yet
              </span>
            </p>
            <div className="relative">
              <Search
                className="absolute top-2.5 left-2.5 size-3.5 text-muted-foreground"
                aria-hidden
              />
              <Input
                value={staffSearch}
                onChange={(event) => setStaffSearch(event.target.value)}
                placeholder="Find a teacher"
                className="h-9 pl-8 text-sm"
              />
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {armedPerson
                ? 'Now click Assign on any row on the right.'
                : 'Pick a teacher to map them across several subjects at once.'}
            </p>
          </div>

          <div className="max-h-[560px] divide-y divide-border overflow-y-auto">
            {workload.map((person) => {
              const isArmed = armed === person.id;
              return (
                <button
                  key={person.id}
                  type="button"
                  onClick={() => setArmed(isArmed ? null : person.id)}
                  className={cn(
                    'flex w-full items-start gap-2.5 px-3 py-2.5 text-left transition-colors',
                    isArmed ? 'bg-primary-subtle/60' : 'hover:bg-accent/30',
                  )}
                >
                  <span
                    className={cn(
                      'mt-1.5 size-2 shrink-0 rounded-full',
                      person.subjects > 0 ? 'bg-success' : 'bg-warning',
                    )}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-medium">{person.name}</span>
                      {isArmed && <Zap className="size-3.5 shrink-0 text-primary" aria-hidden />}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                      {showEmployeeNo && person.employee_no
                        ? `${person.employee_no} · `
                        : ''}
                      {person.subjects === 0
                        ? 'No subject yet'
                        : `${person.subjects} subject${person.subjects === 1 ? '' : 's'}${
                            person.periods ? ` · ${person.periods} periods` : ''
                          }`}
                    </span>
                    {person.leads.length > 0 && (
                      <span className="mt-1 flex flex-wrap gap-1">
                        {person.leads.map((label) => (
                          <span
                            key={label}
                            className="inline-flex items-center gap-1 rounded-full bg-info-subtle px-1.5 py-0.5 text-[10px] font-medium text-info-strong"
                          >
                            <UserRound className="size-2.5" aria-hidden />
                            {label}
                          </span>
                        ))}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}

            {workload.length === 0 && (
              <p className="px-3 py-8 text-center text-sm text-muted-foreground">
                No teacher matches “{staffSearch}”.
              </p>
            )}
          </div>
        </div>

        {/* ---- What ------------------------------------------------------- */}
        <div className="surface-card overflow-hidden">
          {!armedPerson && (
            <div className="border-b border-border bg-gradient-to-br from-primary-subtle/40 to-transparent px-4 py-3">
              <p className="text-sm font-semibold">What there is to map</p>
              <p className="text-xs text-muted-foreground">
                Every allocation in {data.year?.name ?? 'this academic year'}. Pick somebody on the
                left and each row grows an Assign button.
              </p>
            </div>
          )}
          {armedPerson && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-primary-subtle/40 px-4 py-2.5">
              <p className="text-sm">
                Mapping <span className="font-semibold">{armedPerson.name}</span> as
              </p>
              <div className="flex items-center gap-2">
                <div className="flex gap-1 rounded-md border border-border bg-card p-0.5">
                  {(
                    [
                      ['primary', 'Subject teacher'],
                      ['assistant', 'Co-teacher'],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setArmedRole(value)}
                      className={cn(
                        'rounded px-2.5 py-1 text-xs font-medium transition-colors',
                        armedRole === value
                          ? 'bg-primary text-primary-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <Button variant="ghost" size="sm" onClick={() => setArmed(null)}>
                  Done
                </Button>
              </div>
            </div>
          )}

          <div className="max-h-[560px] overflow-auto">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 z-10 bg-surface text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                <tr>
                  <th className="px-3 py-2">Class</th>
                  <th className="px-3 py-2">Section</th>
                  <th className="px-3 py-2">Subject</th>
                  <th className="min-w-52 px-3 py-2">Subject teacher</th>
                  <th className="min-w-52 px-3 py-2">Co-teachers</th>
                  <th className="px-3 py-2">Class teacher</th>
                  {armedPerson && (
                    <th className="px-3 py-2">
                      <span className="sr-only">Assign</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {shown.map((row) => {
                  const alreadyOn =
                    armedPerson !== null &&
                    [...row.primary, ...row.assistants].some(
                      (person) => person.id === armedPerson.id,
                    );

                  return (
                    <tr key={row.allocationId} className="hover:bg-accent/20">
                      <td className="px-3 py-2 font-medium whitespace-nowrap">{row.className}</td>

                      <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">
                        {row.wholeClass ? (
                          <span className="inline-flex items-center gap-1 text-xs">
                            <Layers className="size-3" aria-hidden />
                            {ALL_SECTIONS}
                          </span>
                        ) : (
                          row.sectionName
                        )}
                      </td>

                      <td className="px-3 py-2">
                        <span className="flex items-center gap-1.5">
                          <span
                            className={cn(
                              'size-1.5 shrink-0 rounded-full',
                              row.mapped ? 'bg-success' : 'bg-warning',
                            )}
                            aria-hidden
                          />
                          {row.subjectName}
                          {row.isCoScholastic && (
                            <Badge variant="ghost" className="text-[10px]">
                              Co-sch
                            </Badge>
                          )}
                        </span>
                      </td>

                      <td className="px-3 py-2">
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
                          showEmployeeNo={showEmployeeNo}
                          taken={row.assistants.map((person) => person.id)}
                          variant={row.mapped ? 'ghost' : 'dashed'}
                        />
                      </td>

                      <td className="px-3 py-2">
                        <div className="flex flex-wrap items-center gap-1">
                          {row.assistants.map((person) => (
                            <TeacherChip
                              key={person.id}
                              staff={person}
                              tone="muted"
                              showEmployeeNo={showEmployeeNo}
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

                      <td className="px-3 py-2 whitespace-nowrap">
                        {row.wholeClass ? (
                          <span className="text-xs text-muted-foreground">Per section</span>
                        ) : row.classTeacher ? (
                          <span className="inline-flex flex-col">
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-info-strong">
                              <UserRound className="size-3" aria-hidden />
                              {showEmployeeNo && row.classTeacher.employee_no
                                ? `${row.classTeacher.name} · ${row.classTeacher.employee_no}`
                                : row.classTeacher.name}
                            </span>
                            {row.assistantClassTeacher && (
                              <span className="text-[11px] text-muted-foreground">
                                2nd: {row.assistantClassTeacher.name}
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">Not named</span>
                        )}
                      </td>

                      {armedPerson && (
                        <td className="px-3 py-2 text-right">
                          {alreadyOn ? (
                            <span className="inline-flex items-center gap-1 text-xs text-success-strong">
                              <Check className="size-3.5" aria-hidden />
                              On it
                            </span>
                          ) : (
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={!data.canEdit || pending}
                              onClick={() => assign(row)}
                            >
                              Assign
                            </Button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}

                {shown.length === 0 && (
                  <tr>
                    <td
                      colSpan={armedPerson ? 7 : 6}
                      className="px-3 py-10 text-center text-muted-foreground"
                    >
                      Nothing matches those filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <MappingPager
            page={page}
            pageSize={pageSize}
            totalRows={filtered.length}
            onPage={setPage}
            onPageSize={(size) => {
              setPageSize(size);
              setPage(1);
            }}
          />
        </div>
      </div>
    </div>
  );
}
