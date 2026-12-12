import 'server-only';

import { createClient } from '@/lib/supabase/server';

/**
 * A school's own remark bank — 0569.
 *
 * ── What this replaces ────────────────────────────────────────────────────
 * `EXAM_REMARK_SUGGESTIONS`: six English sentences hard-coded in
 * `marks-schema.ts`, identical in every school in the estate, drawn as chips
 * that appear only while a box is EMPTY — so the one moment they were not
 * offered was the moment a teacher wanted to swap one phrase for another.
 *
 * A remark bank is not a constant. It differs by school, it differs by CLASS —
 * what you write about an LKG child is not what you write about a Grade 10 one
 * — and it differs by whose voice the card prints it under.
 *
 * ── How a phrase is chosen for a roll ─────────────────────────────────────
 * Both scopes are optional and null means "not narrowed", so a phrase is
 * offered when its class is this class OR null, and its voice is this voice OR
 * null. The class's own phrases come first: a school that keeps a primary bank
 * and a school-wide one wants the primary one at the top of the list when it
 * is a primary class on screen.
 */

export interface RemarkPhrase {
  id: string;
  text: string;
  /** Null for every class. */
  classId: string | null;
  /** Null for every voice. */
  remarkType: string | null;
  sortOrder: number;
  isActive: boolean;
}

/**
 * Everything this school has written, for the settings screen.
 *
 * Inactive ones included: the manager is where a retired phrase is brought
 * back, and a list that hides them makes "it is still there and still
 * unavailable" a state nobody can leave.
 */
export async function loadRemarkPhrases(): Promise<RemarkPhrase[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('exam_remark_phrases')
    .select('id, text, class_id, remark_type, sort_order, is_active')
    .order('sort_order')
    .order('text');

  return (data ?? []).map((row) => ({
    id: row.id,
    text: row.text,
    classId: row.class_id,
    remarkType: row.remark_type,
    sortOrder: row.sort_order,
    isActive: row.is_active,
  }));
}

/**
 * What a teacher writing THIS roll in THIS voice should be offered.
 *
 * Filtered in the query rather than in the page, because the list is read on
 * every remarks render and a school with twelve classes of twenty phrases each
 * has 240 rows it has no use for.
 */
export async function loadPhrasesFor(input: {
  classId: string | null;
  remarkType: string | null;
}): Promise<string[]> {
  if (!input.classId && !input.remarkType) return [];

  const supabase = await createClient();

  /*
    `or` with `is.null` rather than two reads: PostgREST cannot express
    "class_id = X or class_id is null" as two `eq` filters, and splitting it
    into two round trips to merge in memory costs a trip to say something one
    query already says.
  */
  let query = supabase
    .from('exam_remark_phrases')
    .select('text, class_id, remark_type, sort_order')
    .eq('is_active', true);

  if (input.classId) query = query.or(`class_id.eq.${input.classId},class_id.is.null`);
  else query = query.is('class_id', null);

  if (input.remarkType) {
    query = query.or(`remark_type.eq.${input.remarkType},remark_type.is.null`);
  } else {
    query = query.is('remark_type', null);
  }

  const { data } = await query.order('sort_order').order('text');

  /*
    The class's own first, then the school-wide ones, and a sentence that
    appears in both listed once. A teacher reading a picker does not care
    which scope a phrase came from — only that the ones written for their
    class are at the top.
  */
  const rows = data ?? [];
  const ordered = [
    ...rows.filter((row) => row.class_id !== null),
    ...rows.filter((row) => row.class_id === null),
  ];

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const row of ordered) {
    const key = row.text.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(row.text);
  }
  return unique;
}
