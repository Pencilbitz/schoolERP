import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { PageHeader } from '@/components/shared/page-header';
import { AutoNumberingWorkspace } from '@/features/procurement/components/AutoNumberingWorkspace';

export const metadata = { title: 'Document numbers' };

export default async function AutoNumberingPage() {
  const session = await requirePage('inventory');
  const supabase = await createClient();

  const { data: configs } = await supabase
    .from('procurement_auto_numbering')
    .select('*')
    .eq('school_id', session.schoolId);

  return (
    <>
      {/*
        `PageHeader`, like every other settings screen. This page had a bare
        `h1` and no breadcrumbs, so it was the one place in Settings where a
        person lost the trail back — and the hard-coded `text-slate-900` meant
        it ignored the school's own theme into the bargain.
      */}
      <PageHeader
        title="Document numbers"
        description="Choose how each store document is numbered. The example changes as you type."
        breadcrumbs={[
          { label: 'Purchasing', href: '/procurement' },
          { label: 'Settings', href: '/procurement/settings' },
          { label: 'Document numbers' },
        ]}
      />
      <AutoNumberingWorkspace initialData={configs ?? []} />
    </>
  );
}
