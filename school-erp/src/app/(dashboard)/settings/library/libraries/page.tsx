import { Plus } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/page-header';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { LibrariesManager } from './libraries-manager';

export const metadata: Metadata = { title: 'Libraries' };

export default async function LibrariesPage() {
  const session = await requirePage('library');
  const supabase = await createClient();
  const canEdit = await canEditNow(session, 'library');

  const [{ data: libraries }, { data: staff }] = await Promise.all([
    supabase
      .from('libraries')
      .select('*')
      .eq('school_id', session.schoolId)
      .order('library_name'),
    supabase
      .from('staff')
      .select('id, first_name, last_name')
      .eq('school_id', session.schoolId),
  ]);

  return (
    <>
      <PageHeader
        title="Libraries"
        description="Every library this school runs, with its name, code, the librarian in charge, and its opening hours."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Libraries' }]}
        actions={
          canEdit && (
            <Button asChild size="sm">
              <Link href="/settings/library/libraries/new">
                <Plus className="size-4" aria-hidden />
                Add library
              </Link>
            </Button>
          )
        }
      />

      <LibrariesManager libraries={libraries ?? []} staff={staff ?? []} canEdit={canEdit} />
    </>
  );
}
