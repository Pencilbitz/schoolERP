import type { Metadata } from 'next';
import Link from 'next/link';

import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { loadStudentSetup } from '@/features/students/setup/queries';
import type { StudentSetupKey } from '@/features/students/setup/readiness';
import { StudentSetupWorkspace } from '@/features/students/setup/student-setup-workspace';

export const metadata: Metadata = { title: 'Student setup' };

const TABS: StudentSetupKey[] = [
  'roll',
  'record',
  'documents',
  'identity',
  'letters',
  'exits',
  'conduct',
];

/**
 * One screen, seven decisions — for the school that already knows them.
 *
 * ── Why this is not the Students group page ────────────────────────────────
 * `SettingsGroupView` at `/settings/students` is the right screen for "show me
 * every student setting there is": eight tiles, no opinion about the order you
 * visit them in. These seven are a sequence with a state, and tiles can report
 * neither — a school could not tell from that page whether it had designed an
 * identity card, and the day it found out was the day a parent asked for one.
 *
 * The two lived at one address for a while and it made that address mean two
 * things at once. They are two now, which is the shape Admission has had all
 * along: the group lists, the setup walks. This screen is the first tile in
 * that group.
 *
 * ── Why the grant is `students`, not `settings` ────────────────────────────
 * The same answer `loadAdmissionSetup` gives for `admissions`. Every card here
 * saves through the student or discipline actions, and the readiness list is
 * computed from student tables that RLS answers with `can_access('students')` —
 * so a settings-only caller would be shown an empty school and told it was
 * unconfigured, which is worse than being turned away. Being turned away is
 * also not something they will meet by accident: the tile that opens this is
 * filtered by the same grant, and so is the menu row.
 *
 * Somebody meeting the module for the first time wants Guided setup, which is
 * the first row of the Students menu and walks these same seven in order.
 */
export default async function StudentSetupPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { tab } = await searchParams;
  // `loadStudentSetup` asks for the grant itself, so there is one place that
  // decides who may read this and it is the place that does the reading.
  const data = await loadStudentSetup();

  return (
    <>
      <PageHeader
        title="Student setup"
        description="Everything that decides how a student record works at this school. Where a child is filed, what the record asks for, the paperwork you keep, what you print, how a child leaves, and how conduct is handled."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Students', href: '/settings/students' },
          { label: 'Student setup' },
        ]}
        actions={
          <Button asChild variant="outline">
            <Link href="/students">Student Hub</Link>
          </Button>
        }
      />

      <StudentSetupWorkspace
        data={data}
        // An unknown `?tab=` falls back rather than 404s: the value comes from
        // links and bookmarks, and landing on step one beats an error page.
        initialTab={TABS.includes(tab as StudentSetupKey) ? (tab as StudentSetupKey) : 'roll'}
      />
    </>
  );
}
