import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { canApprove } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { SessionDetail, type DiscrepancyRow, type ScanRow } from './session-detail';

export const metadata: Metadata = { title: 'Stock Verification Session' };

export default async function StockVerificationSessionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requirePage('library');
  const supabase = await createClient();

  const { data: sv } = await supabase
    .from('vw_library_stock_verification_sessions')
    .select('*')
    .eq('school_id', session.schoolId)
    .eq('id', id)
    .maybeSingle();
  if (!sv) notFound();

  const [{ data: scans }, { data: discrepancies }] = await Promise.all([
    supabase
      .from('library_stock_verification_scans')
      .select('id, scanned_code, copy_id, scanned_at')
      .eq('session_id', id)
      .order('scanned_at', { ascending: false }),
    supabase
      .from('library_stock_verification_discrepancies')
      .select('*')
      .eq('session_id', id)
      .order('discrepancy_type'),
  ]);

  const copyIds = new Set<string>();
  for (const s of scans ?? []) if (s.copy_id) copyIds.add(s.copy_id);
  for (const d of discrepancies ?? []) if (d.copy_id) copyIds.add(d.copy_id);

  const locationIds = new Set<string>();
  for (const d of discrepancies ?? []) {
    if (d.expected_location_id) locationIds.add(d.expected_location_id);
    if (d.observed_location_id) locationIds.add(d.observed_location_id);
  }

  const [{ data: copies }, { data: locations }] = await Promise.all([
    copyIds.size > 0
      ? supabase
          .from('library_book_copies')
          .select('id, book_id, accession_number, barcode')
          .in('id', [...copyIds])
      : Promise.resolve({ data: [] as { id: string; book_id: string; accession_number: string | null; barcode: string | null }[] }),
    locationIds.size > 0
      ? supabase.from('library_locations').select('id, name, code').in('id', [...locationIds])
      : Promise.resolve({ data: [] as { id: string; name: string; code: string }[] }),
  ]);

  const bookIds = new Set((copies ?? []).map((c) => c.book_id));
  const { data: books } =
    bookIds.size > 0
      ? await supabase.from('library_books').select('id, title').in('id', [...bookIds])
      : { data: [] as { id: string; title: string }[] };

  const bookTitleById = new Map((books ?? []).map((b) => [b.id, b.title]));
  const copyById = new Map(
    (copies ?? []).map((c) => [
      c.id,
      {
        book_title: bookTitleById.get(c.book_id) ?? 'Unknown title',
        accession_number: c.accession_number,
        barcode: c.barcode,
      },
    ]),
  );
  const locationById = new Map((locations ?? []).map((l) => [l.id, `${l.name} (${l.code})`]));

  const scanRows: ScanRow[] = (scans ?? []).map((s) => ({
    id: s.id,
    scanned_code: s.scanned_code,
    scanned_at: s.scanned_at,
    copy_id: s.copy_id,
    book_title: s.copy_id ? (copyById.get(s.copy_id)?.book_title ?? null) : null,
  }));

  const discrepancyRows: DiscrepancyRow[] = (discrepancies ?? []).map((d) => ({
    id: d.id,
    discrepancy_type: d.discrepancy_type,
    copy_id: d.copy_id,
    book_title: d.copy_id ? (copyById.get(d.copy_id)?.book_title ?? 'Unknown title') : null,
    accession_number: d.copy_id ? (copyById.get(d.copy_id)?.accession_number ?? null) : null,
    expected_location_name: d.expected_location_id ? (locationById.get(d.expected_location_id) ?? null) : null,
    observed_location_name: d.observed_location_id ? (locationById.get(d.observed_location_id) ?? null) : null,
    notes: d.notes,
  }));

  const mayApprove = canApprove({ role: session.role, permissions: session.permissions }, 'library');

  return (
    <>
      <PageHeader
        title={sv.session_number}
        description={`${sv.library_name} — ${sv.location_name ?? 'whole library'}`}
        breadcrumbs={[
          { label: 'Library', href: '/library/dashboard' },
          { label: 'Stock Verification', href: '/library/stock-verification' },
          { label: sv.session_number },
        ]}
      />

      <SessionDetail session={sv} scans={scanRows} discrepancies={discrepancyRows} mayApprove={mayApprove} />
    </>
  );
}
