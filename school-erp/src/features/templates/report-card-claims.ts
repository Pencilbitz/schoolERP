import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/types/database';

/**
 * Which terms and assessments each design serves — 0575.
 *
 * ── Why one helper and not three queries ──────────────────────────────────
 * Three places resolve a report card: the print path, the mapping board and
 * the preview targets. They all score through `resolveCard()`, and the whole
 * reason that function was lifted out of the print path is that the screen and
 * the printer must not drift. Reading the claim rows three different ways
 * would reintroduce exactly that drift one level down — a design serving three
 * assessments that the board shows and the printer misses is the bug this
 * module exists to make impossible.
 *
 * ── The convention, stated once ───────────────────────────────────────────
 * NO ROWS means EVERY. Not "none" — every. It is the same convention
 * `document_template_classes` has always used, and what `term_id: null` meant
 * before a design could name more than one. A caller that cannot find a
 * template in these maps should pass an empty array, which `resolveCard` reads
 * as "serves every one".
 */
export interface CardClaims {
  /** Template id → the terms it names. Absent or empty means every term. */
  termsOf: Map<string, string[]>;
  /** Template id → the assessments it names. Absent or empty means every one. */
  examsOf: Map<string, string[]>;
}

export async function loadCardClaims(
  supabase: SupabaseClient<Database>,
  /**
   * The designs to read for, or omitted for every report card in the school.
   *
   * An EMPTY array is not "all of them" — it is a caller that found no
   * designs, and querying `.in('template_id', [])` would be a wasted round
   * trip for a guaranteed-empty answer.
   */
  templateIds?: string[],
): Promise<CardClaims> {
  const termsOf = new Map<string, string[]>();
  const examsOf = new Map<string, string[]>();

  if (templateIds && templateIds.length === 0) return { termsOf, examsOf };

  const terms = supabase.from('document_template_terms').select('template_id, term_id');
  const exams = supabase.from('document_template_exams').select('template_id, exam_id');

  const [{ data: termRows }, { data: examRows }] = await Promise.all([
    templateIds ? terms.in('template_id', templateIds) : terms,
    templateIds ? exams.in('template_id', templateIds) : exams,
  ]);

  for (const row of termRows ?? []) {
    termsOf.set(row.template_id, [...(termsOf.get(row.template_id) ?? []), row.term_id]);
  }
  for (const row of examRows ?? []) {
    examsOf.set(row.template_id, [...(examsOf.get(row.template_id) ?? []), row.exam_id]);
  }

  return { termsOf, examsOf };
}

/**
 * A candidate row with its claims attached, ready for `resolveCard`.
 *
 * The scalar columns are left on the row untouched — `resolveCard` reads them
 * only when the set is absent, and here it never is, so attaching an empty
 * array is what turns "this design names nothing" into "serves every one"
 * rather than falling back to a stale `term_id`.
 */
export function withClaims<T extends { id: string }>(rows: T[], claims: CardClaims) {
  return rows.map((row) => ({
    ...row,
    termIds: claims.termsOf.get(row.id) ?? [],
    examIds: claims.examsOf.get(row.id) ?? [],
  }));
}
