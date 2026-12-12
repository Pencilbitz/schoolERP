import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { TransferWorkbench } from './transfer-workbench';

export const metadata: Metadata = { title: 'Copy Transfer' };

/**
 * Bulk-move copies to a new location and/or library — immediate effect, one
 * 'transfer' transaction logged per copy (library_transfer_copies, 0214). An
 * issued copy is excluded from the picker entirely; it can't be relocated
 * while a member holds it.
 */
export default async function LibraryTransfersPage() {
  const session = await requirePage('library');
  const supabase = await createClient();

  const [{ data: copies }, { data: books }, { data: libraries }, { data: locations }] = await Promise.all([
    supabase
      .from('library_book_copies')
      .select('id, book_id, library_id, location_id, accession_number, barcode, status')
      .eq('school_id', session.schoolId)
      .neq('status', 'withdrawn')
      .order('accession_number'),
    supabase.from('library_books').select('id, title').eq('school_id', session.schoolId),
    supabase.from('libraries').select('id, library_name').eq('school_id', session.schoolId).is('archived_at', null),
    supabase
      .from('library_locations')
      .select('id, library_id, name, code')
      .eq('school_id', session.schoolId)
      .is('archived_at', null)
      .order('name'),
  ]);

  return (
    <>
      <PageHeader
        title="Copy Transfer"
        description="Move copies to a new shelf, room, or library."
        breadcrumbs={[{ label: 'Library', href: '/library/dashboard' }, { label: 'Copy Transfer' }]}
      />

      <TransferWorkbench
        copies={copies ?? []}
        books={books ?? []}
        libraries={libraries ?? []}
        locations={locations ?? []}
      />
    </>
  );
}
