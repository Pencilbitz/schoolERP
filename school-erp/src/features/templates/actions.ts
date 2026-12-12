'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { FEE_PRINTABLES_PATH } from '@/features/fees/printables';
import { SERIES_FOR_TEMPLATE_KIND } from '@/features/numbering/catalogue';
import { createCrudActions } from '@/lib/actions/crud';
import {
  describeError,
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import type { PageKey } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { loadCardClaims } from '@/features/templates/report-card-claims';
import {
  claimsMustBeUnique,
  findClaimConflicts,
} from '@/features/templates/mapping-overlap';
import { TEMPLATE_GALLERY } from '@/features/templates/routes';
import { checkDirectives } from '@/features/templates/directives';
import { axisWords, primaryAxisOf } from '@/features/templates/primary-axis';
import { deriveMappingType } from '@/features/templates/mapping-type';
import { sampleMergeValues } from '@/features/templates/sample';
import { checkTemplate, paletteFor } from '@/features/templates/variables';
import { parseFillRules, withRule, type FillRule } from '@/features/templates/fill-rules';
import { sanitizeTemplateHtml, sanitizeTemplateWithReport } from '@/lib/html/sanitize-template';
import { createClient } from '@/lib/supabase/server';
import type { TemplateKind } from '@/types/database';

import {
  adoptLibraryTemplateSchema,
  mergeFieldSchema,
  receiptTemplateSchema,
  recordLetterSchema,
  templateDesignSchema,
  templateMappingSchema,
  templateSchema,
  templateSeriesSchema,
  templateWithMappingSchema,
} from '@/features/templates/schema';

export type MergeFieldInput = z.input<typeof mergeFieldSchema>;

/**
 * Every gallery a saved design can appear in.
 *
 * Taken from the route map rather than listed again: the hand-written list this
 * replaces had six of the eleven galleries in it, so designing a staff letter
 * or a transfer certificate left its own gallery showing the previous state
 * until something else invalidated it. Now a new kind arrives here the moment
 * it has a route.
 *
 * The fee screen is added by hand because it is not any one kind's gallery: it
 * lists four of them behind tabs, so it appears in the route map nowhere and
 * would otherwise go stale after every receipt, challan or certificate saved.
 */
const TEMPLATE_PATHS = [...Object.values(TEMPLATE_GALLERY), FEE_PRINTABLES_PATH];

/**
 * The permission a template answers to is decided by what the template IS.
 *
 * ── The bug this replaces ───────────────────────────────────────────────────
 * Every action in this file asked for `admission_forms`, because the module
 * began as the admission form designer and grew a second and a third kind
 * without the gate ever moving. That was invisible to an admin, who holds every
 * page, and total for everybody else: a bursar granted `fees` could open the
 * receipt gallery and the designer — both of which correctly ask for `fees` —
 * type a receipt out, and then be refused on Save, on Classes and on Delete.
 * The permissions screen said they could manage fees. The receipt said
 * otherwise, and nothing on either screen explained the difference.
 *
 * A receipt therefore asks for `fees`. Letters and admission forms keep asking
 * for `admission_forms`: that is the grant schools have already handed to the
 * people who design them, and quietly moving it would revoke access from
 * whoever holds it today.
 */
const PAGE_FOR_KIND: Record<TemplateKind, PageKey> = {
  admission: 'admission_forms',
  letter: 'admission_forms',
  // The admission counter's own receipt, not the fees counter's (0235). It
  // answers to `admission_fees`, the grant that already governs Application
  // Fees — the admission office owns what happens before a child is a student,
  // and the fees clerk owns everything after.
  admission_receipt: 'admission_fees',
  receipt: 'fees',
  fee_paid_certificate: 'fees',
  fee_due_certificate: 'fees',
  fee_challan: 'fees',
  // Money going back out is the fees office's business, not the admission
  // desk's — matching `is_fee_document` in 0276, which is what the RLS
  // policies actually test. The two lists must agree.
  fee_cancellation_note: 'fees',
  fee_refund_voucher: 'fees',
  // Money held rather than earned is the fees office's business too, and
  // `is_fee_document` in 0283 lists it. The two lists must agree.
  fee_wallet_receipt: 'fees',
  // A student document, not a fee one. Designed by whoever designs the
  // school's letters; the fee grant deliberately does not reach it.
  transfer_certificate: 'admission_forms',
  id_card: 'admission_forms',
  report_card: 'admission_forms',
  // A staff document answers to the staff grant, not to whoever designs the
  // children's letters: an experience certificate is an employment record, and
  // the person who lays out a bonafide has no business issuing one.
  staff_letter: 'staff',
  staff_id_card: 'staff',
};

/** Where each kind's designer lives, so a save revalidates its own screen. */
const DESIGNER_PATH = TEMPLATE_GALLERY;

/**
 * What kind of template this id is — asked before the permission, because the
 * permission depends on the answer.
 *
 * A row the caller cannot see under RLS reads as `null` and falls back to
 * `admission_forms`, which is the gate somebody holding only `fees` does not
 * have: an unreadable id cannot be used to borrow a weaker check.
 */
async function kindOf(id: string): Promise<TemplateKind> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('document_templates')
    .select('kind')
    .eq('id', id)
    .maybeSingle();
  return (data?.kind as TemplateKind | undefined) ?? 'admission';
}

const templateCrud = createCrudActions({
  table: 'document_templates',
  page: 'admission_forms',
  schema: templateSchema,
  revalidate: TEMPLATE_PATHS,
  label: 'template',
});

const receiptCrud = createCrudActions({
  table: 'document_templates',
  page: 'fees',
  schema: templateSchema,
  revalidate: TEMPLATE_PATHS,
  label: 'receipt template',
});

const crudFor = (kind: TemplateKind) =>
  PAGE_FOR_KIND[kind] === 'fees' ? receiptCrud : templateCrud;

/**
 * The design, its classes and its numbering run, written in that order.
 *
 * ── Why the mapping is reported and not swallowed ───────────────────────────
 * The design is created first because the other two need its id, so there is a
 * moment where a design exists with neither. If the classes or the run then
 * fail to write, saying "Saved" would leave a school with a certificate design
 * that prints for nobody, or one quietly taking numbers out of the default
 * register — and neither shows up until somebody reads the register. So the
 * failure names the design that WAS created and says where to finish the job.
 */
async function applyTemplateMapping(
  id: string,
  values: {
    kind: TemplateKind;
    name: string;
    classIds: string[] | undefined;
    /** 0575 — report cards only; every other kind has no term or assessment. */
    termIds?: string[] | undefined;
    examIds?: string[] | undefined;
    seriesId: string | null | undefined;
  },
): Promise<string | null> {
  /*
    0575. Written before the class mapping, so a failure here leaves the
    design claiming what it claimed before rather than half-moved — and the
    overlap check below then judges the claim that was actually stored.
  */
  if (values.kind === 'report_card' && (values.termIds || values.examIds)) {
    const wrote = await writeCardClaims(id, values.termIds, values.examIds);
    if (wrote) {
      return `“${values.name}” was saved, but the terms and assessments could not be mapped to it: ${describeError(wrote)} Change the ticks and save again.`;
    }
  }

  if (values.classIds) {
    // No `headIds`: this path renames and re-maps the primary axis, and must
    // leave the fee heads a receipt is issued for exactly where they were.
    const classes = await setTemplateMapping({ templateId: id, classIds: values.classIds });
    if (!classes.ok) {
      return `“${values.name}” was saved, but the ${axisWords(values.kind).many} could not be mapped to it: ${classes.error} Change the ticks and save again.`;
    }
  }

  if (values.seriesId !== undefined && SERIES_FOR_TEMPLATE_KIND[values.kind]) {
    const supabase = await createClient();

    // Through the definer function rather than the table: the targets live
    // under `settings`, which the clerk who designs a certificate does not
    // hold. See 0101 — it re-checks the design's own grant before it writes.
    const { error } = await supabase.rpc('set_template_series', {
      p_template_id: id,
      p_series_id: values.seriesId,
    });

    if (error) {
      return `“${values.name}” was saved, but its numbering could not be set: ${describeError(error)} Open it from the list and set it there.`;
    }
  }

  for (const path of TEMPLATE_PATHS) revalidatePath(path);
  // The numbering screen lists which designs each run claims, and a design just
  // joined or left one.
  revalidatePath('/settings/numbering');
  return null;
}

/**
 * `seriesId` reaches this action only for a kind that HAS a run to be put on.
 *
 * A receipt and a challan name a fee number sequence on their own row (0059,
 * 0062) and that sequence wins over any series target, so a target written for
 * one would be a setting that never takes effect. The gallery does not offer
 * the picker for those two; this refuses the value if it arrives anyway, rather
 * than writing something inert and reporting success.
 */
const SEQUENCE_OWNED_KINDS: TemplateKind[] = ['receipt', 'fee_challan'];

export async function createTemplate(input: unknown) {
  const parsed = templateWithMappingSchema.safeParse(input);
  // An unparseable payload is rejected by the crud action itself; routing it to
  // the stricter gate first means a malformed body cannot pick its own check.
  if (!parsed.success) return crudFor('admission').create(input);

  const { classIds, termIds, examIds, seriesId, ...template } = parsed.data;

  /*
    0575. The scalar columns are kept as a MIRROR of the first member, not as a
    second source of truth: `resolveCard` reads the join tables wherever they
    are given to it, and the scalar is what a reader predating this migration
    still sees. Writing them out of step would make those two readers disagree
    about which card a family receives.
  */
  if (termIds) template.term_id = termIds[0] ?? null;
  if (examIds) template.exam_id = examIds[0] ?? null;
  if (seriesId && SEQUENCE_OWNED_KINDS.includes(template.kind)) {
    return fail('This kind of design takes its numbers from the fee series it names, not from a run.');
  }

  const created = await crudFor(template.kind).create(template);
  if (!created.ok) return created;

  const problem = await applyTemplateMapping(created.data.id, {
    kind: template.kind,
    name: template.name,
    classIds,
    // 0575 — destructured above and silently DROPPED here until 2026-10-23,
    // so a card created with assessments ticked arrived claiming every one.
    termIds,
    examIds,
    seriesId,
  });

  return problem ? fail(problem) : created;
}

export async function updateTemplate(id: string, input: unknown) {
  const parsed = templateWithMappingSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    /**
     * What the row IS now, before what it is being turned INTO.
     *
     * `kind` arrives in the payload, so without this the caller chooses their
     * own gate: posting `kind: 'receipt'` at an admission form's id would be
     * checked against `fees`, pass, and rewrite the form as a receipt. The
     * stored kind is checked here and the incoming kind is checked by the crud
     * action below, so relabelling requires holding both.
     */
    await requirePage(PAGE_FOR_KIND[await kindOf(id)], 'edit');
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'updateTemplate' });
  }

  const { classIds, termIds, examIds, seriesId, ...template } = parsed.data;

  /*
    0575. The scalar columns are kept as a MIRROR of the first member, not as a
    second source of truth: `resolveCard` reads the join tables wherever they
    are given to it, and the scalar is what a reader predating this migration
    still sees. Writing them out of step would make those two readers disagree
    about which card a family receives.
  */
  if (termIds) template.term_id = termIds[0] ?? null;
  if (examIds) template.exam_id = examIds[0] ?? null;
  if (seriesId && SEQUENCE_OWNED_KINDS.includes(template.kind)) {
    return fail('This kind of design takes its numbers from the fee series it names, not from a run.');
  }

  const saved = await crudFor(template.kind).update(id, template);
  if (!saved.ok) return saved;

  const problem = await applyTemplateMapping(id, {
    kind: template.kind,
    name: template.name,
    classIds,
    termIds,
    examIds,
    seriesId,
  });
  return problem ? fail(problem) : saved;
}

export async function deleteTemplate(id: string) {
  return crudFor(await kindOf(id)).remove(id);
}

/**
 * The list's own switch — one column, one write.
 *
 * ── Why not `updateTemplate` ───────────────────────────────────────────────
 * That action takes the WHOLE design: name, page size, stage, the four report
 * card switches and, optionally, the class mapping. A list row holds none of
 * those, so flipping a card off through it would mean the row posting a payload
 * it reconstructed from what it happens to have rendered — and every field the
 * row does not carry would be written back at its default. A card built as A5
 * with the rank hidden comes back A4 with the rank on.
 *
 * So this writes the one column. The gate is still the kind's gate, read from
 * the stored row rather than from the caller.
 */
export async function setTemplateActive(
  id: string,
  isActive: boolean,
): Promise<ActionResult<null>> {
  try {
    const kind = await kindOf(id);
    await requirePage(PAGE_FOR_KIND[kind], 'edit');

    const supabase = await createClient();
    const { error } = await supabase
      .from('document_templates')
      .update({ is_active: isActive })
      .eq('id', id);

    if (error) return failed(error, { action: 'setTemplateActive' });

    for (const path of TEMPLATE_PATHS) revalidatePath(path);
    revalidatePath('/settings/report-card/mapping');
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'setTemplateActive' });
  }
}

/**
 * A design's name, and nothing else.
 *
 * ── Why this is its own action and not `updateTemplate` ───────────────────
 * The same reason `setTemplateActive` is: `updateTemplate` takes the whole
 * form and writes the whole row, so renaming from a LIST — where the page
 * size, the stage and the four show/hide switches are not on screen — would
 * write whatever the list happened to be holding over the top of them. One
 * column, one intention.
 *
 * `(school, kind, name)` is unique, so a clash comes back as a sentence rather
 * than as a constraint name: the person chose the name, and numbering it for
 * them would be the screen quietly disagreeing.
 */
export async function renameTemplate(id: string, name: string): Promise<ActionResult<null>> {
  try {
    const kind = await kindOf(id);
    await requirePage(PAGE_FOR_KIND[kind], 'edit');

    const wanted = name.trim();
    if (wanted.length === 0) return fail('Give the design a name.');
    if (wanted.length > 80) return fail('That name is too long.');

    const supabase = await createClient();
    const { data: clash } = await supabase
      .from('document_templates')
      .select('id')
      .eq('kind', kind)
      .eq('name', wanted)
      .neq('id', id)
      .maybeSingle();
    if (clash) return fail(`“${wanted}” is already the name of another design.`);

    const { error } = await supabase
      .from('document_templates')
      .update({ name: wanted })
      .eq('id', id);

    // The pre-check races exactly as duplicate's does; same clean sentence.
    if (error?.code === '23505') {
      return fail(`“${wanted}” is already the name of another design.`);
    }
    if (error) return failed(error, { action: 'renameTemplate' });

    for (const path of TEMPLATE_PATHS) revalidatePath(path);
    revalidatePath('/settings/report-card/mapping');
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'renameTemplate' });
  }
}

/**
 * Which of one design's lines a person may type on before it prints (0503).
 *
 * ── Why this is its own action and not part of Save design ─────────────────
 * Save design writes a DRAFT — `draft_html`, held back until somebody
 * publishes. A fill rule has no draft: there is one column, it takes effect on
 * the next print, and there is nothing sensible for it to mean in the gap. A
 * rule folded into the draft save would be live before the design it belongs
 * to was published, which is worse than being obviously immediate.
 *
 * It is the same shape as the class mapping and the number series, which are
 * also facts ABOUT a design rather than part of it and are also saved where
 * they are changed.
 *
 * ── Why the whole map is written ───────────────────────────────────────────
 * A `jsonb_set` on one key would be the smaller write and would lose to the
 * other tab: two people arranging the same design would each be writing a key
 * into a map they had each read a minute ago. Reading and writing the map
 * whole makes the last save win outright, which is at least a rule a person
 * can understand — and 0503's constraint validates the whole map either way.
 */
export async function setTemplateFillRule(
  templateId: string,
  token: string,
  rule: FillRule,
): Promise<ActionResult<null>> {
  try {
    const kind = await kindOf(templateId);
    await requirePage(PAGE_FOR_KIND[kind], 'edit');

    const key = token.trim().toLowerCase();
    /* The pattern `renderTemplate` substitutes on, and 0503's check. A token
       that cannot appear in a design cannot have a rule about it. */
    if (!/^[a-z][a-z0-9_]*$/.test(key)) return fail('That is not a field this design can print.');

    const supabase = await createClient();
    const { data: template } = await supabase
      .from('document_templates')
      .select('fill_rules')
      .eq('id', templateId)
      .maybeSingle();

    if (!template) return fail('That design no longer exists.');

    const next = withRule(parseFillRules(template.fill_rules), key, rule);
    const { error } = await supabase
      .from('document_templates')
      .update({ fill_rules: next })
      .eq('id', templateId);

    if (error) return failed(error, { action: 'setTemplateFillRule' });

    for (const path of TEMPLATE_PATHS) revalidatePath(path);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'setTemplateFillRule' });
  }
}

/**
 * A copy of a design, with its classes but without its claim.
 *
 * ── Why the copy is created switched off ───────────────────────────────────
 * Two live designs claiming the same class, term and assessment are resolved by
 * name (see `resolveCard`), so a copy that arrives active would silently start
 * winning or losing against the design it was copied from — decided by whether
 * “Copy of X” sorts before “X”. A school duplicating a card is starting an edit,
 * not swapping the card the school prints. It goes live when somebody says so.
 *
 * ── Why the term and assessment are NOT copied ─────────────────────────────
 * They are what makes a report card's claim unique (§5.1). Copying them makes
 * the duplicate an exact rival of its source on every axis at once — the one
 * shape `findClaimConflicts` exists to keep out of the gallery. The classes come
 * across because they are the tedious part to re-tick and they do not, by
 * themselves, collide.
 */
export async function duplicateTemplate(
  id: string,
  /**
   * What to call the copy. Omitted gives "<source> copy", numbered until it is
   * free — which is the right default for a one-tap duplicate in a list.
   *
   * It is offered because copying a design and renaming it IS the workflow: a
   * school designs one card properly and then wants the same thing for the
   * seniors, or for the half-yearly. Making them duplicate, find "Report Card
   * copy 3" in a list of twelve near-identical names, and rename it afterwards
   * is three steps for one intention, and the middle step is the one where the
   * wrong card gets opened.
   */
  wanted?: string,
  /**
   * What the copy is FOR, claimed at copy time (0575) — report cards only.
   *
   * The whole point of copying a card is "the same design, for a different
   * occasion": the seniors' classes, the other term, the next two unit tests.
   * Making the copy land unclaimed and sending the person into Edit map to say
   * so is the same three-steps-for-one-intention the name parameter removed.
   * Undefined leaves the old behaviour — classes copied from the source,
   * nothing claimed on the occasions.
   */
  claim?: { classIds: string[]; termIds: string[]; examIds: string[] },
): Promise<ActionResult<{ id: string }>> {
  try {
    const supabase = await createClient();

    const { data: source } = await supabase
      .from('document_templates')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (!source) return fail('That design no longer exists.');

    const session = await requirePage(PAGE_FOR_KIND[source.kind as TemplateKind], 'edit');

    // (school, kind, name) is unique, so the copy is numbered until it is free
    // rather than refused — the same courtesy `createCertificateTemplate` does.
    const { data: siblings } = await supabase
      .from('document_templates')
      .select('name')
      .eq('kind', source.kind);

    const taken = new Set((siblings ?? []).map((row) => row.name));
    /*
      A name the person typed is refused when it is taken rather than silently
      numbered: they chose it, and "Grade 10 card 2" appearing where they asked
      for "Grade 10 card" is the screen quietly disagreeing with them. Only the
      generated default is numbered its way to a free slot.
    */
    const asked = wanted?.trim();
    if (asked) {
      if (asked.length > 80) return fail('That name is too long.');
      if (taken.has(asked)) {
        return fail(`“${asked}” is already the name of another report card.`);
      }
    }
    let name = asked ?? `${source.name} copy`;
    if (!asked) {
      for (let n = 2; taken.has(name) && n < 60; n += 1) name = `${source.name} copy ${n}`;
    }

    const { data: created, error } = await supabase
      .from('document_templates')
      .insert({
        school_id: session.schoolId,
        kind: source.kind,
        name,
        page_size: source.page_size,
        stage: source.stage,
        html: source.html,
        is_active: false,
        design_blocks: source.design_blocks,
        design_theme: source.design_theme,
        show_marks: source.show_marks,
        show_grade: source.show_grade,
        show_rank: source.show_rank,
        show_result: source.show_result,
        source_library_id: source.source_library_id,
        /*
          The occasion scalars mirror the claim's first member (0575). Without
          a claim they stay NULL — the copy serves every occasion, which is
          what duplicating has always meant, and the overlap gate never sees it
          because the copy arrives switched off.
        */
        term_id: claim ? (claim.termIds[0] ?? null) : null,
        exam_id: claim ? (claim.examIds[0] ?? null) : null,
      })
      .select('id')
      .single();

    /*
      The pre-check above read the sibling names an instant ago, so the only
      way to land here is a race with another session. The generic 23505
      sentence ("That value already exists…") names no field and no rival; this
      names both.
    */
    if (error?.code === '23505') {
      return fail(`“${name}” is already the name of another report card. Pick a different name.`);
    }
    if (error) return failed(error, { action: 'duplicateTemplate' });

    // Whatever the kind's primary axis is — a staff card's departments copy
    // across exactly as a letter's classes do. A claim REPLACES the source's
    // classes rather than adding to them: the copy is for the classes the
    // person just ticked, not those plus wherever the original lives.
    const copied = claim
      ? claim.classIds
      : ((await primaryAxisMap(source.kind as TemplateKind, [id])).get(id) ?? []);
    if (copied.length > 0) {
      await writePrimaryAxis(source.kind as TemplateKind, session.schoolId, created.id, copied);
    }

    if (claim && source.kind === 'report_card') {
      const wrote = await writeCardClaims(created.id, claim.termIds, claim.examIds);
      if (wrote) {
        // The copy exists and is OFF, so a half-written claim misprints
        // nothing — but the person must know Edit map is still owed.
        return fail(
          `“${name}” was copied, but its terms and assessments could not be mapped: ${describeError(wrote)} Open Edit map on the copy and set them there.`,
        );
      }
    }

    await recordAudit({
      action: 'create',
      entityType: 'document_template',
      entityId: created.id,
      summary: `${source.name} duplicated as ${name}`,
    });

    for (const path of TEMPLATE_PATHS) revalidatePath(path);
    revalidatePath('/settings/report-card/mapping');
    return ok({ id: created.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'duplicateTemplate' });
  }
}

/**
 * Create a fee receipt template from a starter design, and map it in one act.
 *
 * ── Why this is its own action ──────────────────────────────────────────────
 * The generic template CRUD is gated on `admission_forms`, which is the right
 * grant for an admission form and the wrong one for a receipt: the person who
 * designs the paper handed over the fee counter is the bursar, and giving them
 * the admission module to get it would be granting access to answer a
 * permission question. This asks for `fees`.
 *
 * ── Why the mapping is in the same call ─────────────────────────────────────
 * A template mapped to no class is a template that prints for nobody. Creating
 * it and mapping it as two round trips means the second one can fail and leave
 * a design in the gallery that quietly never appears on a receipt — so the
 * classes are written here, and a failure to write them is reported against
 * the template that was just created rather than swallowed.
 */
export async function createReceiptTemplate(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const parsed = receiptTemplateSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('fees', 'edit');
    const supabase = await createClient();

    /*
      Asked before the design exists, so a wizard that would produce a second
      receipt book for the same classes is refused with nothing created — the
      school fixes the mapping on the step it is already on. `templateId` is
      null because there is no design yet to exclude from the comparison.

      The heads are the ones the wizard actually ticked. This passed `[]`
      unconditionally, which is not a neutral value here: an empty list means
      "every head", so a new Transport book was judged as though it served all
      of them and collided with the school's existing class-wide book. The
      refusal named a design the new one does not compete with, and the only way
      past it was to create the book unmapped and map it from the gallery.
    */
    const headIds = parsed.data.headIds ?? [];

    const unaddressed = await unaddressedBesideAnother(null, parsed.data.classIds, headIds);
    if (unaddressed) return fail(unaddressed);

    const clash = await findMappingClash({
      templateId: null,
      kind: 'receipt',
      stage: 'application',
      termId: null,
      examId: null,
      classIds: parsed.data.classIds,
      headIds,
    });
    if (clash) return fail(clash);

    const created = await supabase
      .from('document_templates')
      .insert({
        school_id: session.schoolId,
        kind: 'receipt',
        name: parsed.data.name,
        page_size: parsed.data.page_size,
        // Sanitised here even though `html` arrives as one of the starters this
        // repo wrote. The wizard is a form, and what reaches this action is
        // whatever was posted to it — the starter is a suggestion the client
        // may ignore. Trusting it because we authored the default is how a
        // school ends up with a `<script>` in the document every other member
        // of staff previews.
        html: sanitizeTemplateHtml(parsed.data.html),
        is_active: true,
      })
      .select('id')
      .single();

    if (created.error) return failed(created.error, { action: 'createReceiptTemplate' });

    if (parsed.data.classIds.length > 0) {
      const mapped = await supabase.from('document_template_classes').insert(
        parsed.data.classIds.map((classId) => ({
          school_id: session.schoolId,
          template_id: created.data.id,
          class_id: classId,
        })),
      );

      if (mapped.error) {
        return fail(
          `“${parsed.data.name}” was created, but the classes could not be mapped to it: ${describeError(
            mapped.error,
          )} Change the ticks and save again.`,
        );
      }
    }

    /*
      The heads second, on the same terms as the classes above: the design is
      already created, so a failure here names it and says where to finish the
      job rather than reporting a plain success over a book that is not in fact
      the Transport one.
    */
    if (headIds.length > 0) {
      const mappedHeads = await supabase.from('document_template_heads').insert(
        headIds.map((feeTypeId) => ({
          school_id: session.schoolId,
          template_id: created.data.id,
          fee_type_id: feeTypeId,
        })),
      );

      if (mappedHeads.error) {
        return fail(
          `“${parsed.data.name}” was created, but the fee heads could not be mapped to it: ${describeError(
            mappedHeads.error,
          )} Change the ticks and save again.`,
        );
      }
    }

    for (const path of TEMPLATE_PATHS) revalidatePath(path);
    return ok({ id: created.data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createReceiptTemplate' });
  }
}

/**
 * Save a design — into the DRAFT, never over the one that prints (0366).
 *
 * ── What changed, and why it is worth the extra click ───────────────────────
 * This used to write straight into `html`, which every print path reads. So a
 * half-finished edit to a transfer certificate was live on the next reprint,
 * and there was no moment at which a school said "this design is ready".
 * `pdf.ts` states the register's promise as "a reprint is the SAME
 * certificate" — and it could not be kept while the design could change under
 * a document that had already been signed.
 *
 * Saving is now cheap and private: it writes `draft_html`, nothing that prints
 * moves, and the school publishes when the design is finished.
 *
 * ── Why version history no longer records every save ────────────────────────
 * It used to snapshot on each one, so the list was a scroll of near-identical
 * autosaves with timestamps and no numbers. Versions are now what the word
 * means to a school: the designs that were PUBLISHED, numbered 1, 2, 3. Work in
 * progress is recoverable a better way — discard the draft and the published
 * design is back.
 */
/** What a save has to tell the author about, beyond "saved". */
export interface SaveReport {
  /** Markup the sanitiser refused. */
  removed: string[];
  /** `$!` codes that will print as nothing. See `unresolvableCodes`. */
  blankCodes: string[];
  /**
   * `#if` / `#foreach` markers that do not balance.
   *
   * The loudest of the three. The other two spoil one field; this one stops the
   * whole directive pass, so every condition in the design prints as text and
   * every optional section appears at once. Caught here as well as in the
   * editor because a design restored from history or taken from the starter
   * library never passed through the editor at all.
   */
  directives: string[];
}

/**
 * The `$!` codes in a design that nothing will fill in — checked on the SERVER,
 * at the save boundary (§27).
 *
 * ── Why this cannot only live in the editor ─────────────────────────────────
 * The designer shows it live, which covers the person who is looking. It does
 * not cover a design restored from version history, imported from the starter
 * library, or written by any request that skips the editor — and those are
 * exactly the paths where nobody is watching the page.
 *
 * ── Why only the codes, and not the `{{tokens}}` too ────────────────────────
 * Because only this half is invisible. An unresolved `{{token}}` prints itself
 * on the certificate: whoever previews it sees `{{promoted_to}}` in the middle
 * of a sentence and fixes it. An unknown `$!code` is Velocity's quiet
 * reference and prints NOTHING, so a misspelt one is indistinguishable from a
 * field the school has not filled in yet. Warning about both would also mean
 * warning about every deliberate `{{blank}}` a clerk fills in by hand, which is
 * a warning schools would learn to ignore — and this one they must not.
 *
 * Failure is silent on purpose: the design is already saved by the time this
 * runs, and a school must never be told its save failed because an advisory
 * check could not read a table.
 */
async function unresolvableCodes(
  supabase: Awaited<ReturnType<typeof createClient>>,
  kind: TemplateKind,
  html: string,
): Promise<string[]> {
  try {
    const { data } = await supabase.from('template_merge_fields').select('*');
    const palette = paletteFor(kind, data ?? []);
    // The print-time tokens that are engine features rather than registry rows
    // — `date`, `letter_no`, a receipt's own numbering. `sampleMergeValues` is
    // the same list the preview fills in, so the two agree by construction.
    const printTime = Object.keys(sampleMergeValues(''));
    return checkTemplate(html, palette, printTime).unknownCodes;
  } catch {
    return [];
  }
}

export async function saveTemplateDesign(
  input: unknown,
): Promise<ActionResult<SaveReport | null>> {
  const parsed = templateDesignSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const supabase = await createClient();

    // `kind` is read in the same round trip the previous design is read in, and
    // it decides the permission: see PAGE_FOR_KIND. RLS bounds this to the
    // caller's own school, so it cannot be used to probe another one.
    const { data: existing } = await supabase
      .from('document_templates')
      .select('kind, html, page_size')
      .eq('id', parsed.data.templateId)
      .maybeSingle();

    if (!existing) return fail('That template no longer exists.');

    const kind = existing.kind as TemplateKind;
    const session = await requirePage(PAGE_FOR_KIND[kind], 'edit');

    /**
     * Sanitise before anything is stored (§14.9).
     *
     * A template is HTML one user writes and every other user's browser runs
     * when they preview or print a record — so without this, whoever can edit
     * templates can execute script in the registrar's and the principal's
     * sessions. It is applied on the server, not in the editor: an editor-side
     * sanitiser is bypassed by the request that skips the editor, which is the
     * only request that matters.
     */
    const { clean, removed } = sanitizeTemplateWithReport(parsed.data.html);

    /*
      Into the draft. `null` when the edit brings the design back to exactly
      what is published — a school that types a word and deletes it again is
      not left with a "you have unpublished changes" banner it cannot clear.
    */
    const unchanged = existing.html === clean && existing.page_size === parsed.data.page_size;

    /*
      ── One design, two editing methods (report cards) ───────────────────────
      The block designer's Save has always written the printed card itself, so
      an HTML-editor Save that stopped at a draft left the two screens showing
      DIFFERENT designs until somebody found Publish — which read, from the
      person's chair, as "the editors do not sync". A caller that says
      `publish` gets the block designer's semantics: snapshot what prints,
      write the new design live, and fold any draft away. The draft/publish
      split is untouched for every kind that does not ask.
    */
    if (parsed.data.publish) {
      if (!unchanged && existing.html.trim() !== '') {
        const { data: latest } = await supabase
          .from('document_template_versions')
          .select('version_no')
          .eq('template_id', parsed.data.templateId)
          .order('version_no', { ascending: false, nullsFirst: false })
          .limit(1)
          .maybeSingle();

        const { error: snapshot } = await supabase.from('document_template_versions').insert({
          school_id: session.schoolId,
          template_id: parsed.data.templateId,
          page_size: existing.page_size,
          html: existing.html,
          version_no: (latest?.version_no ?? 0) + 1,
          note: parsed.data.note || null,
          created_by: session.userId,
        });
        if (snapshot) return failed(snapshot, { action: 'saveTemplateDesign' });
      }

      const { error: live } = await supabase
        .from('document_templates')
        .update({
          html: clean,
          page_size: parsed.data.page_size,
          draft_html: null,
          draft_page_size: null,
        })
        .eq('id', parsed.data.templateId);

      // The same pre-0366 tenant the draft path below tolerates: no draft
      // columns to clear, so clear nothing and write the design itself.
      if (live && isMissingDraftColumn(live)) {
        const { error: direct } = await supabase
          .from('document_templates')
          .update({ html: clean, page_size: parsed.data.page_size })
          .eq('id', parsed.data.templateId);
        if (direct) return failed(direct, { action: 'saveTemplateDesign' });
      } else if (live) {
        return failed(live, { action: 'saveTemplateDesign' });
      }

      revalidatePath(`${DESIGNER_PATH[kind]}/${parsed.data.templateId}`);
      for (const path of TEMPLATE_PATHS) revalidatePath(path);

      const published = await unresolvableCodes(supabase, kind, clean);
      const publishedDirectives = checkDirectives(clean);
      return ok(
        removed.length > 0 || published.length > 0 || publishedDirectives.length > 0
          ? { removed, blankCodes: published, directives: publishedDirectives }
          : null,
      );
    }

    const { error } = await supabase
      .from('document_templates')
      .update(
        unchanged
          ? { draft_html: null, draft_page_size: null }
          : { draft_html: clean, draft_page_size: parsed.data.page_size },
      )
      .eq('id', parsed.data.templateId);

    if (error && !isMissingDraftColumn(error)) {
      return failed(error, { action: 'saveTemplateDesign' });
    }

    /*
      ── TRANSITIONAL: delete once 0366 has run on every tenant ───────────────
      A tenant without the migration has no `draft_html`, and without this
      branch every Save there fails. The OLD behaviour is kept for exactly that
      case — write the design live, snapshotting the one it replaces — so the
      draft/publish step is simply absent until the schema catches up, rather
      than the designer being broken by a migration nobody has run yet.

      Keyed on the schema rather than on a flag: there is nothing to remember to
      switch on, and the branch stops being reachable the moment 0366 lands.
    */
    if (error) {
      if (!unchanged) {
        await supabase.from('document_template_versions').insert({
          school_id: session.schoolId,
          template_id: parsed.data.templateId,
          page_size: existing.page_size,
          html: existing.html,
          note: parsed.data.note || null,
          created_by: session.userId,
        });
      }
      const { error: direct } = await supabase
        .from('document_templates')
        .update({ html: clean, page_size: parsed.data.page_size })
        .eq('id', parsed.data.templateId);
      if (direct) return failed(direct, { action: 'saveTemplateDesign' });
    }

    revalidatePath(`${DESIGNER_PATH[kind]}/${parsed.data.templateId}`);
    for (const path of TEMPLATE_PATHS) revalidatePath(path);

    const blankCodes = await unresolvableCodes(supabase, kind, clean);
    const directives = checkDirectives(clean);

    // Say what was stripped rather than silently rewriting the author's markup
    // and replying "Saved" — that is how a school concludes the editor is
    // broken and goes back to Word.
    return ok(
      removed.length > 0 || blankCodes.length > 0 || directives.length > 0
        ? { removed, blankCodes, directives }
        : null,
    );
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveTemplateDesign' });
  }
}

/**
 * Is this the database saying it has never heard of `draft_html`?
 *
 * PostgREST answers an unknown column on a write with `PGRST204` and on a read
 * with `42703`; both are matched, and the column is NAMED so a genuinely
 * unrelated missing column is not mistaken for the transitional case.
 *
 * Delete with the branch that uses it, once 0366 is everywhere.
 */
function isMissingDraftColumn(error: { code?: string; message?: string }): boolean {
  const missing = error.code === 'PGRST204' || error.code === '42703';
  return missing && (error.message ?? '').includes('draft_html');
}

/**
 * Publish the draft: the design being worked on becomes the one that prints.
 *
 * Three things happen together, and the ORDER is the point. The design about to
 * be replaced is snapshotted FIRST, so that if the update then fails the school
 * has gained a version row and lost nothing. The other order has a failure mode
 * in which the outgoing design exists nowhere.
 */
export async function publishTemplateDesign(
  templateId: string,
  note?: string,
): Promise<ActionResult<{ version: number }>> {
  try {
    const kind = await kindOf(templateId);
    const session = await requirePage(PAGE_FOR_KIND[kind], 'edit');
    const supabase = await createClient();

    const { data: template } = await supabase
      .from('document_templates')
      .select('html, page_size, draft_html, draft_page_size')
      .eq('id', templateId)
      .maybeSingle();

    if (!template) return fail('That template no longer exists.');
    /*
      A string, not `!== null`: on a tenant that has not run 0366 the column is
      absent and the value is `undefined`, which would pass a null check and
      then publish `undefined` over the design that prints.
    */
    if (typeof template.draft_html !== 'string') {
      return fail('There are no unpublished changes to publish.');
    }

    const { data: latest } = await supabase
      .from('document_template_versions')
      .select('version_no')
      .eq('template_id', templateId)
      .order('version_no', { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle();

    const next = (latest?.version_no ?? 0) + 1;

    /*
      The design being REPLACED is what gets a version number — so version 3 is
      "what the school printed before it published version 4", which is what
      somebody restoring from history is looking for. A brand-new template whose
      published design is still empty is skipped: an empty version row is a
      history entry that restores a blank page.
    */
    if (template.html.trim() !== '') {
      const { error: snapshot } = await supabase.from('document_template_versions').insert({
        school_id: session.schoolId,
        template_id: templateId,
        page_size: template.page_size,
        html: template.html,
        version_no: next,
        note: note || null,
        created_by: session.userId,
      });
      // A duplicate here is the unique index catching two clerks publishing at
      // the same moment (0366). Saying so beats writing a second version 4.
      if (snapshot) return failed(snapshot, { action: 'publishTemplateDesign' });
    }

    const { error } = await supabase
      .from('document_templates')
      .update({
        html: template.draft_html,
        page_size: template.draft_page_size ?? template.page_size,
        draft_html: null,
        draft_page_size: null,
      })
      .eq('id', templateId);

    if (error) return failed(error, { action: 'publishTemplateDesign' });

    revalidatePath(`${DESIGNER_PATH[kind]}/${templateId}`);
    for (const path of TEMPLATE_PATHS) revalidatePath(path);
    return ok({ version: next });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'publishTemplateDesign' });
  }
}

/** Throw the unpublished changes away; the published design is what is left. */
export async function discardTemplateDraft(templateId: string): Promise<ActionResult<null>> {
  try {
    const kind = await kindOf(templateId);
    await requirePage(PAGE_FOR_KIND[kind], 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('document_templates')
      .update({ draft_html: null, draft_page_size: null })
      .eq('id', templateId);

    if (error) return failed(error, { action: 'discardTemplateDraft' });

    revalidatePath(`${DESIGNER_PATH[kind]}/${templateId}`);
    for (const path of TEMPLATE_PATHS) revalidatePath(path);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'discardTemplateDraft' });
  }
}

/** Restore a previous design. The current one is snapshotted first. */
export async function restoreTemplateVersion(
  templateId: string,
  versionId: string,
): Promise<ActionResult<{ removed: string[] } | null>> {
  try {
    await requirePage(PAGE_FOR_KIND[await kindOf(templateId)], 'edit');
    const supabase = await createClient();

    const { data: version } = await supabase
      .from('document_template_versions')
      .select('html, page_size')
      .eq('id', versionId)
      .eq('template_id', templateId)
      .maybeSingle();

    if (!version) return fail('That version no longer exists.');

    /*
      Into the draft, like any other edit. Restoring an old design is a
      PROPOSAL, not a publication — the school looks at it and publishes it if
      it is what they wanted. Restoring straight over the live design would put
      an old letterhead onto the next certificate printed, with no step at
      which anybody saw it.
    */
    return saveTemplateDesign({
      templateId,
      html: version.html,
      page_size: version.page_size,
      note: 'Restored from history',
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'restoreTemplateVersion' });
  }
}

/** Replace a template's class mapping in one write. */
/**
 * Whether any of these classes is already spoken for by another admission form.
 *
 * ── Why this exists when the database already refuses it ───────────────────
 * `trg_one_admission_form_per_class` (0227) is the guarantee; this is the
 * sentence. A trigger violation arrives as one line about a constraint, after
 * the delete half of the mapping rewrite has already run — so the screen would
 * report a failure having ALREADY unmapped everything the design used to hold.
 * Asking first means the save is refused before anything is taken away, and
 * refused by name: which class, and which design is holding it.
 *
 * ── The overlap rule ───────────────────────────────────────────────────────
 * `both` is not a third stage; it is a design serving as the enquiry form AND
 * the application form, so it collides with either and with another `both`.
 * `enquiry` and `application` are the one pair a class may hold at once.
 *
 * Returns a sentence to fail with, or null when the mapping is clear.
 */
async function findAdmissionFormClash(
  templateId: string,
  classIds: string[],
): Promise<string | null> {
  if (classIds.length === 0) return null;

  const supabase = await createClient();
  const { data: mine } = await supabase
    .from('document_templates')
    .select('kind, stage')
    .eq('id', templateId)
    .maybeSingle();

  if (!mine || mine.kind !== 'admission') return null;

  const [{ data: rivals }, { data: named }] = await Promise.all([
    supabase
      .from('document_template_classes')
      .select('class_id, template_id, document_templates!inner(name, kind, stage)')
      .in('class_id', classIds)
      .neq('template_id', templateId)
      .eq('document_templates.kind', 'admission'),
    supabase.from('classes').select('id, name').in('id', classIds),
  ]);

  const className = new Map((named ?? []).map((row) => [row.id, row.name]));

  for (const row of rivals ?? []) {
    const other = row.document_templates as unknown as { name: string; stage: string };
    const overlaps =
      other.stage === mine.stage || other.stage === 'both' || mine.stage === 'both';
    if (!overlaps) continue;

    return (
      `${className.get(row.class_id) ?? 'That class'} is already on “${other.name}”. ` +
      'A class can have only one enquiry form and one application form — take the class off ' +
      'that design first, or untick it here.'
    );
  }

  return null;
}

/** One design's whole claim, as the server reads it before a write. */
interface TemplateClaim {
  /** Null for a design that does not exist yet — see `createReceiptTemplate`. */
  templateId: string | null;
  kind: TemplateKind;
  stage: string;
  termId: string | null;
  examId: string | null;
  /** Empty means EVERY class, which is a claim of its own and not an absence. */
  classIds: string[];
  /** The second axis — fee heads, or the counter's application fees. */
  headIds: string[];
  /**
   * 0575 — the sets the scalars mirror, for a report card. When present they
   * are the truth; `mapping-overlap` ignores the scalars beside them.
   */
  termIds?: string[];
  examIds?: string[];
}

/**
 * The kinds whose second axis is a FEE HEAD, held in `document_template_heads`.
 *
 * The receipt was the first (0132) and for a long time the only one, which is
 * why the three functions below used to test `kind === 'receipt'` in three
 * places. The two fee certificates joined it because a school that prints a
 * different receipt for Transport prints a different certificate for it too —
 * and the question a certificate answers, "which fees is this about", is the
 * same question with the same table behind it.
 *
 * A challan is deliberately NOT here. One challan is raised for everything a
 * family owes on a date, so it is a demand covering every head at once by
 * construction; a head-mapped challan design could never be reached, and
 * offering the mapping would be offering a setting that does nothing.
 */
const HEAD_MAPPED_KINDS: TemplateKind[] = [
  'receipt',
  'fee_paid_certificate',
  'fee_due_certificate',
];

/**
 * A design's PRIMARY axis rows — the classes it serves, or, for a staff
 * identity card, the departments (0533).
 *
 * Two literal queries rather than one with a computed table name, for the
 * reason `secondAxisMap` gives: the client is typed per table, and a dynamic
 * name gives up that checking exactly where posting a department id into
 * `class_id` would be caught.
 */
async function primaryAxisMap(
  kind: TemplateKind,
  templateIds: string[],
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (templateIds.length === 0) return map;

  const supabase = await createClient();

  if (primaryAxisOf(kind) === 'department') {
    const { data } = await supabase
      .from('document_template_departments')
      .select('template_id, department_id')
      .in('template_id', templateIds);
    for (const row of data ?? []) {
      map.set(row.template_id, [...(map.get(row.template_id) ?? []), row.department_id]);
    }
    return map;
  }

  const { data } = await supabase
    .from('document_template_classes')
    .select('template_id, class_id')
    .in('template_id', templateIds);
  for (const row of data ?? []) {
    map.set(row.template_id, [...(map.get(row.template_id) ?? []), row.class_id]);
  }
  return map;
}

/** What one primary-axis row is called, for the refusal sentence. */
async function primaryAxisName(kind: TemplateKind, id: string): Promise<string | null> {
  const supabase = await createClient();
  const table = primaryAxisOf(kind) === 'department' ? 'departments' : 'classes';
  const { data } = await supabase.from(table).select('name').eq('id', id).maybeSingle();
  return data?.name ?? null;
}

/**
 * Replace a design's primary-axis mapping with the set it was handed.
 *
 * Deleted and re-inserted rather than diffed: the dialog posts the complete set
 * it wants, so a value unticked there has to disappear here and there is no
 * diff to get wrong. Returns the error to report, or null.
 */
async function writePrimaryAxis(
  kind: TemplateKind,
  schoolId: string,
  templateId: string,
  ids: string[],
): Promise<{ message?: string; code?: string } | null> {
  const supabase = await createClient();

  if (primaryAxisOf(kind) === 'department') {
    const { error: cleared } = await supabase
      .from('document_template_departments')
      .delete()
      .eq('template_id', templateId);
    if (cleared) return cleared;

    if (ids.length === 0) return null;
    const { error } = await supabase.from('document_template_departments').insert(
      ids.map((departmentId) => ({
        school_id: schoolId,
        template_id: templateId,
        department_id: departmentId,
      })),
    );
    return error ?? null;
  }

  const { error: cleared } = await supabase
    .from('document_template_classes')
    .delete()
    .eq('template_id', templateId);
  if (cleared) return cleared;

  if (ids.length === 0) return null;
  const { error } = await supabase.from('document_template_classes').insert(
    ids.map((classId) => ({
      school_id: schoolId,
      template_id: templateId,
      class_id: classId,
    })),
  );
  return error ?? null;
}

/**
 * Replace a report card's terms and assessments — 0575.
 *
 * ── Why the whole set is replaced ─────────────────────────────────────────
 * The same argument `setTemplateMapping` makes for classes: a diff would lose
 * to the other tab, because two people arranging the same design would each be
 * writing rows into a set they each read a minute ago. Replacing makes the
 * last save win outright, which is at least a rule a person can predict.
 *
 * An `undefined` set is "leave it alone"; an EMPTY set is "every one", which
 * is stored as no rows at all. Those two must stay distinguishable or a caller
 * that only meant to rename a design would widen it to every assessment.
 */
async function writeCardClaims(
  templateId: string,
  termIds: string[] | undefined,
  examIds: string[] | undefined,
): Promise<unknown> {
  const supabase = await createClient();
  const { data: owner } = await supabase
    .from('document_templates')
    .select('school_id')
    .eq('id', templateId)
    .maybeSingle();
  if (!owner) return 'That design no longer exists.';

  /*
    Two blocks rather than one loop over a table name. A computed key —
    `[axis.column]: value` — erases the row type, and these two tables differ
    in exactly that one column, so the loop that reads tidily is the one the
    insert cannot be typechecked through.
  */
  if (termIds) {
    const { error: cleared } = await supabase
      .from('document_template_terms')
      .delete()
      .eq('template_id', templateId);
    if (cleared) return cleared;

    if (termIds.length > 0) {
      const { error } = await supabase.from('document_template_terms').insert(
        termIds.map((termId) => ({
          school_id: owner.school_id,
          template_id: templateId,
          term_id: termId,
        })),
      );
      if (error) return error;
    }
  }

  if (examIds) {
    const { error: cleared } = await supabase
      .from('document_template_exams')
      .delete()
      .eq('template_id', templateId);
    if (cleared) return cleared;

    if (examIds.length > 0) {
      const { error } = await supabase.from('document_template_exams').insert(
        examIds.map((examId) => ({
          school_id: owner.school_id,
          template_id: templateId,
          exam_id: examId,
        })),
      );
      if (error) return error;
    }
  }

  return null;
}

/** Which table carries a kind's second axis, and what to call it in a sentence. */
function secondAxisOf(kind: TemplateKind): { noun: string } | null {
  if (HEAD_MAPPED_KINDS.includes(kind)) return { noun: 'fee head' };
  if (kind === 'admission_receipt') return { noun: 'application fee' };
  return null;
}

/** Every rival's second-axis ids, keyed by template. Empty map for kinds without one. */
async function secondAxisMap(
  kind: TemplateKind,
  templateIds: string[],
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (templateIds.length === 0 || !secondAxisOf(kind)) return map;

  const supabase = await createClient();

  // Two literal queries rather than one with a computed table name: the client
  // is typed per table, and a dynamic name gives up that checking exactly where
  // posting one table's keys into the other's column would be caught.
  if (HEAD_MAPPED_KINDS.includes(kind)) {
    const { data } = await supabase
      .from('document_template_heads')
      .select('template_id, fee_type_id')
      .in('template_id', templateIds);
    for (const row of data ?? []) {
      map.set(row.template_id, [...(map.get(row.template_id) ?? []), row.fee_type_id]);
    }
    return map;
  }

  const { data } = await supabase
    .from('document_template_application_fees')
    .select('template_id, application_fee_id')
    .in('template_id', templateIds);
  for (const row of data ?? []) {
    map.set(row.template_id, [...(map.get(row.template_id) ?? []), row.application_fee_id]);
  }
  return map;
}

/** What one of the second axis's rows is called, for the refusal sentence. */
async function axisName(kind: TemplateKind, id: string): Promise<string | null> {
  const supabase = await createClient();

  if (HEAD_MAPPED_KINDS.includes(kind)) {
    const { data } = await supabase.from('fee_types').select('name').eq('id', id).maybeSingle();
    return data?.name ?? null;
  }

  const { data } = await supabase
    .from('application_fees')
    .select('name')
    .eq('id', id)
    .maybeSingle();
  return data?.name ?? null;
}

/**
 * Whether another design already answers the same question this one is claiming.
 *
 * ── Why a school is stopped from making the claim twice ────────────────────
 * Nothing downstream asks a person which design to use. `receipt_template_for`
 * (0132) ranks by specificity and then BY NAME; `loadCertificateTemplate` takes
 * the first row of a list ordered by name. So two designs with an identical
 * claim do not produce an error anywhere — they produce a document printed on
 * whichever design happens to sort first, and a school that renames one gets a
 * different receipt out of the printer with nothing having been configured.
 *
 * ── What is deliberately NOT a clash ───────────────────────────────────────
 * Same class, different fee — that is two receipt books at two desks, which is
 * the whole point of the head axis. A school-wide design under a class-specific
 * one — that is the override the ranking is for. A design that is switched off,
 * on either side, resolves for nobody. A report card differing by term or by
 * assessment — §5.1's other two axes, ranked the same way.
 *
 * Returns the sentence to refuse with, or null when the claim is clear.
 */
async function findMappingClash(claim: TemplateClaim): Promise<string | null> {
  // An admission form's second axis is its STAGE, and the rule there is older
  // and narrower — an enquiry form and an application form may share a class.
  if (claim.kind === 'admission') {
    return claim.templateId ? findAdmissionFormClash(claim.templateId, claim.classIds) : null;
  }

  if (!claimsMustBeUnique(claim.kind)) return null;

  const supabase = await createClient();

  const { data: rivals } = await supabase
    .from('document_templates')
    .select('id, name, term_id, exam_id')
    .eq('kind', claim.kind)
    .eq('is_active', true)
    .order('name');

  const others = (rivals ?? []).filter((row) => row.id !== claim.templateId);
  if (others.length === 0) return null;

  const otherIds = others.map((row) => row.id);
  const [classesOf, heads, rivalClaims] = await Promise.all([
    // Classes, or — for a staff identity card — departments. `claimsTie` and
    // the rest of `mapping-overlap` never ask which: the rule is about two
    // designs answering one question, and the axis only decides where the
    // answer is stored and what it is called. See `primary-axis`.
    primaryAxisMap(claim.kind, otherIds),
    secondAxisMap(claim.kind, otherIds),
    // 0575. A rival judged by its scalar mirror alone would be a card serving
    // three assessments defending only the first — the other two would take a
    // second design without a word.
    claim.kind === 'report_card'
      ? loadCardClaims(await createClient(), otherIds)
      : Promise.resolve(null),
  ]);

  /*
    Which term each assessment sits in — read only for a report card, and only
    so the rule can tell a Term I card apart from one pinned to a Term II
    assessment. Without it the rule stays conservative and refuses that pair,
    which is safe and is exactly the false refusal a school would notice.
  */
  let termOfExam: Map<string, string | null> | undefined;
  if (claim.kind === 'report_card') {
    const examIds = [
      ...new Set(
        [
          claim.examId,
          ...(claim.examIds ?? []),
          ...others.map((row) => row.exam_id),
          ...others.flatMap((row) => rivalClaims?.examsOf.get(row.id) ?? []),
        ].filter((id): id is string => !!id),
      ),
    ];
    if (examIds.length > 0) {
      const { data: exams } = await supabase.from('exams').select('id, term_id').in('id', examIds);
      termOfExam = new Map((exams ?? []).map((row) => [row.id, row.term_id ?? null]));
    }
  }

  const [conflict] = findClaimConflicts(
    claim.kind,
    { classIds: claim.classIds, headIds: claim.headIds, termId: claim.termId, examId: claim.examId },
    others.map((row) => ({
      id: row.id,
      name: row.name,
      classIds: classesOf.get(row.id) ?? [],
      headIds: heads.get(row.id) ?? [],
      termId: row.term_id ?? null,
      examId: row.exam_id ?? null,
      termIds: rivalClaims?.termsOf.get(row.id) ?? undefined,
      examIds: rivalClaims?.examsOf.get(row.id) ?? undefined,
    })),
    termOfExam,
  );

  if (conflict) {
    const { rival, sharedClassId, sharedHeadId } = conflict;
    const axis = secondAxisOf(claim.kind);
    // The noun this kind's primary axis goes by, so a staff card is refused in
    // terms of departments rather than of classes it does not have.
    const words = axisWords(claim.kind);
    const className = sharedClassId
      ? ((await primaryAxisName(claim.kind, sharedClassId)) ?? `That ${words.one}`)
      : null;
    const headName = sharedHeadId && axis ? await axisName(claim.kind, sharedHeadId) : null;

    const what = className
      ? headName
        ? `${className} with “${headName}”`
        : className
      : headName
        ? `“${headName}” for ${words.every}`
        : `Every ${words.one}`;

    /*
      A report card has THREE axes — classes, term and assessment — and the
      message has to name all of them, because the way out of a clash is
      usually the term or the assessment rather than the class list. The
      generic sentence offered only classes, which for the commonest case (a
      general card sitting under a pinned one) is advice that cannot be taken.
    */
    if (claim.kind === 'report_card') {
      const where = className ?? 'Every class';
      return (
        `${where} on this assessment is already served by “${rival.name}”. One class and one ` +
        `assessment can only have one card, or the printer is choosing for you. Tick the classes ` +
        `this card is for, pin it to its own term or assessment, or switch one of the two off.`
      );
    }

    const narrow = axis
      ? `Give one of them its own ${words.many} or ${axis.noun}s`
      : `Give one of them its own ${words.many}`;

    return (
      `${what} is already served by “${rival.name}”. Two designs answering the same question ` +
      `leave the printer to pick between them by name. ${narrow}, or switch one off.`
    );
  }

  return null;
}

/** A design's own identity, for the overlap rule. Null when it has been deleted. */
async function claimIdentity(
  templateId: string,
): Promise<Pick<TemplateClaim, 'kind' | 'stage' | 'termId' | 'examId' | 'termIds' | 'examIds'> | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('document_templates')
    .select('kind, stage, term_id, exam_id, is_active')
    .eq('id', templateId)
    .maybeSingle();

  if (!data) return null;
  // A design nobody can be issued from cannot be in anybody's way, and saying
  // so here is what lets a school park a replacement design beside the one it
  // will replace.
  if (!data.is_active) return null;

  /*
    0575. The sets are the stored truth for a report card and the scalar is
    their mirror — an identity read off the mirror alone would judge a card
    serving three assessments as though it served one, and the gate would let
    a second design take the other two.
  */
  const claims =
    data.kind === 'report_card' ? await loadCardClaims(supabase, [templateId]) : null;

  return {
    kind: data.kind as TemplateKind,
    stage: data.stage,
    termId: data.term_id ?? null,
    examId: data.exam_id ?? null,
    termIds: claims?.termsOf.get(templateId) ?? undefined,
    examIds: claims?.examsOf.get(templateId) ?? undefined,
  };
}

/**
 * Take a copy of a library design into this school.
 *
 * ── Why a copy and not a link ──────────────────────────────────────────────
 * The school owns it from this moment. It will move the crest, change the
 * wording, add its own registration line — and a live link would either forbid
 * that or let the console overwrite it. Copying also means an edit made in the
 * console tomorrow cannot silently change what a school prints tonight, which
 * is the property that matters when the document is a receipt somebody signs.
 *
 * `source_library_id` is kept so the console can answer "which of our designs
 * are actually used". It records where the copy STARTED and is never cleared,
 * because editing a copy beyond recognition does not change where it came from.
 *
 * ── Why the school's own grant is what is checked ──────────────────────────
 * This writes a row in `document_templates`, so it asks for exactly what
 * designing one by hand asks for — `PAGE_FOR_KIND` of the design's kind. Being
 * offered a library is not a way around the grant that governs the gallery.
 */
export async function adoptLibraryTemplate(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const parsed = adoptLibraryTemplateSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const supabase = await createClient();

    // Read through the tenant client, so the read policy from 0240 decides what
    // is visible: published designs to anybody signed in, drafts to operators
    // only. A school cannot adopt something the console has not published.
    const { data: source } = await supabase
      .from('template_library')
      .select('id, kind, name, html, page_size, is_active')
      .eq('id', parsed.data.libraryId)
      .maybeSingle();

    if (!source || !source.is_active) {
      return fail('That design is no longer available in the library.');
    }

    const session = await requirePage(PAGE_FOR_KIND[source.kind], 'edit');

    /*
      Numbered to a free name, never refused. Adopting the same library design
      twice is a legitimate act — "start two cards from the standard one" — and
      the second adoption used to reach the (school, kind, name) unique as a
      bare 23505: "That value already exists. Please use a different one", with
      no field on the screen to use a different one IN. The same courtesy
      `duplicateTemplate` extends to its generated default.
    */
    const { data: siblings } = await supabase
      .from('document_templates')
      .select('name')
      .eq('kind', source.kind);
    const taken = new Set((siblings ?? []).map((row) => row.name));

    /*
      A name the person TYPED is refused when taken — the same contract as
      `duplicateTemplate`, because the copy dialog asks for one and silently
      numbering a chosen name is the screen disagreeing with its author. Only
      the bare one-tap adoption (no name sent) numbers its way to a free slot.
    */
    const asked = parsed.data.name?.trim();
    if (asked && taken.has(asked)) {
      return fail(`“${asked}” is already the name of another design.`);
    }
    let name = asked || source.name;
    if (!asked) {
      for (let n = 2; taken.has(name) && n < 60; n += 1) name = `${source.name} ${n}`;
    }

    /*
      A claim is only meaningful on a report card, and its presence changes the
      arrival state: a claimed copy lands SWITCHED OFF, exactly as a duplicate
      does, because the dialog that sends a claim also warns about overlaps and
      promises "nothing changes tonight". The bare adoption keeps arriving on —
      it claims nothing, so the resolver treats it as another general design.
    */
    const claim =
      source.kind === 'report_card' &&
      (parsed.data.classIds || parsed.data.termIds || parsed.data.examIds)
        ? {
            classIds: parsed.data.classIds ?? [],
            termIds: parsed.data.termIds ?? [],
            examIds: parsed.data.examIds ?? [],
          }
        : null;

    const { data, error } = await supabase
      .from('document_templates')
      .insert({
        school_id: session.schoolId,
        kind: source.kind,
        name,
        html: source.html,
        page_size: source.page_size,
        is_active: claim === null,
        source_library_id: source.id,
        // The scalar mirrors of the claim's first members (0575).
        term_id: claim ? (claim.termIds[0] ?? null) : null,
        exam_id: claim ? (claim.examIds[0] ?? null) : null,
      })
      .select('id')
      .single();

    // The race backstop: a peer adopting in the same instant slips past the
    // read above, and the constraint's generic sentence helps nobody here.
    if (error?.code === '23505') {
      return fail(
        `A design called “${name}” appeared while this was saving. Try again — the copy will take the next free name.`,
      );
    }
    if (error) return failed(error, { action: 'adoptLibraryTemplate' });

    const madeId = (data as { id: string }).id;

    if (claim) {
      if (claim.classIds.length > 0) {
        await writePrimaryAxis('report_card', session.schoolId, madeId, claim.classIds);
      }
      const wrote = await writeCardClaims(madeId, claim.termIds, claim.examIds);
      if (wrote) {
        // The copy exists and is OFF, so nothing misprints — but Edit map is owed.
        return fail(
          `“${name}” was copied, but its terms and assessments could not be mapped: ${describeError(wrote)} Open Edit map on the copy and set them there.`,
        );
      }
    }

    for (const path of TEMPLATE_PATHS) revalidatePath(path);
    revalidatePath('/settings/report-card/mapping');
    return ok({ id: madeId });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'adoptLibraryTemplate' });
  }
}

/**
 * A design's whole mapping — its classes and, where the kind has one, its
 * second axis — replaced in one act.
 *
 * ── Why one action and not the three it replaces ───────────────────────────
 * The dialog used to call `setTemplateClasses` and then `setTemplateHeads`.
 * That is two writes with a visible state between them, and it cost twice:
 *
 *   · the overlap rule below could not be applied honestly, because the state
 *     it would have judged is a design holding its new classes and its old
 *     fees — a combination nobody asked for and nobody is saving;
 *   · a refusal on the second write left the first one standing, so a design
 *     came out of the dialog mapped half the way the reader asked for.
 *
 * One claim, judged once, then written.
 *
 * ── Why the classes are still deleted and re-inserted ──────────────────────
 * The dialog posts the complete set it wants, so a class unticked there has to
 * disappear here. There is no diffing to get wrong.
 *
 * ── Which table `headIds` lands in ─────────────────────────────────────────
 * Decided here from the kind, never from what the client says it is: a fee head
 * is a row of the annual structure a STUDENT is billed from and an application
 * fee is money taken before any student exists (0235), and the two ids are
 * interchangeable to look at.
 */
/**
 * A receipt design that claims nothing, where another design already exists.
 *
 * ── The rule, and why the first design is exempt ───────────────────────────
 * An unmapped design is the SCHOOL-WIDE book: `receipt_template_for` ranks it
 * below anything that names a class or a head, and falls to it when nothing
 * more specific applies. A school with one design needs exactly that, and
 * making it answer "who is this for?" before it can print anything would be
 * asking a question with one possible answer.
 *
 * The moment there is a second design, the same silence means something else.
 * Two designs and no mapping on one of them is a school that has started
 * splitting its receipts and left half the job undone — and which book a
 * receipt comes out of then depends on a ranking nobody chose.
 *
 * ── Why this is not already covered by the overlap rule ────────────────────
 * `findClaimConflicts` refuses two designs that make the SAME claim, so two
 * unmapped designs already collide. It deliberately allows an unmapped design
 * beside a mapped one, because that pair is the override ranking exists for.
 * This is the narrower question the school answered: once there is another
 * design at all, say what this one is for.
 *
 * Returns the sentence to refuse with, or null.
 */
async function unaddressedBesideAnother(
  templateId: string | null,
  classIds: readonly string[],
  headIds: readonly string[],
): Promise<string | null> {
  if (classIds.length > 0 || headIds.length > 0) return null;

  const supabase = await createClient();

  // Active designs only. One that is switched off resolves for nobody, which
  // is what lets a school park a replacement beside the design it replaces —
  // and a parked design must not make the live one answer for it.
  let query = supabase
    .from('document_templates')
    .select('id', { count: 'exact', head: true })
    .eq('kind', 'receipt')
    .eq('is_active', true);

  if (templateId) query = query.neq('id', templateId);

  const { count } = await query;
  if ((count ?? 0) === 0) return null;

  return 'This school already has a receipt design that serves everything, so this one has to say what it is for — a class, a fee head, or both. Without that, which book a receipt comes out of is decided by a ranking nobody chose.';
}

export async function setTemplateMapping(input: unknown): Promise<ActionResult<null>> {
  const parsed = templateMappingSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const { templateId, classIds, headIds } = parsed.data;

  try {
    const kind = await kindOf(templateId);
    const session = await requirePage(PAGE_FOR_KIND[kind], 'edit');
    const supabase = await createClient();

    const axis = secondAxisOf(kind);
    if (headIds && headIds.length > 0 && !axis) {
      return fail(`This kind of design is mapped to ${axisWords(kind).many} only.`);
    }

    // What the design will hold on the second axis once this save lands: the
    // posted set, or — for a caller that did not mention it — what it holds
    // now. The overlap rule has to judge the whole claim, not half of it.
    const claimedHeads =
      headIds ?? (axis ? ((await secondAxisMap(kind, [templateId])).get(templateId) ?? []) : []);

    /*
      The mapping TYPE hardens once money has been taken on the design (0557).

      Enforced here and not only in the dialog, for the ordinary reason: the
      dialog greys the other two answers out, and a payload is whatever was
      posted. Refused with the sentence the screen would have shown, rather
      than a constraint error, because the school has done nothing wrong — it
      asked for something the register will not allow.

      Only the TYPE. The classes and heads INSIDE it stay editable: a school
      that opens a new section has to be able to put it on the book it already
      collects on, and nothing about that re-describes a receipt already
      issued — the design it names does not change.
    */
    if (kind === 'receipt' && headIds) {
      const nowType = deriveMappingType(
        (await primaryAxisMap(kind, [templateId])).get(templateId) ?? [],
        (await secondAxisMap(kind, [templateId])).get(templateId) ?? [],
      );
      const nextType = deriveMappingType(classIds, headIds);

      if (nowType && nextType && nowType !== nextType) {
        const { count } = await supabase
          .from('fee_receipts')
          .select('id', { count: 'exact', head: true })
          .eq('template_id', templateId);

        if ((count ?? 0) > 0) {
          return fail(
            `Receipts have already been issued from this design, so how it is addressed cannot change — the register would stop describing what was handed over. Switch this design off and map a new one instead.`,
          );
        }
      }
    }

    if (kind === 'receipt') {
      const unaddressed = await unaddressedBesideAnother(templateId, classIds, claimedHeads);
      if (unaddressed) return fail(unaddressed);
    }

    const identity = await claimIdentity(templateId);
    // A missing identity is a design that is switched off — no claim of its
    // own, so nothing to be in anybody's way.
    if (identity) {
      const clash = await findMappingClash({
        templateId,
        ...identity,
        classIds,
        headIds: claimedHeads,
      });
      if (clash) return fail(clash);
    }

    /*
      `classIds` carries whichever the kind's primary axis is: class ids for
      every gallery but the staff identity card, department ids for that one
      (0533). The name is the payload's, kept because eight callers and the
      dialog post under it; `writePrimaryAxis` decides the table from the kind
      rather than from anything the client says, so a department id can never
      be inserted into `class_id` by a caller that thinks it knows better.
    */
    const mapped = await writePrimaryAxis(kind, session.schoolId, templateId, classIds);
    if (mapped) return failed(mapped, { action: 'setTemplateMapping' });

    if (HEAD_MAPPED_KINDS.includes(kind) && headIds) {
      const { error: clearHeads } = await supabase
        .from('document_template_heads')
        .delete()
        .eq('template_id', templateId);
      if (clearHeads) return failed(clearHeads, { action: 'setTemplateMapping' });

      if (headIds.length > 0) {
        const { error } = await supabase.from('document_template_heads').insert(
          headIds.map((feeTypeId) => ({
            school_id: session.schoolId,
            template_id: templateId,
            fee_type_id: feeTypeId,
          })),
        );
        if (error) return failed(error, { action: 'setTemplateMapping' });
      }
    }

    if (kind === 'admission_receipt' && headIds) {
      const { error: clearFees } = await supabase
        .from('document_template_application_fees')
        .delete()
        .eq('template_id', templateId);
      if (clearFees) return failed(clearFees, { action: 'setTemplateMapping' });

      if (headIds.length > 0) {
        const { error } = await supabase.from('document_template_application_fees').insert(
          headIds.map((applicationFeeId) => ({
            school_id: session.schoolId,
            template_id: templateId,
            application_fee_id: applicationFeeId,
          })),
        );
        if (error) return failed(error, { action: 'setTemplateMapping' });
      }
    }

    for (const path of TEMPLATE_PATHS) revalidatePath(path);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'setTemplateMapping' });
  }
}

/**
 * Put one design on one named numbering run, from the design's own gallery.
 *
 * ── Why this is not a `number_series_targets` write ─────────────────────────
 * That table is read and written under `settings`, and the person who designs
 * a bonafide certificate holds `admission_forms`. Before this, the only way to
 * say which register a new design was filed in was to ask an administrator to
 * open a different screen — so in practice nobody said, and every design took
 * its numbers from the default run whether or not that was the school's
 * intention. `set_template_series` (0101) writes exactly the row the numbering
 * screen writes, after re-checking the grant this design's own gallery answers
 * to.
 */
export async function setTemplateSeries(input: unknown): Promise<ActionResult<null>> {
  const parsed = templateSeriesSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const kind = await kindOf(parsed.data.templateId);
    // Checked here as well as in the function. The database refuses a caller
    // without the grant; this refuses one whose SESSION has gone stale, and
    // gives the same sentence every other action on this screen gives.
    await requirePage(PAGE_FOR_KIND[kind], 'edit');

    if (parsed.data.seriesId && SEQUENCE_OWNED_KINDS.includes(kind)) {
      return fail('This kind of design takes its numbers from the fee series it names, not from a run.');
    }

    const supabase = await createClient();
    const { error } = await supabase.rpc('set_template_series', {
      p_template_id: parsed.data.templateId,
      p_series_id: parsed.data.seriesId,
    });
    if (error) return failed(error, { action: 'setTemplateSeries' });

    for (const path of TEMPLATE_PATHS) revalidatePath(path);
    // The numbering screen lists what each run claims, and it has just changed.
    revalidatePath('/settings/numbering');
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'setTemplateSeries' });
  }
}

/* ------------------------------- Merge fields ---------------------------- */

// `settings` since 0242: the variable list is school-wide configuration, and
// its row-level rules were moved to the same grant. A page key here that
// disagreed with the table's policies would pass the action's own check and
// then be refused by the database, which reads as a save that does nothing.
const mergeFieldCrud = createCrudActions({
  table: 'template_merge_fields',
  page: 'settings',
  schema: mergeFieldSchema,
  revalidate: ['/settings/template-variables', ...TEMPLATE_PATHS],
  label: 'merge field',
});

export async function createMergeField(input: unknown) {
  return mergeFieldCrud.create(input);
}

export async function updateMergeField(id: string, input: unknown) {
  return mergeFieldCrud.update(id, input);
}

export async function deleteMergeField(id: string) {
  return mergeFieldCrud.remove(id);
}

/* ------------------------------ Student letters -------------------------- */

/**
 * Record that a letter was generated for a student, assigning a class-wise
 * number. Returns the number so the caller can print it on the document.
 */
export async function recordStudentLetter(
  input: unknown,
): Promise<ActionResult<{ letterNo: string }>> {
  const parsed = recordLetterSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('student_letters', 'edit');
    const supabase = await createClient();

    const [{ data: student }, { data: template }] = await Promise.all([
      supabase
        .from('students')
        .select('class_name')
        .eq('id', parsed.data.studentId)
        .maybeSingle(),
      supabase
        .from('document_templates')
        .select('name')
        .eq('id', parsed.data.templateId)
        .maybeSingle(),
    ]);

    if (!student || !template) return fail('The student or template no longer exists.');

    const { data: letterNo, error: numberError } = await supabase.rpc('next_letter_no', {
      p_school_id: session.schoolId,
      p_template_name: template.name,
      p_class_name: student.class_name ?? '',
    });
    if (numberError) return failed(numberError, { action: 'recordStudentLetter' });

    const { error } = await supabase.from('student_letters').insert({
      school_id: session.schoolId,
      student_id: parsed.data.studentId,
      template_id: parsed.data.templateId,
      template_name: template.name,
      class_name: student.class_name,
      letter_no: letterNo,
      created_by: session.userId,
    });

    if (error) return failed(error, { action: 'recordStudentLetter' });

    revalidatePath('/students/letters');
    return ok({ letterNo: letterNo as string });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'recordStudentLetter' });
  }
}

/**
 * Create a fee certificate from its starter design.
 *
 * The generic "New template" dialog makes an empty row and drops the author
 * into a blank editor, which for a certificate means writing a legal-sounding
 * paragraph from nothing. There is exactly one sensible starting layout per
 * certificate — a heading, the student's details, a table, a total in words, a
 * signature — so this creates it and hands back the id to open.
 *
 * Sanitised on the way in even though the HTML is ours: what reaches an action
 * is whatever was posted to it, and the starter is a default the client may
 * ignore.
 */
export async function createCertificateTemplate(
  /**
   * Every kind that ships a starter design.
   *
   * Not `TemplateKind`: an admission form and a fee receipt have no single
   * sensible opening layout, so listing them here would offer a button that
   * cannot be built. The two staff kinds joined the list when they got starters
   * of their own — `PAGE_FOR_KIND` has always known which grant they answer to,
   * so widening this is the whole change.
   */
  kind:
    | 'fee_paid_certificate'
    | 'fee_due_certificate'
    | 'fee_challan'
    | 'fee_cancellation_note'
    | 'fee_refund_voucher'
    | 'fee_wallet_receipt'
    | 'transfer_certificate'
    | 'id_card'
    | 'report_card'
    | 'letter'
    | 'staff_letter'
    | 'staff_id_card',
  name: string,
  html: string,
): Promise<ActionResult<{ id: string }>> {
  try {
    /*
     * The gate follows the kind, not this function.
     *
     * It asked for `fees` outright — the exact bug PAGE_FOR_KIND was introduced
     * to end, left behind in the one action that predates it. A transfer
     * certificate, an identity card and a letter are not fee documents: their
     * galleries correctly ask for `admission_forms` and `student_letters`, so
     * whoever a school has actually granted the design of its certificates to
     * could open the screen, see "Start from a design", press it, and be
     * refused — while a bursar who had never been given a certificate could
     * create one.
     */
    const session = await requirePage(PAGE_FOR_KIND[kind], 'edit');
    const supabase = await createClient();

    // A second certificate of the same name would collide on
    // (school, kind, name); numbering the copy is friendlier than refusing.
    const { data: existing } = await supabase
      .from('document_templates')
      .select('name')
      .eq('kind', kind);

    const taken = new Set((existing ?? []).map((row) => row.name));
    let free = name;
    for (let n = 2; taken.has(free) && n < 50; n += 1) free = `${name} ${n}`;

    const { data, error } = await supabase
      .from('document_templates')
      .insert({
        school_id: session.schoolId,
        kind,
        name: free,
        page_size: 'A4',
        html: sanitizeTemplateHtml(html),
        is_active: true,
      })
      .select('id')
      .single();

    if (error) return failed(error, { action: 'createCertificateTemplate' });

    for (const path of TEMPLATE_PATHS) revalidatePath(path);
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createCertificateTemplate' });
  }
}

/* -------------------------------------------------------------------------- */
/* Report card claims — who else already serves this                          */
/* -------------------------------------------------------------------------- */

export interface ClaimClash {
  rivalId: string;
  rivalName: string;
  /** The classes BOTH designs would serve — the actual collision. */
  sharedClassNames: string[];
  sharedClassIds: string[];
  /** What the rival is pinned to, for the sentence naming the occasion. */
  rivalTermName: string | null;
  rivalExamName: string | null;
  /** Whether the rival claims every class, which decides how it can be freed. */
  rivalClaimsEveryClass: boolean;
}

/**
 * Who else already serves what this card is about to claim.
 *
 * ── Why a preflight and not just the refusal ──────────────────────────────
 * `findMappingClash` already refuses an overlapping claim, and it returns a
 * SENTENCE — one sentence, about the first rival, naming one shared class. For
 * the commonest real case that is not enough to act on: a general "Report Card"
 * claiming every class collides with a pinned one, the refusal names a class
 * the person did not choose, and the way out (narrow the OTHER card) is not
 * something the sentence can offer.
 *
 * So the dialog asks first, gets every rival and every class they actually
 * share, and can then show the collision as a list and offer to free it. The
 * refusal stays exactly where it is as the backstop — this is a courtesy in
 * front of it, not a replacement for it, and an attacker skipping it still
 * meets the rule.
 */
export async function reportCardClaimClashes(
  templateId: string,
  claim: {
    classIds: string[];
    termId: string | null;
    examId: string | null;
    /** 0575 — the sets the dialog is about to save. Empty means every. */
    termIds?: string[];
    examIds?: string[];
  },
): Promise<ActionResult<{ clashes: ClaimClash[] }>> {
  try {
    await requirePage('admission_forms');
    const supabase = await createClient();

    const [{ data: rivals }, { data: allClasses }] = await Promise.all([
      supabase
        .from('document_templates')
        .select('id, name, term_id, exam_id')
        .eq('kind', 'report_card')
        .eq('is_active', true)
        .order('name'),
      supabase.from('classes').select('id, name').order('name'),
    ]);

    const others = (rivals ?? []).filter((row) => row.id !== templateId);
    if (others.length === 0) return ok({ clashes: [] });

    const nameOfClass = new Map((allClasses ?? []).map((row) => [row.id, row.name]));
    const [classesOf, rivalClaims] = await Promise.all([
      primaryAxisMap('report_card', others.map((row) => row.id)),
      // 0575 — each rival's real occasion sets, not the scalar mirror.
      loadCardClaims(supabase, others.map((row) => row.id)),
    ]);

    /*
      The same term lookup `findMappingClash` does, and for the same reason: a
      design pinned to an assessment answers for THAT assessment's term, so a
      Term I card and an Annual Examination card are different occasions and
      must not be reported as a clash.
    */
    const examIds = [
      ...new Set(
        [
          claim.examId,
          ...(claim.examIds ?? []),
          ...others.map((row) => row.exam_id),
          ...others.flatMap((row) => rivalClaims.examsOf.get(row.id) ?? []),
        ].filter((id): id is string => !!id),
      ),
    ];
    const { data: exams } = examIds.length
      ? await supabase.from('exams').select('id, name, term_id').in('id', examIds)
      : { data: [] };
    const termOfExam = new Map((exams ?? []).map((row) => [row.id, row.term_id ?? null]));
    const nameOfExam = new Map((exams ?? []).map((row) => [row.id, row.name]));

    const termIds = [
      ...new Set(
        [
          ...others.map((row) => row.term_id),
          ...others.flatMap((row) => rivalClaims.termsOf.get(row.id) ?? []),
        ].filter((id): id is string => !!id),
      ),
    ];
    const { data: terms } = termIds.length
      ? await supabase.from('terms').select('id, name').in('id', termIds)
      : { data: [] };
    const nameOfTerm = new Map((terms ?? []).map((row) => [row.id, row.name]));

    const found = findClaimConflicts(
      'report_card',
      {
        classIds: claim.classIds,
        headIds: [],
        termId: claim.termId,
        examId: claim.examId,
        termIds: claim.termIds,
        examIds: claim.examIds,
      },
      others.map((row) => ({
        id: row.id,
        name: row.name,
        classIds: classesOf.get(row.id) ?? [],
        headIds: [],
        termId: row.term_id ?? null,
        examId: row.exam_id ?? null,
        termIds: rivalClaims.termsOf.get(row.id) ?? undefined,
        examIds: rivalClaims.examsOf.get(row.id) ?? undefined,
      })),
      termOfExam,
    );

    const everyClassId = (allClasses ?? []).map((row) => row.id);

    const clashes: ClaimClash[] = found.map((conflict) => {
      const rivalClasses = classesOf.get(conflict.rival.id) ?? [];
      /*
        An empty class list means EVERY class — so the shared set is whatever
        this card is claiming, and if this card claims everything too, it is
        every class in the school. Spelling that out is the whole point: the
        old sentence named one class and left the reader to guess the rest.
      */
      const mine = claim.classIds.length > 0 ? claim.classIds : everyClassId;
      const theirs = rivalClasses.length > 0 ? rivalClasses : everyClassId;
      const sharedClassIds = mine.filter((id) => theirs.includes(id));

      return {
        rivalId: conflict.rival.id,
        rivalName: conflict.rival.name,
        sharedClassIds,
        sharedClassNames: sharedClassIds.map((id) => nameOfClass.get(id) ?? 'Class'),
        rivalTermName:
          (conflict.rival.termIds ?? (conflict.rival.termId ? [conflict.rival.termId] : []))
            .map((id) => nameOfTerm.get(id) ?? 'a term')
            .join(', ') || null,
        rivalExamName:
          (conflict.rival.examIds ?? (conflict.rival.examId ? [conflict.rival.examId] : []))
            .map((id) => nameOfExam.get(id) ?? 'an assessment')
            .join(', ') || null,
        rivalClaimsEveryClass: rivalClasses.length === 0,
      };
    });

    return ok({ clashes });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'reportCardClaimClashes' });
  }
}

/**
 * Take some classes off another design, so this one can claim them.
 *
 * ── Why "remove the classes" is not always removal ────────────────────────
 * An empty class list means EVERY class, so a card claiming everything cannot
 * be narrowed by deleting rows — deleting its last row would widen it back to
 * everything. Two cases, and the dialog says which one it is doing:
 *
 *   the rival names its classes — the shared ones are deleted, and if that
 *   would empty the list the rival is switched OFF instead, because an empty
 *   list is not "no classes", it is all of them.
 *
 *   the rival names none (it claims every class) — it is given an explicit
 *   list of every class EXCEPT the ones being taken, which is the only way to
 *   narrow it. If nothing would be left, it is switched off.
 */
export async function releaseReportCardClasses(
  rivalId: string,
  classIds: string[],
): Promise<ActionResult<{ switchedOff: boolean }>> {
  try {
    const session = await requirePage('admission_forms', 'edit');
    const supabase = await createClient();

    const { data: rival } = await supabase
      .from('document_templates')
      .select('id, name, kind')
      .eq('id', rivalId)
      .maybeSingle();
    if (!rival || rival.kind !== 'report_card') return fail('That design no longer exists.');

    const { data: owned } = await supabase
      .from('document_template_classes')
      .select('class_id')
      .eq('template_id', rivalId);

    const taking = new Set(classIds);
    let keep: string[];

    if ((owned ?? []).length > 0) {
      keep = (owned ?? []).map((row) => row.class_id).filter((id) => !taking.has(id));
    } else {
      const { data: all } = await supabase.from('classes').select('id');
      keep = (all ?? []).map((row) => row.id).filter((id) => !taking.has(id));
    }

    // Nothing left to serve — and an empty list would mean EVERY class, which
    // is the opposite of what was asked for. Switched off instead.
    if (keep.length === 0) {
      const { error } = await supabase
        .from('document_templates')
        .update({ is_active: false })
        .eq('id', rivalId);
      if (error) return failed(error, { action: 'releaseReportCardClasses' });
      for (const path of TEMPLATE_PATHS) revalidatePath(path);
      revalidatePath('/settings/report-card/mapping');
      return ok({ switchedOff: true });
    }

    const { error: cleared } = await supabase
      .from('document_template_classes')
      .delete()
      .eq('template_id', rivalId);
    if (cleared) return failed(cleared, { action: 'releaseReportCardClasses' });

    const { error } = await supabase.from('document_template_classes').insert(
      keep.map((classId) => ({
        template_id: rivalId,
        class_id: classId,
        school_id: session.schoolId,
      })),
    );
    if (error) return failed(error, { action: 'releaseReportCardClasses' });

    for (const path of TEMPLATE_PATHS) revalidatePath(path);
    revalidatePath('/settings/report-card/mapping');
    return ok({ switchedOff: false });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'releaseReportCardClasses' });
  }
}
