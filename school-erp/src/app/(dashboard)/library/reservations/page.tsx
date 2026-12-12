import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { ReservationsList } from './reservations-list';

export const metadata: Metadata = { title: 'Reservations' };

export default async function ReservationsPage() {
  const session = await requirePage('library');
  const supabase = await createClient();

  const { data: reservations } = await supabase
    .from('vw_library_reservations')
    .select('*')
    .eq('school_id', session.schoolId)
    .order('reservation_date', { ascending: false });

  return (
    <>
      <PageHeader
        title="Reservations"
        description="The waiting list for books with no copy currently free."
        breadcrumbs={[{ label: 'Library', href: '/library/books' }, { label: 'Reservations' }]}
      />

      <ReservationsList reservations={reservations ?? []} />
    </>
  );
}
