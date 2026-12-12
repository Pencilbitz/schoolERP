import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import styles from '@/features/admission/setup/admission-setup.module.css';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { ApplicationFeesManager } from './application-fees-manager';

export const metadata: Metadata = { title: 'Application fees' };

export default async function ApplicationFeesPage({
  searchParams,
}: {
  searchParams: Promise<{ session?: string }>;
}) {
  const session = await requirePage('admission_fees');
  const { session: sessionParam } = await searchParams;
  const supabase = await createClient();
  const year = await getAcademicYear();

  const { data: sessions } = await supabase
    .from('academic_sessions')
    .select('id, name, is_active')
    .order('start_date', { ascending: false, nullsFirst: false });

  // Defaults to the year the sidebar is on, not to the active one. This screen
  // keeps its own picker — configuring next year while this one runs is normal —
  // but opening it should land where the rest of the app already is.
  const selectedSessionId =
    sessionParam ?? year.selected?.id ?? sessions?.[0]?.id ?? null;

  if (!selectedSessionId) {
    return (
      <>
        <PageHeader
          title="Application fees"
          className={styles.heading}
          breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Application fees' }]}
        />
        <EmptyState
          title="Create an academic session first"
          description="Application fees are set for each class within an academic year."
        />
      </>
    );
  }

  // Whether this school can take money online at all (0249). Read here so the
  // dialog can grey the online options with a reason beside them, rather than
  // offering a choice the database will refuse on save.
  const [{ data: classes }, { data: fees }, { data: onlineAvailable }, { data: banks }] =
    await Promise.all([
    supabase
      .from('classes')
      .select('id, name')
      .eq('academic_session_id', selectedSessionId)
      .order('sort_order')
      .order('name'),
    supabase
      .from('application_fees')
      .select('id, name, amount, collect_at_stage, payment_mode, bank_account_id')
      .eq('academic_session_id', selectedSessionId)
      .order('name'),
    supabase.rpc('school_takes_payments_online', { p_school_id: session.schoolId }),
    /*
     * Where this money belongs (0312).
     *
     * Live accounts only — a fee cannot be newly mapped to a retired one — but
     * the dialog is still told about an archived account a fee ALREADY names,
     * further down, so editing an unrelated field does not silently unmap it.
     */
    supabase
      .from('bank_accounts')
      .select('id, name, is_default')
      .eq('is_active', true)
      .is('archived_at', null)
      .order('name'),
  ]);

  // The class list is a second read rather than an embed: `Database` here
  // declares tables, not the relations between them, so PostgREST embedding is
  // untyped. Two round trips, and the join is a Map.
  const feeIds = (fees ?? []).map((fee) => fee.id);
  const { data: mappings } = feeIds.length
    ? await supabase
        .from('application_fee_classes')
        .select('application_fee_id, class_id')
        .in('application_fee_id', feeIds)
    : { data: [] };

  const classesByFee: Record<string, string[]> = {};
  for (const row of mappings ?? []) {
    classesByFee[row.application_fee_id] = [
      ...(classesByFee[row.application_fee_id] ?? []),
      row.class_id,
    ];
  }

  return (
    <>
      <PageHeader
        title="Application fees"
        className={styles.heading}
        description="Set application fees, choose which classes they apply to, and decide when they’re due."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Application fees' }]}
      />

      <ApplicationFeesManager
        sessions={sessions ?? []}
        selectedSessionId={selectedSessionId}
        classes={classes ?? []}
        fees={fees ?? []}
        classesByFee={classesByFee}
        canEdit={await canEditNow(session, 'admission_fees')}
        onlineAvailable={Boolean(onlineAvailable)}
        banks={banks ?? []}
      />
    </>
  );
}
