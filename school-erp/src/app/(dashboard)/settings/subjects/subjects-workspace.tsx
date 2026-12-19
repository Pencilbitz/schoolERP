'use client';

import type { ColumnDef } from '@tanstack/react-table';
import Link from 'next/link';
import { useMemo, useState } from 'react';

import { ArrowLeft, Library, UserCog } from '@/components/icons';
import { RecordManager, type ManagedField } from '@/components/shared/record-manager';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PreviousPageLink } from '@/components/layout/previous-page-link';
import {
  createSubjectGroup,
  deleteSubjectGroup,
  updateSubjectGroup,
} from '@/features/academic-setup/actions';
import {
  subjectGroupSchema,
  type SubjectGroupInput,
} from '@/features/academic-setup/schema';
import type {
  ClassSubjectView,
  ElectiveAllocation,
  ElectiveStudent,
  StaffOption,
} from '@/features/academic-setup/constants';
import { cn } from '@/lib/utils';
import type { ClassRow, SectionRow, StreamRow, SubjectGroupRow, SubjectRow } from '@/types/database';
import { ClassMappingBoard } from './class-mapping-board';
import { ElectivesBoard } from './electives-board';
import { SubjectList } from './subject-list';

/**
 * Subjects and their class mapping — one screen, three tabs.
 *
 * ── Why the two screens merged ────────────────────────────────────────────
 * `/settings/subjects` held the name list and `/settings/class-subjects` held
 * the allocations, and the second one was where a setup quietly failed. A
 * school types thirteen subjects on the first screen, sees thirteen rows, and
 * has no reason to suspect anything is missing — but nothing in the product
 * reads `subjects`. Exams, mark sheets, the timetable and every report card
 * read `class_subjects`, and until a row exists there the subject is invisible
 * everywhere it matters.
 *
 * Two routes made that gap invisible: the screen that could have shown it was
 * the one you had to already know to visit. One screen, two tabs, and a "given
 * to no class" figure over the list makes the missing half a thing you trip
 * over rather than a thing you have to go looking for.
 *
 * `/settings/class-subjects` still resolves — it redirects here, onto the
 * mapping tab — because four other screens link to it by name.
 *
 * ── Why the tab is state and not the URL ──────────────────────────────────
 * It is seeded from the address once, so the redirect can land on the mapping
 * tab, and then never read from it again. Recording a click back into the URL
 * and re-deriving the tab from it is the shape that makes a tab spring back to
 * where it was: the RSC transition lands after the click, carrying the old
 * value, and undoes it.
 */

const TABS = [
  { key: 'subjects', label: 'Subjects' },
  { key: 'mapping', label: 'Class mapping' },
  { key: 'electives', label: 'Electives' },
  { key: 'groups', label: 'Groups' },
] as const;

export type SubjectsTab = (typeof TABS)[number]['key'];

export function SubjectsWorkspace({
  subjects,
  groups,
  streams,
  classes,
  sections,
  mappings,
  teachers,
  electives,
  electiveStudents,
  activeSessionId,
  canEdit,
  initialTab = 'subjects',
}: {
  subjects: SubjectRow[];
  groups: SubjectGroupRow[];
  streams: StreamRow[];
  classes: ClassRow[];
  sections: SectionRow[];
  mappings: ClassSubjectView[];
  teachers: StaffOption[];
  electives: ElectiveAllocation[];
  electiveStudents: ElectiveStudent[];
  activeSessionId: string | null;
  canEdit: boolean;
  initialTab?: SubjectsTab;
}) {
  const [tab, setTab] = useState<SubjectsTab>(initialTab);

  const streamOptions = useMemo(
    () => streams.map((stream) => ({ value: stream.id, label: stream.name })),
    [streams],
  );

  const streamName = useMemo(
    () => new Map(streams.map((stream) => [stream.id, stream.name])),
    [streams],
  );

  /* `mappings` covers every year and `classes` only the selected one. The list
     needs the whole set to save a subject safely; the board shows the year. */
  const yearMappings = useMemo(() => {
    const offered = new Set(classes.map((cls) => cls.id));
    return mappings.filter((row) => offered.has(row.class_id));
  }, [classes, mappings]);

  const counts: Record<SubjectsTab, number> = {
    subjects: subjects.length,
    mapping: yearMappings.length,
    electives: electives.length,
    groups: groups.length,
  };

  const groupColumns = useMemo<ColumnDef<SubjectGroupRow, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Group',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium">{row.original.name}</p>
            {row.original.description && (
              <p className="truncate text-xs text-muted-foreground">{row.original.description}</p>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'stream_id',
        header: 'Stream',
        cell: ({ row }) =>
          row.original.stream_id ? (
            (streamName.get(row.original.stream_id) ?? '—')
          ) : (
            <span className="text-muted-foreground">Any</span>
          ),
      },
      {
        id: 'choices',
        header: 'Choices',
        cell: ({ row }) => {
          const { min_choices, max_choices } = row.original;
          if (!min_choices && max_choices == null) {
            return <span className="text-muted-foreground">Unrestricted</span>;
          }
          return max_choices == null ? (
            `At least ${min_choices}`
          ) : min_choices === max_choices ? (
            `Exactly ${min_choices}`
          ) : (
            `${min_choices}–${max_choices}`
          );
        },
      },
    ],
    [streamName],
  );

  const groupFields = useMemo<ManagedField<SubjectGroupInput>[]>(
    () => [
      { name: 'name', label: 'Group name', required: true, placeholder: 'PCM' },
      {
        name: 'stream_id',
        label: 'Stream',
        type: 'select',
        options: streamOptions,
        allowClear: true,
        clearLabel: 'Any stream',
        description:
          streamOptions.length === 0 ? 'Set up streams first if you want to limit a group to one stream.' : undefined,
      },
      {
        name: 'min_choices',
        label: 'Minimum choices',
        type: 'number',
        min: 0,
        description: 'How many of this group a student must take.',
      },
      { name: 'max_choices', label: 'Maximum choices', type: 'number', min: 0 },
      { name: 'description', label: 'Description', type: 'textarea', wide: true },
    ],
    [streamOptions],
  );

  return (
    <div className="space-y-5">
      {/* ── The title card ────────────────────────────────────────────────
          Its own card rather than the app's `PageHeader`, because the tab rail
          belongs to the screen and not to the breadcrumb: a subject created on
          the first tab appears as a row on the second, and the reader has to
          see the two as one place. */}
      <section className="surface-card overflow-hidden">
        <div
          className="h-[3px] w-full hidden"
          aria-hidden
        />

        <div className="flex flex-wrap items-start gap-4 px-4 py-4 sm:px-5">
          <Button
            asChild
            variant="ghost"
            size="icon"
            className="size-8 shrink-0 text-muted-foreground"
            aria-label="Back to the previous page"
          >
            <PreviousPageLink fallbackHref="/settings">
              <ArrowLeft className="size-5" aria-hidden />
            </PreviousPageLink>
          </Button>

          <span
            className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary-subtle text-primary-subtle-foreground"
            aria-hidden
          >
            <Library className="size-5" />
          </span>

          <div className="min-w-0 flex-1 space-y-1">
            <h1 className="text-xl font-semibold tracking-tight">Subjects</h1>
            <p className="text-sm text-muted-foreground">
              What the school teaches, which class studies what, and the order it prints in. Exams,
              mark sheets, the timetable and every report card read from here.
            </p>
          </div>

          {/* `w-full` at base, auto from `sm`: on a phone this button shares the
              flex row with the title and squeezes the description to one word
              per line — 390px of column with 40px of text in it. Full width
              forces the wrap the row was already capable of. */}
          <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto sm:justify-end">
            <Button asChild variant="outline" size="sm">
              <Link href="/academics/subject-teacher-mapping/class-section">
                <UserCog className="size-4" aria-hidden />
                Subject teachers
              </Link>
            </Button>
          </div>
        </div>

        {/* An underlined rail — the app's `line` tab idiom. The labels are
            written out rather than CSS-capitalised from the key: `capitalize`
            leaves the DOM text lowercase, so a screen reader says "subjects"
            and every test matching on visible text misses the tab it can
            plainly see. */}
        {/* Scrollable at base. Four tabs do not fit across 390px, and the card's
            own `overflow-hidden` does not scroll them — it CLIPS them, so the
            last tab is simply unreachable on a phone with no sign that it is
            there. */}
        <nav
          className="flex items-center gap-5 overflow-x-auto border-t border-border px-4 sm:gap-6 sm:px-5"
          aria-label="Subjects, their class mapping, their elective rolls and their groups"
        >
          {TABS.map((entry) => (
            <button
              key={entry.key}
              type="button"
              onClick={() => setTab(entry.key)}
              aria-current={tab === entry.key ? 'page' : undefined}
              className={cn(
                'relative -mb-px shrink-0 cursor-pointer border-b-2 py-2.5 text-sm font-medium whitespace-nowrap transition-colors',
                tab === entry.key
                  ? 'border-primary text-primary-strong'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {entry.label}
              <span className="ml-1.5 text-xs tabular-nums opacity-70">{counts[entry.key]}</span>
            </button>
          ))}
        </nav>
      </section>

      {tab === 'subjects' && (
        <SubjectList
          subjects={subjects}
          classes={classes}
          mappings={mappings}
          canEdit={canEdit}
          onGoToMapping={() => setTab('mapping')}
        />
      )}

      {tab === 'mapping' && (
        <ClassMappingBoard
          mappings={yearMappings}
          classes={classes}
          sections={sections}
          subjects={subjects}
          teachers={teachers}
          activeSessionId={activeSessionId}
          canEdit={canEdit}
        />
      )}

      {tab === 'electives' && (
        <ElectivesBoard
          allocations={electives}
          students={electiveStudents}
          classes={classes}
          canEdit={canEdit}
          onGoToMapping={() => setTab('mapping')}
        />
      )}

      {tab === 'groups' && (
        <section className="surface-card overflow-hidden">
          <div className="border-b border-border px-4 py-3.5 sm:px-5">
            <p className="text-sm font-semibold">Bundles a student chooses between</p>
            <p className="text-xs text-muted-foreground">
              “PCM”, “Humanities”, “Second Language”. A group can be scoped to a stream; leave the
              stream empty to offer it to everyone.
            </p>
          </div>

          <div className="p-4 sm:p-5">
            <RecordManager<SubjectGroupRow, SubjectGroupInput>
              records={groups}
              columns={groupColumns}
              fields={groupFields}
              schema={subjectGroupSchema}
              canEdit={canEdit}
              toDefaults={(record) => ({
                name: record?.name ?? '',
                stream_id: record?.stream_id ?? '',
                description: record?.description ?? '',
                min_choices: record?.min_choices ?? 0,
                max_choices: record?.max_choices ?? '',
              })}
              onCreate={createSubjectGroup}
              onUpdate={updateSubjectGroup}
              onDelete={deleteSubjectGroup}
              describeRecord={(record) => record.name}
              labels={{
                singular: 'subject group',
                plural: 'subject groups',
                emptyTitle: 'No subject groups',
                emptyDescription:
                  'A group bundles subjects a student picks between — “PCM”, “Humanities”, “Second Language”.',
                searchPlaceholder: 'Search groups…',
                dialogDescription:
                  'Groups can be scoped to a stream. Leave the stream empty to offer it to everyone.',
              }}
            />
          </div>
        </section>
      )}

      {/* The badge is here rather than beside each tab label: a count of rows
          is what the rail carries, and this is the one fact that is not a
          count — whether the reader may change anything at all. */}
      {!canEdit && (
        <p className="px-1 text-xs text-muted-foreground">
          <Badge variant="secondary" className="mr-1.5">
            Read only
          </Badge>
          You can see these settings. Only users with edit access can change them.
        </p>
      )}
    </div>
  );
}
