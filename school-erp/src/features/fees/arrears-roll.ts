import 'server-only';

import { loadClassDues } from '@/features/fees/student-fee-data';
import { createClient } from '@/lib/supabase/server';

/**
 * What a whole roll owes from the years before this one (0275).
 *
 * ── Why this is not `loadArrears` in a loop ─────────────────────────────────
 * `loadArrears` re-prices each previous year through `loadStudentFeeCard` —
 * about a dozen queries per year per child. For one student at a counter that
 * is the right trade and the most accurate answer available. For a class of
 * forty it is several hundred round trips on the screen a school opens every
 * morning, which is the exact reason `loadClassDues` exists for the current
 * year.
 *
 * So this batches the same way the current year is batched: walk the promotion
 * chain back for the whole roll at once, group last year's rows by the class
 * they sat in — a UKG roll came from one or two LKG classes, not forty — and
 * read each of those classes once.
 *
 * ── Where the two must agree, and how they are held together ────────────────
 * The counter quotes `loadArrears`; this column quotes `loadClassDues`. A clerk
 * shown ₹4,300 in the list and ₹4,950 at the window has no way to tell which
 * the family owes. They are kept in step by construction:
 *
 *   * both count OPEN LINES, not a year balance — `DuesRow.openLines` exists
 *     for this. `outstanding` was the obvious field to reach for and it is the
 *     wrong one: it nets money received "towards fees" against everything,
 *     so a family with an unallocated credit and a live charge reads as in
 *     credit here and owing ₹1,200 at the counter. Both figures are true; only
 *     one of them is what a receipt can settle;
 *   * both freeze the fine at the closed year's `end_date` — `fineAsOf` on both
 *     loaders exists for this and nothing else;
 *   * `loadClassDues` already shares `applyConcessions`, `proRataFor` and the
 *     tax rule with the card, which is why the CURRENT year's figures in these
 *     two screens have never disagreed either.
 *
 * The one thing this cannot do is itemise. `loadClassDues` answers "how much",
 * not "which instalment" — so the column is a figure and a year, and the lines
 * behind it are one click away at the counter. That is the honest limit of a
 * batched read, and it is stated rather than papered over.
 */
export interface RollArrear {
  /** Fee still open across every earlier year, with the frozen fines on it. */
  total: number;
  /** Which years it came from, newest first, for the tooltip and the caption. */
  years: { name: string; amount: number }[];
}

/** How far back the roll is walked. One generation is one promotion. */
const MAX_GENERATIONS = 6;

/**
 * Arrears for the students given, keyed by their CURRENT-year id.
 *
 * Returns an empty map — never throws — for a roll with no promotions behind
 * it, which is every roll in a school's first year. A column that fails closed
 * shows nothing; one that fails loudly takes the counter list with it.
 */
export async function loadRollArrears(
  studentIds: string[],
): Promise<Map<string, RollArrear>> {
  const out = new Map<string, RollArrear>();
  if (studentIds.length === 0) return out;

  const supabase = await createClient();

  /**
   * Walk back a generation at a time, for the whole roll at once.
   *
   * `descendant` maps every ancestor row found back to the student ON THIS
   * PAGE, so a great-grandparent row's dues still land on the right line
   * however many promotions ago it was.
   */
  const descendant = new Map<string, string>();
  const byPriorClass = new Map<string, { sessionId: string; ids: Set<string> }>();

  let frontier = studentIds;

  for (let generation = 0; generation < MAX_GENERATIONS && frontier.length > 0; generation++) {
    const { data: parents } = await supabase
      .from('students')
      .select('id, promoted_from_id, class_id, academic_session_id')
      .in('id', frontier);

    const wanted = (parents ?? []).filter((row) => row.promoted_from_id);
    if (wanted.length === 0) break;

    // Which page row each parent belongs to. At the first generation the
    // frontier IS the page; after that it is inherited from the child.
    const owner = new Map(
      wanted.map((row) => [
        row.promoted_from_id as string,
        descendant.get(row.id) ?? row.id,
      ]),
    );

    const { data: priors } = await supabase
      .from('students')
      .select('id, class_id, academic_session_id')
      .in('id', [...owner.keys()]);

    const next: string[] = [];

    for (const prior of priors ?? []) {
      const owns = owner.get(prior.id);
      if (!owns) continue;
      descendant.set(prior.id, owns);
      next.push(prior.id);

      /*
       * A prior row with no class cannot be batched — `loadClassDues` is keyed
       * on a class, and there is no roll to read them off. Dropped rather than
       * guessed at: it is a record the office has to repair, and inventing a
       * balance for it would be worse than the column saying nothing.
       */
      if (!prior.class_id || !prior.academic_session_id) continue;

      const held = byPriorClass.get(prior.class_id) ?? {
        sessionId: prior.academic_session_id,
        ids: new Set<string>(),
      };
      held.ids.add(prior.id);
      byPriorClass.set(prior.class_id, held);
    }

    frontier = next;
  }

  if (byPriorClass.size === 0) return out;

  // The end dates the fines freeze at. One read for every year involved.
  const { data: sessions } = await supabase
    .from('academic_sessions')
    .select('id, name, end_date')
    .in('id', [...new Set([...byPriorClass.values()].map((entry) => entry.sessionId))]);

  const sessionById = new Map((sessions ?? []).map((row) => [row.id, row] as const));

  /*
   * One read per prior CLASS, in parallel — typically one or two for a roll,
   * however many students are on the page. Each is the same batched query the
   * dues register makes for the current year.
   */
  const classDues = await Promise.all(
    [...byPriorClass.entries()].map(async ([classId, entry]) => {
      const year = sessionById.get(entry.sessionId);
      const dues = await loadClassDues(classId, {
        // Null — a year nobody dated — falls back to today, which is the figure
        // the register would have produced anyway.
        fineAsOf: year?.end_date ?? undefined,
      });
      return { entry, year, dues };
    }),
  );

  for (const { entry, year, dues } of classDues) {
    for (const row of dues.rows) {
      if (!entry.ids.has(row.studentId)) continue;

      const owns = descendant.get(row.studentId);
      if (!owns) continue;

      /*
       * `openLines`, NOT `outstanding` — and the difference is the whole reason
       * that field exists.
       *
       * `outstanding` is a year balance, so a family who once paid a round
       * figure "towards fees" reads as in credit even with a charge still open
       * against them. The counter would then offer a line the list said was not
       * there. `openLines` is the sum of what each instalment still owes, which
       * is exactly what the arrears panel lists and exactly what a receipt can
       * settle.
       *
       * The frozen fine is added on the same footing the panel adds it.
       */
      const amount = row.openLines + row.lateFee;
      if (amount <= 0) continue;

      const held = out.get(owns) ?? { total: 0, years: [] };
      held.total += amount;

      const name = year?.name ?? 'Earlier year';
      const seen = held.years.find((entry2) => entry2.name === name);
      if (seen) seen.amount += amount;
      else held.years.push({ name, amount });

      out.set(owns, held);
    }
  }

  // Newest year first — the one a family is most likely to be asked about, and
  // the one that fits when the column has room for a single caption.
  for (const held of out.values()) {
    held.years.sort((a, b) => b.name.localeCompare(a.name));
  }

  return out;
}
