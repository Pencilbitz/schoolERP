import { NOTHING_COLLECTED, type Collected } from '@/features/fees/collection-lock';
import { collectionByHead } from '@/features/fees/collection-lock-data';
import { headCategoryMap } from '@/features/fees/head-policy';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type {
  FeeColour,
  FeeNature,
  FeeStructureItemRow,
  FeeTypeRow,
  StudentFeeCategoryRow,
} from '@/types/database';

import { inFeeYear } from './year-scope';

/**
 * What the fee-structure drill-down needs.
 *
 * The screens are class → category → head, and each level shows how far the one
 * below it has been filled in. That progress is DERIVED on every read rather
 * than stored: a stored percentage is a number that goes stale the moment a
 * head is added, and "26% complete" that quietly means "26% as of a fortnight
 * ago" is worse than no figure at all.
 *
 * Completion is priced pairs over possible pairs. A pair is one category and
 * one head that applies to the class; it counts as priced when its structure
 * item is active and priced against at least one instalment. Zero is a
 * legitimate price, but a row nobody has touched and a row deliberately set to
 * zero are not the same thing, and only the second has an item to find.
 *
 * The item's own `amount` is never the price. It is the yearly figure the
 * instalments add up to, and a head bills only through instalments, each with
 * its own due date — so a line carrying an `amount` and no instalments is
 * unpriced, and every screen here says so.
 *
 * Every query tolerates a null answer, because until 0044 is applied the tables
 * these read do not exist. The screens then show nothing priced, which is true.
 */

export interface PricedItem {
  id: string;
  fee_type_id: string;
  is_active: boolean;
  schedule_id: string | null;
  /** The yearly figure the instalments add up to. Never billed on its own. */
  amount: number;
  /** Per-instalment prices — the only price there is. Null when there are none. */
  installmentTotal: number | null;
  installmentCount: number;
  /**
   * What was priced against each instalment, keyed by instalment id. The
   * editing dialog needs the individual figures, not just their total: opening
   * it on a priced head and showing empty boxes invites the reader to retype
   * what is already correct, and saving that would replace real amounts with
   * whatever they had time to re-enter.
   */
  prices: Record<string, number>;
}

export interface CategorySummary {
  id: string;
  name: string;
  code: string | null;
  colour: FeeColour;
  percent: number;
  perAnnum: number;
  /** Heads priced, out of the heads that can be priced in this category. */
  priced: number;
  heads: number;
  /**
   * Heads switched ON in this category and worth nothing.
   *
   * The one mistake a price list makes silently: the row looks configured, the
   * completeness figure counts it as unfinished, and the bill skips it. It is
   * counted here rather than left to the deepest screen because the reader who
   * needs to know is the one scanning a grid of classes, not the one already
   * standing in the price list that is wrong.
   */
  unpriced: number;
}

/**
 * One class crossed with one category — the unit the whole drill-down is made
 * of, and the cell of the price book both upper screens now print.
 *
 * `offered: false` is not a blank. A category that was never mapped to a class
 * is not an unfinished price list, it is not a price list at all, and drawing
 * the two the same way is how "nothing priced" gets read as work outstanding.
 */
export interface StructureCell extends Omit<CategorySummary, 'id' | 'name' | 'code' | 'colour'> {
  categoryId: string;
  offered: boolean;
}

/** A payment plan, as the setup panel names it. */
export interface PlanSummary {
  id: string;
  name: string;
  installments: number;
}

/** A column of the price book: the category, as the grid head draws it. */
export interface CategoryColumn {
  id: string;
  name: string;
  code: string | null;
  colour: FeeColour;
}

export interface ClassSummary {
  id: string;
  name: string;
  percent: number;
  /** Categories offered to this class this session. None means nothing to price. */
  categories: number;
  /** Heads mapped to this class, adhoc ones excluded — they are never structured. */
  heads: number;
  /** Priced pairs over pairs that could be priced. The percent, unrounded. */
  priced: number;
  possible: number;
  /**
   * The cheapest and dearest PRICED category's annual total; both zero when
   * nothing is priced.
   *
   * A class does not have one fee — it has one per category, and the gap between
   * them is the fact a bursar checks. Equal figures mean every priced category
   * costs the same, which is worth seeing too.
   */
  perAnnumMin: number;
  perAnnumMax: number;
  /** Heads switched on and worth nothing, across every category of this class. */
  unpriced: number;
  /**
   * One entry per column of the price book, in the same order for every class —
   * so the grid is a grid, and the eye can run down a category rather than
   * re-reading which cell is which.
   */
  cells: StructureCell[];
}

/** Heads and categories are mapped to classes per session, so both are filtered. */
async function mapsForSession(sessionId: string) {
  const supabase = await createClient();

  const [
    { data: categories },
    { data: feeTypes },
    { data: categoryMap },
    { data: typeMap },
    { data: headCategoryMapRows },
    { data: stopHeadRows },
  ] = await Promise.all([
    inFeeYear(
      supabase.from('student_fee_categories').select('*').is('archived_at', null),
      sessionId,
    ).order('name'),
    // Retired heads and categories are left out of the pricing screens
    // entirely. A retired head bills nothing (0126, and enforced in
    // `head-policy.ts` since 0188), so offering a price box for one invites a
    // school to price something that can never be charged — and it would count
    // against the completeness figures these summaries exist to report.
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
    // RLS narrows this to the signed-in school, as it does every read here.
    supabase.from('transport_stops').select('fee_type_id'),
  ]);

  /*
   * The heads behind bus stops. A bus fare is priced per stop and per
   * instalment under Transport → Fee, and the fee card and dues register skip
   * a transport head on a price list — so it gets no price box here, and does
   * not count against a class's "priced" figure either.
   */
  const transportHeads = new Set(
    ((stopHeadRows ?? []) as { fee_type_id: string | null }[])
      .map((row) => row.fee_type_id)
      .filter((id): id is string => Boolean(id)),
  );

  const categoriesByClass = new Map<string, Set<string>>();
  for (const row of (categoryMap ?? []) as { category_id: string; class_id: string }[]) {
    const set = categoriesByClass.get(row.class_id) ?? new Set<string>();
    set.add(row.category_id);
    categoriesByClass.set(row.class_id, set);
  }

  const typesByClass = new Map<string, Set<string>>();
  for (const row of (typeMap ?? []) as { fee_type_id: string; class_id: string }[]) {
    const set = typesByClass.get(row.class_id) ?? new Set<string>();
    set.add(row.fee_type_id);
    typesByClass.set(row.class_id, set);
  }

  // Which categories each head names (0188). A head absent from this map
  // names none, and naming none means every category.
  const categoriesByType = headCategoryMap(headCategoryMapRows ?? []);
  const natureByType = new Map(
    ((feeTypes ?? []) as FeeTypeRow[]).map((type) => [
      type.id,
      (type.nature ?? 'mandatory') as FeeNature,
    ]),
  );

  /**
   * The heads that can actually be priced for one class in one category.
   *
   * The completeness figures used to divide by every head mapped to the class,
   * which is the wrong denominator twice over: an adhoc head is raised case by
   * case and never enters a structure, and a head narrowed to certain categories
   * cannot be charged in the others. Counting both made "100% priced"
   * unreachable for any school that uses either — the ring on a fully priced
   * class read 71%, and a figure that never reaches its own maximum is a figure
   * nobody trusts. Level three already filtered on exactly these two rules; this
   * is the same test, applied where the percentages are worked out.
   */
  function pricableHeads(classId: string, categoryId: string): string[] {
    return [...(typesByClass.get(classId) ?? [])].filter((typeId) => {
      if (natureByType.get(typeId) === 'adhoc') return false;
      if (transportHeads.has(typeId)) return false;
      const named = categoriesByType.get(typeId);
      return !named || named.size === 0 || named.has(categoryId);
    });
  }

  /** Heads mapped to a class that any category could price — adhoc excluded. */
  function structuredHeads(classId: string): string[] {
    return [...(typesByClass.get(classId) ?? [])].filter(
      (typeId) => natureByType.get(typeId) !== 'adhoc' && !transportHeads.has(typeId),
    );
  }

  return {
    categories: (categories ?? []) as StudentFeeCategoryRow[],
    feeTypes: (feeTypes ?? []) as FeeTypeRow[],
    categoriesByClass,
    typesByClass,
    categoriesByType,
    pricableHeads,
    structuredHeads,
  };
}

/** Structure items for a session, keyed by `${class}:${category}`. */
async function itemsForSession(sessionId: string) {
  const supabase = await createClient();

  const { data: structures } = await supabase
    .from('fee_structures')
    .select('id, class_id, category_id')
    .eq('academic_session_id', sessionId);

  const rows = (structures ?? []) as {
    id: string;
    class_id: string | null;
    category_id: string | null;
  }[];
  const structureIds = rows.map((row) => row.id);

  const { data: items } =
    structureIds.length > 0
      ? await supabase.from('fee_structure_items').select('*').in('structure_id', structureIds)
      : { data: null };

  // Prices are fetched by item id, so this has to wait for the items — asking
  // for both at once would mean querying the items twice.
  const itemIds = ((items ?? []) as FeeStructureItemRow[]).map((row) => row.id);
  const { data: prices } =
    itemIds.length > 0
      ? await supabase
          .from('fee_structure_item_installments')
          .select('item_id, installment_id, amount')
          .in('item_id', itemIds)
      : { data: null };

  const priceByItem = new Map<
    string,
    { total: number; count: number; byInstallment: Record<string, number> }
  >();
  for (const row of (prices ?? []) as {
    item_id: string;
    installment_id: string;
    amount: number;
  }[]) {
    const current = priceByItem.get(row.item_id) ?? { total: 0, count: 0, byInstallment: {} };
    current.total += Number(row.amount);
    current.count += 1;
    current.byInstallment[row.installment_id] = Number(row.amount);
    priceByItem.set(row.item_id, current);
  }

  const structureKey = new Map(rows.map((row) => [row.id, `${row.class_id}:${row.category_id}`]));
  const byPair = new Map<string, PricedItem[]>();

  for (const item of (items ?? []) as FeeStructureItemRow[]) {
    const key = structureKey.get(item.structure_id);
    if (!key) continue;
    const price = priceByItem.get(item.id);
    const list = byPair.get(key) ?? [];
    list.push({
      id: item.id,
      fee_type_id: item.fee_type_id,
      is_active: item.is_active ?? true,
      schedule_id: item.schedule_id ?? null,
      amount: Number(item.amount),
      installmentTotal: price ? price.total : null,
      installmentCount: price?.count ?? 0,
      prices: price?.byInstallment ?? {},
    });
    byPair.set(key, list);
  }

  const structureIdByPair = new Map(rows.map((row) => [`${row.class_id}:${row.category_id}`, row.id]));
  return { byPair, structureIdByPair };
}

function priceOf(item: PricedItem): number {
  return item.installmentTotal ?? 0;
}

function isPriced(item: PricedItem | undefined): boolean {
  return Boolean(item && item.is_active && item.installmentCount > 0);
}

/**
 * Charged, and worth nothing.
 *
 * Deliberately not `!isPriced(item)`: a head nobody has switched on is simply
 * not on this price list, which is a decision. This is the other thing — a head
 * somebody DID switch on and then never priced, which bills zero while reading
 * as finished on every screen that counts rows rather than rupees.
 */
function isSilent(item: PricedItem | undefined): boolean {
  return Boolean(item && item.is_active && item.installmentCount === 0);
}

/**
 * One class × one category, worked out once.
 *
 * Shared by the overview and the class screen so the two can never disagree
 * about what a cell says — the state this repo has already been burnt by when
 * two screens counted the same pair with two different denominators.
 */
function cellFor(
  categoryId: string,
  offered: boolean,
  typeIds: string[],
  items: PricedItem[],
): StructureCell {
  const byType = new Map(items.map((item) => [item.fee_type_id, item]));

  let priced = 0;
  let unpriced = 0;
  let perAnnum = 0;

  for (const typeId of typeIds) {
    const item = byType.get(typeId);
    if (isSilent(item)) unpriced += 1;
    if (!isPriced(item)) continue;
    priced += 1;
    perAnnum += priceOf(item as PricedItem);
  }

  return {
    categoryId,
    offered,
    heads: typeIds.length,
    priced,
    unpriced,
    perAnnum,
    percent: typeIds.length === 0 ? 0 : (priced / typeIds.length) * 100,
  };
}

/** Level one: every class, and how much of its structure is priced. */
export async function loadStructureOverview() {
  const session = await requirePage('fees');
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? '';

  if (!sessionId) {
    return {
      classes: [] as ClassSummary[],
      columns: [] as CategoryColumn[],
      plans: [] as PlanSummary[],
      sessionName: null,
      canEdit: false,
    };
  }

  const { data: classData } = await supabase
    .from('classes')
    .select('id, name')
    .eq('academic_session_id', sessionId)
    .order('sort_order')
    .order('name');

  const { categories, categoriesByClass, pricableHeads, structuredHeads } =
    await mapsForSession(sessionId);
  const { byPair } = await itemsForSession(sessionId);

  /**
   * The plans a price can be hung on.
   *
   * Read here so the overview can say whether the school HAS one. Every amount
   * in this module is stored against an instalment, so a session with no
   * schedule cannot hold a single figure — and until now the only place that
   * was said was inside the pricing dialog, three clicks and one empty select
   * later. It belongs on the screen somebody starts from.
   */
  const { data: planRows } = await supabase
    .from('fee_schedules')
    .select('id, name')
    .eq('academic_session_id', sessionId)
    .order('name');

  const planIds = (planRows ?? []).map((row) => row.id);
  const { data: planInstallments } =
    planIds.length > 0
      ? await supabase
          .from('fee_schedule_installments')
          .select('schedule_id')
          .in('schedule_id', planIds)
      : { data: null };

  const countByPlan = new Map<string, number>();
  for (const row of planInstallments ?? []) {
    countByPlan.set(row.schedule_id, (countByPlan.get(row.schedule_id) ?? 0) + 1);
  }

  const plans: PlanSummary[] = (planRows ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    installments: countByPlan.get(row.id) ?? 0,
  }));

  /**
   * The price book's columns.
   *
   * Every category the session offers ANYWHERE, not per class — a grid whose
   * columns changed row by row would not be a grid, and the comparison the
   * whole screen exists for ("does General cost the same in Grade 4 as in
   * Grade 5") needs the two cells to be under one another. A category offered
   * to no class at all is dropped: it would rule an empty column down the page
   * and ask the reader to check it every time.
   */
  const offeredAnywhere = new Set<string>();
  for (const set of categoriesByClass.values()) for (const id of set) offeredAnywhere.add(id);

  const columns: CategoryColumn[] = categories
    .filter((category) => offeredAnywhere.has(category.id))
    .map((category) => ({
      id: category.id,
      name: category.name,
      code: category.code,
      colour: (category.colour ?? 'sky') as FeeColour,
    }));

  const classes: ClassSummary[] = ((classData ?? []) as { id: string; name: string }[]).map(
    (klass) => {
      const offered = categoriesByClass.get(klass.id) ?? new Set<string>();

      // Worked out for every column, offered or not, so the row is the same
      // width as its neighbours and `cells[i]` is always column `i`.
      const cells = columns.map((column) =>
        cellFor(
          column.id,
          offered.has(column.id),
          offered.has(column.id) ? pricableHeads(klass.id, column.id) : [],
          byPair.get(`${klass.id}:${column.id}`) ?? [],
        ),
      );

      const live = cells.filter((cell) => cell.offered);
      const priced = live.reduce((total, cell) => total + cell.priced, 0);
      const possible = live.reduce((total, cell) => total + cell.heads, 0);
      const unpriced = live.reduce((total, cell) => total + cell.unpriced, 0);

      // Only a priced category joins the range. An unpriced one totals zero,
      // and letting that in reports "₹0 – ₹25,900" for a class whose only
      // finished price list is ₹25,900 — a range whose floor is not a price
      // anybody set.
      const perAnnum = live.map((cell) => cell.perAnnum).filter((value) => value > 0);

      return {
        id: klass.id,
        name: klass.name,
        percent: possible === 0 ? 0 : (priced / possible) * 100,
        categories: offered.size,
        heads: structuredHeads(klass.id).length,
        priced,
        possible,
        unpriced,
        perAnnumMin: perAnnum.length > 0 ? Math.min(...perAnnum) : 0,
        perAnnumMax: perAnnum.length > 0 ? Math.max(...perAnnum) : 0,
        cells,
      };
    },
  );

  return {
    classes,
    columns,
    plans,
    sessionName: year.selected?.name ?? null,
    canEdit: await canEditNow(session, 'fees'),
  };
}

/** Level two: the categories offered for one class, priced and totalled. */
export async function loadClassCategories(classId: string) {
  const session = await requirePage('fees');
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? '';

  const { data: klass } = await supabase
    .from('classes')
    .select('id, name')
    .eq('id', classId)
    .maybeSingle();

  if (!sessionId || !klass) {
    return {
      klass: null,
      categories: [] as CategorySummary[],
      rows: [] as HeadRow[],
      heads: 0,
      canEdit: false,
    };
  }

  const { categories, feeTypes, categoriesByClass, pricableHeads, structuredHeads } =
    await mapsForSession(sessionId);
  const { byPair } = await itemsForSession(sessionId);

  const offered = categoriesByClass.get(classId) ?? new Set<string>();
  const shown = categories.filter((category) => offered.has(category.id));

  const summaries: CategorySummary[] = shown.map((category) => {
    // Per category, because a head narrowed to "RTE" is not a blank in
    // "General" — it is not a row there at all.
    const cell = cellFor(
      category.id,
      true,
      pricableHeads(classId, category.id),
      byPair.get(`${classId}:${category.id}`) ?? [],
    );

    return {
      id: category.id,
      name: category.name,
      code: category.code,
      colour: (category.colour ?? 'sky') as FeeColour,
      percent: cell.percent,
      perAnnum: cell.perAnnum,
      priced: cell.priced,
      heads: cell.heads,
      unpriced: cell.unpriced,
    };
  });

  /**
   * The class's whole price list, head down the side and category across.
   *
   * This is the shape a school's fee structure is published in, and until now
   * the product could not draw it: the figure for one head in one category was
   * three clicks deep, so checking that RTE tuition is the concession somebody
   * intended meant opening two screens and holding one number in your head.
   *
   * A head that does not apply to a category is drawn as a cell with
   * `applies: false` rather than a zero — a narrowed head (0188) is not an
   * unfinished box in the categories it was never offered to.
   */
  const pricableByCategory = new Map(
    shown.map((category) => [category.id, new Set(pricableHeads(classId, category.id))]),
  );
  const anywhere = new Set<string>();
  for (const set of pricableByCategory.values()) for (const id of set) anywhere.add(id);

  const rows: HeadRow[] = feeTypes
    .filter((type) => anywhere.has(type.id))
    .map((type) => ({
      feeType: {
        id: type.id,
        name: type.name,
        code: type.code,
        colour: (type.colour ?? 'sky') as FeeColour,
        nature: (type.nature ?? 'mandatory') as FeeNature,
      },
      cells: shown.map((category) => {
        const applies = pricableByCategory.get(category.id)?.has(type.id) ?? false;
        const item = applies
          ? (byPair.get(`${classId}:${category.id}`) ?? []).find(
              (row) => row.fee_type_id === type.id,
            )
          : undefined;

        return {
          categoryId: category.id,
          applies,
          on: Boolean(item?.is_active),
          amount: item && item.is_active ? priceOf(item) : 0,
          installments: item?.installmentCount ?? 0,
        };
      }),
    }));

  return {
    klass: klass as { id: string; name: string },
    categories: summaries,
    rows,
    /** Heads mapped to the class at all — zero is why every card reads 0%. */
    heads: structuredHeads(classId).length,
    canEdit: await canEditNow(session, 'fees'),
  };
}

/** The head, as every level of this drill-down draws it. */
export interface HeadRef {
  id: string;
  name: string;
  code: string | null;
  colour: FeeColour;
  nature: FeeNature;
}

/** One row of the class price book: a head, priced across the class's categories. */
export interface HeadRow {
  feeType: HeadRef;
  cells: {
    categoryId: string;
    /** The head can be charged in this category at all. See 0188. */
    applies: boolean;
    on: boolean;
    amount: number;
    installments: number;
  }[];
}

export interface GridRow {
  feeType: HeadRef;
  item: PricedItem | null;
  /**
   * What has already been collected for this head, in THIS class and category.
   *
   * Carried on the row rather than fetched by the table, because it decides
   * whether the row's controls exist at all — and a control that appears
   * enabled and then refuses is a worse answer than one that was never offered.
   * `NOTHING_COLLECTED` on every row of a school that has not started, which is
   * every row until somebody takes a payment.
   */
  collected: Collected;
}

/** Level three: every head that applies, with what it currently costs. */
export async function loadStructureGrid(classId: string, categoryId: string) {
  const session = await requirePage('fees');
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? '';

  const [{ data: klass }, { data: category }] = await Promise.all([
    supabase.from('classes').select('id, name').eq('id', classId).maybeSingle(),
    supabase.from('student_fee_categories').select('*').eq('id', categoryId).maybeSingle(),
  ]);

  if (!sessionId || !klass || !category) {
    return { klass: null, category: null, rows: [] as GridRow[], structureId: null, canEdit: false };
  }

  const { feeTypes, pricableHeads } = await mapsForSession(sessionId);
  const { byPair, structureIdByPair } = await itemsForSession(sessionId);

  const items = byPair.get(`${classId}:${categoryId}`) ?? [];
  const byType = new Map(items.map((item) => [item.fee_type_id, item]));

  /**
   * Adhoc heads are raised case by case and never pulled into a structure, and
   * a head narrowed to certain fee categories is not priced against the others
   * (0188) — a price box for either is a figure typed, saved, and silently
   * never billed. `pricableHeads` is that test, shared with the completeness
   * figures on the screens above so the two can never disagree.
   */
  const pricable = new Set(pricableHeads(classId, categoryId));

  /**
   * What this price list has already taken, head by head.
   *
   * One query for the whole screen rather than one per row: the grid is twenty
   * heads on a large school, and the question — which of this class's receipts
   * belong to this category — is the same for all of them.
   */
  const collectedByHead = await collectionByHead(classId, categoryId, sessionId);

  const rows: GridRow[] = feeTypes
    .filter((type) => pricable.has(type.id))
    .map((type) => ({
      feeType: {
        id: type.id,
        name: type.name,
        code: type.code,
        colour: (type.colour ?? 'sky') as FeeColour,
        nature: (type.nature ?? 'mandatory') as FeeNature,
      },
      item: byType.get(type.id) ?? null,
      collected: collectedByHead.get(type.id) ?? NOTHING_COLLECTED,
    }));

  return {
    klass: klass as { id: string; name: string },
    category: category as StudentFeeCategoryRow,
    rows,
    structureId: structureIdByPair.get(`${classId}:${categoryId}`) ?? null,
    canEdit: await canEditNow(session, 'fees'),
  };
}
