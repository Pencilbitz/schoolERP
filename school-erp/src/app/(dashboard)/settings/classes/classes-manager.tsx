'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  ArrowRight,
  Armchair,
  GraduationCap,
  Info,
  Landmark,
  Layers,
  ListOrdered,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  Users,
  X,
} from '@/components/icon-set';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { SelectField, TextField } from '@/components/shared/form-fields';
import { EmptyState } from '@/components/shared/states';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  createSection,
  deleteClassRecord,
  deleteSection,
  saveClassWithSections,
  updateSection,
} from '@/features/academics/actions';
import { boardTone, normaliseClassBoard } from '@/features/school/boards';
import {
  CLASS_LEVELS,
  CUSTOM_LEVEL,
  classLevel,
  classLevelSortOrder,
  matchClassLevel,
  stageTone,
} from '@/features/academics/class-levels';
import {
  classWithSectionsSchema,
  sectionSchema,
  type ClassWithSectionsInput,
  type SectionInput,
} from '@/features/academics/schema';
import { useTransition } from '@/hooks/use-transition';
import { fullName } from '@/lib/format';
import { handleActionResult, toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { ClassRow, SectionRow } from '@/types/database';

interface StaffOption {
  id: string;
  first_name: string;
  last_name: string | null;
}

/**
 * The tab a class with no board — or with one the school has since removed —
 * is filed under. A sentinel rather than `null` because `Tabs` addresses its
 * panels by string, and "" is not a value it will select.
 */
const UNASSIGNED = '__unassigned__';

interface ClassesManagerProps {
  /**
   * The boards this school is affiliated to, primary first (0226).
   *
   * One board — the ordinary case — and this screen looks exactly as it always
   * did: no tabs, no board field in the dialog, nothing to decide. Two or more
   * and the ladder splits, because a school running a CBSE wing and a state
   * wing has two of everything and had been reading them in one list.
   */
  boards: string[];
  sessions: { id: string; name: string; is_active: boolean }[];
  selectedSessionId: string;
  /**
   * The year classes may be added to, or null when no session is active.
   *
   * Separate from `selectedSessionId` because the picker still reads closed
   * years — but a class typed into one is invisible everywhere else in the app,
   * so creating is pinned to the active year and the server refuses anything
   * else (`createClassWithSections`).
   */
  activeSessionId: string | null;
  classes: ClassRow[];
  sections: SectionRow[];
  staffOptions: StaffOption[];
  /** Live student counts keyed by class name and `class::section`. */
  strength: Record<string, number>;
  canEdit: boolean;
}

/**
 * How full something is, said in colour before it is said in numbers.
 *
 * Three bands rather than a gradient: a room with space in it, a room filling
 * up, and a room already over its capacity. The last is the only one anybody
 * has to act on, so it is the only one that gets the alarm colour.
 */
function fillTone(count: number, capacity: number | null) {
  if (capacity === null || capacity === 0) {
    return { bar: 'bg-muted-foreground/30', text: 'text-muted-foreground', percent: null };
  }
  const percent = Math.round((count / capacity) * 100);
  if (count > capacity) return { bar: 'bg-destructive', text: 'text-destructive', percent };
  if (percent >= 90) return { bar: 'bg-warning', text: 'text-warning-strong', percent };
  return { bar: 'bg-success', text: 'text-success-strong', percent };
}

/** A filled bar capped at 100% so an over-full room does not run off its track. */
function Meter({ percent, bar }: { percent: number | null; bar: string }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
      <div
        className={cn('h-full rounded-full transition-[width]', bar)}
        style={{ width: `${Math.min(percent ?? 0, 100)}%` }}
      />
    </div>
  );
}

function StatTile({
  icon: Icon,
  label,
  value,
  tone,
}: {
  icon: typeof Users;
  label: string;
  value: string;
  tone: string;
}) {
  return (
    <div className={cn('flex items-center gap-3 rounded-xl px-3 py-2.5 ring-1 ring-inset', tone)}>
      <Icon className="size-4 shrink-0 opacity-80" aria-hidden />
      <div className="min-w-0">
        <p className="truncate text-lg font-semibold leading-none tabular-nums">{value}</p>
        <p className="truncate text-xs opacity-80">{label}</p>
      </div>
    </div>
  );
}

export function ClassesManager({
  boards,
  sessions,
  selectedSessionId,
  activeSessionId,
  classes,
  sections,
  staffOptions,
  strength,
  canEdit,
}: ClassesManagerProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [selectedClassId, setSelectedClassId] = useState<string | null>(classes[0]?.id ?? null);
  const [classDialog, setClassDialog] = useState<{ open: boolean; record: ClassRow | null }>({
    open: false,
    record: null,
  });
  const [sectionDialog, setSectionDialog] = useState<{ open: boolean; record: SectionRow | null }>({
    open: false,
    record: null,
  });

  /**
   * A tab is only worth having when there is a choice to make.
   *
   * With one board — or none — every class is on the same ladder and the tab
   * strip would be a single tab, which is a heading pretending to be a control.
   */
  const boardTabbed = boards.length > 1;

  /**
   * The tabs, in the school's own board order, with "Not assigned" appended
   * only when something is actually in it.
   *
   * That last tab is not decoration. It is where classes created before this
   * school added its second board live, and where a class tagged with a board
   * that has since been removed lands — without it, those classes would be
   * filtered out of every tab and unreachable from this screen.
   */
  const tabs = useMemo(() => {
    if (!boardTabbed) return [];
    const orphans = classes.some((row) => normaliseClassBoard(boards, row.board) === null);
    return [
      ...boards.map((board) => ({ value: board, label: board })),
      ...(orphans ? [{ value: UNASSIGNED, label: 'Not assigned' }] : []),
    ];
  }, [boardTabbed, boards, classes]);

  const [activeBoard, setActiveBoard] = useState<string>(() => boards[0] ?? UNASSIGNED);

  /**
   * The active tab, corrected for a tab that is no longer there.
   *
   * The board strip is derived from data that can change under it — the last
   * unassigned class gets tagged, a board is dropped in School profile — and a
   * `Tabs` pointed at a value with no trigger renders an empty strip and an
   * empty list, which reads as "this year has no classes".
   */
  const board = tabs.some((tab) => tab.value === activeBoard) ? activeBoard : tabs[0]?.value ?? UNASSIGNED;

  /** The ladder of the board being read. The whole list when there are no tabs. */
  const visibleClasses = useMemo(() => {
    if (!boardTabbed) return classes;
    return classes.filter((row) => (normaliseClassBoard(boards, row.board) ?? UNASSIGNED) === board);
  }, [boardTabbed, boards, classes, board]);

  /** How many classes sit behind each tab, so a wing can be seen to be empty. */
  const countByTab = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of classes) {
      const key = normaliseClassBoard(boards, row.board) ?? UNASSIGNED;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [boards, classes]);

  // Falls back to the first class of the ACTIVE tab, not of the whole year:
  // switching board must not leave the panel on the other wing's class.
  const selectedClass = useMemo(
    () =>
      visibleClasses.find((c) => c.id === selectedClassId) ?? visibleClasses[0] ?? null,
    [visibleClasses, selectedClassId],
  );

  const classSections = useMemo(
    () => sections.filter((s) => s.class_id === selectedClass?.id),
    [sections, selectedClass],
  );

  /**
   * What the sections of the selected class add up to.
   *
   * Deliberately the sum of the SECTIONS rather than the class's own
   * `total_capacity`: the footer is there to be compared with the class figure
   * in the header, and a total copied from the thing it is meant to check
   * cannot disagree with it.
   */
  const sectionTotals = useMemo(() => {
    const students = classSections.reduce(
      (sum, section) => sum + (strength[`${selectedClass?.name}::${section.name}`] ?? 0),
      0,
    );
    const capped = classSections.filter((section) => section.capacity !== null);
    const capacity = capped.length
      ? capped.reduce((sum, section) => sum + (section.capacity ?? 0), 0)
      : null;
    return { students, capacity, tone: fillTone(students, capacity) };
  }, [classSections, selectedClass, strength]);

  const staffName = useMemo(
    () => new Map(staffOptions.map((s) => [s.id, fullName(s.first_name, s.last_name)])),
    [staffOptions],
  );

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
  const onActiveYear = activeSessionId !== null && selectedSessionId === activeSessionId;

  /**
   * A class is created UNDER a board, so a school with none configured has
   * nothing to create it under.
   *
   * Not a nicety. An untagged class lands on the "Not assigned" tab, outside
   * every wing, and is noticed a year later when a report comes out without it.
   * Stopping at the button — and saying which screen fixes it — costs thirty
   * seconds; letting it through costs a term. `saveClassWithSections` enforces
   * the same rule, because this is a form the browser can post to directly.
   */
  const hasBoards = boards.length > 0;
  const canCreate = canEdit && onActiveYear && hasBoards;

  // Counted over the visible ladder, not the year: with a tab strip up, a
  // "Classes: 24" tile above a list of 11 is a tile about somebody else's wing.
  const totals = useMemo(() => {
    const students = visibleClasses.reduce((sum, row) => sum + (strength[row.name] ?? 0), 0);
    const seats = visibleClasses.reduce((sum, row) => sum + (row.total_capacity ?? 0), 0);
    return {
      classes: visibleClasses.length,
      sections: sections.filter((s) => visibleClasses.some((c) => c.id === s.class_id)).length,
      students,
      seats,
    };
  }, [visibleClasses, sections, strength]);

  function changeSession(sessionId: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.set('session', sessionId);
    router.push(`/settings/classes?${params.toString()}`);
  }

  return (
    <div className="space-y-4">
      {/* Year, totals and the one button that writes */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <Select value={selectedSessionId} onValueChange={changeSession}>
            <SelectTrigger className="w-full sm:w-64" aria-label="Academic session">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {sessions.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}
                  {s.is_active ? ' · Active' : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {onActiveYear && (
            <Badge variant="success" className="hidden shrink-0 sm:inline-flex">
              Active year
            </Badge>
          )}
        </div>

        {canCreate && (
          <Button onClick={() => setClassDialog({ open: true, record: null })}>
            <Plus className="size-4" aria-hidden />
            Add class
          </Button>
        )}
      </div>

      {/* The first thing to go and do, when it has not been done */}
      {canEdit && !hasBoards && (
        <div className="flex flex-col gap-2 rounded-xl bg-warning-subtle px-4 py-3 text-sm text-warning-strong ring-1 ring-inset ring-warning/30 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-start gap-2">
            <Landmark className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              No board is configured yet. Classes are created under a board — add at least one to
              your school profile and this screen will let you build the ladder under it.
            </span>
          </p>
          <Button size="sm" variant="outline" className="shrink-0 bg-card" asChild>
            <Link href="/settings/school-profile">
              Add a board
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          </Button>
        </div>
      )}

      {/* Why the Add button is not there */}
      {canEdit && hasBoards && !onActiveYear && (
        <div className="flex flex-col gap-2 rounded-xl bg-info-subtle px-4 py-3 text-sm text-info-strong ring-1 ring-inset ring-info/25 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-start gap-2">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              {activeSession
                ? `You are reading ${sessions.find((s) => s.id === selectedSessionId)?.name ?? 'another year'}. Classes are only added to the active year, ${activeSession.name}.`
                : 'No academic session is active, so classes cannot be added. Mark the running year active first.'}
            </span>
          </p>
          {activeSession ? (
            <Button
              size="sm"
              variant="outline"
              className="shrink-0 bg-card"
              onClick={() => changeSession(activeSession.id)}
            >
              Go to {activeSession.name}
              <ArrowRight className="size-3.5" aria-hidden />
            </Button>
          ) : (
            <Button size="sm" variant="outline" className="shrink-0 bg-card" asChild>
              <Link href="/settings/academic-sessions">Academic sessions</Link>
            </Button>
          )}
        </div>
      )}

      {/*
        One tab per board.
        `Tabs` here is a filter, not a container: the panels would all render
        the same two-column layout with a different list in it, so the content
        stays outside and only the strip is the control. `TabsList` alone still
        gives the roving-tabindex and arrow-key behaviour a row of filter
        buttons would have to reimplement.
      */}
      {boardTabbed && (
        <Tabs value={board} onValueChange={setActiveBoard}>
          <TabsList className="h-auto w-full flex-wrap justify-start gap-1 p-1">
            {tabs.map((tab) => {
              const count = countByTab.get(tab.value) ?? 0;
              const tone = boardTone(boards, tab.value === UNASSIGNED ? null : tab.value);
              return (
                <TabsTrigger key={tab.value} value={tab.value} className="gap-2">
                  <span
                    className={cn('size-2 shrink-0 rounded-full', tone.rail)}
                    aria-hidden
                  />
                  {tab.label}
                  <span className="rounded bg-muted px-1.5 text-xs font-medium tabular-nums text-muted-foreground">
                    {count}
                  </span>
                </TabsTrigger>
              );
            })}
          </TabsList>
        </Tabs>
      )}

      {visibleClasses.length === 0 ? (
        <EmptyState
          icon={boardTabbed ? Landmark : Layers}
          title={
            !hasBoards
              ? 'Set up a school board first'
              : boardTabbed
                ? board === UNASSIGNED
                  ? 'No unassigned classes'
                  : `No ${board} classes yet`
                : 'No classes in this academic year'
          }
          description={
            !hasBoards
              ? 'Classes belong to a board — CBSE, ICSE, a state board. Record at least one on the school profile and the class list opens up.'
              : boardTabbed && board !== UNASSIGNED
                ? `Add the classes your ${board} wing runs this year. They are created under ${board} and stay on this tab.`
                : 'Add the classes this academic year runs. Pick each one from the list, and name it the way your school does.'
          }
          action={
            !hasBoards && canEdit ? (
              <Button asChild>
                <Link href="/settings/school-profile">Go to school profile</Link>
              </Button>
            ) : canCreate ? (
              <Button onClick={() => setClassDialog({ open: true, record: null })}>
                <Plus className="size-4" aria-hidden />
                Add class
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-fill-4">
            <StatTile
              icon={Layers}
              label="Classes"
              value={String(totals.classes)}
              tone="bg-primary-subtle text-primary-subtle-foreground ring-primary/20"
            />
            <StatTile
              icon={GraduationCap}
              label="Sections"
              value={String(totals.sections)}
              tone="bg-info-subtle text-info-strong ring-info/20"
            />
            <StatTile
              icon={Users}
              label="Students on roll"
              value={String(totals.students)}
              tone="bg-success-subtle text-success-strong ring-success/20"
            />
            <StatTile
              icon={Armchair}
              label={totals.seats ? 'Seats set up' : 'No capacities set'}
              value={totals.seats ? String(totals.seats) : '—'}
              tone="bg-warning-subtle text-warning-strong ring-warning/25"
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-[minmax(0,21rem)_minmax(0,1fr)]">
            {/* Classes, in the order the school climbs them */}
            <Card className="overflow-hidden">
              <CardContent className="p-2">
                <ul className="space-y-1">
                  {visibleClasses.map((row) => {
                    const active = row.id === selectedClass?.id;
                    const count = strength[row.name] ?? 0;
                    const tone = stageTone(row.class_type);
                    const sectionCount = sections.filter((s) => s.class_id === row.id).length;
                    return (
                      // One row per class: the row selects it, the pencil edits
                      // it in the same dialog it was created in. The pencil is a
                      // sibling of the row button rather than inside it — a
                      // button within a button is invalid, and on touch it is
                      // the half that would swallow the tap.
                      <li
                        key={row.id}
                        className={cn(
                          'group relative flex items-center gap-1 overflow-hidden rounded-lg pl-4 pr-1 transition-colors',
                          active
                            ? 'bg-primary-subtle text-primary-subtle-foreground'
                            : 'hover:bg-accent/40',
                        )}
                      >
                        {/* The stage, as a colour you learn once */}
                        <span
                          className={cn('absolute inset-y-1 left-1 w-1 rounded-full', tone.rail)}
                          aria-hidden
                        />
                        <button
                          type="button"
                          onClick={() => setSelectedClassId(row.id)}
                          aria-current={active ? 'true' : undefined}
                          className="flex min-w-0 flex-1 items-center gap-3 rounded-md py-2 text-left text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">{row.name}</span>
                            <span
                              className={cn(
                                'block truncate text-xs',
                                active ? 'opacity-80' : 'text-muted-foreground',
                              )}
                            >
                              {sectionCount} {sectionCount === 1 ? 'section' : 'sections'} · {count}{' '}
                              {count === 1 ? 'student' : 'students'}
                            </span>
                          </span>
                          <span
                            className={cn(
                              'shrink-0 rounded-md px-1.5 py-0.5 text-[0.7rem] font-medium tabular-nums',
                              active ? 'bg-card/70' : 'bg-muted text-muted-foreground',
                            )}
                            title="Display sequence"
                          >
                            {row.sort_order}
                          </span>
                        </button>
                        {canEdit && (
                          <Button
                            size="icon"
                            variant="ghost"
                            className="size-8 shrink-0 opacity-60 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                            onClick={() => setClassDialog({ open: true, record: row })}
                            aria-label={`Edit ${row.name}`}
                            title={`Edit ${row.name}`}
                          >
                            <Pencil className="size-3.5" aria-hidden />
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </CardContent>
            </Card>

            {/* Sections of the selected class */}
            {selectedClass && (
              <Card className="overflow-hidden pt-0">
                <ClassHeader
                  record={selectedClass}
                  students={strength[selectedClass.name] ?? 0}
                  sections={classSections.length}
                  canEdit={canEdit}
                  onEdit={() => setClassDialog({ open: true, record: selectedClass })}
                  onAddSection={() => setSectionDialog({ open: true, record: null })}
                  onDelete={async () => {
                    toastResult(await deleteClassRecord(selectedClass.id), 'Class deleted.');
                    setSelectedClassId(null);
                    router.refresh();
                  }}
                />

                <CardContent className="px-0 pb-0">
                  {classSections.length === 0 ? (
                    <EmptyState
                      icon={Users}
                      title="No sections"
                      description="Add sections such as A, B or C to split this class."
                      className="py-8"
                    />
                  ) : (
                    /*
                      One row per section rather than a card each.
                      Cards gave every section a box of its own and still made
                      the only question anybody asks of this screen — how full is
                      each room, and do the rooms add up to the class — a matter
                      of reading four separate tiles and adding them up. A table
                      puts capacity and occupancy in columns that line up down
                      the page, and the footer does the addition.
                    */
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Section</TableHead>
                          <TableHead className="hidden sm:table-cell">Class teacher</TableHead>
                          <TableHead className="text-right">Capacity</TableHead>
                          <TableHead className="text-right">Occupied</TableHead>
                          <TableHead className="w-44">Fill</TableHead>
                          <TableHead className="w-0 text-right">
                            <span className="sr-only">Actions</span>
                          </TableHead>
                        </TableRow>
                      </TableHeader>

                      <TableBody>
                        {classSections.map((section) => {
                          const count = strength[`${selectedClass.name}::${section.name}`] ?? 0;
                          const tone = fillTone(count, section.capacity);
                          return (
                            <TableRow key={section.id}>
                              <TableCell className="font-medium">
                                <span className="flex items-center gap-2">
                                  <span
                                    className="grid size-6 shrink-0 place-items-center rounded-md bg-primary-subtle text-xs font-bold text-primary-subtle-foreground"
                                    aria-hidden
                                  >
                                    {section.name.slice(0, 2)}
                                  </span>
                                  Section {section.name}
                                </span>
                              </TableCell>
                              <TableCell className="hidden max-w-[14rem] truncate text-muted-foreground sm:table-cell">
                                {section.class_teacher_id
                                  ? staffName.get(section.class_teacher_id) ?? 'Unknown'
                                  : '—'}
                              </TableCell>
                              <TableCell className="text-right tabular-nums">
                                {section.capacity ?? '—'}
                              </TableCell>
                              <TableCell
                                className={cn('text-right font-medium tabular-nums', tone.text)}
                              >
                                {count}
                              </TableCell>
                              <TableCell>
                                <div className="flex items-center gap-2">
                                  <div className="min-w-12 flex-1">
                                    <Meter percent={tone.percent} bar={tone.bar} />
                                  </div>
                                  <span
                                    className={cn(
                                      'w-16 shrink-0 text-right text-xs font-medium tabular-nums',
                                      tone.text,
                                    )}
                                  >
                                    {tone.percent === null
                                      ? 'No cap'
                                      : count > (section.capacity ?? 0)
                                        ? `+${count - (section.capacity ?? 0)}`
                                        : `${tone.percent}%`}
                                  </span>
                                </div>
                              </TableCell>
                              {/*
                                Read-only but for the delete.
                                A section is edited where it was created — the
                                class dialog — so a second pencil here would be
                                a second form for the same row, and the two
                                would drift. What is left is the one act the
                                dialog cannot express safely: removing a section
                                outright, behind a confirmation.
                              */}
                              <TableCell className="text-right">
                                {canEdit && (
                                  <ConfirmDialog
                                    trigger={
                                      <Button
                                        size="icon"
                                        variant="ghost"
                                        className="size-8 text-destructive"
                                        aria-label={`Delete section ${section.name}`}
                                      >
                                        <Trash2 className="size-3.5" aria-hidden />
                                      </Button>
                                    }
                                    title={`Delete section ${section.name}?`}
                                    description="This cannot be undone."
                                    confirmLabel="Delete"
                                    destructive
                                    onConfirm={async () => {
                                      toastResult(
                                        await deleteSection(section.id),
                                        'Section deleted.',
                                      );
                                      router.refresh();
                                    }}
                                  />
                                )}
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>

                      {/* The addition, done once, where the eye ends up anyway */}
                      <TableFooter>
                        <TableRow>
                          <TableCell className="font-medium">
                            {classSections.length}{' '}
                            {classSections.length === 1 ? 'section' : 'sections'}
                          </TableCell>
                          <TableCell className="hidden sm:table-cell" />
                          <TableCell className="text-right tabular-nums">
                            {sectionTotals.capacity === null ? '—' : sectionTotals.capacity}
                          </TableCell>
                          <TableCell
                            className={cn(
                              'text-right font-semibold tabular-nums',
                              sectionTotals.tone.text,
                            )}
                          >
                            {sectionTotals.students}
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              <div className="min-w-12 flex-1">
                                <Meter
                                  percent={sectionTotals.tone.percent}
                                  bar={sectionTotals.tone.bar}
                                />
                              </div>
                              <span
                                className={cn(
                                  'w-16 shrink-0 text-right text-xs font-semibold tabular-nums',
                                  sectionTotals.tone.text,
                                )}
                              >
                                {sectionTotals.tone.percent === null
                                  ? '—'
                                  : `${sectionTotals.tone.percent}%`}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell />
                        </TableRow>
                      </TableFooter>
                    </Table>
                  )}
                </CardContent>
              </Card>
            )}
          </div>
        </>
      )}

      {/*
        Mounted only while it is open, and keyed by what it is editing. The
        dialog's initial state — the form values and which rung the picker sits
        on — is read once on mount, so remounting is what makes "Add class"
        open blank after an edit rather than holding the last record's answers.
      */}
      {classDialog.open && (
        <ClassDialog
          key={classDialog.record?.id ?? 'new'}
          record={classDialog.record}
          sessionId={activeSessionId ?? selectedSessionId}
          boards={boards}
          // A new class lands on the tab it was started from — nobody presses
          // "Add class" on the CBSE tab meaning to file it under the state
          // board. `UNASSIGNED` maps back to null, which is what "no board"
          // actually is in the database.
          defaultBoard={
            boardTabbed ? (board === UNASSIGNED ? null : board) : boards[0] ?? null
          }
          // Every class in the year, not just this tab's: the name has to be
          // unique across the SESSION (students carry it as text), so the rung
          // picker has to see the other wing's classes too.
          siblings={classes}
          existingSections={
            classDialog.record
              ? sections.filter((s) => s.class_id === classDialog.record!.id)
              : []
          }
          sectionStrength={
            classDialog.record
              ? Object.fromEntries(
                  sections
                    .filter((s) => s.class_id === classDialog.record!.id)
                    .map((s) => [s.name, strength[`${classDialog.record!.name}::${s.name}`] ?? 0]),
                )
              : {}
          }
          onClose={() => setClassDialog({ open: false, record: null })}
        />
      )}

      {selectedClass && (
        <SectionDialog
          open={sectionDialog.open}
          record={sectionDialog.record}
          classId={selectedClass.id}
          className={selectedClass.name}
          staffOptions={staffOptions}
          onClose={() => setSectionDialog({ open: false, record: null })}
        />
      )}
    </div>
  );
}

/**
 * The selected class, washed in its stage colour.
 *
 * `admission_open` is shown here and nowhere else on this screen: it is real
 * and worth knowing, but it is set on Admission setup, so it appears as a
 * status with a way to go and change it rather than as a switch that happens
 * to live beside capacity.
 */
function ClassHeader({
  record,
  students,
  sections,
  canEdit,
  onEdit,
  onAddSection,
  onDelete,
}: {
  record: ClassRow;
  students: number;
  sections: number;
  canEdit: boolean;
  onEdit: () => void;
  onAddSection: () => void;
  onDelete: () => Promise<void>;
}) {
  const tone = stageTone(record.class_type);
  const fill = fillTone(students, record.total_capacity);

  return (
    <div className={cn('border-b px-6 py-4', tone.wash)}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate text-lg font-semibold tracking-tight">{record.name}</h2>
            {record.class_type && (
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset',
                  tone.chip,
                )}
              >
                {record.class_type}
              </span>
            )}
            <span className="inline-flex items-center gap-1 rounded-full bg-card/70 px-2 py-0.5 text-xs font-medium text-muted-foreground ring-1 ring-inset ring-border">
              <ListOrdered className="size-3" aria-hidden />
              Seq {record.sort_order}
            </span>
            {record.admission_open && (
              <Badge variant="info" asChild>
                <Link href="/settings/admission-setup">Admissions open</Link>
              </Badge>
            )}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {sections} {sections === 1 ? 'section' : 'sections'} · {students}{' '}
            {students === 1 ? 'student' : 'students'}
            {record.total_capacity ? ` of ${record.total_capacity} seats` : ''}
          </p>
          {record.total_capacity ? (
            <div className="mt-2 max-w-xs space-y-1">
              <Meter percent={fill.percent} bar={fill.bar} />
              <p className={cn('text-xs font-medium tabular-nums', fill.text)}>
                {students > record.total_capacity
                  ? `Over capacity by ${students - record.total_capacity}`
                  : `${fill.percent}% full`}
              </p>
            </div>
          ) : null}
        </div>

        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" className="bg-card" onClick={onEdit}>
              <Pencil className="size-3.5" aria-hidden />
              Edit class
            </Button>
            <ConfirmDialog
              trigger={
                <Button size="sm" variant="ghost" className="text-destructive">
                  <Trash2 className="size-3.5" aria-hidden />
                  Delete
                </Button>
              }
              title={`Delete ${record.name}?`}
              description="Its sections will be removed too. Students already recorded against this class keep their class name."
              confirmLabel="Delete class"
              destructive
              onConfirm={onDelete}
            />
            <Button size="sm" onClick={onAddSection}>
              <Plus className="size-3.5" aria-hidden />
              Add section
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * One form for a class, whether it is being created or changed.
 *
 * Three things it does that the old dialog did not:
 *
 *   * It asks which rung of the school this is, from a list every school
 *     recognises, and that one answer fills in the name, the stage and the
 *     sequence. All three stay editable — "Class 5", "Grade 5" and "V" are the
 *     same rung under three house styles, and only the school knows which is
 *     its own. The picker decides the ORDER; the school decides the words.
 *   * It takes the sections with it. The split is decided while the class
 *     capacity is being typed, and it used to be recorded two screens later.
 *   * It is the same form on the way back in. Edit opens this dialog with the
 *     sections already in it, so there is one layout to learn rather than a
 *     create form and a different edit form.
 *
 * Picking a rung again refills name, stage and sequence deliberately: the
 * picker is the first control, so a change to it is a change of mind about what
 * is being created, not a tweak to something typed below.
 */
function ClassDialog({
  record,
  sessionId,
  boards,
  defaultBoard,
  siblings,
  existingSections,
  sectionStrength,
  onClose,
}: {
  record: ClassRow | null;
  sessionId: string;
  /** The school's boards. Empty or single means the board field is not shown. */
  boards: string[];
  /** The board a NEW class starts on — the tab it was opened from. */
  defaultBoard: string | null;
  /** The classes already in this year — the rungs the picker marks as taken. */
  siblings: ClassRow[];
  /** The sections of the class being edited; empty when creating. */
  existingSections: SectionRow[];
  /** Live student counts for those sections, keyed by section name. */
  sectionStrength: Record<string, number>;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  // An existing class is matched back to its rung, so reopening "Grade 4" lands
  // on the fourth rung rather than on Custom — otherwise the sequence the
  // picker offers is wrong for a class it understands perfectly well.
  const [level, setLevel] = useState<string>(() =>
    record ? matchClassLevel(record.name)?.value ?? CUSTOM_LEVEL : '',
  );

  const form = useForm<ClassWithSectionsInput>({
    resolver: zodResolver(classWithSectionsSchema),
    defaultValues: {
      academic_session_id: record?.academic_session_id ?? sessionId,
      name: record?.name ?? '',
      // A class saved before the school added its boards has none. It falls back
      // to the tab it is being edited on — or, for a single-board school, to the
      // one board there is — so re-tagging it is a save rather than a decision.
      board: (record ? normaliseClassBoard(boards, record.board) : null) ?? defaultBoard ?? '',
      class_type: record?.class_type ?? '',
      total_capacity: record?.total_capacity ?? null,
      sort_order: record?.sort_order ?? 0,
      /*
        A class must have at least one section, so a new one opens with A
        already on the form. The alternative is a rule the school meets by
        reading an error message: they fill the whole dialog in, press Add
        class, and are told the thing they were never asked for.

        An EXISTING class is shown exactly what it has, empty list included —
        one of those is a class saved before this rule, and silently inventing
        a section for it on screen would be this form deciding, unasked, how a
        school that already has children on its roll is organised. It asks
        instead: the row appears, blank, and cannot be saved unnamed.
      */
      sections: record
        ? existingSections.map((section) => ({
            id: section.id,
            name: section.name,
            capacity: section.capacity,
          }))
        : [{ id: null, name: 'A', capacity: null }],
    },
  });

  // `keyName: 'key'` because the default is `id`, which would shadow the
  // section's own id on every row — and then every existing section would look
  // new, so saving would insert duplicates and delete the originals.
  const sections = useFieldArray({ control: form.control, name: 'sections', keyName: 'key' });

  const boardTabbed = boards.length > 1;

  const picked = classLevel(level);
  // `useWatch` rather than `form.watch`, which the React Compiler refuses to
  // memoise around and so opts the whole dialog out of compilation.
  const [watchedBoard, watchedName, watchedOrder, watchedStage, watchedCapacity, watchedSections] =
    useWatch({
      control: form.control,
      name: ['board', 'name', 'sort_order', 'class_type', 'total_capacity', 'sections'],
    });

  const currentBoard = typeof watchedBoard === 'string' && watchedBoard ? watchedBoard : null;

  /**
   * Rungs already taken, and by whom — but only on the board being filled in.
   *
   * A school running two boards runs two ladders, and Class 1 existing in the
   * CBSE wing is no reason the state wing may not have one. So this is scoped
   * to the board being filled in: the other wing's Class 1 is not this wing's
   * business.
   *
   * ── Why it no longer disables the rung ─────────────────────────────────────
   * It did, and that was a rule nobody asked for. One board can genuinely run
   * the same rung twice — an English-medium Class 1 and a Tamil-medium one, a
   * morning shift and an afternoon one, an aided wing and an unaided one — and
   * a disabled rung left the school with no way to say so except "Something
   * else", which then guesses the stage and the sequence wrongly.
   *
   * The rule that actually exists is about the NAME, not the rung:
   * `unique (academic_session_id, name)`. So a taken rung is now a note beside
   * the option saying who holds it, `distinctName` suggests a free name, and
   * `onSubmit` refuses the one thing the database refuses.
   */
  const taken = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of siblings) {
      if (record && row.id === record.id) continue;
      if (boardTabbed && normaliseClassBoard(boards, row.board) !== currentBoard) continue;
      const match = matchClassLevel(row.name);
      if (match) map.set(match.value, row.name);
    }
    return map;
  }, [siblings, record, boardTabbed, boards, currentBoard]);

  /**
   * Every other class name in the year, lowercased, against the board holding
   * it — the uniqueness rule, and enough to tell the two collisions apart.
   *
   * A name held by ANOTHER wing wants qualifying by board ("Class 1 (State
   * Board)"). A name held by THIS wing cannot be: the board is already the one
   * in the box, so a board suffix would name two classes the same thing twice
   * over. Only the holder's board separates those two cases, so it is kept.
   */
  const usedNames = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const row of siblings) {
      if (record && row.id === record.id) continue;
      map.set(row.name.trim().toLowerCase(), normaliseClassBoard(boards, row.board));
    }
    return map;
  }, [siblings, record, boards]);

  /**
   * A name the session does not already hold.
   *
   * `unique (academic_session_id, name)` is deliberately unchanged by 0226:
   * students carry their class as text, so two "Class 1"s in one year would
   * merge every roll count, fee mapping and mark sheet between them.
   *
   * ── The two collisions, and why they get different suggestions ─────────────
   * Another wing holds the name → qualify it with the board. "Class 1 (State
   * Board)" is what every school with two affiliations writes by hand anyway.
   *
   * THIS wing holds the name → the board cannot separate them, and nothing here
   * knows what does: medium, shift, stream and wing are all real answers and
   * all the school's own. So it offers a numbered placeholder that is merely
   * free, and the description under the box asks for the real name.
   *
   * Suggested, never imposed — the box stays editable throughout.
   */
  function distinctName(label: string, board: string | null): string {
    const holder = usedNames.get(label.trim().toLowerCase());
    if (holder === undefined) return label;

    if (board && holder !== board && !usedNames.has(`${label} (${board})`.toLowerCase())) {
      return `${label} (${board})`;
    }

    for (let suffix = 2; suffix < 20; suffix += 1) {
      const candidate = `${label} (${suffix})`;
      if (!usedNames.has(candidate.toLowerCase())) return candidate;
    }
    return label;
  }
  const tone = stageTone(picked?.stage ?? watchedStage ?? null);

  /* The running split: what the sections add up to, against what the class was
     given. Shown live because the rule is easier to satisfy while typing than
     to be told about on submit. */
  const capacity = typeof watchedCapacity === 'number' ? watchedCapacity : null;
  const seats = (watchedSections ?? []).reduce(
    (sum, row) => sum + (typeof row?.capacity === 'number' ? row.capacity : 0),
    0,
  );
  const balanced = capacity === null || sections.fields.length === 0 || seats === capacity;

  /** The next free letter, so adding a section is one press and no typing. */
  function nextSectionName() {
    const used = new Set(
      (form.getValues('sections') ?? []).map((row) => String(row.name ?? '').trim().toUpperCase()),
    );
    return 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').find((letter) => !used.has(letter)) ?? '';
  }

  /**
   * Divide the class capacity across the sections, remainder to the earliest.
   *
   * 100 seats over 3 sections is 34/33/33 — the arithmetic nobody should be
   * doing in their head against a rule the form is about to enforce.
   */
  function splitEvenly() {
    const rows = sections.fields.length;
    if (capacity === null || rows === 0) return;
    const base = Math.floor(capacity / rows);
    const extra = capacity % rows;
    for (let index = 0; index < rows; index += 1) {
      form.setValue(`sections.${index}.capacity`, base + (index < extra ? 1 : 0), {
        shouldDirty: true,
        shouldValidate: true,
      });
    }
  }

  function chooseLevel(value: string) {
    setLevel(value);
    // Nothing is filled in for a rung the catalogue does not know, and what was
    // already typed is left alone: "Something else" is usually chosen after the
    // name has been written.
    if (value === CUSTOM_LEVEL) return;

    const nextLevel = classLevel(value);
    if (!nextLevel) return;
    form.setValue('name', distinctName(nextLevel.label, currentBoard), {
      shouldDirty: true,
      shouldValidate: true,
    });
    form.setValue('class_type', nextLevel.stage, { shouldDirty: true });
    form.setValue('sort_order', classLevelSortOrder(value), { shouldDirty: true });
  }

  function onSubmit(values: ClassWithSectionsInput) {
    // `classWithSectionsSchema` cannot express this: whether a board is required
    // depends on how many the SCHOOL has, which the schema never sees. The
    // server owns the rule (`resolveClassBoard`); this is the same rule said
    // early, on the field, rather than as a toast after a round trip.
    if (boardTabbed && !values.board) {
      form.setError('board', { message: 'Pick the board this class runs under.' });
      return;
    }

    /*
      The one rule the rung picker no longer enforces, said where it belongs.

      Two classes may sit on the same rung of the same board — that is the whole
      point of letting a taken rung be picked again — but they may not share a
      NAME: `unique (academic_session_id, name)`, and students, fee structures
      and the timetable all carry their class as that text. The database refuses
      it either way (and `saveClassWithSections` reads the 23505 back as this
      same field error, which is what catches a second tab racing this one);
      this is the same sentence without the round trip.
    */
    const name = String(values.name ?? '').trim();
    const holder = usedNames.get(name.toLowerCase());
    if (holder !== undefined) {
      form.setError('name', {
        message: holder
          ? `Your ${holder} wing already has a class called “${name}”. Give this one a name of its own — what tells them apart: the medium, the shift, the stream?`
          : `Another class this year is already called “${name}”. Give this one a name of its own.`,
      });
      return;
    }

    startTransition(async () => {
      const result = await saveClassWithSections(record?.id ?? null, values);
      if (
        handleActionResult(form, result, {
          successMessage: record ? 'Class updated.' : 'Class added.',
        })
      ) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open onOpenChange={(next) => !next && !pending && onClose()}>
      {/*
        The dialog is a column that owns the viewport height rather than a box
        that grows past it: the header and the footer are pinned and the fields
        scroll between them. With sections on the form this runs long, and on a
        phone the Save button used to sit below the fold with no way to reach
        it. `dvh` rather than `vh` for the same reason — mobile browser chrome
        eats the difference.
      */}
      <DialogContent className="flex max-h-[92dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="shrink-0 px-5 py-4 pr-12 text-left sm:px-6">
          <DialogTitle>{record ? `Edit ${record.name}` : 'Add class'}</DialogTitle>
          <DialogDescription>
            Pick the class, name it the way your school writes it, and split it into sections. The
            sequence decides the order it appears in everywhere.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(onSubmit)}
            className="flex min-h-0 flex-1 flex-col"
            noValidate
          >
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 sm:px-6">
              {/*
                Board first, and only when there is more than one.
                It comes before the rung because it changes what the rung picker
                says: which classes are already taken, and what name the picked
                rung is suggested under. Asking for it afterwards would mean
                re-deriving both the moment it was answered.
              */}
              {boardTabbed ? (
                <SelectField
                  control={form.control}
                  name="board"
                  label="Board"
                  required
                  description="Which wing this class runs under. It decides the tab the class appears on."
                  placeholder="Pick a board…"
                  options={boards.map((option) => ({ value: option, label: option }))}
                  onValueChange={(next) => {
                    // The suggested name is board-dependent — "Class 1" in one
                    // wing and "Class 1 (State Board)" in the other — so a board
                    // changed after the rung was picked has to re-suggest it.
                    // Only when the name is still the one WE suggested: a name
                    // the school typed is theirs and must not be overwritten.
                    const chosenLevel = classLevel(level);
                    if (!chosenLevel) return;
                    const current = String(form.getValues('name') ?? '').trim();
                    const ours =
                      current === chosenLevel.label ||
                      current === distinctName(chosenLevel.label, currentBoard);
                    if (!ours) return;
                    form.setValue('name', distinctName(chosenLevel.label, next), {
                      shouldDirty: true,
                      shouldValidate: true,
                    });
                  }}
                />
              ) : (
                /*
                  One board is not a question, so it is shown rather than asked.
                  The field is filled in from the school profile and the school
                  is told which board it is filing under — silence here is what
                  made the single-board case feel like the board had been
                  forgotten, when it had simply been decided.
                */
                currentBoard && (
                  <p className="flex items-center gap-2 rounded-xl bg-surface px-3 py-2 text-sm text-muted-foreground ring-1 ring-inset ring-border">
                    <Landmark className="size-3.5 shrink-0" aria-hidden />
                    Filed under <span className="font-medium text-foreground">{currentBoard}</span>,
                    your school&rsquo;s only board.
                  </p>
                )
              )}

              <div className="space-y-2">
                <Label htmlFor="class-level">
                  Class
                  <span className="text-destructive" aria-hidden>
                    *
                  </span>
                </Label>
                <Select value={level} onValueChange={chooseLevel}>
                  <SelectTrigger id="class-level" className="w-full">
                    <SelectValue placeholder="Select the class…" />
                  </SelectTrigger>
                  <SelectContent>
                    {CLASS_LEVELS.map((option) => {
                      const held = taken.get(option.value);
                      return (
                        <SelectItem key={option.value} value={option.value}>
                          <span
                            className={cn(
                              'mr-2 inline-block size-2 rounded-full',
                              stageTone(option.stage).dot,
                            )}
                            aria-hidden
                          />
                          {option.label}
                          <span className="ml-2 text-xs text-muted-foreground">
                            {held ? `already added as ${held}` : option.stage}
                          </span>
                        </SelectItem>
                      );
                    })}
                    <SelectItem value={CUSTOM_LEVEL}>Something else — I will type it</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div
                className={cn(
                  'rounded-xl px-3 py-2 text-sm ring-1 ring-inset',
                  level === '' || level === CUSTOM_LEVEL
                    ? 'bg-muted text-muted-foreground ring-border'
                    : tone.chip,
                )}
              >
                {level === ''
                  ? 'Pick a class to fill in the name, the stage and the sequence below.'
                  : level === CUSTOM_LEVEL
                    ? 'A class of your own — give it a name and a sequence.'
                    : `${picked?.stage} · shows as “${watchedName || picked?.label}” at sequence ${watchedOrder ?? 0}`}
              </div>

              <TextField
                control={form.control}
                name="name"
                label="Name shown in the ERP"
                placeholder="Class 1"
                required
                description="This appears on report cards, timetables, fee heads and every class list. No two classes in the same academic year may share a name. So if you run the same level twice, write the difference into the name — Class 1 (Tamil), or Class 1 Afternoon."
              />

              <div className="grid gap-4 sm:grid-cols-3 2xl:grid-fill-3">
                <TextField
                  control={form.control}
                  name="class_type"
                  label="Stage"
                  placeholder="Primary"
                />
                <TextField
                  control={form.control}
                  name="sort_order"
                  label="Sequence"
                  type="number"
                  min={0}
                />
                <TextField
                  control={form.control}
                  name="total_capacity"
                  label="Total capacity"
                  type="number"
                  min={0}
                  placeholder="120"
                />
              </div>
              <p className="-mt-2 text-xs text-muted-foreground">
                The sequence is the position in every class list — lower comes first. It is taken
                from the class you picked; change it if your school orders them differently.
              </p>

              {/* Sections, on the same form and in the same shape both ways in */}
              <div className="space-y-3 rounded-xl border bg-muted/30 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium">Sections</p>
                    <p className="text-xs text-muted-foreground">
                      At least one, each with its seats. A child is admitted into a section, and
                      only while its seats last.
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="shrink-0 bg-card"
                    onClick={() => sections.append({ id: null, name: nextSectionName(), capacity: null })}
                    disabled={sections.fields.length >= 26}
                  >
                    <Plus className="size-3.5" aria-hidden />
                    Add section
                  </Button>
                </div>

                {sections.fields.length > 0 && (
                  <>
                    <div className="grid grid-cols-[minmax(0,1fr)_6.5rem_2.25rem] items-center gap-2 text-xs font-medium text-muted-foreground">
                      <span>Name</span>
                      <span>Capacity</span>
                      <span className="sr-only">Remove</span>
                    </div>

                    <ul className="space-y-2">
                      {sections.fields.map((field, index) => {
                        // Only a section that already exists can hold students,
                        // and it holds them under the name it was saved with —
                        // not under whatever is being typed into the box now.
                        const saved = existingSections.find((row) => row.id === field.id);
                        const occupied = Boolean(saved) && (sectionStrength[saved!.name] ?? 0) > 0;
                        return (
                          <li
                            key={field.key}
                            className="grid grid-cols-[minmax(0,1fr)_6.5rem_2.25rem] items-start gap-2"
                          >
                            <TextField
                              control={form.control}
                              name={`sections.${index}.name`}
                              label={`Section ${index + 1} name`}
                              srOnlyLabel
                              placeholder="A"
                            />
                            <TextField
                              control={form.control}
                              name={`sections.${index}.capacity`}
                              label={`Section ${index + 1} capacity`}
                              srOnlyLabel
                              type="number"
                              min={1}
                              placeholder="40"
                            />
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="size-9 text-muted-foreground hover:text-destructive disabled:opacity-40"
                              onClick={() => sections.remove(index)}
                              disabled={occupied || sections.fields.length === 1}
                              title={
                                occupied
                                  ? 'This section has students in it. Move them before removing it.'
                                  : sections.fields.length === 1
                                    ? 'A class keeps at least one section.'
                                    : 'Remove this section'
                              }
                              aria-label={`Remove section ${index + 1}`}
                            >
                              <X className="size-4" aria-hidden />
                            </Button>
                          </li>
                        );
                      })}
                    </ul>

                    <div
                      className={cn(
                        'flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs font-medium ring-1 ring-inset',
                        balanced
                          ? 'bg-success-subtle text-success-strong ring-success/25'
                          : 'bg-warning-subtle text-warning-strong ring-warning/30',
                      )}
                    >
                      <span className="tabular-nums">
                        {sections.fields.length}{' '}
                        {sections.fields.length === 1 ? 'section' : 'sections'} · {seats} seats
                        {capacity !== null && ` of ${capacity}`}
                        {capacity === null
                          ? ''
                          : balanced
                            ? ' · matches'
                            : ` · ${seats > capacity ? `${seats - capacity} over` : `${capacity - seats} short`}`}
                      </span>
                      <span className="flex gap-2">
                        {capacity !== null && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 bg-card px-2 text-xs"
                            onClick={splitEvenly}
                          >
                            Split evenly
                          </Button>
                        )}
                        {capacity === null && seats > 0 && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 bg-card px-2 text-xs"
                            onClick={() =>
                              form.setValue('total_capacity', seats, {
                                shouldDirty: true,
                                shouldValidate: true,
                              })
                            }
                          >
                            Use {seats} as class capacity
                          </Button>
                        )}
                      </span>
                    </div>
                  </>
                )}
              </div>
            </div>

            <DialogFooter className="shrink-0 border-t bg-muted/30 px-5 py-3 sm:px-6">
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {record ? 'Save changes' : 'Add class'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function SectionDialog({
  open,
  record,
  classId,
  className,
  staffOptions,
  onClose,
}: {
  open: boolean;
  record: SectionRow | null;
  classId: string;
  className: string;
  staffOptions: StaffOption[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<SectionInput>({
    resolver: zodResolver(sectionSchema),
    values: {
      class_id: record?.class_id ?? classId,
      name: record?.name ?? '',
      capacity: record?.capacity ?? null,
      class_teacher_id: record?.class_teacher_id ?? '',
      sort_order: record?.sort_order ?? 0,
    },
  });

  function onSubmit(values: SectionInput) {
    startTransition(async () => {
      const result = record ? await updateSection(record.id, values) : await createSection(values);
      if (
        handleActionResult(form, result, {
          successMessage: record ? 'Section updated.' : 'Section added.',
        })
      ) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{record ? 'Edit section' : 'Add section'}</DialogTitle>
          <DialogDescription>Inside {className}.</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <TextField control={form.control} name="name" label="Section name" placeholder="A" required />
            <TextField
              control={form.control}
              name="capacity"
              label="Capacity"
              type="number"
              min={0}
            />
            <SelectField
              control={form.control}
              name="class_teacher_id"
              label="Class teacher"
              options={staffOptions.map((s) => ({ label: fullName(s.first_name, s.last_name), value: s.id }))}
              allowClear
              clearLabel="Unassigned"
              description="Who this section's student leave requests are sent to for approval."
            />
            <TextField
              control={form.control}
              name="sort_order"
              label="Display order"
              type="number"
              min={0}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {record ? 'Save changes' : 'Add section'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
