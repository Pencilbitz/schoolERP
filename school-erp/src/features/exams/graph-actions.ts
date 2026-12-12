'use server';

import { revalidatePath } from 'next/cache';

import { defaultAxisLabel, graphConfigSchema } from '@/features/exams/graph-schema';
import {
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { getAcademicYear } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

/**
 * The saved graph definitions — 0349.
 *
 * Hand-written rather than `createCrudActions`, for three reasons the factory
 * has no room for: the year is stamped from the session cookie (a definition
 * belongs to the year it was made in, not to whatever year is being viewed
 * when it is next drawn), the axis names fall back to what is actually ON the
 * axis, and a duplicate name has a sentence of its own rather than the
 * database's index name.
 */

const PATHS = ['/exams', '/exams/graphs'];

function refresh() {
  for (const path of PATHS) revalidatePath(path);
  revalidatePath('/exams/graphs/[id]', 'page');
}

/** 23505 off either of 0349's two partial indexes. */
function isDuplicateName(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === '23505';
}

export async function createGraphConfig(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = graphConfigSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const values = parsed.data;
    const year = await getAcademicYear();
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('exam_graph_configs')
      .insert({
        school_id: session.schoolId,
        academic_session_id: year.selected?.id ?? null,
        class_id: values.class_id,
        name: values.name,
        chart_type: values.chart_type,
        level: values.level,
        term_ids: values.level === 'terms' ? values.term_ids : [],
        exam_ids: values.level === 'assessments' ? values.exam_ids : [],
        include_total: values.include_total,
        x_label: values.x_label || defaultAxisLabel('x', values),
        x_basis: values.x_basis,
        subject_types: values.subject_types,
        y_label: values.y_label || defaultAxisLabel('y', values),
        y_measure: values.y_measure,
        series: values.series,
        is_active: values.is_active,
        sort_order: values.sort_order,
        created_by: session.userId,
      })
      .select('id')
      .single();

    if (error) {
      if (isDuplicateName(error)) {
        return invalidName(values.class_id !== null);
      }
      return failed(error, { action: 'createGraphConfig' });
    }

    refresh();
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createGraphConfig' });
  }
}

export async function updateGraphConfig(
  id: string,
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  try {
    await requirePage('exams', 'edit');
    const parsed = graphConfigSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const values = parsed.data;
    const supabase = await createClient();

    const { error } = await supabase
      .from('exam_graph_configs')
      .update({
        class_id: values.class_id,
        name: values.name,
        chart_type: values.chart_type,
        level: values.level,
        term_ids: values.level === 'terms' ? values.term_ids : [],
        exam_ids: values.level === 'assessments' ? values.exam_ids : [],
        include_total: values.include_total,
        x_label: values.x_label || defaultAxisLabel('x', values),
        x_basis: values.x_basis,
        subject_types: values.subject_types,
        y_label: values.y_label || defaultAxisLabel('y', values),
        y_measure: values.y_measure,
        series: values.series,
        is_active: values.is_active,
        sort_order: values.sort_order,
      })
      .eq('id', id);

    if (error) {
      if (isDuplicateName(error)) return invalidName(values.class_id !== null);
      return failed(error, { action: 'updateGraphConfig' });
    }

    refresh();
    return ok({ id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'updateGraphConfig' });
  }
}

export async function deleteGraphConfig(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('exams', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.from('exam_graph_configs').delete().eq('id', id);
    if (error) return failed(error, { action: 'deleteGraphConfig' });

    refresh();
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'deleteGraphConfig' });
  }
}

/**
 * The duplicate-name refusal, said as the school would say it. A name is how a
 * graph is chosen from a list, so the two scopes — one class, every class —
 * each hold their names apart, and the sentence has to say which was hit.
 */
function invalidName(scoped: boolean): ActionResult<never> {
  return fail(
    scoped
      ? 'This class already has a graph by that name.'
      : 'A graph for every class already has that name.',
    { name: ['Already used'] },
  );
}
