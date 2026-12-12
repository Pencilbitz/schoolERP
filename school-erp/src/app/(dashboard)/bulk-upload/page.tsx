import type { Metadata } from 'next';
import Link from 'next/link';
import {
  Camera,
  ChevronRight,
  GraduationCap,
  Hash,
  HeartPulse,
  Images,
  Syringe,
  UserPlus,
  type AppIcon,
} from '@/components/icon-set';

import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { BulkUploadWorkbench } from '@/features/bulk-upload/bulk-upload-workbench';
import { getBulkCatalog, toClientCatalog } from '@/features/bulk-upload/catalog';
import { pageKeyFor } from '@/features/bulk-upload/health-catalog';
import { listRuns } from '@/features/bulk-upload/history';
import { UploadHistory } from '@/features/bulk-upload/upload-history';
import { FORM_LABELS, type BulkForm } from '@/features/bulk-upload/types';
import { PhotoBulkUpload } from '@/features/photos/bulk-upload';
import type { PhotoSubject } from '@/features/photos/naming';
import { getAcademicYear, readOnlyMessage } from '@/lib/academic-year';
import { can, type PageKey } from '@/lib/auth/permissions';
import { requirePage, requireTenant } from '@/lib/auth/session';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Bulk upload' };

/**
 * Loading a school's people from a spreadsheet.
 *
 * ── Why one screen serves students and staff ────────────────────────────────
 * The two are the same task with a different noun, and everything that makes
 * this hard — a template that matches the form, a per-cell verdict, a corrected
 * file that can be uploaded again — is worth building once. What differs is the
 * catalogue behind it, which `getBulkCatalog` derives from each form. Splitting
 * the screen in two would double the surface and halve the attention paid to
 * either half, which is how the second one ends up worse.
 *
 * The choice of noun is a URL parameter rather than a tab, so a link can lead
 * straight to the one a person came for — Students → Bulk upload arrives with
 * the question already answered. The header then carries a link to the other
 * one, because the answer being in the URL should not mean it cannot be changed.
 */
export default async function BulkUploadPage({
  searchParams,
}: {
  searchParams: Promise<{ entity?: string; task?: string }>;
}) {
  const { entity, task } = await searchParams;
  const renumbering = task === 'renumber';

  // Photographs fork before the catalogue is built. Everything below this
  // point — the field picker, the template, the row-by-row verdict — is about
  // a workbook, and a folder of JPEGs has no columns to choose. What the two
  // screens share is the header and the doors between them, which is what is
  // repeated here rather than a catalogue that would be empty.
  const photo = PHOTO_DOORS[entity as keyof typeof PHOTO_DOORS];
  if (photo) {
    const session = await requirePage(photo.page, 'view');
    const context = { role: session.role, permissions: session.permissions, iam: session.iam };
    // Staff are not filed under an academic year, so there is no closed year
    // for them to be read-only in. Same exception the workbook makes.
    const year = photo.subject === 'student' ? await getAcademicYear() : null;

    return (
      <div className="space-y-5">
        <PageHeader
          title={photo.title}
          description={photo.description}
          breadcrumbs={[
            { label: 'Dashboard', href: '/dashboard' },
            { label: 'Bulk upload', href: '/bulk-upload' },
            { label: photo.title },
          ]}
          actions={otherDoors(photo.key, context).map((entry) => (
            <Button key={entry.key} asChild variant="outline" size="sm">
              <Link href={`/bulk-upload?entity=${entry.key}`}>
                <entry.icon className="size-4" aria-hidden />
                {entry.label}
              </Link>
            </Button>
          ))}
        />

        <PhotoBulkUpload
          subject={photo.subject}
          schoolId={session.schoolId}
          canEdit={can(context, photo.page, 'edit')}
          // A child enrolled in a closed year does not acquire a new
          // photograph, for the same reason they do not acquire a new phone
          // number: the year is history.
          readOnlyReason={year?.isHistorical ? readOnlyMessage(year) : undefined}
        />
      </div>
    );
  }

  if (!isEntity(entity)) {
    const session = await requireTenant();
    const context = {
      role: session.role,
      permissions: session.permissions,
      iam: session.iam,
    };

    // Two destinations, not a wall of them: `MenuGrid` — the component every
    // settings hub uses — lays out three or four to a row, which for a
    // two-way fork leaves a third of the row empty and makes the choice look
    // like the leftovers of a bigger menu. Same vocabulary (tone rail, filled
    // chip, an affordance that names itself on hover), two to a row.
    const choices = [
      {
        href: '/bulk-upload?entity=student',
        title: 'Students',
        description: 'Enrol a whole roll, or correct the records already on it.',
        icon: UserPlus,
        tone: 'primary' as const,
        allowed: can(context, 'students'),
      },
      {
        href: '/bulk-upload?entity=staff',
        title: 'Staff',
        description: 'Add the employee list, or update departments and contact details.',
        icon: GraduationCap,
        tone: 'info' as const,
        allowed: can(context, 'staff'),
      },
      {
        href: '/bulk-upload?entity=health',
        title: 'Health checkups',
        description:
          'Add health camp measurements for a class. Each child’s record keeps their blood group and allergies.',
        icon: HeartPulse,
        tone: 'success' as const,
        allowed: can(context, 'health'),
      },
      {
        href: '/bulk-upload?entity=immunization',
        title: 'Immunizations',
        description: 'Which vaccine, when it was given, and when the next dose is due.',
        icon: Syringe,
        tone: 'warning' as const,
        allowed: can(context, 'health'),
      },
      {
        href: '/bulk-upload?entity=student-photo',
        title: 'Student photographs',
        description:
          'Upload a folder or zip file of student and parent photos. Use admission numbers to match the photos.',
        icon: Images,
        tone: 'info' as const,
        allowed: can(context, 'students'),
      },
      {
        href: '/bulk-upload?entity=staff-photo',
        title: 'Staff photographs',
        description: 'The same folder-or-zip load, matched by employee number.',
        icon: Camera,
        tone: 'success' as const,
        allowed: can(context, 'staff'),
      },
      // A task rather than a noun, and a tile for exactly that reason. It was
      // built first as a column — "New admission number", in the student
      // update template — which worked and could not be found: a school that
      // decides to renumber looks for the thing that renumbers, not for a
      // column two decisions deep behind the Update tab and inside the
      // Complete preset. Same pipeline underneath; see the workbench's `task`.
      {
        href: '/bulk-upload?entity=student&task=renumber',
        title: 'Change admission numbers',
        description:
          'Renumber the students to a new format, or fill in numbers for children who have none.',
        icon: Hash,
        tone: 'neutral' as const,
        allowed: can(context, 'students', 'edit'),
      },
    ];

    return (
      <div className="max-w-4xl space-y-6">
        <PageHeader
          title="Bulk upload"
          description="Load or correct many records at once from an Excel file."
          breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Bulk upload' }]}
        />

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {choices.map((choice) => (
            <Choice key={choice.href} {...choice} />
          ))}
        </div>

        {/* The same three steps the workbench then walks through, said once
            before the choice is made. A person arriving here from a menu has no
            idea whether this screen wants a file they do not have yet; the
            answer — download first, upload later, nothing saved until you look
            at it — is what decides whether they carry on or go and find the
            data first. */}
        <section className="rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-5">
          <h2 className="text-sm font-semibold text-foreground">How it works</h2>
          <ol className="mt-4 grid gap-4 sm:grid-cols-3">
            {HOW_IT_WORKS.map((entry, index) => (
              <li key={entry.title} className="flex gap-3">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-xs font-semibold text-primary-subtle-foreground">
                  {index + 1}
                </span>
                <span className="min-w-0 space-y-0.5">
                  <span className="block text-sm font-medium text-foreground">{entry.title}</span>
                  <span className="block text-sm text-pretty text-muted-foreground">
                    {entry.detail}
                  </span>
                </span>
              </li>
            ))}
          </ol>
        </section>
      </div>
    );
  }

  const form: BulkForm = entity;
  const page = pageKeyFor(form);
  const session = await requirePage(page, 'view');
  const context = { role: session.role, permissions: session.permissions, iam: session.iam };

  const [catalog, year, runs] = await Promise.all([
    getBulkCatalog(form),
    getAcademicYear(),
    listRuns(form),
  ]);

  // The other doors, minus the ones this account cannot open. Kept in the
  // header rather than sending somebody back to the landing screen: a nurse
  // who has just loaded a camp's measurements and now wants to load the
  // vaccinations is one click away from the file, not three.
  const siblings = otherDoors(form, context);

  return (
    <div className="space-y-5">
      <PageHeader
        title={renumbering ? 'Change admission numbers' : `${FORM_LABELS[form]} bulk upload`}
        description={
          renumbering
            ? 'Download the student list. Put each new number beside the old one. Check every row before saving.'
            : 'Download a template, fill it in, and check every row before anything is saved.'
        }
        breadcrumbs={[
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Bulk upload', href: '/bulk-upload' },
          { label: renumbering ? 'Change admission numbers' : ENTITY_LABELS[form] },
        ]}
        actions={siblings.map((entry) => (
          <Button key={entry.key} asChild variant="outline" size="sm">
            <Link href={`/bulk-upload?entity=${entry.key}`}>
              <entry.icon className="size-4" aria-hidden />
              {entry.label}
            </Link>
          </Button>
        ))}
      />

      <BulkUploadWorkbench
        catalog={toClientCatalog(catalog)}
        canEdit={can(context, page, 'edit')}
        canExport={can(context, page, 'export')}
        // Staff are not filed under a year; everything else is, and a closed
        // year does not acquire new medical records any more than new children.
        readOnlyReason={form !== 'staff' && year.isHistorical ? readOnlyMessage(year) : undefined}
        task={renumbering ? 'renumber' : undefined}
      />

      <UploadHistory form={form} runs={runs} />
    </div>
  );
}

/**
 * The six things this screen can be pointed at.
 *
 * One list, read three times over: the header's links to the others, the
 * guard that decides whether `?entity=` names anything at all, and the labels.
 * Three copies of it is how a sixth form ends up reachable from the URL and
 * invisible on the screen.
 *
 * `photo` is in the list and out of `BulkForm`, which is the honest shape:
 * it is a door on this screen and it is not a workbook, so nothing in
 * `catalog.ts`, `validate.ts` or `commit.ts` should ever have to know it
 * exists. Its permission is `students` because a photograph is a column on
 * the child's record.
 */
const ENTITIES = [
  { key: 'student' as const, label: 'Students', icon: UserPlus, page: 'students' as PageKey },
  { key: 'staff' as const, label: 'Staff', icon: GraduationCap, page: 'staff' as PageKey },
  { key: 'health' as const, label: 'Health checkups', icon: HeartPulse, page: 'health' as PageKey },
  {
    key: 'immunization' as const,
    label: 'Immunizations',
    icon: Syringe,
    page: 'health' as PageKey,
  },
  {
    key: 'student-photo' as const,
    label: 'Student photographs',
    icon: Images,
    page: 'students' as PageKey,
  },
  { key: 'staff-photo' as const, label: 'Staff photographs', icon: Camera, page: 'staff' as PageKey },
];

/**
 * The two doors that load photographs rather than a workbook.
 *
 * Two rather than one with a toggle because the grant differs: a clerk holding
 * `staff` and not `students` must be able to load the employee photographs
 * without the screen first fetching a child's name to show them. Everything
 * behind them is one component and one pair of actions — see features/photos.
 */
const PHOTO_DOORS = {
  'student-photo': {
    key: 'student-photo' as const,
    subject: 'student' as PhotoSubject,
    page: 'students' as PageKey,
    title: 'Student photographs',
    description:
      'Upload student and parent photos together in a folder or zip file named with the admission number.',
  },
  'staff-photo': {
    key: 'staff-photo' as const,
    subject: 'staff' as PhotoSubject,
    page: 'staff' as PageKey,
    title: 'Staff photographs',
    description: 'A folder or a zip, named by employee number.',
  },
};

type EntityKey = (typeof ENTITIES)[number]['key'];

/** Every door but the one you are standing in, minus the ones you cannot open. */
function otherDoors(current: EntityKey, context: Parameters<typeof can>[0]) {
  return ENTITIES.filter((entry) => entry.key !== current && can(context, entry.page));
}

const ENTITY_LABELS: Record<BulkForm, string> = {
  student: 'Students',
  staff: 'Staff',
  health: 'Health checkups',
  immunization: 'Immunizations',
};

/** True only for the four workbook forms — the photo doors fork before this. */
function isEntity(value: string | undefined): value is BulkForm {
  return ENTITIES.some((entry) => entry.key === value && !entry.key.endsWith('-photo'));
}

const TONES = {
  primary: {
    rail: 'bg-primary',
    chip: 'bg-primary-subtle text-primary-subtle-foreground',
    hover: 'hover:border-primary/45',
    action: 'text-primary',
  },
  info: {
    rail: 'bg-info',
    chip: 'bg-info-subtle text-info-strong',
    hover: 'hover:border-info/45',
    action: 'text-info-strong',
  },
  success: {
    rail: 'bg-success',
    chip: 'bg-success-subtle text-success-strong',
    hover: 'hover:border-success/45',
    action: 'text-success-strong',
  },
  warning: {
    rail: 'bg-warning',
    chip: 'bg-warning-subtle text-warning-strong',
    hover: 'hover:border-warning/50',
    action: 'text-warning-strong',
  },
  // The renumbering tile. Deliberately the quiet one: it is the tile a school
  // uses once, and it sits beside four that are used every term.
  neutral: {
    rail: 'bg-muted-foreground/40',
    chip: 'bg-muted text-muted-foreground',
    hover: 'hover:border-foreground/25',
    action: 'text-foreground',
  },
} as const;

/**
 * One of the doors.
 *
 * A module the account cannot open stays on the page, greyed, and says why.
 * Removing it would leave a single unexplained tile and somebody asking an
 * administrator for access they may already have under another name.
 */
function Choice({
  href,
  title,
  description,
  icon: Icon,
  tone,
  allowed,
}: {
  href: string;
  title: string;
  description: string;
  icon: AppIcon;
  tone: keyof typeof TONES;
  allowed: boolean;
}) {
  const { rail, chip, hover, action } = TONES[tone];

  const body = (
    <>
      <span className={cn('absolute inset-y-0 left-0 w-1', allowed ? rail : 'bg-border')} aria-hidden />

      <span className="flex items-start justify-between gap-2">
        <span
          className={cn(
            'flex size-10 shrink-0 items-center justify-center rounded-lg',
            allowed ? chip : 'bg-muted text-muted-foreground',
          )}
        >
          <Icon className="size-5" aria-hidden />
        </span>
        {!allowed && (
          <span className="rounded-full bg-muted px-2 py-0.5 text-[0.65rem] font-medium text-muted-foreground">
            No access
          </span>
        )}
      </span>

      <span className="min-w-0 flex-1 space-y-1">
        <span className="block text-sm font-semibold tracking-tight text-foreground">{title}</span>
        <span className="block text-sm text-pretty text-muted-foreground">
          {allowed ? description : 'You do not have access to this module.'}
        </span>
      </span>

      {allowed && (
        <span
          className={cn(
            'flex items-center gap-1 text-xs font-medium opacity-0 transition-opacity group-hover:opacity-100',
            action,
          )}
        >
          Open
          <ChevronRight
            className="size-3.5 shrink-0 transition-transform group-hover:translate-x-0.5"
            aria-hidden
          />
        </span>
      )}
    </>
  );

  const shell = cn(
    'group relative flex h-full flex-col gap-3 overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-5 pl-6 transition-all',
    allowed ? cn('hover:-translate-y-0.5 hover:shadow-md', hover) : 'opacity-60',
  );

  if (!allowed) {
    return (
      <div aria-disabled className={shell}>
        {body}
      </div>
    );
  }

  return (
    <Link
      href={href}
      className={cn(
        shell,
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none',
      )}
    >
      {body}
    </Link>
  );
}

const HOW_IT_WORKS = [
  {
    title: 'Download a template',
    detail:
      'An Excel file built from this school\'s own form, with the correct headings and the accepted values already in the cells.',
  },
  {
    title: 'Fill it in',
    detail:
      'Off the screen, at whatever pace the office works at. Come back to this page whenever the file is ready.',
  },
  {
    title: 'Upload and check',
    detail:
      'Every row is checked and reported first. Nothing is written until you have seen what will happen.',
  },
] as const;
