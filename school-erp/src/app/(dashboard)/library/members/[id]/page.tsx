import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/shared/page-header';
import { LIBRARY_MEMBER_STATUS_LABELS, LIBRARY_MEMBER_TYPE_LABELS } from '@/features/library/schema';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { formatCurrency } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import { EditMembershipForm } from './edit-membership-form';

export const metadata: Metadata = { title: 'Member' };

const STATUS_TONE: Record<string, 'success' | 'secondary' | 'destructive'> = {
  active: 'success',
  inactive: 'secondary',
  blocked: 'destructive',
};

export default async function MemberDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requirePage('library');
  const supabase = await createClient();

  const [{ data: member }, { data: view }, { data: membershipTypes }, { data: loans }] = await Promise.all([
    supabase.from('library_members').select('*').eq('school_id', session.schoolId).eq('id', id).maybeSingle(),
    supabase.from('vw_library_members').select('*').eq('school_id', session.schoolId).eq('id', id).maybeSingle(),
    supabase
      .from('library_membership_types')
      .select('id, name')
      .eq('school_id', session.schoolId)
      .is('archived_at', null)
      .order('name'),
    supabase
      .from('vw_library_loans')
      .select('*')
      .eq('school_id', session.schoolId)
      .eq('member_id', id)
      .order('issued_at', { ascending: false }),
  ]);

  if (!member || !view) notFound();

  const canEdit = await canEditNow(session, 'library');
  const loanList = loans ?? [];
  const currentLoans = loanList.filter((l) => l.status === 'issued');
  const overdueCount = currentLoans.filter((l) => l.is_overdue).length;
  const pendingFine = loanList.reduce((sum, l) => sum + l.fine_outstanding, 0);

  return (
    <>
      <PageHeader
        title={view.display_name ?? 'Unknown person'}
        description={view.identifier ?? undefined}
        breadcrumbs={[
          { label: 'Library', href: '/library/books' },
          { label: 'Members', href: '/library/members' },
          { label: view.display_name ?? 'Member' },
        ]}
      />

      {view.person_missing && (
        <Card className="border-destructive/40">
          <CardContent className="pt-6 text-sm text-destructive">
            The {view.member_type} record is missing. The library membership is still saved. There is no profile to show.
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 sm:grid-cols-4 2xl:grid-fill-4">
        {[
          { label: 'Current books', value: currentLoans.length },
          { label: 'Total issued', value: loanList.length },
          { label: 'Overdue', value: overdueCount },
          { label: 'Pending fine', value: formatCurrency(pendingFine) },
        ].map((card) => (
          <Card key={card.label}>
            <CardContent className="pt-6">
              {card.label === 'Pending fine' && pendingFine > 0 ? (
                <Link href="/library/fines" className="text-2xl font-semibold hover:underline">
                  {card.value}
                </Link>
              ) : (
                <p className="text-2xl font-semibold">{card.value}</p>
              )}
              <p className="text-xs text-muted-foreground">{card.label}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Personal details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Detail label="Member type" value={LIBRARY_MEMBER_TYPE_LABELS[view.member_type]} />
              <Detail label={view.member_type === 'student' ? 'Admission no.' : 'Employee no.'} value={view.identifier} />
              {view.member_type === 'student' ? (
                <Detail label="Class / Section" value={[view.class_name, view.section].filter(Boolean).join(' ') || null} />
              ) : (
                <>
                  <Detail label="Department" value={view.department} />
                  <Detail label="Designation" value={view.designation} />
                </>
              )}
            </div>
            <div>
              <Badge variant={STATUS_TONE[view.status] ?? 'secondary'}>
                {LIBRARY_MEMBER_STATUS_LABELS[view.status]}
              </Badge>
              {view.status === 'blocked' && view.blocked_reason && (
                <p className="mt-2 text-sm text-muted-foreground">{view.blocked_reason}</p>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Membership</CardTitle>
          </CardHeader>
          <CardContent>
            <EditMembershipForm member={member} membershipTypes={membershipTypes ?? []} canEdit={canEdit} />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Current books</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {currentLoans.length === 0 ? (
            <p className="text-sm text-muted-foreground">No books currently held.</p>
          ) : (
            currentLoans.map((loan) => (
              <div key={loan.id} className="flex items-center justify-between rounded-lg border p-2 text-sm">
                <div className="min-w-0">
                  <Link href={`/library/books/${loan.book_id}`} className="truncate font-medium hover:underline">
                    {loan.book_title}
                  </Link>
                  <p className="text-xs text-muted-foreground">Due {loan.due_date}</p>
                </div>
                {loan.is_overdue && <Badge variant="destructive">{loan.overdue_days}d overdue</Badge>}
              </div>
            ))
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
