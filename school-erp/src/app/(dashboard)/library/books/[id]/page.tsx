import { Pencil } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/shared/page-header';
import {
  LIBRARY_BOOK_AUTHOR_ROLE_LABELS,
  LIBRARY_LANGUAGE_TYPE_LABELS,
} from '@/features/library/schema';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { formatCurrency, formatDate, formatDateTime } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import { CopiesManager } from './copies-manager';
import { ReserveWidget } from './reserve-widget';

export const metadata: Metadata = { title: 'Book' };

export default async function BookDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requirePage('library');
  const supabase = await createClient();

  const { data: book } = await supabase
    .from('library_books')
    .select('*')
    .eq('school_id', session.schoolId)
    .eq('id', id)
    .maybeSingle();

  if (!book) notFound();

  const [
    { data: authorLinks },
    { data: subjectLinks },
    { data: copies },
    { data: libraries },
    { data: locations },
    { data: category },
    { data: bookType },
    { data: publisher },
    { data: language },
    { data: authors },
    { data: subjects },
    { data: reservations },
    { data: loanHistory },
    { data: txnHistory },
    { data: auditRows },
  ] = await Promise.all([
    supabase.from('library_book_authors').select('*').eq('book_id', id).order('sort_order'),
    supabase.from('library_book_subjects').select('*').eq('book_id', id),
    supabase.from('library_book_copies').select('*').eq('book_id', id).order('copy_number'),
    supabase.from('libraries').select('*').eq('school_id', session.schoolId).is('archived_at', null),
    supabase.from('library_locations').select('*').eq('school_id', session.schoolId),
    supabase.from('library_categories').select('name').eq('id', book.category_id).maybeSingle(),
    supabase.from('library_book_types').select('name').eq('id', book.book_type_id).maybeSingle(),
    book.publisher_id
      ? supabase.from('library_publishers').select('name').eq('id', book.publisher_id).maybeSingle()
      : Promise.resolve({ data: null }),
    supabase.from('library_languages').select('name').eq('id', book.primary_language_id).maybeSingle(),
    supabase.from('library_authors').select('id, name').eq('school_id', session.schoolId),
    supabase.from('subjects').select('id, name').eq('school_id', session.schoolId),
    supabase
      .from('vw_library_reservations')
      .select('*')
      .eq('school_id', session.schoolId)
      .eq('book_id', id)
      .in('status', ['active', 'available'])
      .order('queue_number'),
    supabase
      .from('vw_library_loans')
      .select(
        'id, member_name, member_identifier, issued_at, due_date, returned_at, status, renewal_count, fine_amount, fine_outstanding',
      )
      .eq('school_id', session.schoolId)
      .eq('book_id', id)
      .order('issued_at', { ascending: false })
      .limit(200),
    supabase
      .from('vw_library_transactions')
      .select('id, transaction_type, transaction_no, occurred_at, member_name, amount, performed_by_name')
      .eq('school_id', session.schoolId)
      .eq('book_id', id)
      .order('occurred_at', { ascending: false })
      .limit(200),
    supabase
      .from('audit_logs')
      .select('id, action, summary, created_at')
      .eq('entity_type', 'library_books')
      .eq('entity_id', id)
      .order('created_at', { ascending: false })
      .limit(100),
  ]);

  const authorNameById = new Map((authors ?? []).map((a) => [a.id, a.name]));
  const subjectNameById = new Map((subjects ?? []).map((s) => [s.id, s.name]));

  const copyList = copies ?? [];
  const counts = {
    total: copyList.length,
    available: copyList.filter((c) => c.status === 'available').length,
    issued: copyList.filter((c) => c.status === 'issued').length,
    reserved: copyList.filter((c) => c.status === 'reserved').length,
    lost: copyList.filter((c) => c.status === 'lost').length,
    damaged: copyList.filter((c) => c.status === 'damaged' || c.status === 'repair').length,
  };

  const canEdit = await canEditNow(session, 'library');

  return (
    <>
      <PageHeader
        title={book.title}
        description={book.book_code ?? undefined}
        breadcrumbs={[
          { label: 'Library', href: '/library/books' },
          { label: 'Books', href: '/library/books' },
          { label: book.title },
        ]}
        actions={
          canEdit && (
            <Button asChild size="sm" variant="outline">
              <Link href={`/library/books/${book.id}/edit`}>
                <Pencil className="size-4" aria-hidden />
                Edit
              </Link>
            </Button>
          )
        }
      />

      <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: 'Total copies', value: counts.total },
          { label: 'Available', value: counts.available },
          { label: 'Issued', value: counts.issued },
          { label: 'Reserved', value: counts.reserved },
          { label: 'Lost', value: counts.lost },
          { label: 'Damaged', value: counts.damaged },
        ].map((card) => (
          <Card key={card.label}>
            <CardContent className="pt-6">
              <p className="text-2xl font-semibold">{card.value}</p>
              <p className="text-xs text-muted-foreground">{card.label}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Book details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Detail label="Category" value={category?.name} />
              <Detail label="Book type" value={bookType?.name} />
              <Detail label="Publisher" value={publisher?.name} />
              <Detail
                label="Language"
                value={
                  language?.name
                    ? `${language.name} (${LIBRARY_LANGUAGE_TYPE_LABELS[book.language_type]})`
                    : undefined
                }
              />
              <Detail label="ISBN-13" value={book.isbn_13} />
              <Detail label="ISBN-10" value={book.isbn_10} />
              <Detail label="Edition" value={book.edition} />
              <Detail label="Publication year" value={book.publication_year?.toString()} />
              <Detail label="Call number" value={book.call_number} />
              <Detail label="Classification" value={book.classification_number} />
            </div>

            {book.description && (
              <div>
                <p className="text-sm font-medium text-muted-foreground">Description</p>
                <p className="text-sm">{book.description}</p>
              </div>
            )}

            <div className="flex flex-wrap gap-1.5">
              {!book.can_issue && <Badge variant="outline">Cannot be issued</Badge>}
              {!book.can_renew && <Badge variant="outline">No renewal</Badge>}
              {!book.can_reserve && <Badge variant="outline">No reservation</Badge>}
              {book.reference_only && <Badge variant="warning">Reference only</Badge>}
              {book.status === 'inactive' && <Badge variant="outline">Inactive</Badge>}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Authors</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {(authorLinks ?? []).length === 0 && (
              <p className="text-sm text-muted-foreground">No authors recorded.</p>
            )}
            {(authorLinks ?? []).map((link) => (
              <div key={link.id} className="flex items-center justify-between text-sm">
                <span>{authorNameById.get(link.author_id) ?? 'Unknown author'}</span>
                <Badge variant="secondary">{LIBRARY_BOOK_AUTHOR_ROLE_LABELS[link.role]}</Badge>
              </div>
            ))}

            {(subjectLinks ?? []).length > 0 && (
              <>
                <p className="pt-2 text-sm font-medium text-muted-foreground">Subjects</p>
                <div className="flex flex-wrap gap-1.5">
                  {(subjectLinks ?? []).map((link) => (
                    <Badge key={link.id} variant="outline">
                      {subjectNameById.get(link.subject_id) ?? 'Unknown subject'}
                    </Badge>
                  ))}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Copies</CardTitle>
        </CardHeader>
        <CardContent>
          <CopiesManager
            bookId={book.id}
            bookTitle={book.title}
            copies={copyList}
            libraries={libraries ?? []}
            locations={locations ?? []}
            canEdit={canEdit}
          />
        </CardContent>
      </Card>

      {book.can_reserve && !book.reference_only && (
        <Card>
          <CardHeader>
            <CardTitle>Reservations</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {(reservations ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">No one is waiting for this book.</p>
            ) : (
              <div className="space-y-2">
                {(reservations ?? []).map((r) => (
                  <div key={r.id} className="flex items-center justify-between rounded-lg border p-2 text-sm">
                    <span>
                      #{r.queue_number} · {r.member_name ?? 'Unknown'}
                    </span>
                    <Badge variant={r.status === 'available' ? 'success' : 'info'}>
                      {r.status === 'available' ? 'Ready for pickup' : 'Waiting'}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
            {canEdit && <ReserveWidget bookId={book.id} />}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Issue &amp; return history</CardTitle>
        </CardHeader>
        <CardContent>
          {(loanHistory ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">This title has never been issued.</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {(loanHistory ?? []).map((l) => (
                <li key={l.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{l.member_name ?? 'Unknown'}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {formatDate(l.issued_at)} → due {formatDate(l.due_date)}
                      {l.returned_at ? ` · returned ${formatDate(l.returned_at)}` : ''}
                      {l.renewal_count > 0 ? ` · renewed ${l.renewal_count}×` : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Badge variant={l.status === 'returned' ? 'secondary' : l.status === 'lost' ? 'destructive' : 'info'}>
                      {l.status}
                    </Badge>
                    {l.fine_outstanding > 0 && (
                      <span className="text-xs text-destructive tabular-nums">
                        {formatCurrency(l.fine_outstanding)} due
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Transaction &amp; stock history</CardTitle>
        </CardHeader>
        <CardContent>
          {(txnHistory ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">No transactions recorded for this title.</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {(txnHistory ?? []).map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium capitalize">
                      {t.transaction_type.replace('_', ' ')}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {t.transaction_no} · {formatDateTime(t.occurred_at)}
                      {t.member_name ? ` · ${t.member_name}` : ''}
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

      {(auditRows ?? []).length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Audit history</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y rounded-lg border">
              {(auditRows ?? []).map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                  <span className="min-w-0 truncate">{a.summary ?? a.action}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {formatDateTime(a.created_at)}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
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
