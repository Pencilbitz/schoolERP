import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { AssignBulkPanel } from '@/features/transport/assign-bulk-panel';
import { AssignBulkHistory } from '@/features/transport/assign-bulk-history-panel';
import { listAssignRuns } from '@/features/transport/assign-bulk-history';
import { AssignBulkTabs } from '@/features/transport/assign-bulk-tabs';
import { can } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Bulk Transport Assignment' };

/**
 * Two tabs, two queries, one at a time.
 *
 * The workbench needs the class list to scope a download; the history needs an
 * archive listing. Loading both on every visit would make the common tab pay
 * for the one nobody opened, so the tab is read first and only its own data is
 * fetched — the same shape the transport fee page settled on.
 *
 * ── Why a page and not the dialog it replaces ──────────────────────────────
 * The old bulk upload was a modal: pick a file, press a button, read a toast.
 * What this feature actually needs on screen is a six-hundred-row preview with
 * a verdict and a fare on every line, and an archive underneath it — neither
 * fits in a dialog, and a preview a clerk has to scroll a modal to read is a
 * preview that gets skipped.
 */
export default async function BulkAssignPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const session = await requirePage('transport');
  const params = await searchParams;
  const tab = params.tab === 'history' ? 'history' : 'upload';

  const header = (
    <PageHeader
      title="Bulk transport assignment"
      description="Use one spreadsheet for a whole class. Pick each stop, trip time and start date from the lists. Check each row before you save."
      breadcrumbs={[
        { label: 'Transport Yard', href: '/transport' },
        { label: 'Assign Service', href: '/transport/assign' },
        { label: 'Bulk upload' },
      ]}
    />
  );

  if (tab === 'history') {
    const runs = await listAssignRuns();
    return (
      <>
        {header}
        <AssignBulkTabs active="history" historyCount={runs.length} />
        <AssignBulkHistory runs={runs} />
      </>
    );
  }

  const supabase = await createClient();
  const [{ data: classRows }, { data: sectionRows }, { count: stopCount }] = await Promise.all([
    supabase.from('classes').select('id, name, sort_order').order('sort_order'),
    supabase.from('sections').select('id, name, class_id').order('sort_order'),
    supabase
      .from('transport_stops')
      .select('id', { count: 'exact', head: true })
      .eq('is_active', true),
  ]);

  /*
   * Keyed by NAME, not id. `students.class_name` and `students.section` are the
   * columns the roll is filtered on, and the template's scope has to name the
   * same thing the query does — the assign screen next door makes the same
   * trade for the same reason.
   *
   * And DEDUPLICATED by that name, which is the half that is not obvious: a
   * school can hold two `classes` rows both called UKG — the demo tenant does
   * — and keying a list on a name that repeats renders two options a person
   * cannot tell apart, filtering identically. Their sections are merged, since
   * a filter on "UKG · A" means the same thing whichever row it came from.
   */
  const byName = new Map<string, { id: string; name: string; sections: Map<string, string> }>();
  for (const row of classRows ?? []) {
    const entry = byName.get(row.name) ?? { id: row.name, name: row.name, sections: new Map() };
    for (const section of sectionRows ?? []) {
      if (section.class_id === row.id) entry.sections.set(section.name, section.name);
    }
    byName.set(row.name, entry);
  }

  const classes = [...byName.values()].map((entry) => ({
    id: entry.id,
    name: entry.name,
    sections: [...entry.sections.values()].map((name) => ({ id: name, name })),
  }));

  const canEdit = can(
    { role: session.role, permissions: session.permissions },
    'transport',
    'edit',
  );

  return (
    <>
      {header}
      <AssignBulkTabs active="upload" />
      <AssignBulkPanel classes={classes} canEdit={canEdit} hasStops={(stopCount ?? 0) > 0} />
    </>
  );
}
