import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { schoolBoards } from '@/features/school/boards';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { TermsWorkspace } from './terms-workspace';

export const metadata: Metadata = { title: 'Terms' };

/**
 * Terms, on their own screen.
 *
 * They used to be the third tab of Academic Structure, beside houses — which
 * put the thing every exam, report card and result is scoped to next to the
 * thing that decides which colour a child wears on sports day. The class
 * mapping added in 0225 needs room the tab never had.
 *
 * ── Only the active year ───────────────────────────────────────────────────
 * The screen used to take the session from the URL and offer every year in the
 * picker, so a term could be created in a year that had finished or in one not
 * yet begun. Nothing downstream is scoped that loosely: exams, report cards
 * and results are all read for the year the school is actually in, and a term
 * filed against any other is configuration nobody sees again until it turns up
 * in a result it does not belong to.
 *
 * So the picker offers the active session and nothing else, and the server
 * enforces the same rule in `term-actions` — this is a form the browser can
 * post to directly, and a dropdown with one option in it is not a constraint.
 *
 * Terms of a past year are not lost, only read-only from here; the year they
 * belong to still holds them, and making one editable again is a matter of
 * making its session active.
 */
export default async function TermsPage() {
  const session = await requirePage('academics');
  const supabase = await createClient();

  const { data: sessions } = await supabase
    .from('academic_sessions')
    .select('id, name, start_date, end_date, is_active')
    .order('start_date', { ascending: false, nullsFirst: false })
    .order('name', { ascending: false });

  // Fetched whole so the empty state can tell "no sessions at all" from "none
  // of them is active" — two different things to go and do about it.
  const active = (sessions ?? []).find((row) => row.is_active) ?? null;
  const selectedId = active?.id ?? null;

  const [terms, classes] = selectedId
    ? await Promise.all([
        supabase
          .from('terms')
          .select('*')
          .eq('academic_session_id', selectedId)
          // Chronological. `sort_order` led this until terms stopped carrying a
          // hand-typed rank (see `term-schema`); it stays as a tiebreaker for
          // the rows that were given one, and for terms with no dates at all.
          .order('start_date', { nullsFirst: false })
          .order('sort_order')
          .order('name'),
        supabase
          // `board` (0226) so the picker can group a two-wing school's classes
          // under the board that runs them. A flat list of "Class 1 … Class 12,
          // Class 1 (State Board) … " is the same information nobody can read.
          .from('classes')
          .select('id, name, sort_order, board')
          .eq('academic_session_id', selectedId)
          .order('sort_order')
          .order('name'),
      ])
    : [{ data: [] }, { data: [] }];

  const termIds = (terms.data ?? []).map((row) => row.id);
  const { data: mappings } = termIds.length
    ? await supabase.from('term_classes').select('term_id, class_id').in('term_id', termIds)
    : { data: [] };

  const classesByTerm: Record<string, string[]> = {};
  for (const row of mappings ?? []) {
    classesByTerm[row.term_id] = [...(classesByTerm[row.term_id] ?? []), row.class_id];
  }

  return (
    <>
      <PageHeader
        title="Terms"
        description="Split the school year into terms. Each exam, report card and result belongs to a term. You can choose which classes use a term."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Terms' }]}
      />

      <TermsWorkspace
        boards={schoolBoards(session.school)}
        sessions={active ? [active] : []}
        anySessions={(sessions ?? []).length > 0}
        selectedId={selectedId}
        terms={terms.data ?? []}
        classes={classes.data ?? []}
        classesByTerm={classesByTerm}
        canEdit={await canEditNow(session, 'academics')}
      />
    </>
  );
}
