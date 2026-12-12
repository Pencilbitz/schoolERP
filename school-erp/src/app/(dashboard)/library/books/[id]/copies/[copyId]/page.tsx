import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/shared/page-header';
import {
  LIBRARY_BOOK_CONDITION_LABELS,
  LIBRARY_BOOK_COPY_STATUS_LABELS,
} from '@/features/library/schema';
import { requirePage } from '@/lib/auth/session';
import { formatCurrency, formatDate, formatDateTime } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Book copy' };

/** Book Copy 360° (brief §26) — one physical copy and everything that ever happened to it. */
export default async function BookCopyDetailPage({
  params,
}: {
  params: Promise<{ id: string; copyId: string }>;
}) {
  const { id, copyId } = await params;
  const session = await requirePage('library');
  const supabase = await createClient();

  const { data: copy } = await supabase
    .from('library_book_copies')
    .select('*')
    .eq('school_id', session.schoolId)
    .eq('id', copyId)
    .eq('book_id', id)
    .maybeSingle();

  if (!copy) notFound();

  const [{ data: book }, { data: location }, { data: library }, { data: loans }, { data: txns }] =
    await Promise.all([
      supabase.from('library_books').select('title, book_code').eq('id', id).maybeSingle(),
      copy.location_id
        ? supabase.from('library_locations').select('name').eq('id', copy.location_id).maybeSingle()
        : Promise.resolve({ data: null }),
      supabase.from('libraries').select('library_name').eq('id', copy.library_id).maybeSingle(),
      supabase
        .from('vw_library_loans')
        .select('id, member_name, issued_at, due_date, returned_at, status, renewal_count, fine_amount')
        .eq('school_id', session.schoolId)
        .eq('copy_id', copyId)
        .order('issued_at', { ascending: false }),
      supabase
        .from('vw_library_transactions')
        .select('id, transaction_type, transaction_no, occurred_at, member_name, amount, performed_by_name')
        .eq('school_id', session.schoolId)
        .eq('copy_id', copyId)
        .order('occurred_at', { ascending: false }),
    ]);

  return (
    <>
      <PageHeader
        title={`Copy #${copy.copy_number}`}
        description={book?.title ?? undefined}
        breadcrumbs={[
          { label: 'Library', href: '/library/books' },
          { label: book?.title ?? 'Book', href: `/library/books/${id}` },
          { label: `Copy #${copy.copy_number}` },
        ]}
      />

      <Card>
        <CardHeader>
          <CardTitle>Copy details</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3 2xl:grid-fill-3">
          <Detail label="Accession number" value={copy.accession_number} />
          <Detail label="Barcode" value={copy.barcode} />
          <Detail label="QR code" value={copy.qr_code} />
          <Detail label="RFID tag" value={copy.rfid_tag_id} />
          <Detail label="Library" value={library?.library_name} />
          <Detail label="Location" value={location?.name ?? 'Unshelved'} />
          <Detail
            label="Condition"
            value={LIBRARY_BOOK_CONDITION_LABELS[copy.condition] ?? copy.condition}
          />
          <div>
            <p className="text-xs text-muted-foreground">Status</p>
            <Badge variant={copy.status === 'available' ? 'success' : 'outline'}>
              {LIBRARY_BOOK_COPY_STATUS_LABELS[copy.status] ?? copy.status}
            </Badge>
          </div>
          <Detail label="Acquisition date" value={copy.acquisition_date ? formatDate(copy.acquisition_date) : null} />
          <Detail label="Purchase price" value={copy.purchase_price != null ? formatCurrency(Number(copy.purchase_price)) : null} />
          <Detail label="Current value" value={copy.current_value != null ? formatCurrency(Number(copy.current_value)) : null} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Issue history</CardTitle>
        </CardHeader>
        <CardContent>
          {(loans ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">This copy has never been issued.</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {(loans ?? []).map((l) => (
                <li key={l.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{l.member_name ?? 'Unknown'}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {formatDate(l.issued_at)} → due {formatDate(l.due_date)}
                      {l.returned_at ? ` · returned ${formatDate(l.returned_at)}` : ''}
                      {l.renewal_count > 0 ? ` · renewed ${l.renewal_count}×` : ''}
                    </p>
                  </div>
                  <Badge variant={l.status === 'returned' ? 'secondary' : l.status === 'lost' ? 'destructive' : 'info'}>
                    {l.status}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Transfer, damage &amp; verification history</CardTitle>
        </CardHeader>
        <CardContent>
          {(txns ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">No transactions recorded for this copy.</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {(txns ?? []).map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium capitalize">
                      {t.transaction_type.replace('_', ' ')}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {t.transaction_no} · {formatDateTime(t.occurred_at)}
                      {t.performed_by_name ? ` · by ${t.performed_by_name}` : ''}
                    </p>
                  </div>
                  {t.amount !== null && (
                    <span className="shrink-0 tabular-nums">{formatCurrency(Number(t.amount))}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </>
  );
}

function Detail({ label, value }: { label: string; value?: string | null }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm">{value || '—'}</p>
    </div>
  );
}
