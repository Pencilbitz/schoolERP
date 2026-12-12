'use client';

import { useMemo, useState } from 'react';
import { ArrowLeftRight, Search, UserRound } from '@/components/icons';

import { Meter } from '@/components/shared/board-atoms';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  rowsForTeacher,
  sectionsLedBy,
  type MappingRow,
  type MappingWorkspace,
} from '@/features/academic-setup/teacher-mapping-types';

import { MappingPager } from './MappingPager';
import { TeacherMappingDrawer } from './TeacherMappingDrawer';
import { TransferTeacherDialog } from './TransferTeacherDialog';

/**
 * The staff room, from the other side.
 *
 * The list this replaces counted "classes assigned" from allocations only, so
 * a class teacher of 6A who taught nothing appeared as "Unassigned" — which is
 * the opposite of true for the person who takes the register every morning.
 * Both titles are counted here, and shown, because a school reading this list
 * is deciding who has room for another subject.
 */
export function TeacherWiseView({ data, rows }: { data: MappingWorkspace; rows: MappingRow[] }) {
  const [search, setSearch] = useState('');
  const [designation, setDesignation] = useState('all');
  const [status, setStatus] = useState<'all' | 'assigned' | 'free'>('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [selected, setSelected] = useState<string | null>(null);
  /** Whose work is being handed over. The list is where a school asks for it. */
  const [handover, setHandover] = useState<string | null>(null);

  const teachers = useMemo(
    () =>
      data.staff.map((person) => {
        const theirs = rowsForTeacher(rows, person.id);
        const led = sectionsLedBy(data, person.id);
        return {
          ...person,
          rows: theirs,
          classes: new Set(theirs.map((row) => row.classId)).size,
          primaryCount: theirs.filter((row) =>
            row.primary.some((teacher) => teacher.id === person.id),
          ).length,
          assistantCount: theirs.filter((row) =>
            row.assistants.some((teacher) => teacher.id === person.id),
          ).length,
          periods: theirs.reduce((total, row) => total + row.weeklyPeriods, 0),
          led,
          busy: theirs.length > 0 || led.length > 0,
        };
      }),
    [data, rows],
  );

  const designations = useMemo(
    () =>
      [...new Set(data.staff.map((person) => person.designation).filter(Boolean))].sort() as string[],
    [data.staff],
  );

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return teachers.filter((person) => {
      if (
        needle &&
        !`${person.name} ${person.employee_no ?? ''} ${person.department ?? ''}`
          .toLowerCase()
          .includes(needle)
      ) {
        return false;
      }
      if (designation !== 'all' && person.designation !== designation) return false;
      if (status === 'assigned' && !person.busy) return false;
      if (status === 'free' && person.busy) return false;
      return true;
    });
  }, [teachers, search, designation, status]);

  const shown = filtered.slice((page - 1) * pageSize, page * pageSize);
  const classById = useMemo(() => new Map(data.classes.map((cls) => [cls.id, cls])), [data.classes]);

  /**
   * The busiest person in the school, as the scale the bars are drawn against.
   *
   * A school reads this list to decide who has room for another subject, and
   * that is a comparison between staff — not a percentage of anything. So the
   * bar is "this person against the most loaded person", which makes the empty
   * half of a short bar mean something. Floored at 1 so a school that has
   * mapped nothing does not divide by zero.
   */
  const busiest = Math.max(1, ...teachers.map((person) => person.rows.length));

  return (
    <section className="surface-card overflow-hidden">
      {/* ---- The head band -------------------------------------------------
          The filters belong to the list, so they sit on it. Floating above it
          on the page background, they read as page chrome — and the table
          under them reads as a second, unrelated thing. */}
      <div className="border-b border-border bg-gradient-to-br from-primary-subtle/40 to-transparent px-4 py-3.5 sm:px-5">
        <p className="text-sm font-semibold">The staff room, from the other side</p>
        <p className="text-xs text-muted-foreground">
          What each person is on, and who still has room. Both titles count — a class teacher who
          teaches nothing is not free.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface/40 px-4 py-3 sm:px-5">
        <div className="relative min-w-56 flex-1 sm:max-w-xs">
          <Search className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" aria-hidden />
          <Input
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
            placeholder="Name, employee number, department"
            className="h-9 pl-9"
          />
        </div>

        <Select
          value={designation}
          onValueChange={(value) => {
            setDesignation(value);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-48">
            <SelectValue placeholder="All designations" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All designations</SelectItem>
            {designations.map((value) => (
              <SelectItem key={value} value={value}>
                {value}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={status}
          onValueChange={(value) => {
            setStatus(value as typeof status);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Everybody</SelectItem>
            <SelectItem value="assigned">With a class or subject</SelectItem>
            <SelectItem value="free">On nothing yet</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* ---- Wide: a table ------------------------------------------------ */}
      <div className="hidden md:block">
        <Table>
          <TableHeader>
            <TableRow>
              {/* The row number column is gone. It numbered the PAGE, not the
                  staff — so the same person was #3 on one page size and #28 on
                  another — and it was a column of nothing on a list nobody
                  refers to by position. */}
              <TableHead className="px-4 sm:px-5">Teacher</TableHead>
              <TableHead className="w-full">Class teacher of</TableHead>
              <TableHead>Workload</TableHead>
              <TableHead className="text-right">Classes</TableHead>
              <TableHead className="text-right">Periods / week</TableHead>
              <TableHead className="px-4 text-right sm:px-5">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((person) => (
              <TableRow key={person.id} className="hover:bg-accent/20">
                <TableCell className="px-4 py-2.5 sm:px-5">
                  <p className="font-medium whitespace-nowrap">{person.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {[person.employee_no, person.designation ?? person.department]
                      .filter(Boolean)
                      .join(' · ') || 'Staff'}
                  </p>
                </TableCell>

                <TableCell className="py-2.5 whitespace-normal">
                  {person.led.length === 0 ? (
                    <span className="text-sm text-muted-foreground">—</span>
                  ) : (
                    <span className="flex flex-wrap gap-1">
                      {person.led.map(({ section, assistant }) => (
                        <Badge
                          key={section.id}
                          variant={assistant ? 'secondary' : 'info'}
                          className="gap-1 text-[11px]"
                        >
                          <UserRound className="size-3" aria-hidden />
                          {classById.get(section.class_id)?.name ?? '—'} {section.name}
                          {assistant && <span className="opacity-70">2nd</span>}
                        </Badge>
                      ))}
                    </span>
                  )}
                </TableCell>

                <TableCell className="py-2.5">
                  <div className="w-32 space-y-1">
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <span className="tabular-nums">
                        {person.rows.length} subject{person.rows.length === 1 ? '' : 's'}
                      </span>
                      {person.assistantCount > 0 && (
                        <span className="text-muted-foreground">
                          {person.assistantCount} assisting
                        </span>
                      )}
                    </div>
                    {/* `total={busiest}` and `tone="primary"` together: this
                        bar compares one person with the most loaded person —
                        "who has room" — rather than measuring progress towards
                        a target nobody set. In the completion tones it would
                        paint eleven of twelve staff amber for no reason. */}
                    <Meter done={person.rows.length} total={busiest} tone="primary" />
                  </div>
                </TableCell>

                <TableCell className="py-2.5 text-right tabular-nums">{person.classes}</TableCell>

                <TableCell className="py-2.5 text-right tabular-nums text-muted-foreground">
                  {person.periods || '—'}
                </TableCell>

                <TableCell className="px-4 py-2.5 text-right sm:px-5">
                  <div className="flex items-center justify-end gap-1">
                    {/* Beside Configure rather than inside it: "this person is
                        leaving, move their nine subjects" is the second thing a
                        school does to a staff row, and it had no verb anywhere
                        on the screen. Disabled when they hold nothing, so the
                        button cannot open a dialog with nothing in it. */}
                    {data.canEdit && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        disabled={!person.busy}
                        title={
                          person.busy
                            ? `Hand over everything ${person.name} is on`
                            : `${person.name} is on nothing to hand over`
                        }
                        aria-label={`Hand over ${person.name}'s work`}
                        onClick={() => setHandover(person.id)}
                        className="text-muted-foreground"
                      >
                        <ArrowLeftRight className="size-4" aria-hidden />
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => setSelected(person.id)}>
                      {data.canEdit ? 'Configure' : 'View'}
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}

            {shown.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                  No member of staff matches those filters.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      {/* ---- Narrow: the same rows, stacked --------------------------------
          A six-column table on a 390px phone is a horizontal scroll nobody
          discovers, and this list is read standing in a corridor as often as
          at a desk. */}
      <ul className="divide-y divide-border md:hidden">
        {shown.map((person) => (
          <li key={person.id} className="space-y-2 px-4 py-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-medium">{person.name}</p>
                <p className="text-xs text-muted-foreground">
                  {[person.employee_no, person.designation ?? person.department]
                    .filter(Boolean)
                    .join(' · ') || 'Staff'}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {data.canEdit && person.busy && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Hand over ${person.name}'s work`}
                    onClick={() => setHandover(person.id)}
                    className="text-muted-foreground"
                  >
                    <ArrowLeftRight className="size-4" aria-hidden />
                  </Button>
                )}
                <Button variant="ghost" size="sm" onClick={() => setSelected(person.id)}>
                  {data.canEdit ? 'Configure' : 'View'}
                </Button>
              </div>
            </div>

            {person.led.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {person.led.map(({ section, assistant }) => (
                  <Badge
                    key={section.id}
                    variant={assistant ? 'secondary' : 'info'}
                    className="gap-1 text-[11px]"
                  >
                    <UserRound className="size-3" aria-hidden />
                    {classById.get(section.class_id)?.name ?? '—'} {section.name}
                    {assistant && <span className="opacity-70">2nd</span>}
                  </Badge>
                ))}
              </div>
            )}

            <div className="space-y-1">
              <p className="text-xs text-muted-foreground tabular-nums">
                {person.rows.length} subject{person.rows.length === 1 ? '' : 's'} ·{' '}
                {person.classes} class{person.classes === 1 ? '' : 'es'}
                {person.periods ? ` · ${person.periods} periods` : ''}
              </p>
              <Meter done={person.rows.length} total={busiest} tone="primary" />
            </div>
          </li>
        ))}

        {shown.length === 0 && (
          <li className="px-4 py-10 text-center text-sm text-muted-foreground">
            No member of staff matches those filters.
          </li>
        )}
      </ul>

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

      {handover && (
        <TransferTeacherDialog
          open
          onOpenChange={(next) => !next && setHandover(null)}
          data={data}
          rows={rows}
          presetStaffId={handover}
        />
      )}

      {selected && (
        <TeacherMappingDrawer
          open
          onOpenChange={(next) => !next && setSelected(null)}
          data={data}
          rows={rows}
          staffId={selected}
          classById={classById}
        />
      )}
    </section>
  );
}
