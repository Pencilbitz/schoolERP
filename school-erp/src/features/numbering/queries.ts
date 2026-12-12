import 'server-only';

import {
  SERIES_CATALOGUE,
  type SeriesDefinition,
} from '@/features/numbering/catalogue';
import { TEMPLATE_GALLERY } from '@/features/templates/routes';
import { createClient } from '@/lib/supabase/server';
import type {
  NumberSeriesDimension,
  NumberSeriesDocType,
  NumberSeriesRow,
  NumberSeriesTargetKind,
  TemplateKind,
} from '@/types/database';

/**
 * One run: what it is called, how it is built, which documents it claims, and
 * what it will produce next.
 *
 * ── Why a run and not a series ──────────────────────────────────────────────
 * 0089 had one configuration per document type and the two words meant the same
 * thing. Since 0094 a document type holds several, so "series" is the card and
 * "run" is a row inside it — which is also the word the office uses when it
 * says the transport desk keeps its own run of receipt numbers.
 */
export interface SeriesRun {
  id: string | null;
  /** Null is the default run — the one nothing has to claim. */
  name: string | null;
  prefix: string;
  suffix: string;
  padding: number;
  /**
   * The next number, as a number. For a run counting once this is where that
   * counter is; for one counting many ways it is where each NEW counter
   * begins, because there is no single position to report.
   */
  next_number: number;
  dimensions: NumberSeriesDimension[];
  reset_period: NumberSeriesRow['reset_period'];
  sort_order: number;
  targets: { kind: NumberSeriesTargetKind; ref_id: string }[];
  /** Straight from the database, so the screen and the allocator cannot drift. */
  preview: string;
  /** True when the preview is of a sample document rather than a real one. */
  sampled: boolean;
  /**
   * True while this run exists only in the catalogue — the school has never
   * saved anything for this document type, and the numbers below are the
   * built-in shape. Saving it writes the first row.
   */
  builtIn: boolean;
}

export interface SeriesState {
  definition: SeriesDefinition;
  /** The default run first, then the named ones in the order they are tried. */
  runs: SeriesRun[];
  /** The designs this document type is printed from, for the mapping panel. */
  designs: { name: string; kind: string; href: string; inactive: boolean }[];
}

/** What a run can be pointed at. */
export interface TargetOption {
  kind: NumberSeriesTargetKind;
  id: string;
  name: string;
  /** For a design, which gallery it belongs to. */
  detail: string | null;
}

const DIMENSION_COLUMN: Record<NumberSeriesDimension, keyof NumberSeriesRow> = {
  template: 'by_template',
  class: 'by_class',
  fee_type: 'by_fee_type',
  fee_category: 'by_fee_category',
};

function dimensionsOf(row: NumberSeriesRow): NumberSeriesDimension[] {
  return (Object.keys(DIMENSION_COLUMN) as NumberSeriesDimension[]).filter(
    (dimension) => row[DIMENSION_COLUMN[dimension]] === true,
  );
}

/**
 * Every document's numbering, or only the ones asked for.
 *
 * `docTypes` is how the fee module's own numbering page reads the five fee
 * documents without paying for the other fourteen: each definition costs a
 * `preview_series_run` round trip per run, and a screen that shows five cards
 * has no use for the fourteen previews it would otherwise wait on.
 */
export async function loadNumberSeries(
  schoolId: string,
  docTypes?: readonly NumberSeriesDocType[],
): Promise<SeriesState[]> {
  const supabase = await createClient();
  const wanted = docTypes ? new Set<string>(docTypes) : null;

  const [{ data: configured }, { data: targets }, { data: counters }, { data: designs }] =
    await Promise.all([
      supabase.from('number_series').select('*').order('sort_order').order('name'),
      supabase.from('number_series_targets').select('series_id, kind, ref_id'),
      supabase.from('document_counters').select('series, next'),
      // Through the RPC rather than the table: this screen holds `settings` and
      // the designs are read under `admission_forms` or `fees`. See 0093.
      supabase.rpc('numbering_designs', { p_school_id: schoolId }),
    ]);

  const byType = new Map<string, NumberSeriesRow[]>();
  for (const row of configured ?? []) {
    byType.set(row.doc_type, [...(byType.get(row.doc_type) ?? []), row]);
  }

  const targetsBySeries = new Map<string, { kind: NumberSeriesTargetKind; ref_id: string }[]>();
  for (const row of targets ?? []) {
    targetsBySeries.set(row.series_id, [
      ...(targetsBySeries.get(row.series_id) ?? []),
      { kind: row.kind, ref_id: row.ref_id },
    ]);
  }

  const counterAt = new Map<string, number>((counters ?? []).map((row) => [row.series, row.next]));

  const designsByKind = new Map<string, { name: string; is_active: boolean }[]>();
  for (const row of designs ?? []) {
    designsByKind.set(row.kind, [...(designsByKind.get(row.kind) ?? []), row]);
  }

  return Promise.all(
    SERIES_CATALOGUE.filter((definition) => !wanted || wanted.has(definition.key)).map(async (definition) => {
      const rows = byType.get(definition.key) ?? [];
      const saved = await Promise.all(
        rows.map((row) => describeRun(supabase, definition, row, counterAt, targetsBySeries)),
      );

      // A document type the school has never touched still has a run: the one
      // `number_series_defaults` describes. Shown rather than hidden behind an
      // "Add" button, because it is what the school is numbering with right now.
      const hasDefault = rows.some((row) => row.name === null);
      const runs = hasDefault
        ? saved
        : [await builtInRun(supabase, schoolId, definition, counterAt), ...saved];

      return {
        definition,
        runs: runs.sort(orderRuns),
        designs: definition.templateKinds.flatMap((kind) =>
          (designsByKind.get(kind) ?? []).map((design) => ({
            name: design.name,
            kind,
            href: TEMPLATE_GALLERY[kind as TemplateKind],
            inactive: !design.is_active,
          })),
        ),
      };
    }),
  );
}

/** The default run first; then whichever named run the allocator tries first. */
function orderRuns(a: SeriesRun, b: SeriesRun): number {
  if (a.name === null) return -1;
  if (b.name === null) return 1;
  return a.sort_order - b.sort_order || a.name.localeCompare(b.name);
}

type Client = Awaited<ReturnType<typeof createClient>>;

async function describeRun(
  supabase: Client,
  definition: SeriesDefinition,
  row: NumberSeriesRow,
  counterAt: Map<string, number>,
  targetsBySeries: Map<string, { kind: NumberSeriesTargetKind; ref_id: string }[]>,
): Promise<SeriesRun> {
  const dimensions = dimensionsOf(row);
  const sampled = dimensions.length > 0;

  // Asked of the database, per run, so what the screen promises is what the
  // allocator will stamp. `preview_series_run` exists for exactly this: a run
  // being looked at on a settings screen has no document to be resolved from.
  const { data } = await supabase.rpc('preview_series_run', {
    p_series_id: row.id,
    p_template: dimensions.includes('template') ? (definition.sample?.template ?? null) : null,
    p_class: dimensions.includes('class') ? (definition.sample?.scoped ?? null) : null,
    p_fee_type: dimensions.includes('fee_type') ? 'Transport Fee' : null,
    p_fee_category: dimensions.includes('fee_category') ? 'RTE' : null,
  });

  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    suffix: row.suffix,
    padding: row.padding,
    next_number: dimensions.length === 0 ? counterKeyPosition(row, counterAt) : row.start_number,
    dimensions,
    reset_period: row.reset_period,
    sort_order: row.sort_order,
    targets: targetsBySeries.get(row.id) ?? [],
    preview: (data as string | null) ?? '',
    sampled,
    builtIn: false,
  };
}

/**
 * Where a run counting once has actually got to.
 *
 * Read from the counter rather than from `start_number`, which only says where
 * it began. The key is rebuilt here from the same three rules
 * `series_counter_key` uses for a run with no dimensions on — one case, no
 * state, and a round trip to learn it would be a round trip to reproduce a
 * string concatenation.
 */
function counterKeyPosition(row: NumberSeriesRow, counterAt: Map<string, number>): number {
  const key = `${row.doc_type}${row.name === null ? '' : `#${row.name}`}||`;
  return counterAt.get(key) ?? row.start_number;
}

/**
 * Where the built-in run stands, read out of the number it just previewed.
 *
 * ── Why it is not simply `start_number` ─────────────────────────────────────
 * A school with no counter row had none of this to say, so the screen printed
 * 1. Since 0505 the allocator starts a counter it is creating past whatever the
 * register has already issued — a school typing EMP0001 to EMP0014 into the box
 * by hand is offered EMP0015, not EMP0001 — and a "Next number: 1" printed
 * beside a preview of EMP0015 is a screen disagreeing with itself. Worse, the
 * save guard would then refuse the 1 the screen had just shown.
 *
 * Read out of the preview rather than asked for separately, because the preview
 * is already in hand and the alternative is another round trip per run on a
 * settings page. Only for a shape with no `{token}` in it: a token expands, so
 * the literal prefix is not the prefix that was printed — and those are exactly
 * the runs `series_highest_issued` declines to answer for, which leaves them at
 * `start_number` where they were.
 */
function positionFromPreview(
  preview: string,
  prefix: string,
  suffix: string,
): number | null {
  if (prefix.includes('{') || suffix.includes('{')) return null;
  if (!preview.startsWith(prefix) || !preview.endsWith(suffix)) return null;

  const digits = preview.slice(prefix.length, preview.length - (suffix.length || 0));
  return /^\d+$/.test(digits) ? Number(digits) : null;
}

/** The run a school has before it has configured anything. */
async function builtInRun(
  supabase: Client,
  schoolId: string,
  definition: SeriesDefinition,
  counterAt: Map<string, number>,
): Promise<SeriesRun> {
  const dimensions = definition.fallback.dimensions;
  const sampled = dimensions.length > 0;

  const { data } = await supabase.rpc('preview_series_no', {
    p_school_id: schoolId,
    p_doc_type: definition.key,
    p_template: sampled ? (definition.sample?.template ?? null) : null,
    p_class: sampled ? (definition.sample?.scoped ?? null) : null,
  });

  const preview = (data as string | null) ?? '';

  return {
    id: null,
    name: null,
    prefix: definition.fallback.prefix,
    suffix: definition.fallback.suffix,
    padding: definition.fallback.padding,
    // Where the built-in run has actually got to, not where it began. A school
    // opening this screen for the first time must see the number its next
    // receipt will carry, not 1 over a book that reached 400.
    next_number:
      dimensions.length === 0
        ? (counterAt.get(`${definition.key}||`) ??
          positionFromPreview(
            preview,
            definition.fallback.prefix,
            definition.fallback.suffix,
          ) ??
          1)
        : 1,
    dimensions,
    reset_period: definition.fallback.reset_period,
    sort_order: 0,
    targets: [],
    preview,
    sampled,
    builtIn: true,
  };
}

/** Everything a run may be pointed at, read past the grants that hide it. */
export async function loadTargetOptions(schoolId: string): Promise<TargetOption[]> {
  const supabase = await createClient();
  const { data } = await supabase.rpc('numbering_target_options', { p_school_id: schoolId });
  return (data ?? []).map((row) => ({
    kind: row.kind as NumberSeriesTargetKind,
    id: row.id,
    name: row.name,
    detail: row.detail,
  }));
}

/** The session the yearly runs are currently counting under, for the header. */
export async function loadSessionToken(schoolId: string): Promise<string> {
  const supabase = await createClient();
  const { data } = await supabase.rpc('school_session_token', { p_school_id: schoolId });
  return (data as string | null) ?? '';
}

export type { NumberSeriesDocType };
