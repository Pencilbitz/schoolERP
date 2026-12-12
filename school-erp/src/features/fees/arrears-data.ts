import 'server-only';

import { arrearKey, type ArrearLine, type ArrearYear } from '@/features/fees/arrears';
import { loadStudentFeeCard } from '@/features/fees/student-fee-data';
import { createClient } from '@/lib/supabase/server';

/**
 * The reader, kept apart from the shapes — same split as `collection-rules`.
 *
 * `arrears.ts` is imported by the counter workspace, which is `'use client'`,
 * and a module that pulls in the Supabase server client cannot be imported from
 * there. So the types and the rules live in the plain module and only the query
 * lives here.
 */

/**
 * How far back this will look.
 *
 * A school running twelve years in the product has twelve rows behind a Class
 * XII child, and re-pricing all of them at a counter with a parent waiting is
 * not a trade worth making — the card is a dozen queries each. Six covers a
 * whole school career of realistic arrears; anything older is a write-off the
 * office deals with on its own screen, not something a clerk settles at a
 * window. The cap is stated rather than silent: `loadArrears` reports what it
 * did not look at.
 */
const MAX_YEARS_BACK = 6;

export interface Arrears {
  years: ArrearYear[];
  /** Fee + frozen fine across every open previous year. */
  total: number;
  /**
   * Years that exist behind this child but were not read, because of the cap.
   *
   * Surfaced rather than dropped: "₹4,300 of arrears" is a different statement
   * from "₹4,300 of arrears, and two older years nobody looked at", and only
   * one of them is honest when the cap bites.
   */
  notRead: number;
}

const EMPTY: Arrears = { years: [], total: 0, notRead: 0 };

/**
 * What this child still owes from the years before the one they are in.
 *
 * ── Why each year is re-priced rather than summed from a balance ────────────
 * `loadStudentFeeCard` on the OLD row is the only figure the school has ever
 * agreed to for that year: it applies that year's price list, that year's
 * concessions, that year's pro rata, that year's waivers, and subtracts the
 * receipts allocated to it — including a receipt raised at this year's counter,
 * which is what the lineage read in the card exists for. Any cheaper
 * arithmetic here would be a second opinion, and the first time the two
 * disagreed a parent would be holding both on paper.
 *
 * ── Why the fine is frozen ──────────────────────────────────────────────────
 * `fineAsOf` is the closed year's last day. A penalty that goes on compounding
 * after a year has ended is a figure nobody at the window can explain and
 * nobody in the office can budget against. The school's fine rules still run
 * normally on the CURRENT year.
 *
 * Returns empty — never throws — for a student with no session, no promotion
 * behind them, or a lineage the database could not walk. An arrears panel that
 * fails closed shows nothing; one that fails loudly closes the counter.
 */
export async function loadArrears(studentId: string): Promise<Arrears> {
  const supabase = await createClient();

  const { data: student } = await supabase
    .from('students')
    .select('id, academic_session_id')
    .eq('id', studentId)
    .maybeSingle();

  if (!student?.academic_session_id) return EMPTY;

  const { data: lineageRows } = await supabase.rpc('student_lineage', {
    p_student_id: studentId,
  });

  const others = (lineageRows ?? []).filter(
    (row) => row.id !== studentId && row.academic_session_id,
  );
  if (others.length === 0) return EMPTY;

  /**
   * Which of those rows are BEHIND this one.
   *
   * By the session's start date rather than by walking `promoted_from_id`
   * direction: the lineage is read both ways (a child may have been promoted
   * onward and then the school reopened last year), and "earlier year" is the
   * question actually being asked. A session with no start date sorts as
   * unknown and is left out rather than guessed at — an undated year cannot be
   * placed before or after anything.
   */
  const sessionIds = [
    ...new Set([student.academic_session_id, ...others.map((row) => row.academic_session_id!)]),
  ];

  const { data: sessions } = await supabase
    .from('academic_sessions')
    .select('id, name, start_date, end_date')
    .in('id', sessionIds);

  const byId = new Map((sessions ?? []).map((row) => [row.id, row] as const));
  const here = byId.get(student.academic_session_id);
  if (!here?.start_date) return EMPTY;

  const earlier = others
    .map((row) => ({ studentId: row.id, session: byId.get(row.academic_session_id!) }))
    .filter(
      (row): row is { studentId: string; session: NonNullable<typeof here> } =>
        Boolean(row.session?.start_date) && row.session!.start_date! < here.start_date!,
    )
    // Newest of the old years first, so the cap drops the most distant history
    // rather than the arrear a family is most likely to be asked about.
    .sort((a, b) => (b.session.start_date ?? '').localeCompare(a.session.start_date ?? ''));

  const read = earlier.slice(0, MAX_YEARS_BACK);
  const notRead = earlier.length - read.length;

  /*
   * Read in parallel. Each card is a dozen round trips, and taking six years
   * one after another is six times a wait a clerk takes with a parent standing
   * there. They share no state — each is a different `students` row in a
   * different session — so there is nothing to sequence them for.
   */
  const cards = await Promise.all(
    read.map(async (row) => {
      const card = await loadStudentFeeCard(row.studentId, {
        // The year's own last day. Null — a session nobody dated — falls back to
        // today, which is the figure the card would have produced anyway.
        fineAsOf: row.session.end_date ?? undefined,
      });
      return { row, card };
    }),
  );

  const years: ArrearYear[] = [];

  for (const { row, card } of cards) {
    if (!card) continue;

    const lines: ArrearLine[] = card.heads.flatMap((head) =>
      head.instalments
        // A line whose fee is settled but whose penalty is not IS still open —
        // the same case migration 0064 exists for, and it carries forward too.
        .filter((instalment) => instalment.due > 0 || instalment.lateFee > 0)
        .map((instalment) => ({
          key: arrearKey(row.session.id, {
            feeTypeId: instalment.feeTypeId,
            installmentId: instalment.installmentId,
            adhocChargeId: instalment.adhocChargeId,
          }),
          feeTypeId: instalment.feeTypeId,
          installmentId: instalment.installmentId,
          adhocChargeId: instalment.adhocChargeId,
          head: head.name,
          installment: instalment.name,
          dueOn: instalment.dueOn,
          due: instalment.due,
          fine: instalment.lateFee,
        })),
    );

    if (lines.length === 0) continue;

    lines.sort(
      (a, b) =>
        (a.dueOn ?? '').localeCompare(b.dueOn ?? '') || a.head.localeCompare(b.head),
    );

    const fee = lines.reduce((sum, line) => sum + line.due, 0);
    const fine = lines.reduce((sum, line) => sum + line.fine, 0);

    years.push({
      studentId: row.studentId,
      sessionId: row.session.id,
      sessionName: row.session.name,
      endsOn: row.session.end_date,
      lines,
      fee,
      fine,
      total: fee + fine,
    });
  }

  // Oldest first: it is the order the money is asked for in, and building the
  // list in it means nothing downstream has to remember to sort.
  years.sort((a, b) => (a.endsOn ?? '').localeCompare(b.endsOn ?? ''));

  return {
    years,
    total: years.reduce((sum, year) => sum + year.total, 0),
    notRead,
  };
}
