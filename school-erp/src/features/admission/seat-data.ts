import 'server-only';

import { getAcademicYear } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import {
  classPricingFor,
  type StopInstallmentPricing,
} from '@/features/transport/fee-reallocation';
import { inFeeYear } from '@/features/fees/year-scope';
import type { AdmissionEnquiryRow, FeeNature } from '@/types/database';

/**
 * What a seat costs, and what it needs, before it is offered.
 *
 * ── Why this is not a call into the fee module's own loaders ────────────────
 * `loadClassCategories` and `loadStudentFeeCard` both open with
 * `requirePage('fees')`, and the person doing an admission is very often not on
 * the fee desk — a registrar holds `admissions` and nothing else. Reusing them
 * would have meant either widening a clerk's grant to see a price list or
 * showing them an empty panel with no explanation for it. This asks the
 * narrower question `admissions` can answer: what does THIS class cost in each
 * category, which is published information a registrar quotes to a parent
 * across a desk anyway.
 *
 * ── Why the figures are the structure's, not a card's ───────────────────────
 * There is no student yet, so there is no card to price. The year total here is
 * the structure's list price for the class and category — what the family will
 * be billed before concessions, pro rata and tax, all of which need a student
 * row to resolve against. The panel says so in as many words rather than
 * printing a figure that will not match the first demand note.
 */

/** One price list this class is offered on, with its list price for the year. */
export interface SeatCategory {
  id: string;
  name: string;
  /** Sum of the priced, active heads in this class × category structure. */
  perAnnum: number;
  /** Heads switched on with no money against them — a bill that reads finished
   *  and charges nothing. Counted so the panel can name it. */
  unpriced: number;
  /** No structure at all for this pair. Choosing it bills the child nothing. */
  unstructured: boolean;
}

/** One optional head the family may opt into, priced for this class. */
export interface SeatOptionalHead {
  id: string;
  name: string;
  amount: number;
  /** Categories this head is narrowed to. Empty means every category (0188). */
  categoryIds: string[];
}

/** One bus stop, with its fare for this class. */
export interface SeatStop {
  id: string;
  name: string;
  routeName: string;
  /** Sum of the instalment prices for this class. Zero means unpriced. */
  fare: number;
  /** Priced, but the stop carries no fee head, so nothing can bill it. */
  unbillable: boolean;
}

export interface SeatOptions {
  /** Null when the class on the record does not match one the school keeps. */
  classId: string | null;
  className: string | null;
  sessionName: string | null;
  categories: SeatCategory[];
  optionalHeads: SeatOptionalHead[];
  stops: SeatStop[];
  /** The school keeps categories, so confirmation will insist on one. */
  categoriesConfigured: boolean;
  /** Sections exist for this class, so confirmation will insist on one. */
  sectionsConfigured: boolean;
}

/** The answer for a record that is not near a seat yet — see `loadSeatOptions`. */
export const NO_SEAT_OPTIONS: SeatOptions = {
  classId: null,
  className: null,
  sessionName: null,
  categories: [],
  optionalHeads: [],
  stops: [],
  categoriesConfigured: false,
  sectionsConfigured: false,
};

const EMPTY: SeatOptions = {
  classId: null,
  className: null,
  sessionName: null,
  categories: [],
  optionalHeads: [],
  stops: [],
  categoriesConfigured: false,
  sectionsConfigured: false,
};

/**
 * Everything the seat panel offers, for one applicant's class, in one wave.
 *
 * Eight reads, all independent, all issued together. The screen this feeds is
 * already behind a record load; a second staircase of round trips underneath it
 * is how an admission page starts taking four seconds.
 */
export async function loadSeatOptions(
  enquiry: AdmissionEnquiryRow,
  /**
   * A class to price for instead of the record's own (0504).
   *
   * The confirmation dialog shows the class and lets a clerk correct it, and
   * every figure on that dialog — the price lists offered, the bus fares, the
   * optional heads, whether a section is insisted on — is per class. Re-asking
   * with the new name is the only way the dialog can be right about the seat
   * the child is actually taking.
   *
   * An override is resolved by NAME only. The record's `class_id` points at
   * the class being corrected away from, and falling through to it would price
   * the seat the clerk just moved out of — the same trap `confirm_admission`
   * avoids for the same reason.
   */
  overrideClassName?: string | null,
): Promise<SeatOptions> {
  const session = await requirePage('admissions');
  const supabase = await createClient();

  const year = await getAcademicYear();
  const sessionId = enquiry.academic_session_id ?? year.selected?.id ?? null;
  const sessionName =
    year.years.find((row) => row.id === sessionId)?.name ?? year.selected?.name ?? null;

  /*
   * The class by id.
   *
   * `class_applied` is the text a parent wrote on a form and `class_id` is
   * often null on a record typed in a hurry, so both are tried — every map
   * below is keyed by id, and a class resolved by neither leaves the panel with
   * nothing to offer but says why.
   */
  const moved =
    typeof overrideClassName === 'string' &&
    overrideClassName.trim().toLowerCase() !== (enquiry.class_applied ?? '').trim().toLowerCase();

  const className = moved ? overrideClassName.trim() : enquiry.class_applied;

  let classId = moved ? null : enquiry.class_id;
  if (!classId && className) {
    const { data: klass } = await supabase
      .from('classes')
      .select('id')
      .eq('school_id', session.schoolId)
      .ilike('name', className.trim())
      .maybeSingle();
    classId = klass?.id ?? null;
  }

  const [
    { data: categoryRows },
    { data: categoryClassRows },
    { data: feeTypeRows },
    { data: feeTypeClassRows },
    { data: feeTypeCategoryRows },
    { data: sectionRows },
    { data: stopRows },
    { data: settingsRow },
  ] = await Promise.all([
    inFeeYear(
      supabase.from('student_fee_categories').select('id, name').is('archived_at', null),
      sessionId,
    ).order('name'),
    sessionId && classId
      ? supabase
          .from('fee_category_classes')
          .select('category_id')
          .eq('class_id', classId)
          .eq('academic_session_id', sessionId)
      : Promise.resolve({ data: null }),
    inFeeYear(
      supabase.from('fee_types').select('id, name, nature').is('archived_at', null),
      sessionId,
    )
      .order('sort_order')
      .order('name'),
    sessionId && classId
      ? supabase
          .from('fee_type_classes')
          .select('fee_type_id')
          .eq('class_id', classId)
          .eq('academic_session_id', sessionId)
      : Promise.resolve({ data: null }),
    // Not session scoped — a head's category narrowing outlives the year, the
    // same reading the optional-fee roll makes.
    supabase.from('fee_type_categories').select('fee_type_id, category_id'),
    classId
      ? supabase.from('sections').select('id').eq('class_id', classId).limit(1)
      : Promise.resolve({ data: null }),
    supabase
      .from('transport_stops')
      .select('id, name, fee_type_id, is_active, transport_routes(name)')
      .eq('is_active', true)
      .order('sequence_no'),
    supabase
      .from('school_settings')
      .select('features')
      .eq('school_id', session.schoolId)
      .maybeSingle(),
  ]);

  const categories = (categoryRows ?? []) as { id: string; name: string }[];
  if (categories.length === 0 && !classId) return { ...EMPTY, sessionName };

  const offered = new Set((categoryClassRows ?? []).map((row) => row.category_id));
  const types = (feeTypeRows ?? []) as { id: string; name: string; nature: FeeNature | null }[];
  const typeIdsForClass = new Set((feeTypeClassRows ?? []).map((row) => row.fee_type_id));

  const narrowedTo = new Map<string, Set<string>>();
  for (const row of (feeTypeCategoryRows ?? []) as {
    fee_type_id: string;
    category_id: string;
  }[]) {
    const set = narrowedTo.get(row.fee_type_id) ?? new Set<string>();
    set.add(row.category_id);
    narrowedTo.set(row.fee_type_id, set);
  }

  /*
   * The class's price lists, item by item.
   *
   * Read the structure module's way round: an item's year price is the sum of
   * its instalment prices where it has them, and its own `amount` where it does
   * not. The two disagree on exactly the head somebody priced per-term and then
   * edited the annual box on, and the instalments are the copy the bill is
   * built from.
   */
  const { data: structureRows } =
    sessionId && classId
      ? await supabase
          .from('fee_structures')
          .select('id, category_id')
          .eq('class_id', classId)
          .eq('academic_session_id', sessionId)
      : { data: null };

  const structures = (structureRows ?? []) as { id: string; category_id: string | null }[];
  const { data: itemRows } =
    structures.length > 0
      ? await supabase
          .from('fee_structure_items')
          .select('id, structure_id, fee_type_id, amount, is_active')
          .in(
            'structure_id',
            structures.map((row) => row.id),
          )
      : { data: null };

  const items = (itemRows ?? []) as {
    id: string;
    structure_id: string;
    fee_type_id: string;
    amount: number | null;
    is_active: boolean | null;
  }[];

  const { data: priceRows } =
    items.length > 0
      ? await supabase
          .from('fee_structure_item_installments')
          .select('item_id, amount')
          .in(
            'item_id',
            items.map((row) => row.id),
          )
      : { data: null };

  const instalmentTotal = new Map<string, number>();
  for (const row of (priceRows ?? []) as { item_id: string; amount: number }[]) {
    instalmentTotal.set(row.item_id, (instalmentTotal.get(row.item_id) ?? 0) + Number(row.amount));
  }

  // The instalment prices are the price — a head bills only through them, so
  // the item's own `amount` (the yearly figure they add up to) is not read.
  const priceOf = (item: (typeof items)[number]) => instalmentTotal.get(item.id) ?? 0;

  const structureIdByCategory = new Map(
    structures.filter((row) => row.category_id).map((row) => [row.category_id as string, row.id]),
  );

  const seatCategories: SeatCategory[] = categories
    // A category the class is not offered on is not a choice this child has.
    // No mapping rows at all means the school has not narrowed anything, and
    // hiding every category then would leave the panel empty on a school that
    // has simply not filled in the class map.
    .filter((category) => offered.size === 0 || offered.has(category.id))
    .map((category) => {
      const structureId = structureIdByCategory.get(category.id);
      const mine = structureId ? items.filter((item) => item.structure_id === structureId) : [];
      const live = mine.filter((item) => item.is_active !== false);

      return {
        id: category.id,
        name: category.name,
        perAnnum: live.reduce((sum, item) => sum + priceOf(item), 0),
        unpriced: live.filter((item) => priceOf(item) <= 0).length,
        unstructured: !structureId,
      };
    });

  /*
   * The optional heads, which is the half of `nature = 'optional'` a family
   * actually chooses. Priced from whichever structure carries them — an
   * optional head's price is the same figure in every category that offers it
   * unless the school has said otherwise, and the panel re-prices per category
   * on the client from `categoryIds` rather than guessing here.
   */
  const optionalHeads: SeatOptionalHead[] = types
    .filter((type) => type.nature === 'optional' && typeIdsForClass.has(type.id))
    .map((type) => {
      const priced = items.filter(
        (item) => item.fee_type_id === type.id && item.is_active !== false,
      );
      const amounts = priced.map(priceOf).filter((amount) => amount > 0);
      return {
        id: type.id,
        name: type.name,
        // The lowest live price, not an average: an optional head priced
        // differently per category is quoted at what this family could pay,
        // and the exact figure lands on the fee card once there is one.
        amount: amounts.length > 0 ? Math.min(...amounts) : 0,
        categoryIds: [...(narrowedTo.get(type.id) ?? [])],
      };
    });

  /*
   * The bus stops, with what this class pays from each.
   *
   * The fare lives in `school_settings.features.stop_installment_pricing` —
   * stop → class → instalment → rupees — and is read through the same pure
   * helper the fee card bills from, so the figure quoted at the counter is the
   * figure that is charged. A stop priced for another class is not priced for
   * this one; `classPricingFor` is explicit about refusing to fall back.
   */
  const features = (settingsRow?.features ?? {}) as Record<string, unknown>;
  const pricing = (features.stop_installment_pricing ?? {}) as StopInstallmentPricing;
  const classKeys = [classId, className];

  const stops: SeatStop[] = (
    (stopRows ?? []) as unknown as {
      id: string;
      name: string;
      fee_type_id: string | null;
      transport_routes: { name: string } | null;
    }[]
  ).map((stop) => {
    const fare = Object.values(classPricingFor(pricing, stop.id, classKeys)).reduce(
      (sum, amount) => sum + amount,
      0,
    );
    return {
      id: stop.id,
      name: stop.name,
      routeName: stop.transport_routes?.name ?? '',
      fare,
      // Priced and unbillable — the state a stop lands in when somebody set a
      // fare without giving the stop a fee head to charge it against.
      unbillable: fare > 0 && !stop.fee_type_id,
    };
  });

  return {
    classId,
    className,
    sessionName,
    categories: seatCategories,
    optionalHeads,
    stops,
    categoriesConfigured: categories.length > 0,
    sectionsConfigured: (sectionRows ?? []).length > 0,
  };
}
