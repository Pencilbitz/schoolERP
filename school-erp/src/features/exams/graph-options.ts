import 'server-only';

import type { GraphFormOption } from '@/features/exams/graph-form';
import { createClient } from '@/lib/supabase/server';

/**
 * The lists a graph definition is built out of — 0349.
 *
 * Shared by the two pages that show the form, so a class that appears on one
 * cannot be missing from the other. Every list is narrowed to the year: a
 * definition made this year over last year's terms would draw nothing and say
 * nothing about why.
 */
export async function loadGraphFormOptions(sessionId: string): Promise<{
  classes: GraphFormOption[];
  terms: GraphFormOption[];
  exams: GraphFormOption[];
}> {
  const supabase = await createClient();

  const [{ data: classes }, { data: terms }, { data: exams }] = await Promise.all([
    supabase
      .from('classes')
      .select('id, name')
      .eq('academic_session_id', sessionId)
      .order('sort_order')
      .order('name'),
    supabase
      .from('terms')
      .select('id, name')
      .eq('academic_session_id', sessionId)
      .eq('is_active', true)
      .order('sort_order')
      .order('name'),
    supabase
      .from('exams')
      .select('id, name, term_id, sort_order, starts_on')
      .eq('academic_session_id', sessionId)
      .order('sort_order')
      .order('starts_on', { nullsFirst: false })
      .order('name'),
  ]);

  // Two assessments in a year are often both called "Unit Test 1". The term is
  // what tells them apart, so it rides on the option rather than the reader
  // being asked to guess from the order.
  const termName = new Map((terms ?? []).map((row) => [row.id, row.name]));

  return {
    classes: (classes ?? []).map((row) => ({ id: row.id, name: row.name })),
    terms: (terms ?? []).map((row) => ({ id: row.id, name: row.name })),
    exams: (exams ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      note: termName.get(row.term_id),
    })),
  };
}
