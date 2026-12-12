import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { StockList, type StockRow } from './stock-list';

export const metadata: Metadata = { title: 'Stock' };

/**
 * Current physical stock (brief §32 "Stock") — every copy, where it is, and
 * what state it is in. A read-only companion to Stock Verification: this is
 * "what the system believes", the verification screen is "what a scan found".
 */
export default async function LibraryStockPage() {
  const session = await requirePage('library');
  const supabase = await createClient();

  const [{ data: copies }, { data: books }, { data: locations }, { data: libraries }] =
    await Promise.all([
      supabase
        .from('library_book_copies')
        .select(
          'id, book_id, library_id, location_id, accession_number, barcode, condition, status, purchase_price, current_value',
        )
        .eq('school_id', session.schoolId),
      supabase.from('library_books').select('id, title, book_code').eq('school_id', session.schoolId),
      supabase.from('library_locations').select('id, name').eq('school_id', session.schoolId),
      supabase.from('libraries').select('id, library_name').eq('school_id', session.schoolId),
    ]);

  const bookById = new Map((books ?? []).map((b) => [b.id, b]));
  const locName = new Map((locations ?? []).map((l) => [l.id, l.name]));
  const libName = new Map((libraries ?? []).map((l) => [l.id, l.library_name]));

  const rows: StockRow[] = (copies ?? []).map((c) => ({
    id: c.id,
    book_id: c.book_id,
    title: bookById.get(c.book_id)?.title ?? '—',
    book_code: bookById.get(c.book_id)?.book_code ?? null,
    accession_number: c.accession_number,
    barcode: c.barcode,
    library: c.library_id ? (libName.get(c.library_id) ?? '—') : '—',
    location: c.location_id ? (locName.get(c.location_id) ?? '—') : 'Unshelved',
    condition: c.condition,
    status: c.status,
    value: Number(c.current_value ?? c.purchase_price ?? 0),
  }));

  return (
    <>
      <PageHeader
        title="Stock"
        description="Every physical copy, where it is kept, and its condition and status."
        breadcrumbs={[{ label: 'Library', href: '/library/dashboard' }, { label: 'Stock' }]}
      />
      <StockList
        rows={rows}
        libraries={(libraries ?? []).map((l) => ({ id: l.id, name: l.library_name }))}
        locations={(locations ?? []).map((l) => ({ id: l.id, name: l.name }))}
      />
    </>
  );
}
