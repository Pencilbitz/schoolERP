'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeftRight,
  BookOpen,
  CalendarDays,
  CircleSlash,
  Copy,
  Download,
  FileSpreadsheet,
  Layers,
  Plus,
  Upload,
  UserCheck,
} from '@/components/icons';

import { Figure } from '@/components/shared/board-atoms';
import { EmptyState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { downloadCsv, toCsv } from '@/lib/csv';
import { cn } from '@/lib/utils';
import {
  MAPPING_HEADERS,
  mappingToRows,
} from '@/features/academic-setup/teacher-mapping-csv';
import {
  buildMappingRows,
  type MappingWorkspace,
} from '@/features/academic-setup/teacher-mapping-types';

import { AllocateSubjectsDialog } from './AllocateSubjectsDialog';
import { BulkMappingDialog } from './BulkMappingDialog';
import { ClassSectionView } from './ClassSectionView';
import { CopyYearDialog } from './CopyYearDialog';
import { QuickMappingView } from './QuickMappingView';
import { SubjectWiseView } from './SubjectWiseView';
import { TeacherWiseView } from './TeacherWiseView';
import { TransferTeacherDialog } from './TransferTeacherDialog';

export type MappingTab = 'class-section' | 'subject' | 'teacher' | 'quick';

const BLURB: Record<MappingTab, string> = {
  'class-section': 'Every class, its sections, and who takes each subject.',
  subject: 'Every subject, where it is taught, and where nobody is on it.',
  teacher: 'Every teacher, and what they are on.',
  quick: 'Pick a teacher, then map them across as many subjects as you like.',
};

/**
 * The chrome the four tabs share: which year this is, what the numbers are, and
 * everything you can do to the whole of it — so the summary and the toolbar
 * cannot say different things depending on which tab somebody happens to be on.
 */
export function MappingScreen({ data, tab }: { data: MappingWorkspace; tab: MappingTab }) {
  const rows = useMemo(() => buildMappingRows(data), [data]);
  const [allocateOpen, setAllocateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);

  const stats = useMemo(() => {
    const staffed = rows.filter((row) => row.mapped).length;
    const withClassTeacher = data.sections.filter((section) => section.class_teacher_id).length;
    const teaching = new Set(data.teachers.map((link) => link.staff_id));
    const leading = new Set(
      data.sections.flatMap((section) =>
        [section.class_teacher_id, section.assistant_class_teacher_id].filter(
          (id): id is string => Boolean(id),
        ),
      ),
    );
    return {
      allocations: rows.length,
      staffed,
      unstaffed: rows.length - staffed,
      sections: data.sections.length,
      withClassTeacher,
      /**
       * Staff on NOTHING — neither a subject nor a section.
       *
       * It used to count anyone off the subject lists, which made the class
       * teacher of 6A who teaches no subject read as spare capacity. They are
       * the busiest person in the building at 8:40 every morning.
       */
      idleStaff: data.staff.filter((person) => !teaching.has(person.id) && !leading.has(person.id))
        .length,
    };
  }, [rows, data]);

  const exportName = (suffix: string) =>
    `subject-teacher-mapping-${data.year ? `${data.year.name.replace(/\s+/g, '')}-` : ''}${suffix}.csv`;

  /* ---- Nothing to show, and the reason is a setup step ------------------- */
  if (!data.year) {
    return (
      <EmptyState
        className="surface-card border-0"
        icon={CalendarDays}
        title="This school has no academic year yet"
        description="Subject teacher mapping is saved under an academic year, because a class belongs to one and so does everything taught in it. Create the academic year first, then its classes can be created."
        action={
          <Button asChild size="sm">
            <Link href="/settings/academic-sessions">Go to academic sessions</Link>
          </Button>
        }
      />
    );
  }

  const canCopy = data.years.some((year) => year.id !== data.year?.id && year.classes > 0);

  return (
    <div className="space-y-5">
      {/* ---- The year, when it is not the one being taught ------------------
          A quiet line rather than a blocking banner. Editing a past year's
          mapping is a legitimate correction and preparing next year's is most of
          what March is for — but doing either by accident, because a switcher
          three screens ago was left somewhere, is how a closed year's register
          silently changes hands. */}
      {(data.year.isHistorical || data.year.isFuture) && (
        <p
          className={cn(
            'surface-card flex items-start gap-2.5 px-4 py-3 text-sm sm:px-5',
            data.year.isHistorical ? 'text-warning-foreground' : 'text-info-strong',
          )}
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            {data.year.isHistorical ? (
              <>
                You are looking at <strong>{data.year.name}</strong>, which is a closed academic
                year. Changes here alter who can see that year&apos;s registers and mark sheets —
                switch year in the header to work on the current one.
              </>
            ) : (
              <>
                You are looking at <strong>{data.year.name}</strong>, which has not started yet.
                This is the right place to prepare next year&apos;s staffing; nothing here affects
                the year being taught.
              </>
            )}
          </span>
        </p>
      )}

      {/* ---- What there is ------------------------------------------------
          `Figure`, not `StatCard`. StatCard animates in on a stagger, which is
          right for a dashboard opening once and wrong for a row that re-mounts
          on every move between the tabs — four tiles fading in again on each
          click reads as the page reloading. */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Figure
          icon={BookOpen}
          tone="primary"
          value={stats.allocations}
          label={stats.allocations === 1 ? 'subject allocation' : 'subject allocations'}
          hint={`${data.classes.length} class${data.classes.length === 1 ? '' : 'es'} in ${data.year.name}`}
        />
        <Figure
          icon={UserCheck}
          tone="success"
          value={stats.staffed}
          label="have a teacher"
          hint={
            stats.allocations > 0
              ? `${Math.round((stats.staffed / stats.allocations) * 100)}% of allocations`
              : 'nothing allocated yet'
          }
        />
        <Figure
          icon={CircleSlash}
          tone={stats.unstaffed > 0 ? 'destructive' : 'success'}
          value={stats.unstaffed}
          label="awaiting a teacher"
          hint={
            stats.unstaffed > 0 ? 'nobody signs these off' : 'every allocation is staffed'
          }
        />
        <Figure
          icon={Layers}
          tone={stats.withClassTeacher < stats.sections ? 'warning' : 'success'}
          value={`${stats.withClassTeacher} / ${stats.sections}`}
          label="sections with a class teacher"
          hint={`${stats.idleStaff} staff on nothing at all`}
        />
      </div>

      {/* ---- The toolbar ---------------------------------------------------
          On its own surface rather than floating on the page background. It is
          the screen's toolbar — what this view is, and the things you can do to
          all of it — and a toolbar with no plane under it reads as a caption
          that happens to have buttons beside it.

          Two menus rather than six buttons: Download and Import are the file,
          and the rest are whole-year operations a school reaches for a handful of
          times a year. Six equally weighted buttons made "Allocate subjects" —
          the one thing that has to be done first — no easier to find than the
          export. */}
      <section className="surface-card flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3 sm:px-5">
        <p className="min-w-0 text-sm text-muted-foreground">{BLURB[tab]}</p>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="gap-1.5">
                <Download className="size-4" aria-hidden />
                Download
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72">
              <DropdownMenuLabel>Spreadsheet · {data.year.name}</DropdownMenuLabel>
              <DropdownMenuItem
                onSelect={() =>
                  downloadCsv(
                    exportName('current'),
                    toCsv([...MAPPING_HEADERS], mappingToRows(rows)),
                  )
                }
              >
                <FileSpreadsheet className="size-4" aria-hidden />
                <span className="flex-1">
                  Current mapping
                  <span className="block text-xs text-muted-foreground">
                    Everything as it stands, ready to edit and send back
                  </span>
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() =>
                  downloadCsv(
                    exportName('template'),
                    toCsv([...MAPPING_HEADERS], mappingToRows(rows, true)),
                  )
                }
              >
                <FileSpreadsheet className="size-4" aria-hidden />
                <span className="flex-1">
                  Blank template
                  <span className="block text-xs text-muted-foreground">
                    The same rows with the teacher columns emptied
                  </span>
                </span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() =>
                  downloadCsv(
                    exportName('unstaffed'),
                    toCsv(
                      [...MAPPING_HEADERS],
                      mappingToRows(rows.filter((row) => !row.mapped)),
                    ),
                  )
                }
              >
                <CircleSlash className="size-4" aria-hidden />
                <span className="flex-1">
                  Only what has no teacher
                  <span className="block text-xs text-muted-foreground">
                    {stats.unstaffed} row{stats.unstaffed === 1 ? '' : 's'}
                  </span>
                </span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {/* ---- The whole-year operations ------------------------------- */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="gap-1.5" disabled={!data.canEdit}>
                <ArrowLeftRight className="size-4" aria-hidden />
                Bulk actions
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-80">
              <DropdownMenuLabel>The whole year at once</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => setTransferOpen(true)}>
                <ArrowLeftRight className="size-4" aria-hidden />
                <span className="flex-1">
                  Hand over a teacher&apos;s work
                  <span className="block text-xs text-muted-foreground">
                    Move everything one person is on to a colleague
                  </span>
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => setCopyOpen(true)}
                disabled={!canCopy}
                title={canCopy ? undefined : 'No other year of this school has classes in it'}
              >
                <Copy className="size-4" aria-hidden />
                <span className="flex-1">
                  Copy from another year
                  <span className="block text-xs text-muted-foreground">
                    {canCopy
                      ? `Bring last year's allocations and staffing into ${data.year.name}`
                      : 'No other year has classes to copy from'}
                  </span>
                </span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setImportOpen(true)}>
                <Upload className="size-4" aria-hidden />
                <span className="flex-1">
                  Import a spreadsheet
                  <span className="block text-xs text-muted-foreground">
                    Apply a file a school filled in by hand
                  </span>
                </span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <Button
            size="sm"
            className="gap-1.5"
            disabled={!data.canEdit}
            onClick={() => setAllocateOpen(true)}
          >
            <Plus className="size-4" aria-hidden />
            Allocate subjects
          </Button>
        </div>
      </section>

      {/* ---- The screen itself -------------------------------------------- */}
      {data.classes.length === 0 ? (
        <EmptyState
          className="surface-card border-0"
          icon={Layers}
          title={`${data.year.name} has no classes yet`}
          description="Mapping belongs to a class, and a class belongs to one academic year. Create this year's classes and sections, or copy them forward from last year, and every subject you allocate to them will appear here."
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button asChild size="sm">
                <Link href="/settings/classes">Go to classes &amp; sections</Link>
              </Button>
              {canCopy && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!data.canEdit}
                  onClick={() => setCopyOpen(true)}
                >
                  <Copy className="size-4" aria-hidden />
                  Copy from another year
                </Button>
              )}
            </div>
          }
        />
      ) : data.subjects.length === 0 ? (
        <EmptyState
          className="surface-card border-0"
          icon={BookOpen}
          title="This school has no subjects yet"
          description="Subject teacher mapping assigns a teacher to a subject a class already studies. Create the subject list first, then return here and allocate them to classes."
          action={
            <Button asChild size="sm">
              <Link href="/settings/subjects">Go to Subjects</Link>
            </Button>
          }
        />
      ) : rows.length === 0 ? (
        <EmptyState
          className="surface-card border-0"
          icon={Layers}
          title={`No subject has been given to a class in ${data.year.name} yet`}
          description="A subject can be mapped only after a class teaches it. First allocate subjects to your classes and sections. You can do this for several classes together. Every subject you allocate will then appear here."
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button size="sm" disabled={!data.canEdit} onClick={() => setAllocateOpen(true)}>
                <Plus className="size-4" aria-hidden />
                Allocate subjects to a class
              </Button>
              {/* The way out of an empty year that is not an afternoon's typing.
                  Offered here as well as in the menu, because this is the screen
                  a school reaches on the day they roll over. */}
              {canCopy && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!data.canEdit}
                  onClick={() => setCopyOpen(true)}
                >
                  <Copy className="size-4" aria-hidden />
                  Copy from another year
                </Button>
              )}
            </div>
          }
        />
      ) : tab === 'class-section' ? (
        <ClassSectionView data={data} rows={rows} />
      ) : tab === 'subject' ? (
        <SubjectWiseView data={data} rows={rows} />
      ) : tab === 'teacher' ? (
        <TeacherWiseView data={data} rows={rows} />
      ) : (
        <QuickMappingView data={data} rows={rows} />
      )}

      {/* Mounted only while open, so each one opens with a clean form rather
          than carrying the last attempt's half-filled state back. */}
      {allocateOpen && (
        <AllocateSubjectsDialog open onOpenChange={setAllocateOpen} data={data} />
      )}
      {importOpen && (
        <BulkMappingDialog open onOpenChange={setImportOpen} data={data} rows={rows} />
      )}
      {transferOpen && (
        <TransferTeacherDialog open onOpenChange={setTransferOpen} data={data} rows={rows} />
      )}
      {copyOpen && <CopyYearDialog open onOpenChange={setCopyOpen} data={data} />}
    </div>
  );
}
