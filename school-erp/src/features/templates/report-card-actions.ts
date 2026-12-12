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
import {
  MARKS_COLUMNS,
  MAX_SUBJECT_SLOTS,
  REMARK_TOKENS,
  compileBlocks,
  designProblems,
  type CardBlock,
  BLOCK_TYPES,
} from '@/features/templates/report-card-blocks';

/**
 * Saving a block-built report card.
 *
 * Separate from `saveTemplateDesign` because the two save different things.
 * That one takes HTML a person wrote and stores it; this one takes a block list
 * and stores BOTH the list and the HTML compiled from it. The compile happens
 * here, on the server, never on the client — a client that posted its own HTML
 * alongside its own blocks could post markup that does not correspond to them,
 * and the card that prints is the HTML.
 */

const blockSchema = z.object({
  id: z.string().min(1).max(40),
  /*
    Every member of `BlockType`, and the gap was a silent kill-switch. The enum
    was written before `raw` (carried hand-edits), `subject_graph` and
    `term_graph` existed, and was never caught up — so a canvas holding any of
    the three was refused with zod's generic "Check the highlighted fields",
    which is how "the two editors are not syncing" stayed true after every
    screen-level fix: the save that would have synced them could not pass the
    door. Keep this list the full `BlockType` union.
  */
  // The full `BlockType` union, kept in step by the compiler — see BLOCK_TYPES.
  type: z.enum(BLOCK_TYPES),
  /*
    `raw` — markup the designer carries but does not understand (a whole card
    taken over from the HTML editor can live in ONE of these). Sanitised after
    compile like everything else in the column; the bound is for a payload, not
    a layout opinion.
  */
  html: z.string().max(400_000).optional(),
  /* `image` placed as artwork (0576-less — pure column data on the block). */
  placement: z.enum(['flow', 'front', 'back']).optional(),
  x: z.coerce.number<number>().min(-20).max(200).optional(),
  y: z.coerce.number<number>().min(-20).max(200).optional(),
  logoUrl: z.string().max(500).optional(),
  showAddress: z.boolean().optional(),
  showPhone: z.boolean().optional(),
  text: z.string().max(2000).optional(),
  align: z.enum(['left', 'center', 'right']).optional(),
  fields: z
    .array(z.object({ token: z.string().max(60), label: z.string().max(60) }))
    .max(20)
    .optional(),
  columnsPerRow: z.coerce.number<number>().int().min(1).max(4).optional(),
  columns: z.array(z.enum(MARKS_COLUMNS)).max(MARKS_COLUMNS.length).optional(),
  headings: z.record(z.string(), z.string().max(40)).optional(),
  zebra: z.boolean().optional(),
  /* Fixed subject rows instead of a repeating one. `max` is MAX_SUBJECT_SLOTS
     — the engine indexes twenty positions, so a twenty-first row could only
     ever be empty. The compiler clamps as well; this refuses at the door. */
  slots: z.coerce.number<number>().int().min(1).max(MAX_SUBJECT_SLOTS).optional(),
  slotFallback: z.enum(['blank', 'hide']).optional(),
  /* Which positions print, for a card that skips one. Bounded here; the
     compiler also de-duplicates and clamps, so a bad list narrows the table
     rather than breaking the card. */
  slotPositions: z
    .array(z.coerce.number<number>().int().min(1).max(MAX_SUBJECT_SLOTS))
    .max(MAX_SUBJECT_SLOTS)
    .optional(),

  /* `marks_grid`. Bounded here and clamped again by the compiler: this refuses
     at the door, that one narrows a design rather than letting a bad number
     take the whole card down. */
  gridTerms: z.coerce.number<number>().int().min(1).max(6).optional(),
  gridAssessments: z.coerce.number<number>().int().min(1).max(12).optional(),
  gridSubjects: z.coerce.number<number>().int().min(1).max(MAX_SUBJECT_SLOTS).optional(),
  gridMetrics: z
    .array(
      z.enum([
        'marks',
        'grade',
        'percentage',
        'scaled_marks',
        'max_marks',
        'scaled_max_marks',
        'pass_marks',
        'grade_points',
      ]),
    )
    .max(9)
    .optional(),
  gridTotals: z.boolean().optional(),
  gridDynamic: z.boolean().optional(),
  gridOnlyAssessments: z.array(z.coerce.number<number>().int().min(1).max(12)).max(12).optional(),
  gridOnlySubjects: z
    .array(z.coerce.number<number>().int().min(1).max(MAX_SUBJECT_SLOTS))
    .max(MAX_SUBJECT_SLOTS)
    .optional(),
  gridHeading: z.string().trim().max(60).optional(),
  totals: z
    .array(z.object({ token: z.string().max(60), label: z.string().max(60) }))
    .max(10)
    .optional(),
  remarks: z.array(z.enum(REMARK_TOKENS)).max(3).optional(),
  lines: z.coerce.number<number>().int().min(0).max(6).optional(),
  signatories: z.array(z.string().max(60)).max(6).optional(),
  height: z.coerce.number<number>().int().min(4).max(80).optional(),

  /* `subject_graph` / `term_graph` — the bar settings the palette writes. */
  barShare: z.coerce.number<number>().int().min(10).max(100).optional(),
  barColor: z.string().max(40).optional(),
  trackColor: z.string().max(40).optional(),
  showClassAverage: z.boolean().optional(),

  /* Colour, per block. Validated again by the compiler's `safeTheme`/`paintFor`
     before anything reaches a style attribute — this bounds the SIZE, that
     bounds the SHAPE. */
  color: z.string().max(40).optional(),
  background: z.string().max(40).optional(),
  borderColor: z.string().max(40).optional(),
  fontSize: z.coerce.number<number>().int().min(6).max(48).optional(),

  /* Images. The URL is length-bounded here and escaped by the compiler; the
     sanitiser then enforces the allowed schemes (http, https, data for img). */
  src: z.string().max(2000).optional(),
  width: z.coerce.number<number>().int().min(16).max(800).optional(),
  alt: z.string().max(200).optional(),
  caption: z.string().max(200).optional(),
  photoHeight: z.coerce.number<number>().int().min(40).max(300).optional(),

  /* Layout. `span` is a percentage of the card's width — under 100 lets the
     next block sit alongside. Clamped again by the compiler's `safeSpan`. */
  span: z.coerce.number<number>().int().min(10).max(100).optional(),
  valign: z.enum(['top', 'middle', 'bottom']).optional(),
});

/**
 * The palette.
 *
 * Every field is a loose string here and made safe by `safeTheme` at compile
 * time — the compiler is the one place that knows what the SANITISER will
 * accept, and duplicating that regex here would leave two rules to keep in
 * step. This schema's job is to bound the size and shape of what is stored.
 */
const themeSchema = z
  .object({
    accent: z.string().max(40).optional(),
    ink: z.string().max(40).optional(),
    muted: z.string().max(40).optional(),
    rule: z.string().max(40).optional(),
    page: z.string().max(40).optional(),
    onAccent: z.string().max(40).optional(),
    fontFamily: z.string().max(120).optional(),
    fontSize: z.coerce.number<number>().int().min(6).max(48).optional(),
  })
  .optional()
  .nullable();

const designSchema = z.object({
  template_id: z.uuid(),
  blocks: z.array(blockSchema).min(1, 'A card needs at least one block').max(60),
  theme: themeSchema,
});

export async function saveReportCardDesign(
  input: unknown,
): Promise<ActionResult<{ blocks: number }>> {
  try {
    const parsed = designSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();

    /**
     * The kind is read before the permission is chosen, and RLS bounds the read
     * to the caller's own school — so this cannot be used to probe another
     * one's templates. Same shape as `saveTemplateDesign`.
     */
    const { data: existing } = await supabase
      .from('document_templates')
      .select('kind, name, html, design_blocks, design_theme, page_size, draft_html')
      .eq('id', parsed.data.template_id)
      .maybeSingle();

    if (!existing) return fail('That template no longer exists.');
    if (existing.kind !== 'report_card') {
      return fail('That template is not a report card, so it has no block design.');
    }

    const session = await requirePage('admission_forms', 'edit');

    const blocks = parsed.data.blocks as CardBlock[];

    /**
     * The two designs that print wrong are refused here as well as in the
     * builder. The builder's check is what makes it usable; this one is what
     * makes it true — a stale tab, or anything posting straight to the action,
     * meets the same rule.
     */
    const problems = designProblems(blocks);
    if (problems.length > 0) return fail(problems[0]);

    // Compiled on the server so the stored HTML always corresponds to the
    // stored blocks AND the stored theme. Sanitised as well, because everything
    // stored in this column is sanitised — the compiler is trusted, the column
    // is not.
    const theme = parsed.data.theme ?? null;
    const html = sanitizeTemplateHtml(compileBlocks(blocks, theme));

    /**
     * Snapshot the design being replaced — including a hand-written HTML card
     * this is taking over from. That is the only copy of a layout somebody may
     * have spent an afternoon on, and "Save" is a very easy button to press.
     */
    if (existing.html !== html) {
      await supabase.from('document_template_versions').insert({
        school_id: session.schoolId,
        template_id: parsed.data.template_id,
        page_size: existing.page_size,
        html: existing.html,
        note: existing.design_blocks ? 'Before a block edit' : 'Before the block builder took over',
        created_by: session.userId,
      });
    }

    /*
      An unpublished HTML draft is superseded by this save, and has to be SAID
      to be — it was the desync between the two editors. The HTML editor opens
      `draft_html ?? html`, so a draft left behind here meant: edit the blocks,
      open the HTML editor, and be shown an older card with no hint why. The
      draft is snapshotted (it is somebody's unpublished work) and then cleared,
      so both doors open on the same design this save just compiled.
    */
    const draft = typeof existing.draft_html === 'string' ? existing.draft_html : null;
    if (draft !== null && draft.trim() !== '' && draft !== html) {
      await supabase.from('document_template_versions').insert({
        school_id: session.schoolId,
        template_id: parsed.data.template_id,
        page_size: existing.page_size,
        html: draft,
        note: 'Unpublished HTML draft, superseded by a block edit',
        created_by: session.userId,
      });
    }

    const { error } = await supabase
      .from('document_templates')
      .update({
        html,
        design_blocks: blocks,
        design_theme: theme,
        draft_html: null,
        draft_page_size: null,
      })
      .eq('id', parsed.data.template_id);

    if (error) return failed(error, { action: 'saveReportCardDesign' });

    await recordAudit({
      action: 'update',
      entityType: 'document_template',
      entityId: parsed.data.template_id,
      summary: `${existing.name} redesigned in the card builder — ${blocks.length} block${
        blocks.length === 1 ? '' : 's'
      }`,
    });

    revalidatePath('/settings/report-card');
    revalidatePath(`/settings/report-card/${parsed.data.template_id}`);
    revalidatePath(`/settings/report-card/${parsed.data.template_id}/design`);

    return ok({ blocks: blocks.length });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveReportCardDesign' });
  }
}
