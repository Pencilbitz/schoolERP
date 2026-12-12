'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import {
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { sanitizeTemplateHtml } from '@/lib/html/sanitize-template';
import { compileBlocks, starterCard } from '@/features/templates/report-card-blocks';
import type { PageSize } from '@/types/database';

/**
 * Giving one assessment its own report card.
 *
 * ── Why this ALWAYS copies, and never re-points an existing card ──────────
 * `loadReportTemplate` scores candidates, and the rule is unforgiving:
 *
 *     row.exam_id === examId ? 4 : row.exam_id === null ? 0 : -1
 *
 * A card with `exam_id` null applies to every assessment. Setting `exam_id` on
 * it to pin it here does not "also" pin it here — it scores **-1** everywhere
 * else, and the filter drops anything below nought. So the obvious
 * implementation of "confirm this design for this exam" is an UPDATE that
 * silently takes the school's only report card away from every other exam it
 * was serving, with no message and no obvious cause.
 *
 * So a card is confirmed for an assessment by COPYING it. The general card
 * stays general; the copy is pinned and is what this exam prints. That is also
 * what a school means: they want to tweak the Annual card without disturbing
 * the Half Yearly one.
 */

/**
 * Mapping ONE design across a whole block of assessments — §5.1's three axes,
 * asked in the order a school thinks in.
 *
 * A card carries one `term_id` and one `exam_id`, so "this design, for the two
 * unit tests in Term 1 and Term 2, for the primary classes" is not one row —
 * it is one row per assessment, each pinned, each class-mapped. Doing that by
 * hand is four visits to two screens and is where the gaps come from.
 *
 * The copies are made one at a time and the result says how many landed and
 * which were skipped, because an assessment that already has its own card is
 * left alone: overwriting it would silently discard a design somebody drew.
 */
const bulkSchema = z
  .object({
    /**
     * ── The two levels a card can live at ──────────────────────────────────
     * One assessment resolves to exactly ONE card. Which one is decided by the
     * level the school chose to draw it at:
     *
     *   `term`        — one design for everything sat in that term. The card
     *                   carries `term_id` and a null `exam_id`, so every
     *                   assessment under the term resolves to it.
     *   `assessment`  — one design for one assessment, pinned by `exam_id`. It
     *                   out-scores the term card (4 against 2) for that
     *                   assessment alone and changes nothing for its siblings.
     *
     * A school with a common Term 1 paper draws one term card; a school whose
     * PT1 slip differs from its Half Yearly draws two assessment cards. Both
     * are the same table, and the level is the only difference.
     */
    level: z.enum(['term', 'assessment']),
    source_template_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
    term_ids: z.array(z.uuid()).default([]),
    exam_ids: z.array(z.uuid()).default([]),
    /** Empty means every class, which is what "mapped to none" has always meant. */
    class_ids: z.array(z.uuid()).default([]),
  })
  .refine(
    (values) =>
      values.level === 'term' ? values.term_ids.length > 0 : values.exam_ids.length > 0,
    { message: 'Pick what the card is for', path: ['exam_ids'] },
  );

const attachSchema = z.object({
  exam_id: z.uuid(),
  /** Copy this card's design. Null starts from the standard layout. */
  source_template_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
  name: z.string().trim().min(1, 'Give the card a name').max(80),
});

export async function attachReportCardToExam(
  input: unknown,
): Promise<ActionResult<{ templateId: string }>> {
  try {
    const session = await requirePage('exams', 'edit');

    /**
     * Creating a template is a template act, so it needs the template grant
     * too — the wizard is a convenient door to Settings, never a way past it.
     */
    await requirePage('admission_forms', 'edit');

    const parsed = attachSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();

    const { data: exam } = await supabase
      .from('exams')
      .select('id, name, term_id')
      .eq('id', parsed.data.exam_id)
      .maybeSingle();

    if (!exam) return fail('That assessment no longer exists.');

    // Already has its own card? Then this is that card, not a second one — two
    // pinned to one exam both score 4 and the winner is whichever sorts first.
    const { data: already } = await supabase
      .from('document_templates')
      .select('id')
      .eq('kind', 'report_card')
      .eq('exam_id', exam.id)
      .maybeSingle();

    if (already) return ok({ templateId: already.id });

    /**
     * Two cards with one name is a gallery nobody can use — every picker, every
     * mapping list and every audit line says the same word twice and means two
     * different designs. The database does not forbid it, so this does.
     */
    const { data: sameName } = await supabase
      .from('document_templates')
      .select('id')
      .eq('kind', 'report_card')
      .ilike('name', parsed.data.name)
      .maybeSingle();

    if (sameName) {
      return fail(`A report card called “${parsed.data.name}” already exists.`, {
        name: ['Already used'],
      });
    }

    let blocks = starterCard();
    // The real union, not a guess at it — `PageSize` includes A6, and a
    // hand-listed copy silently refuses a card designed on a size this file
    // had not heard of.
    let pageSize: PageSize = 'A4';
    /** Null when there is no source, and the starter blocks are compiled. */
    let sourceHtml: string | null = null;
    let showMarks = true;
    let showGrade = true;
    let showRank = true;
    let showResult = true;

    if (parsed.data.source_template_id) {
      const { data: source } = await supabase
        .from('document_templates')
        .select('kind, design_blocks, html, page_size, show_marks, show_grade, show_rank, show_result')
        .eq('id', parsed.data.source_template_id)
        .maybeSingle();

      if (!source || source.kind !== 'report_card') {
        return fail('That design is not a report card.');
      }

      pageSize = source.page_size;
      showMarks = source.show_marks;
      showGrade = source.show_grade;
      showRank = source.show_rank;
      showResult = source.show_result;
      /* The card the source actually prints — see `readCardSource`. */
      sourceHtml = source.html;

      /**
       * A hand-authored source has no blocks to copy. Its HTML is copied
       * verbatim instead and the copy stays hand-authored — turning somebody's
       * markup into an approximation of itself, silently, would be worse than
       * not offering the copy at all.
       */
      if (Array.isArray(source.design_blocks)) {
        blocks = source.design_blocks as ReturnType<typeof starterCard>;
      } else {
        const { data: created, error } = await supabase
          .from('document_templates')
          .insert({
            school_id: session.schoolId,
            kind: 'report_card',
            name: parsed.data.name,
            html: sanitizeTemplateHtml(source.html),
            page_size: pageSize,
            exam_id: exam.id,
            term_id: exam.term_id,
            show_marks: showMarks,
            show_grade: showGrade,
            show_rank: showRank,
            show_result: showResult,
          })
          .select('id')
          .single();

        if (error) return failed(error, { action: 'attachReportCardToExam' });

        await recordAudit({
          action: 'create',
          entityType: 'document_template',
          entityId: created.id,
          summary: `${parsed.data.name} copied for ${exam.name}`,
        });

        revalidatePath('/settings/report-card');
        return ok({ templateId: created.id });
      }
    }

    const { data: created, error } = await supabase
      .from('document_templates')
      .insert({
        school_id: session.schoolId,
        kind: 'report_card',
        name: parsed.data.name,
        html: sanitizeTemplateHtml(sourceHtml ?? compileBlocks(blocks)),
        design_blocks: blocks,
        page_size: pageSize,
        // Pinned to this assessment, and to its term so a term-wide card does
        // not out-score it.
        exam_id: exam.id,
        term_id: exam.term_id,
        show_marks: showMarks,
        show_grade: showGrade,
        show_rank: showRank,
        show_result: showResult,
      })
      .select('id')
      .single();

    if (error) return failed(error, { action: 'attachReportCardToExam' });

    await recordAudit({
      action: 'create',
      entityType: 'document_template',
      entityId: created.id,
      summary: `${parsed.data.name} created for ${exam.name}`,
    });

    revalidatePath('/settings/report-card');
    revalidatePath(`/exams/${exam.id}`);
    return ok({ templateId: created.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'attachReportCardToExam' });
  }
}

/**
 * Map one design across several assessments at once, and to a set of classes.
 *
 * Every copy goes through `attachReportCardToExam`, so the copy semantics —
 * blocks where there are blocks, verbatim HTML where the source was authored by
 * hand, pinned to the exam AND its term — are stated once and cannot drift. An
 * assessment that already has its own card is reported as skipped rather than
 * overwritten.
 *
 * The class mapping is written after each copy. It is deliberately NOT routed
 * through `setTemplateMapping`: that action re-checks the overlap rule against
 * every other design of the same kind, and a fresh copy pinned to one
 * assessment cannot overlap anything — it is the narrowest claim there is.
 */
export async function mapReportCardAcrossAssessments(
  input: unknown,
): Promise<ActionResult<{ created: number; skipped: string[] }>> {
  try {
    const session = await requirePage('exams', 'edit');
    await requirePage('admission_forms', 'edit');

    const parsed = bulkSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const { level, class_ids: classIds } = parsed.data;

    const mapClasses = async (templateId: string) => {
      if (classIds.length === 0) return null;
      const { error } = await supabase.from('document_template_classes').insert(
        classIds.map((classId) => ({
          school_id: session.schoolId,
          template_id: templateId,
          class_id: classId,
        })),
      );
      return error ? failed(error, { action: 'mapReportCardAcrossAssessments' }) : null;
    };

    const skipped: string[] = [];
    let created = 0;

    /* ---------------------------------------------------- One card per term */
    if (level === 'term') {
      const { data: terms } = await supabase
        .from('terms')
        .select('id, name')
        .in('id', parsed.data.term_ids);
      if (!terms || terms.length === 0) return fail('Those terms no longer exist.');

      // A term that already carries a term-level card is left alone: replacing
      // it would silently discard a design somebody drew.
      const { data: existing } = await supabase
        .from('document_templates')
        .select('term_id')
        .eq('kind', 'report_card')
        .is('exam_id', null)
        .in('term_id', parsed.data.term_ids);
      const already = new Set((existing ?? []).map((row) => row.term_id));

      const source = await readCardSource(supabase, parsed.data.source_template_id ?? '');
      if ('error' in source) return source.error;

      for (const term of terms) {
        if (already.has(term.id)) {
          skipped.push(term.name);
          continue;
        }

        const name = await freeCardName(supabase, `${term.name} report card`);
        const { data: card, error } = await supabase
          .from('document_templates')
          .insert({
            school_id: session.schoolId,
            kind: 'report_card',
            name,
            html: source.html,
            design_blocks: source.blocks,
            page_size: source.pageSize,
            /* The term axis, and DELIBERATELY no exam: a card pinned to one
               assessment scores -1 on every other, so a term card must leave
               `exam_id` null to serve the term at all. */
            term_id: term.id,
            exam_id: null,
            show_marks: source.showMarks,
            show_grade: source.showGrade,
            show_rank: source.showRank,
            show_result: source.showResult,
          })
          .select('id')
          .single();

        if (error) return failed(error, { action: 'mapReportCardAcrossAssessments' });

        const mapped = await mapClasses(card.id);
        if (mapped) return mapped;

        await recordAudit({
          action: 'create',
          entityType: 'document_template',
          entityId: card.id,
          summary: `${name} created for the whole term`,
        });
        created += 1;
      }

      revalidatePath('/settings/report-card');
      revalidatePath('/settings/report-card/mapping');
      return ok({ created, skipped });
    }

    /* ---------------------------------------- One card per named assessment */
    const { data: exams } = await supabase
      .from('exams')
      .select('id, name')
      .in('id', parsed.data.exam_ids);

    if (!exams || exams.length === 0) return fail('Those assessments no longer exist.');

    const { data: pinned } = await supabase
      .from('document_templates')
      .select('exam_id')
      .eq('kind', 'report_card')
      .in('exam_id', parsed.data.exam_ids);

    const alreadyPinned = new Set((pinned ?? []).map((row) => row.exam_id));

    for (const exam of exams) {
      if (alreadyPinned.has(exam.id)) {
        skipped.push(exam.name);
        continue;
      }

      // Through the single action, so the copy semantics are stated once.
      const result = await attachReportCardToExam({
        exam_id: exam.id,
        source_template_id: parsed.data.source_template_id ?? '',
        // Named after what it serves — a gallery of eleven cards all called
        // "Report card (copy)" is a gallery nobody can use.
        name: await freeCardName(supabase, `${exam.name} report card`),
      });
      if (!result.ok) return result;

      const mapped = await mapClasses(result.data.templateId);
      if (mapped) return mapped;
      created += 1;
    }

    revalidatePath('/settings/report-card');
    revalidatePath('/settings/report-card/mapping');
    return ok({ created, skipped });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'mapReportCardAcrossAssessments' });
  }
}

/**
 * The design a new card starts from — the standard layout, or a copy.
 *
 * The same rule `attachReportCardToExam` follows: a source built with blocks is
 * copied as blocks, a hand-authored one is copied as HTML and stays
 * hand-authored. Turning somebody's markup into an approximation of itself,
 * silently, would be worse than not offering the copy at all.
 */
async function readCardSource(
  supabase: Awaited<ReturnType<typeof createClient>>,
  sourceId: string,
): Promise<
  | {
      html: string;
      blocks: ReturnType<typeof starterCard> | null;
      pageSize: PageSize;
      showMarks: boolean;
      showGrade: boolean;
      showRank: boolean;
      showResult: boolean;
    }
  | { error: ActionResult<never> }
> {
  if (!sourceId) {
    const blocks = starterCard();
    return {
      html: sanitizeTemplateHtml(compileBlocks(blocks)),
      blocks,
      pageSize: 'A4',
      showMarks: true,
      showGrade: true,
      showRank: true,
      showResult: true,
    };
  }

  const { data: source } = await supabase
    .from('document_templates')
    .select('kind, design_blocks, html, page_size, show_marks, show_grade, show_rank, show_result')
    .eq('id', sourceId)
    .maybeSingle();

  if (!source || source.kind !== 'report_card') {
    return { error: fail('That design is not a report card.') };
  }

  const blocks = Array.isArray(source.design_blocks)
    ? (source.design_blocks as ReturnType<typeof starterCard>)
    : null;

  return {
    /*
      ── The STORED html, never a fresh compile of the blocks ────────────────
      This used to be `blocks ? compileBlocks(blocks) : source.html`, which threw
      away every hand edit made to a block-built card. The two screens are meant
      to be two ways of editing ONE card — `/settings/report-card/<id>` writes
      the html column, the designer compiles into the same column — so for a card
      nobody has touched by hand the two are byte-identical and this changes
      nothing. For one somebody HAS touched, recompiling was silently discarding
      their work: measured on DEMO, "Report Card — Class 1, Class 2" stores
      22,913 bytes and recompiles to 15,128.

      The blocks still travel with the copy, so it stays editable in the
      designer — it simply starts from the card the source actually prints.
    */
    html: sanitizeTemplateHtml(source.html),
    blocks,
    pageSize: source.page_size,
    showMarks: source.show_marks,
    showGrade: source.show_grade,
    showRank: source.show_rank,
    showResult: source.show_result,
  };
}

/**
 * The wanted name, or the first free "name 2", "name 3" after it.
 *
 * Used only where the name is GENERATED — a bulk run over eleven assessments
 * must not stop on a clash nobody typed. Where a person types the name, the
 * clash is reported to them instead: silently renaming somebody's input is how
 * a school ends up with "Annual report card 2" and no idea why.
 */
async function freeCardName(
  supabase: Awaited<ReturnType<typeof createClient>>,
  wanted: string,
): Promise<string> {
  const { data } = await supabase
    .from('document_templates')
    .select('name')
    .eq('kind', 'report_card')
    .ilike('name', `${wanted}%`);

  const taken = new Set((data ?? []).map((row) => row.name.toLowerCase()));
  if (!taken.has(wanted.toLowerCase())) return wanted;

  for (let suffix = 2; suffix < 99; suffix += 1) {
    const candidate = `${wanted} ${suffix}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `${wanted} ${new Date().getTime()}`;
}
