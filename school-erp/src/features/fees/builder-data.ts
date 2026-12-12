import { collectionByHead } from '@/features/fees/collection-lock-data';
import { isLocked } from '@/features/fees/collection-lock';
import { headCategoryMap } from '@/features/fees/head-policy';
import type { ScheduleOption } from '@/features/fees/structure-grid';
import { inFeeYear } from '@/features/fees/year-scope';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type {
  FeeColour,
  FeeNature,
  FeeScheduleInstallmentRow,
  FeeScheduleRow,
  FeeStructureItemRow,
  FeeTypeRow,
  StudentFeeCategoryRow,
} from '@/types/database';

/**
 * Everything the price-list builder needs, read once.
 *
 * ── Why the whole map comes down rather than a query per answer ───────────
 * The builder is one screen on which a school picks seven classes, three
 * categories and six heads and watches the arithmetic settle — which classes
 * the choice actually reaches, which pairs it would overwrite, what each one
 * would come to. Every one of those is a fact about the maps, and asking the
 * server on each tick would make a form that is mostly ticking feel like a form
 * that is mostly waiting.
 *
 * It is not much: the maps are per session and a large school has fifteen
 * classes, eight categories and twenty heads. That is a few hundred ids.
 *
 * ── What is deliberately NOT a client decision ────────────────────────────
 * The locks. Which class-category-head pairs have taken money is read here and
 * sent down so the review can NAME them before anybody presses the button — but
 * the action re-reads it and refuses on its own, because a lock that was true
 * when the page loaded is not a lock at the moment of writing, and a bulk write
 * is exactly where that gap matters.
 */

export interface BuilderClass {
  id: string;
  name: string;
  /** Categories offered to this class this session. */
  categories: string[];
  /** Heads mapped to this class, adhoc excluded — they never join a structure. */
  heads: string[];
}

export interface BuilderCategory {
  id: string;
  name: string;
  code: string | null;
  colour: FeeColour;
}

export interface BuilderHead {
  id: string;
  name: string;
  code: string | null;
  colour: FeeColour;
  nature: FeeNature;
  /**
   * The categories this head names (0188). Empty means every category — which
   * is not the same as none, and getting it the wrong way round would offer a
   * price box for a head that can never be charged there.
   */
  categories: string[];
}

/** One class × category pair that already exists, and what state it is in. */
export interface BuilderPair {
  classId: string;
  categoryId: string;
  /** Heads with a line on them. An empty structure is a list somebody started. */
  priced: number;
  /** Heads with live receipts against them — the builder may never touch these. */
  locked: string[];
}

export async function loadStructureBuilder() {
  const session = await requirePage('fees');
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? '';

  const empty = {
    classes: [] as BuilderClass[],
    categories: [] as BuilderCategory[],
    heads: [] as BuilderHead[],
    schedules: [] as ScheduleOption[],
    pairs: [] as BuilderPair[],
    sessionName: year.selected?.name ?? null,
    canEdit: false,
  };

  if (!sessionId) return empty;

  const [
    { data: classRows },
    { data: categoryRows },
    { data: typeRows },
    { data: categoryMap },
    { data: typeMap },
    { data: headCategoryRows },
    { data: scheduleRows },
    { data: stopHeadRows },
  ] = await Promise.all([
    supabase
      .from('classes')
      .select('id, name')
      .eq('academic_session_id', sessionId)
      .order('sort_order')
      .order('name'),
    inFeeYear(
      supabase.from('student_fee_categories').select('*').is('archived_at', null),
      sessionId,
    ).order('name'),
    // Retired heads are left out entirely: a retired head bills nothing (0126),
    // so offering a price box for one invites a school to price something that
    // can never be charged.
    inFeeYear(supabase.from('fee_types').select('*').is('archived_at', null), sessionId)
      .order('sort_order')
      .order('name'),
    supabase
      .from('fee_category_classes')
      .select('category_id, class_id')
      .eq('academic_session_id', sessionId),
    supabase
      .from('fee_type_classes')
      .select('fee_type_id, class_id')
      .eq('academic_session_id', sessionId),
    supabase.from('fee_type_categories').select('fee_type_id, category_id'),
    supabase
      .from('fee_schedules')
      .select('*')
      .eq('academic_session_id', sessionId)
      .order('name'),
    supabase.from('transport_stops').select('fee_type_id').eq('school_id', session.schoolId),
  ]);

  /*
   * The heads behind bus stops are not priced here. A bus fare is set per stop
   * and per instalment under Transport → Fee, and the fee card and the dues
   * register skip a transport head on a price list — so a price box for one
   * would invite a school to type a figure that is never charged.
   */
  const transportHeads = new Set(
    ((stopHeadRows ?? []) as { fee_type_id: string | null }[])
      .map((row) => row.fee_type_id)
      .filter((id): id is string => Boolean(id)),
  );

  const scheduleIds = ((scheduleRows ?? []) as FeeScheduleRow[]).map((row) => row.id);
  const { data: installmentRows } =
    scheduleIds.length > 0
      ? await supabase
          .from('fee_schedule_installments')
          .select('id, schedule_id, name, due_start_date, due_end_date')
          .in('schedule_id', scheduleIds)
          .order('seq')
      : { data: null };

  const bySchedule = new Map<string, ScheduleOption['installments']>();
  for (const row of (installmentRows ?? []) as Pick<
    FeeScheduleInstallmentRow,
    'id' | 'schedule_id' | 'name' | 'due_start_date' | 'due_end_date'
  >[]) {
    const list = bySchedule.get(row.schedule_id) ?? [];
    list.push({
      id: row.id,
      name: row.name,
      due_start_date: row.due_start_date,
      due_end_date: row.due_end_date,
    });
    bySchedule.set(row.schedule_id, list);
  }

  const categoriesByClass = new Map<string, string[]>();
  for (const row of (categoryMap ?? []) as { category_id: string; class_id: string }[]) {
    categoriesByClass.set(row.class_id, [
      ...(categoriesByClass.get(row.class_id) ?? []),
      row.category_id,
    ]);
  }

  const feeTypes = (typeRows ?? []) as FeeTypeRow[];
  const natureByType = new Map(
    feeTypes.map((type) => [type.id, (type.nature ?? 'mandatory') as FeeNature]),
  );

  const headsByClass = new Map<string, string[]>();
  for (const row of (typeMap ?? []) as { fee_type_id: string; class_id: string }[]) {
    // Adhoc heads are raised on a named child and never enter a price list, so
    // they are not "unpriced" here — they are not in this screen's world at all.
    if (natureByType.get(row.fee_type_id) === 'adhoc') continue;
    if (transportHeads.has(row.fee_type_id)) continue;
    headsByClass.set(row.class_id, [...(headsByClass.get(row.class_id) ?? []), row.fee_type_id]);
  }

  const namedCategories = headCategoryMap(headCategoryRows ?? []);

  /* ---- What is already there ------------------------------------------- */
  const { data: structures } = await supabase
    .from('fee_structures')
    .select('id, class_id, category_id')
    .eq('academic_session_id', sessionId);

  const structureRows = (structures ?? []) as {
    id: string;
    class_id: string | null;
    category_id: string | null;
  }[];

  const { data: items } =
    structureRows.length > 0
      ? await supabase
          .from('fee_structure_items')
          .select('structure_id, fee_type_id, is_active')
          .in(
            'structure_id',
            structureRows.map((row) => row.id),
          )
      : { data: null };

  const pricedByStructure = new Map<string, number>();
  for (const item of (items ?? []) as Pick<
    FeeStructureItemRow,
    'structure_id' | 'fee_type_id' | 'is_active'
  >[]) {
    pricedByStructure.set(item.structure_id, (pricedByStructure.get(item.structure_id) ?? 0) + 1);
  }

  /**
   * The locked heads, pair by pair.
   *
   * Only for pairs that already carry lines — a pair with no price list has
   * nothing anybody could have been billed under, so there is no receipt to
   * find and the query would be a round trip per empty cell on a fifteen-class
   * school.
   */
  const live = structureRows.filter(
    (row) => row.class_id && row.category_id && (pricedByStructure.get(row.id) ?? 0) > 0,
  );

  const pairs: BuilderPair[] = await Promise.all(
    live.map(async (row) => {
      const collected = await collectionByHead(row.class_id!, row.category_id!, sessionId);
      return {
        classId: row.class_id!,
        categoryId: row.category_id!,
        priced: pricedByStructure.get(row.id) ?? 0,
        locked: [...collected.entries()]
          .filter(([, value]) => isLocked(value))
          .map(([headId]) => headId),
      };
    }),
  );

  return {
    classes: ((classRows ?? []) as { id: string; name: string }[]).map((klass) => ({
      id: klass.id,
      name: klass.name,
      categories: categoriesByClass.get(klass.id) ?? [],
      heads: headsByClass.get(klass.id) ?? [],
    })),
    categories: ((categoryRows ?? []) as StudentFeeCategoryRow[]).map((category) => ({
      id: category.id,
      name: category.name,
      code: category.code,
      colour: (category.colour ?? 'sky') as FeeColour,
    })),
    heads: feeTypes
      .filter((type) => (type.nature ?? 'mandatory') !== 'adhoc' && !transportHeads.has(type.id))
      .map((type) => ({
        id: type.id,
        name: type.name,
        code: type.code,
        colour: (type.colour ?? 'sky') as FeeColour,
        nature: (type.nature ?? 'mandatory') as FeeNature,
        categories: [...(namedCategories.get(type.id) ?? [])],
      })),
    schedules: ((scheduleRows ?? []) as FeeScheduleRow[]).map((row) => ({
      id: row.id,
      name: row.name,
      installments: bySchedule.get(row.id) ?? [],
    })),
    pairs,
    sessionName: year.selected?.name ?? null,
    canEdit: await canEditNow(session, 'fees'),
  };
}
