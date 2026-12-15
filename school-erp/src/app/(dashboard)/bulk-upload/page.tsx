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
import { KindTabs, UploadPanel } from '@/components/shared/upload-kit';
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
        />

        <UploadKinds current={photo.key} context={context} />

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
    // like the leftovers of a bigger menu. Same vocabulary as the report
    // index cards (a coloured edge, a filled chip, an arrow that fills on
    // hover), three to a row on a wide screen and one on a phone.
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
      <div className="space-y-5">
        <PageHeader
          title="Bulk upload"
          description="Load or correct many records at once from an Excel file."
          breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Bulk upload' }]}
        />

        {/* The same three steps the workbench then walks through, said once
            before the choice is made. A person arriving here from a menu has no
            idea whether this screen wants a file they do not have yet; the
            answer — download first, upload later, nothing saved until you look
            at it — is what decides whether they carry on or go and find the
            data first. Drawn as the same track the upload screens use, so the
            three steps look the same here as they do once a door is opened. */}
        <UploadPanel title="How it works">
          <ol className="grid gap-5 p-4 sm:grid-cols-3 sm:gap-0 sm:p-5">
            {HOW_IT_WORKS.map((entry, index) => (
              <li key={entry.title} className="relative flex gap-3 sm:block">
                {index < HOW_IT_WORKS.length - 1 && (
                  <span
                    aria-hidden
                    className="absolute top-[15px] right-2 left-10 hidden h-0.5 bg-primary/25 sm:block"
                  />
                )}
                <span className="relative z-10 flex size-8 shrink-0 items-center justify-center bg-primary text-xs font-semibold text-primary-foreground tabular-nums">
                  {index + 1}
                </span>
                <span className="block min-w-0 space-y-0.5 sm:mt-3 sm:pr-6">
                  <span className="block text-sm font-semibold text-foreground">{entry.title}</span>
                  <span className="block text-sm text-pretty text-muted-foreground">
                    {entry.detail}
                  </span>
                </span>
              </li>
            ))}
          </ol>
        </UploadPanel>

        <UploadPanel
          title="What are you uploading?"
          description="Each one opens its own template, checks and history."
        >
          <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5 xl:grid-cols-3">
            {choices.map((choice) => (
              <Choice key={choice.href} {...choice} />
            ))}
          </div>
        </UploadPanel>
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
      />

      <UploadKinds current={form} context={context} />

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

/**
 * The doors, as a row of tabs under the title.
 *
 * They were five outline buttons in the header's action slot, which on a
 * laptop pushed the description onto three lines and listed every door but the
 * one you were standing in — so nothing on the screen said which upload this
 * was. A tab row keeps every door one click away (a nurse who has just loaded
 * a camp's measurements and now wants the vaccinations is one click from the
 * file, not three), names the current one, and scrolls sideways on a phone
 * instead of wrapping into a wall of buttons.
 *
 * Doors this account cannot open are left out, as before; the one in use is
 * always shown, since the page itself has already passed its own check.
 */
function UploadKinds({
  current,
  context,
}: {
  current: EntityKey;
  context: Parameters<typeof can>[0];
}) {
  return (
    <KindTabs
      label="What to upload"
      current={current}
      items={ENTITIES.filter((entry) => entry.key === current || can(context, entry.page)).map(
        (entry) => ({
          key: entry.key,
          href: `/bulk-upload?entity=${entry.key}`,
          label: entry.label,
          icon: entry.icon,
        }),
      )}
    />
  );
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
  primary: { edge: 'bg-primary', chip: 'bg-primary-subtle text-primary-subtle-foreground' },
  info: { edge: 'bg-info', chip: 'bg-info-subtle text-info-strong' },
  success: { edge: 'bg-success', chip: 'bg-success-subtle text-success-strong' },
  warning: { edge: 'bg-warning', chip: 'bg-warning-subtle text-warning-strong' },
  // The renumbering tile. Deliberately the quiet one: it is the tile a school
  // uses once, and it sits beside four that are used every term.
  neutral: { edge: 'bg-muted-foreground/40', chip: 'bg-muted text-muted-foreground' },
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
  const { edge, chip } = TONES[tone];

  // The report index card's shape: a coloured edge, the glyph, the title, one
  // sentence, and a square arrow that fills on hover — so a door here and a
  // report there read as the same kind of thing.
  const body = (
    <>
      <span className={cn('absolute inset-y-0 left-0 w-[3px]', allowed ? edge : 'bg-border')} aria-hidden />

      <span className="flex items-start justify-between gap-3">
        <span
          className={cn(
            'flex size-10 shrink-0 items-center justify-center',
            allowed ? chip : 'bg-muted text-muted-foreground',
          )}
        >
          <Icon className="size-5" aria-hidden />
        </span>
        {allowed ? (
          <span
            className="flex size-7 shrink-0 items-center justify-center border border-border text-muted-foreground transition-colors group-hover:border-primary group-hover:bg-primary group-hover:text-primary-foreground"
            aria-hidden
          >
            <ChevronRight className="size-3.5" />
          </span>
        ) : (
          <span className="rounded-full bg-muted px-2 py-0.5 text-[0.65rem] font-medium text-muted-foreground">
            No access
          </span>
        )}
      </span>

      <span className="min-w-0 flex-1 space-y-1">
        <span className="block text-[0.9375rem] font-semibold tracking-tight text-foreground">
          {title}
        </span>
        <span className="block text-sm text-pretty text-muted-foreground">
          {allowed ? description : 'You do not have access to this module.'}
        </span>
      </span>
    </>
  );

  const shell = cn(
    'group relative flex h-full min-w-0 flex-col gap-3 py-4 pr-4 pl-5 transition-[border-color,box-shadow]',
    allowed
      ? 'border border-border bg-paper hover:border-primary/45 hover:rounded-xl shadow-[var(--paper-shadow)]'
      : 'border border-dashed border-border bg-surface/60 opacity-70',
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
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-paper focus-visible:outline-none',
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
