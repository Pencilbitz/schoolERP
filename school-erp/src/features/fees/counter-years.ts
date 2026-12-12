import 'server-only';

import { createClient } from '@/lib/supabase/server';

/**
 * The years ONE student has been enrolled, oldest first.
 *
 * ── Why the counter needs its own year control ──────────────────────────────
 * The switcher under the school name points the whole ERP at a year. It is the
 * right control for a list — "show me 2027-28" is a question about which
 * students exist — and the wrong one here. This screen is about one child, and
 * the question a clerk asks at the window is narrower: "what did this family
 * owe LAST year", asked while a payment for this year is half built. Reaching
 * for the app's year to answer it changes what every other screen in the
 * building is showing, and leaves the clerk to remember to change it back.
 *
 * So this is page-local by construction: it lists nothing but this child's own
 * enrolments, and choosing one navigates to that year's counter. No cookie is
 * written and nothing outside this page moves.
 *
 * ── Why it is the promotion chain and not a list of sessions ────────────────
 * A school with six years does not mean this child sat in six of them. They
 * joined in one and have a `students` row per year since — that is what the
 * chain records, and it is exactly the range the request asks for: their
 * joining year through to now. Offering the school's other years would offer
 * years this child has no record in, and every one of them would open a counter
 * for a student who does not exist there.
 */
export interface CounterYear {
  /** The `students` row for that year — the counter's own URL. */
  studentId: string;
  sessionId: string;
  name: string;
  startDate: string | null;
  /** The row currently open. */
  current: boolean;
}

/**
 * Returns fewer than two entries for a child with no promotion behind them,
 * which is every child in a school's first year — and the switch renders
 * nothing rather than a dropdown with one item in it.
 *
 * Never throws: a counter that fails because a year list could not be built is
 * a counter that cannot take money.
 */
export async function loadCounterYears(studentId: string): Promise<CounterYear[]> {
  const supabase = await createClient();

  const { data: lineage } = await supabase.rpc('student_lineage', {
    p_student_id: studentId,
  });

  const rows = (lineage ?? []).filter((row) => row.academic_session_id);
  if (rows.length < 2) return [];

  const { data: sessions } = await supabase
    .from('academic_sessions')
    .select('id, name, start_date')
    .in('id', [...new Set(rows.map((row) => row.academic_session_id!))]);

  const byId = new Map((sessions ?? []).map((row) => [row.id, row] as const));

  return rows
    .map((row) => {
      const year = byId.get(row.academic_session_id!);
      return year
        ? {
            studentId: row.id,
            sessionId: year.id,
            name: year.name,
            startDate: year.start_date,
            current: row.id === studentId,
          }
        : null;
    })
    .filter((row): row is CounterYear => row !== null)
    /*
     * Oldest first — joining year at the top, this year at the bottom. The same
     * order the arrears are collected in, so the control reads the way the
     * money is asked for rather than newest-first like a log.
     *
     * An undated session sorts last rather than first: it cannot be placed, and
     * putting an unplaceable year at the head of the list would claim it was
     * the year the child joined.
     */
    .sort((a, b) => (a.startDate ?? '9999').localeCompare(b.startDate ?? '9999'));
}
