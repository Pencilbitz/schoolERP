import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { getAcademicYear } from '@/lib/academic-year';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { alertCoverage } from '@/features/communication/alert-catalogue';
import { templateChannels } from '@/features/communication/schema';
import { AutomaticAlertsManager } from './alerts-manager';

export const metadata: Metadata = { title: 'Automatic alerts' };

/**
 * The screen Settings → Communication has been promising since it was written.
 *
 * That hub lists an "Automatic alerts" tile with `href: null` and a comment
 * explaining why: fee reminders and portal credentials do send on their own,
 * but each is switched on inside its own module and no one screen lists them.
 * This is that screen — every event this product can send without a person, in
 * one place, with the ones this build actually fires marked as such.
 */
export default async function AutomaticAlertsPage() {
  const session = await requirePage('communication');
  const supabase = await createClient();

  /**
   * The classes are the ACTIVE year's, and only the active year's.
   *
   * Same decision as the composer's catalogue, for the same reason: a rule
   * armed against last year's 8B addresses an empty class the day the year
   * rolls over, and "no recipients" is not an error anybody sees.
   */
  const year = await getAcademicYear();

  const [
    { data: rules },
    { data: templates },
    { data: departments },
    { data: staff },
    { data: firings },
    { data: classRows },
    { data: sections },
  ] = await Promise.all([
    supabase.from('communication_alert_rules').select('*'),
    /**
     * The bodies too, now, not just the counts.
     *
     * The old version of this screen read five columns because it only printed
     * whether text existed. The words themselves are editable here (0299), so
     * they have to arrive with the page — and it is still only the alert-bound
     * templates, which is at most one per event per channel. The four hundred
     * hand-composed notices remain the other screen's business.
     */
    supabase
      .from('communication_templates')
      .select('*')
      .not('event_key', 'is', null),
    supabase.from('departments').select('id, name').order('name'),
    /**
     * Serving staff only. A rule that copies a person who left in April is a
     * message into a dead inbox every week until somebody notices, and the
     * picker is the last place to offer that name.
     */
    supabase
      .from('staff')
      .select('id, first_name, last_name, employee_no, department_id')
      .eq('status', 'active')
      .order('first_name'),
    /**
     * What each alert has actually done lately (0301).
     *
     * ── Why the last few hundred rows and not a per-event query ───────────
     * Eighty-one "latest firing" queries is eighty-one round trips to render
     * one page. Two hundred rows, newest first, covers every alert a school
     * fires in a normal week and is one read — and the newest row per event is
     * picked out in TypeScript, where it costs nothing.
     *
     * An alert that has not fired inside those two hundred rows shows as
     * "nothing recently", which is the honest reading: it is either off, or
     * quiet enough to be worth checking.
     *
     * Narrowed to the year on screen (0509), like every other list of things
     * that happened. "Nothing recently" under 2027-28 means this alert has not
     * fired in 2027-28 — not that it has never fired at all.
     */
    (() => {
      const q = supabase
        .from('communication_alert_log')
        .select('event_key, status, fired_at, queued, sent, recipients, detail');
      return (year.selected ? q.eq('academic_session_id', year.selected.id) : q)
        .order('fired_at', { ascending: false })
        .limit(200);
    })(),
    /*
      The classes and sections for the rule pickers. They need only the year,
      not anything above, so they ride in this wave rather than waiting for it
      to finish — they used to be a second round trip of their own.
    */
    year.selected
      ? supabase
          .from('classes')
          .select('id, name')
          .eq('academic_session_id', year.selected.id)
          .order('sort_order')
      : { data: [] },
    year.selected
      ? supabase.from('sections').select('id, name, class_id').order('sort_order')
      : { data: [] },
  ]);

  const classes = (classRows ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    sections: (sections ?? [])
      .filter((section) => section.class_id === row.id)
      .map((section) => ({ id: section.id, name: section.name })),
  }));

  const coverage = alertCoverage();

  return (
    <>
      <PageHeader
        title="Automatic alerts"
        description={`Every message this system can send without anyone pressing send — ${coverage.total} of them across fees, students, staff, visitors and the rest. Each one is off until you switch it on, and each one can be pointed at the classes, departments or people it actually concerns.`}
        breadcrumbs={[
          { label: 'Communication', href: '/communication' },
          { label: 'Automatic alerts' },
        ]}
      />

      <AutomaticAlertsManager
        rules={rules ?? []}
        templates={(templates ?? []).flatMap((row) => {
          const channels = templateChannels(row);
          return channels.map((channel) => ({
            id: row.id,
            event_key: row.event_key,
            channel,
            alsoFor: channels.filter((other) => other !== channel),
            title: row.title,
            body: row.body,
            is_active: row.is_active,
          }));
        })}
        // Newest first from the query, so the first row seen for an event IS
        // its latest firing. Deduplicated here rather than in SQL because
        // PostgREST has no `distinct on`, and eighty-one per-event queries to
        // avoid one pass over two hundred rows is the wrong trade.
        firings={Object.values(
          Object.fromEntries(
            [...(firings ?? [])].reverse().map((row) => [row.event_key, row]),
          ),
        )}
        directory={{
          classes,
          departments: departments ?? [],
          staff: (staff ?? []).map((row) => ({
            id: row.id,
            name: [row.first_name, row.last_name].filter(Boolean).join(' '),
            employee_no: row.employee_no,
            department_id: row.department_id,
          })),
        }}
        canEdit={canEdit(
          { role: session.role, permissions: session.permissions },
          'communication',
        )}
      />
    </>
  );
}
