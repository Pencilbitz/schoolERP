import 'server-only';

import { getResolvedLayout } from '@/features/custom-fields/queries';
import { SERIES_FOR_TEMPLATE_KIND } from '@/features/numbering/catalogue';
import { listLibraryForKind } from '@/features/platform/template-library/queries';
import { formatCurrency } from '@/lib/format';
import { requireTenant } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { TemplateKind } from '@/types/database';
import { inFeeYear } from '@/features/fees/year-scope';
import { primaryAxisOf } from '@/features/templates/primary-axis';
import { getAcademicYear } from '@/lib/academic-year';

/**
 * How the designs in one gallery are numbered.
 *
 * ── Why the gallery says this at all ────────────────────────────────────────
 * The numbering screen decides what a certificate number looks like; the
 * designer decides where on the paper it appears. Until now neither screen
 * mentioned the other, so the number was configured by somebody who could not
 * see which documents it affected, and the token was typed — or not typed — by
 * somebody with no way to know a series existed. A design carrying no token
 * still consumed a number, silently, and printed nothing to show for it.
 *
 * So each gallery carries the mapping: which series, what it will produce next,
 * and the one word to put in the design.
 */
export interface TemplateNumbering {
  /** The series' name, as the numbering screen calls it. */
  label: string;
  /** The `{{token}}` that carries the number, or null if nothing prints it. */
  token: string | null;
  /** Template id → the next number a document from that design will carry. */
  previews: Record<string, string>;
  /**
   * The named runs a design of this kind may be put on, in the order the
   * allocator tries them.
   *
   * Empty where the school has added none, which is most schools: a document
   * type has one run until somebody splits it, and the picker then says so
   * rather than offering a choice of one.
   */
  runs: TemplateSeriesRun[];
  /** Template id → the named run that claims it. Absent means the default run. */
  claimedBy: Record<string, { id: string; name: string }>;
  /**
   * Whether the run is a design's OWN choice.
   *
   * False for receipts and challans, whose template names a fee number sequence
   * (0059, 0062) that wins over anything here — offering a second picker would
   * be offering a setting that loses. Those two are pointed at their sequence
   * from Fees → Autonumbering, and the gallery says so.
   */
  mappable: boolean;
  /**
   * True when the previews are examples rather than promises — a series with a
   * run per design and class has no single next number, so the screen shows one
   * run and says which.
   */
  sampled: boolean;
  /** Which run the examples are of, in words. */
  sampleScope: string | null;
  /** The noun for that scope — "class", "department" — or null. */
  sampleNoun: string | null;
  note: string | null;
}

/** One named run, as the design's own gallery offers it. */
export interface TemplateSeriesRun {
  id: string;
  name: string;
  /** What this run would produce for the design being looked at. */
  preview: string | null;
  /** How many other things it claims — designs, classes, fee heads, categories. */
  claims: number;
}

/**
 * The kinds whose numbering is settled by their own template row rather than by
 * a number series: a receipt and a challan each name a fee number sequence, and
 * that sequence wins. See `next_fee_receipt_no` (0059) and `next_challan_no`
 * (0062), and the note on the receipt entry in the numbering catalogue.
 */
const SEQUENCE_OWNED: TemplateKind[] = ['receipt', 'fee_challan'];

/**
 * The kinds mapped to fee heads as well as to classes — the same list
 * `setTemplateMapping` writes through, kept in step with it by name.
 */
const HEAD_MAPPED_KINDS: TemplateKind[] = [
  'receipt',
  'fee_paid_certificate',
  'fee_due_certificate',
];

/** Templates of one kind, with their class (and, for receipts, fee-head) mapping and numbering resolved. */
export async function getTemplates(kind: TemplateKind) {
  const supabase = await createClient();

  /**
   * Fee heads are read for the three designs a school issues per head.
   *
   * The receipt was the first and for a while the only one, so this used to be
   * `kind === 'receipt'`. The two fee certificates were added because the
   * question is the same one: a school that prints a Transport receipt on its
   * own design prints the Transport certificate on one too, and until now the
   * certificate gallery could only be told a class.
   *
   * Everything else stays out. An admission-forms gallery asking for this
   * would be two queries answering nothing, on a table its readers may not even
   * be allowed to see — and a challan covers every head at once by
   * construction, so a head-mapped challan could never be reached.
   */
  const wantsHeads = HEAD_MAPPED_KINDS.includes(kind);

  /**
   * The admission counter's own second axis (0235).
   *
   * Read here rather than folded into `wantsHeads`, because the two mappings
   * point at different tables: a fee HEAD is a row in the annual structure a
   * student is billed from, and an application fee is money taken before any
   * student exists. The gallery renders them through the same prop because the
   * question is the same shape — "which of these is this design for?" — but the
   * rows and the write are each their own.
   *
   * The amount comes back with the name so the mapping dialog can say what a
   * fee actually costs, which is the difference between ticking "Prospectus"
   * and ticking the right Prospectus.
   */
  const wantsApplicationFees = kind === 'admission_receipt';

  /**
   * What "who is this for?" means for this kind (0533).
   *
   * A staff identity card is mapped to DEPARTMENTS; everything else to classes.
   * The two reads are shaped identically — an ordered list of `{ id, name }`
   * and a `template_id → id[]` map — so the gallery below, and the gallery
   * component itself, are told which noun to print rather than which table was
   * read. See `primary-axis`.
   */
  const axis = primaryAxisOf(kind);
  const byDepartment = axis === 'department';

  const [{ data: templates }, { data: scopeRows }, { data: mappings }, { data: heads }, { data: headMaps }] =
    await Promise.all([
      supabase
        .from('document_templates')
        .select('*')
        .eq('kind', kind)
        .order('name'),
      byDepartment
        ? supabase.from('departments').select('id, name').order('name')
        : supabase.from('classes').select('id, name').order('sort_order').order('name'),
      byDepartment
        ? supabase.from('document_template_departments').select('template_id, department_id')
        : supabase.from('document_template_classes').select('template_id, class_id'),
      wantsHeads
        ? inFeeYear(
            supabase.from('fee_types').select('id, name').is('archived_at', null),
            (await getAcademicYear()).selected?.id ?? null,
          )
            .order('sort_order')
            .order('name')
        : Promise.resolve({ data: null }),
      wantsHeads
        ? supabase.from('document_template_heads').select('template_id, fee_type_id')
        : Promise.resolve({ data: null }),
    ]);

  // Fetched after the group above rather than inside it: it is one extra round
  // trip on exactly one gallery out of twelve, and folding it in would have
  // every other gallery carrying two more `Promise.resolve(null)` placeholders.
  const [{ data: appFees }, { data: appFeeMaps }, { data: appFeeClasses }] = wantsApplicationFees
    ? await Promise.all([
        supabase
          .from('application_fees')
          .select('id, name, amount, academic_session_id, collect_at_stage')
          .order('amount', { ascending: false }),
        supabase
          .from('document_template_application_fees')
          .select('template_id, application_fee_id'),
        supabase.from('application_fee_classes').select('application_fee_id, class_id'),
      ])
    : [{ data: null }, { data: null }, { data: null }];

  const classes = scopeRows ?? [];

  const mappedClasses: Record<string, string[]> = {};
  for (const row of mappings ?? []) {
    (mappedClasses[row.template_id] ??= []).push(
      'class_id' in row ? row.class_id : row.department_id,
    );
  }

  const mappedHeads: Record<string, string[]> = {};
  for (const row of headMaps ?? []) {
    (mappedHeads[row.template_id] ??= []).push(row.fee_type_id);
  }

  /*
    Which designs have already had money taken on them (0557).

    Only receipts: `fee_receipts.template_id` is the one place a document
    records which design issued it, and it is the only fee document that is
    ISSUED against a payment. A certificate is reprinted from whatever design
    is current, so "this one has been used" carries no obligation there.

    Read as the ids that appear, not as a count — the rule this feeds asks a
    yes/no question and a count would invite a screen to print a number that
    means less than it looks: a receipt whose design was resolved at insert is
    not necessarily one anybody kept.
  */
  const issuedBy: Record<string, boolean> = {};
  if (kind === 'receipt' && (templates ?? []).length > 0) {
    const { data: issuedRows } = await supabase
      .from('fee_receipts')
      .select('template_id')
      .in(
        'template_id',
        (templates ?? []).map((row) => row.id),
      );
    for (const row of issuedRows ?? []) {
      if (row.template_id) issuedBy[row.template_id] = true;
    }
  }

  for (const row of appFeeMaps ?? []) {
    (mappedHeads[row.template_id] ??= []).push(row.application_fee_id);
  }

  // Which classes each fee covers, so the dialog can say "₹500 · Nursery, LKG"
  // beside the tick — or "every class", which is what NO rows means (0233).
  const classesByFee: Record<string, string[]> = {};
  const classNameById = new Map(classes.map((row) => [row.id, row.name]));
  for (const row of appFeeClasses ?? []) {
    const name = classNameById.get(row.class_id);
    if (name) (classesByFee[row.application_fee_id] ??= []).push(name);
  }

  const applicationFeeOptions = (appFees ?? []).map((fee) => {
    const covered = classesByFee[fee.id] ?? [];
    return {
      id: fee.id,
      name: fee.name?.trim() || 'Application fee',
      hint: [
        formatCurrency(fee.amount),
        covered.length === 0 ? 'every class' : covered.join(', '),
      ].join(' · '),
    };
  });

  /**
   * The ready-made designs for this gallery, and the name to render them under.
   *
   * Fetched here rather than by each of the twelve pages, so a gallery gets the
   * library by existing rather than by remembering to ask — the version of this
   * that passed a prop from each page is the version where the eleventh gallery
   * silently has no library and nobody notices for a release.
   *
   * `listLibraryForKind` uses the tenant client, so the read policy from 0240
   * decides what comes back: published designs only, never the console's drafts.
   */
  const [library, session] = await Promise.all([listLibraryForKind(kind), requireTenant()]);

  return {
    templates: templates ?? [],
    /**
     * The PRIMARY axis's rows — classes, or departments for a staff design.
     *
     * Still called `classes` because eight galleries and the whole of
     * `TemplatesManager` address it by that name and classes are what it holds
     * for every one of them but the staff card. `scopeAxis` beside it says
     * which it actually is, and every sentence on screen is built from that.
     */
    classes,
    mappedClasses,
    library,
    schoolName: session.school.name,
    heads: wantsApplicationFees ? applicationFeeOptions : (heads ?? []),
    mappedHeads,
    /**
     * What the second axis is called on this gallery. The receipt gallery maps
     * to fee heads and the admission one to named application fees — the same
     * control, two different lists, and the dialog should not have to guess
     * which from the shape of the rows.
     */
    headsAxis: wantsApplicationFees ? ('application_fee' as const) : ('fee_type' as const),
    /**
     * Designs that have already issued a receipt, so the dialog knows whose
     * mapping TYPE has hardened. Empty for every kind but the receipt.
     */
    issuedBy,
    numbering: await loadTemplateNumbering(kind, templates ?? []),
  };
}

/**
 * The next number each design in a gallery will produce.
 *
 * ── Why the design's name is always passed ──────────────────────────────────
 * Whether a series runs one counter or one per design is the school's setting,
 * held on `number_series`, and that table is read under `settings` — a grant
 * the person looking at the letter gallery need not hold. Rather than read the
 * scope and decide here, the design's name and a sample class go to
 * `preview_series_no` every time: it applies the school's own scope when it
 * builds the counter key, and ignores both arguments for a whole-school series.
 * One rule, in the database, exactly as 0089 arranged it.
 */
async function loadTemplateNumbering(
  kind: TemplateKind,
  templates: { id: string; name: string }[],
): Promise<TemplateNumbering | null> {
  const definition = SERIES_FOR_TEMPLATE_KIND[kind];
  if (!definition) return null;

  const supabase = await createClient();
  const { schoolId } = await requireTenant();

  // Whether the number below is a promise or an example.
  //
  // A document numbered per class has no single next number, and since 0094 a
  // school may add several named runs to any document type — in which case the
  // gallery is showing the run that claims a design with no class, fee head or
  // family in hand, which is a plausible document rather than the only one. So
  // an example wherever the school can split the run at all, which is exactly
  // the documents whose issuing path supplies something to split it by.
  const sampled = definition.dimensions.length > 0;
  const sampleClass = definition.dimensions.includes('class')
    ? (definition.sample?.scoped ?? null)
    : null;

  const mappable = !SEQUENCE_OWNED.includes(kind);

  const [entries, runs, claims] = await Promise.all([
    Promise.all(
      templates.map(async (template) => {
        // All eight arguments, and the design's id among them.
        //
        // The four-argument overload passes null for `p_template_id`, which
        // means a run that claims THIS design is not resolved and the gallery
        // shows the default run's next number under a design the school has
        // deliberately put somewhere else. Since 0094 that is the difference
        // between a promise and a wrong one — see the note on `next_series_no`
        // about supplying all four or none.
        const { data } = await supabase.rpc('preview_series_no', {
          p_school_id: schoolId,
          p_doc_type: definition.key,
          p_template: template.name,
          p_class: sampleClass,
          p_fee_type: null,
          p_fee_category: null,
          p_template_id: template.id,
          p_class_id: null,
        });
        return [template.id, (data as string | null) ?? ''] as const;
      }),
    ),
    mappable
      ? supabase.rpc('template_number_runs', { p_school_id: schoolId, p_kind: kind })
      : Promise.resolve({ data: null }),
    mappable
      ? supabase.rpc('template_number_claims', { p_school_id: schoolId, p_kind: kind })
      : Promise.resolve({ data: null }),
  ]);

  const claimedBy: Record<string, { id: string; name: string }> = {};
  for (const row of claims.data ?? []) {
    claimedBy[row.template_id] = { id: row.series_id, name: row.series_name };
  }

  return {
    label: definition.label,
    token: definition.token,
    previews: Object.fromEntries(entries),
    runs: (runs.data ?? []).map((run) => ({
      id: run.id,
      name: run.name,
      preview: run.preview,
      claims: run.claims,
    })),
    claimedBy,
    mappable,
    sampled,
    sampleScope: sampleClass,
    // The word the sentence puts in front of the scope name — see the note on
    // `sample.noun`. Null where the catalogue does not give one, in which case
    // the scope is named on its own exactly as before.
    sampleNoun: sampleClass ? (definition.sample?.noun ?? null) : null,
    note: definition.note ?? null,
  };
}

/** A template plus everything the designer needs around it. */
export async function getTemplateForDesigner(id: string) {
  const supabase = await createClient();

  const { data: template } = await supabase
    .from('document_templates')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (!template) return null;

  const [{ data: mergeFields }, { data: versions }] = await Promise.all([
    supabase
      .from('template_merge_fields')
      .select('*')
      .order('category')
      .order('sort_order'),
    supabase
      .from('document_template_versions')
      /*
        `*`, and ordered in JS below, rather than naming `version_no` here.

        PostgREST fails the WHOLE query when a selected or ordered column does
        not exist, so naming it would turn every designer page into a 500 on
        any tenant that has not yet run 0366 — the schema change taking the
        screen down instead of the feature simply being absent.
      */
      .select('*')
      .eq('template_id', id)
      .order('created_at', { ascending: false })
      .limit(20),
  ]);

  /*
    Newest first, by NUMBER when there is one. Two snapshots taken in the same
    transaction share a timestamp, so the date alone put the same two rows in a
    different order on different loads — and a version list that reorders
    itself is one a school cannot refer to.
  */
  const ordered = [...(versions ?? [])].sort((a, b) => {
    const left = (a as { version_no?: number | null }).version_no;
    const right = (b as { version_no?: number | null }).version_no;
    if (typeof left === 'number' && typeof right === 'number') return right - left;
    return String(b.created_at).localeCompare(String(a.created_at));
  });

  /*
    An admission design's palette is the admission FORM, not the estate-wide
    merge vocabulary — see `admission-palette.ts` for why. Both stages are
    loaded because a design may serve either or both, and the two registry
    forms genuinely differ.

    Fetched only for the one kind that uses them: every other designer reads
    `template_merge_fields` and two more round trips on a fee challan would buy
    nothing. `getResolvedLayout` falls back to the shipped layout when the RPC
    fails, so a school that cannot reach its configuration still gets a palette.
  */
  const admissionForms =
    template.kind === 'admission'
      ? await Promise.all([
          getResolvedLayout('enquiry'),
          getResolvedLayout('application'),
        ])
      : null;

  return {
    template,
    mergeFields: mergeFields ?? [],
    versions: ordered,
    admissionForms: admissionForms
      ? { enquiry: admissionForms[0], application: admissionForms[1] }
      : null,
  };
}
