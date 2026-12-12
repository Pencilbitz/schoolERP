import type { Metadata } from 'next';
import Link from 'next/link';

import { Plus } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/page-header';
import { canApprove } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { RequestsList, type RequestRow } from './requests-list';

export const metadata: Metadata = { title: 'Purchase Requests' };

export default async function LibraryPurchaseRequestsPage() {
  const session = await requirePage('library');
  const supabase = await createClient();

  const [{ data: requests }, { data: items }, { data: books }, { data: libraries }, { data: profiles }] =
    await Promise.all([
      supabase
        .from('library_purchase_requests')
        .select('*')
        .eq('school_id', session.schoolId)
        .order('created_at', { ascending: false }),
      supabase.from('library_purchase_request_items').select('request_id, book_id, quantity'),
      supabase.from('library_books').select('id, title'),
      supabase.from('libraries').select('id, library_name'),
      supabase.from('profiles').select('id, full_name'),
    ]);

  const bookById = new Map((books ?? []).map((b) => [b.id, b.title]));
  const libraryById = new Map((libraries ?? []).map((l) => [l.id, l.library_name]));
  const profileById = new Map((profiles ?? []).map((p) => [p.id, p.full_name]));

  const rows: RequestRow[] = (requests ?? []).map((request) => {
    const lines = (items ?? [])
      .filter((item) => item.request_id === request.id)
      .map((item) => ({ bookTitle: bookById.get(item.book_id) ?? 'Unknown book', quantity: item.quantity }));

    return {
      id: request.id,
      requestNo: request.request_no,
      libraryName: libraryById.get(request.library_id) ?? 'Unknown library',
      requesterName: request.requested_by ? (profileById.get(request.requested_by) ?? 'Unknown') : '—',
      status: request.status,
      notes: request.notes,
      createdAt: request.created_at,
      lines,
    };
  });

  const mayApprove = canApprove({ role: session.role, permissions: session.permissions }, 'library');

  return (
    <>
      <PageHeader
        title="Purchase Requests"
        description="What a library wants to buy, before there is a vendor or an order."
        breadcrumbs={[{ label: 'Library', href: '/library/dashboard' }, { label: 'Purchase Requests' }]}
        actions={
          <Button asChild>
            <Link href="/library/purchase-requests/new">
              <Plus className="size-4" aria-hidden />
              New Request
            </Link>
          </Button>
        }
      />

      <RequestsList requests={rows} mayApprove={mayApprove} />
    </>
  );
}
