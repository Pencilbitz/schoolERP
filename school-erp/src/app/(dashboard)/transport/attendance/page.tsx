import type { Metadata } from 'next';
import { Bus } from '@/components/icons';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState, ErrorState } from '@/components/shared/states';
import {
  isMissingRegister,
  isRunKind,
  loadOverrides,
  loadRoster,
  loadRuns,
  loadSwapOptions,
  type RosterRow,
  type RunKind,
} from '@/features/transport/run-register';
import { getAcademicYear } from '@/lib/academic-year';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { schoolToday } from '@/lib/school-time';
import { createClient } from '@/lib/supabase/server';

import { RegisterTabs } from './register-tabs';
import { RunRegister } from './run-register-client';
import { SwapsList } from './swaps-list';
import { RegisterUpload } from './register-upload-client';

export const metadata: Metadata = { title: 'Bus Attendance' };

/**
 * Who was on each bus, by day and by run — marked here by the transport
 * office, on the phone by each bus's driver or attendant, or in bulk from a
 * spreadsheet. All three write through `transport_mark_run` (0663).
 */
export default async function TransportAttendancePage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; kind?: string; route?: string; tab?: string }>;
}) {
  const session = await requirePage('transport');
  const params = await searchParams;
  const today = schoolToday();
  const date = params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date) && params.date <= today
    ? params.date
    : today;
  const kind: RunKind = isRunKind(params.kind) ? params.kind : 'pickup';
  const tab = params.tab === 'upload' || params.tab === 'swaps' ? params.tab : 'mark';
  const editor = canEdit({ role: session.role, permissions: session.permissions }, 'transport');

  const supabase = await createClient();
  const year = await getAcademicYear();
  const { runs: allRuns, error } = await loadRuns(supabase, date, year.selected?.id ?? null);

  const header = (
    <PageHeader
      title="Bus Attendance"
      description="Mark each bus present or absent by stop, swap a bus or crew for a day, or upload a filled sheet."
      breadcrumbs={[{ label: 'Transport Yard', href: '/transport' }, { label: 'Bus Attendance' }]}
    />
  );

  if (error) {
    return (
      <>
        {header}
        <ErrorState
          title={isMissingRegister(error) ? 'The bus register is not set up yet' : 'The buses could not be read'}
          description={
            isMissingRegister(error)
              ? 'Database migration 0663 has not been applied to this school’s database yet.'
              : error.message
          }
        />
      </>
    );
  }

  const runs = allRuns.filter((run) => run.kind === kind);

  if (tab === 'swaps') {
    const { rows, error: swapsError } = await loadOverrides(supabase, today);
    return (
      <>
        {header}
        <RegisterTabs active="swaps" date={date} kind={kind} />
        {swapsError ? (
          <ErrorState title="The swaps could not be read" description={swapsError} />
        ) : (
          <SwapsList rows={rows} today={today} canEdit={editor} />
        )}
      </>
    );
  }

  if (tab === 'upload') {
    return (
      <>
        {header}
        <RegisterTabs active="upload" date={date} kind={kind} />
        <RegisterUpload
          date={date}
          today={today}
          kind={kind}
          routes={runs.map((run) => ({ value: run.routeId, label: run.routeName }))}
          canImport={editor}
        />
      </>
    );
  }

  const selected = runs.find((run) => run.routeId === params.route) ?? runs[0] ?? null;
  const options = editor ? await loadSwapOptions(supabase) : null;
  let roster: RosterRow[] = [];
  let rosterError: string | null = null;
  if (selected) {
    const loaded = await loadRoster(supabase, selected.routeId, kind, date);
    roster = loaded.rows;
    rosterError = loaded.error?.message ?? null;
  }

  return (
    <>
      {header}
      <RegisterTabs active="mark" date={date} kind={kind} />
      {allRuns.length === 0 ? (
        <EmptyState
          icon={Bus}
          title="No bus runs this year"
          description="Add routes under Routes & Stops and assign a bus and driver to see them here."
        />
      ) : (
        <RunRegister
          key={`${date}-${kind}-${selected?.routeId ?? ''}`}
          date={date}
          today={today}
          kind={kind}
          runs={runs}
          selected={selected}
          roster={roster}
          rosterError={rosterError}
          editor={editor}
          options={options}
        />
      )}
    </>
  );
}
