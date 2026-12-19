import 'server-only';

import { getAcademicYear } from '@/lib/academic-year';
import { inTransportYear } from '@/features/transport/year-scope';
import { createClient } from '@/lib/supabase/server';
import { titleCase } from '@/lib/format';
import { describeGuardians } from './recipients';
import type { AudienceCatalogue } from './compose-wizard';
import { OFFERED_CHANNELS, type SegmentKind } from './schema';

/**
 * What the recipient picker may narrow each group by.
 *
 * Read on the server because every list is one the rest of the app already
 * shows — a second source for "the departments" is a second thing to drift.
 * It lives here rather than in a page because two screens need it now: the
 * mailbox, which opens the composer, and the composer's own page.
 */
export async function loadAudienceCatalogue(): Promise<{
  catalogue: AudienceCatalogue;
  classes: { id: string; name: string; sections: { id: string; name: string }[] }[];
  templates: {
    id: string;
    name: string;
    title: string;
    body: string;
    channel: string;
    audience: string;
  }[];
}> {
  const supabase = await createClient();

  /*
   * Read ahead of the batch rather than inside it.
   *
   * Class-targeted messages address the classes of the year on screen — fixed
   * to the active year, a school looking at last year's records was offered a
   * class list that did not match anything else in front of them. Since 0551
   * the route list is narrowed the same way, and that query cannot be built
   * until the year is in hand. `getAcademicYear` is `cache()`d, so moving it
   * out of the batch costs nothing the shell has not already paid.
   */
  const year = await getAcademicYear();

  const [
    { data: templates },
    { data: departments },
    { data: roles },
    { data: stages },
    { data: houses },
    { data: routes },
  ] = await Promise.all([
    // The saved notices, so the composer can start from one instead of a
    // retyped body — which is where a wrong date reaches four hundred families.
    // Only those on a channel still offered: SMS and WhatsApp were withdrawn.
    supabase
      .from('communication_templates')
      .select('id, name, title, body, channel, audience')
      .in('channel', [...OFFERED_CHANNELS])
      .eq('is_active', true)
      .order('sort_order')
      .order('name'),
    supabase.from('departments').select('id, name').order('name'),
    // Staff roles, so a campaign can address "every class teacher" without
    // knowing which departments they happen to sit in.
    supabase.from('roles').select('id, name').order('name'),
    // Which admission stages actually hold anybody. Offering all seven when six
    // are empty makes the picker look broken.
    supabase.from('admission_enquiries').select('status'),
    // The house a child belongs to, and the bus they ride. Both are things a
    // school addresses parents BY, and neither is written on the guardian row.
    supabase.from('houses').select('id, name').order('sort_order').order('name'),
    // This year's routes only — 0551. A campaign addressed to last year's
    // "Palladam" would reach the children who rode it last year, under a route
    // name the composer shows as if it were the one running today.
    inTransportYear(
      supabase.from('transport_routes').select('id, name, code').eq('is_active', true),
      year.selected?.id ?? null,
    ).order('name'),
  ]);

  // Ids as well as names (0115): a campaign is addressed by id so renaming a
  // class cannot make it quietly address nobody, and the section list has to
  // know which class each section belongs to.
  const [{ data: classRows }, { data: sections }] = year.selected
    ? await Promise.all([
        supabase
          .from('classes')
          .select('id, name')
          .eq('academic_session_id', year.selected.id)
          .order('sort_order'),
        supabase.from('sections').select('id, name, class_id').order('sort_order'),
      ])
    : [{ data: [] }, { data: [] }];

  const classes = (classRows ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    sections: (sections ?? [])
      .filter((section) => section.class_id === row.id)
      .map((section) => ({ id: section.id, name: section.name })),
  }));

  const catalogue: AudienceCatalogue = {
    parents: [
      { id: 'father', label: 'Father' },
      { id: 'mother', label: 'Mother' },
      { id: 'guardian', label: 'Guardian' },
    ],
    staff: (departments ?? []).map((row) => ({ id: row.id, label: row.name })),
    students: classes.map((klass) => ({
      id: klass.id,
      label: klass.name,
      children: klass.sections.map((section) => ({
        id: section.id,
        label: `${klass.name} · ${section.name}`,
      })),
    })),
    roles: (roles ?? []).map((row) => ({ id: row.id, label: row.name })),
    applicants: [...new Set((stages ?? []).map((row) => row.status))]
      .filter(Boolean)
      .map((status) => ({ id: status, label: titleCase(status) })),
    others: [],
    houses: (houses ?? []).map((row) => ({ id: row.id, label: row.name })),
    routes: (routes ?? []).map((row) => ({
      id: row.id,
      label: row.code ? `${row.name} (${row.code})` : row.name,
    })),
  };

  return { catalogue, classes, templates: templates ?? [] };
}

/**
 * The names behind a handed-over selection, read under the sender's session.
 *
 * The composer is reached from other screens with a list of ids on the address
 * — see `handoff.ts`. Those ids are the browser's word for what was ticked, so
 * they are looked up here rather than displayed: anything belonging to another
 * school is dropped by RLS on the way through and never becomes a chip, and
 * what does come back is the name this school actually holds rather than
 * whatever was in the URL.
 *
 * Ordered as the ids arrived, so the chips read in the order they were ticked
 * rather than in whatever order Postgres returned them.
 *
 * Nothing is thrown for an id that resolves to nobody. A deleted applicant is
 * one fewer chip, and the count beside the recipient field is what tells the
 * sender so — the composer counts the same rows the send will iterate.
 */
export async function loadHandoffPeople(
  kind: SegmentKind,
  ids: string[],
): Promise<{ id: string; name: string }[]> {
  if (ids.length === 0) return [];

  const supabase = await createClient();
  const found = new Map<string, string>();

  switch (kind) {
    case 'parents': {
      const { data } = await supabase
        .from('guardians')
        .select('id, full_name, relation')
        .in('id', ids);
      // Named by the child, as the picker names them (0656).
      const described = await describeGuardians(supabase, data ?? []);
      for (const row of data ?? []) found.set(row.id, described.get(row.id)?.name ?? row.full_name);
      break;
    }
    case 'staff': {
      const { data } = await supabase
        .from('staff')
        .select('id, first_name, last_name')
        .in('id', ids);
      for (const row of data ?? []) {
        found.set(row.id, [row.first_name, row.last_name].filter(Boolean).join(' '));
      }
      break;
    }
    case 'students': {
      const { data } = await supabase
        .from('students')
        .select('id, first_name, last_name')
        .in('id', ids);
      for (const row of data ?? []) {
        found.set(row.id, [row.first_name, row.last_name].filter(Boolean).join(' '));
      }
      break;
    }
    case 'applicants': {
      const { data } = await supabase
        .from('admission_enquiries')
        .select('id, student_name, parent_name')
        .in('id', ids);
      for (const row of data ?? []) {
        // The parent is who an admission message is addressed to — the same
        // choice `audience.ts` makes when it resolves one of these ids — so
        // the chip says the parent's name, falling back to the child's where
        // a record carries no parent name.
        found.set(row.id, row.parent_name?.trim() || row.student_name);
      }
      break;
    }
    case 'others': {
      const { data } = await supabase
        .from('inventory_suppliers')
        .select('id, company_name, display_name')
        .in('id', ids);
      for (const row of data ?? []) {
        found.set(row.id, row.display_name ?? row.company_name);
      }
      break;
    }
  }

  return ids
    .filter((id) => found.has(id))
    .map((id) => ({ id, name: found.get(id) as string }));
}
