import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { BarcodeWorkbench } from './barcode-workbench';

export const metadata: Metadata = { title: 'Barcode / QR Labels' };

/**
 * Every copy already carries a barcode and a QR value the moment it's
 * created (0207, extended by 0212) — there is nothing to generate here, only
 * to select and print. See the migration header for why.
 */
export default async function LibraryBarcodesPage() {
  const session = await requirePage('library');
  const supabase = await createClient();

  const [{ data: copies }, { data: books }, { data: libraries }] = await Promise.all([
    supabase
      .from('library_book_copies')
      .select('id, book_id, library_id, accession_number, barcode, qr_code, status')
      .eq('school_id', session.schoolId)
      .neq('status', 'withdrawn')
      .order('accession_number'),
    supabase.from('library_books').select('id, title, book_code').eq('school_id', session.schoolId),
    supabase.from('libraries').select('id, library_name').eq('school_id', session.schoolId),
  ]);

  return (
    <>
      <PageHeader
        title="Barcode / QR Labels"
        description="Select copies and print their shelf labels. Every copy already has a barcode and a QR code."
        breadcrumbs={[{ label: 'Library', href: '/library/dashboard' }, { label: 'Barcode / QR Labels' }]}
      />

      <BarcodeWorkbench copies={copies ?? []} books={books ?? []} libraries={libraries ?? []} />
    </>
  );
}
