import type { Metadata } from 'next';
import Link from 'next/link';

import { Plus } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { SessionsList } from './sessions-list';

export const metadata: Metadata = { title: 'Stock Verification' };

/**
 * A session is scan freely (open) -> Complete freezes the discrepancy set
 * (pending_approval) -> Approve is the only thing that ever adjusts a copy
 * (0215). This screen just lists sessions; all of that lives on the detail
 * page, `/library/stock-verification/[id]`.
 */
export default async function LibraryStockVerificationPage() {
  const session = await requirePage('library');
  const supabase = await createClient();

  const { data: sessions } = await supabase
    .from('vw_library_stock_verification_sessions')
    .select('*')
    .eq('school_id', session.schoolId)
    .order('started_at', { ascending: false });

  return (
    <>
      <PageHeader
        title="Stock Verification"
        description="Scan the books on the shelves. Compare them with the library list. Check and approve any changes."
        breadcrumbs={[{ label: 'Library', href: '/library/dashboard' }, { label: 'Stock Verification' }]}
        actions={
          <Button asChild>
            <Link href="/library/stock-verification/new">
              <Plus className="size-4" aria-hidden />
              Start Session
            </Link>
          </Button>
        }
      />

      <SessionsList sessions={sessions ?? []} />
    </>
  );
}
