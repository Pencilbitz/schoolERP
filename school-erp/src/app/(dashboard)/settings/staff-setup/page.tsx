import type { Metadata } from 'next';
import Link from 'next/link';

import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { loadStaffSetup } from '@/features/staff/setup/queries';
import type { StaffSetupKey } from '@/features/staff/setup/readiness';
import { StaffSetupWorkspace } from '@/features/staff/setup/staff-setup-workspace';

export const metadata: Metadata = { title: 'Staff setup' };

const TABS: StaffSetupKey[] = [
  'structure',
  'record',
  'reporting',
  'leave',
  'identity',
  'letters',
  'exits',
  'conduct',
];

/**
 * One screen, eight decisions — for the school that already knows them.
 *
 * ── Why this is not the Staff group page ───────────────────────────────────
 * `SettingsGroupView` at `/settings/staff` lists every staff setting there is.
 * These eight are a sequence, and the things that go wrong in a staffroom are
 * all invisible on a grid of tiles: nobody with a reporting head, half the
 * establishment on no leave policy, a card design with nothing drawn on it. So
 * the group lists and the setup walks — two addresses with two jobs, which is
 * the shape Admission has had all along. This screen is the first tile in that
 * group.
 *
 * Gated on `staff` for the reason the student setup page gives: RLS scopes
 * every table the readiness reads to that resource, and a settings-only caller
 * would be shown an empty staffroom and told a configured school was not
 * configured.
 */
export default async function StaffSetupPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { tab } = await searchParams;
  const data = await loadStaffSetup();

  return (
    <>
      <PageHeader
        title="Staff setup"
        description="Everything that decides how an employee record works at this school. How the staffroom is divided, what the record asks for, who approves whose leave, what you print, and how a staff member leaves."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Staff', href: '/settings/staff' },
          { label: 'Staff setup' },
        ]}
        actions={
          <Button asChild variant="outline">
            <Link href="/staff">Staff Room</Link>
          </Button>
        }
      />

      <StaffSetupWorkspace
        data={data}
        // An unknown `?tab=` falls back rather than 404s: the value comes from
        // links and bookmarks, and landing on step one beats an error page.
        initialTab={TABS.includes(tab as StaffSetupKey) ? (tab as StaffSetupKey) : 'structure'}
      />
    </>
  );
}
