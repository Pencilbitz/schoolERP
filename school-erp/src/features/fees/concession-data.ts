import { parseConcessionRules } from '@/features/fees/concession-rules';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type {
  FeeColour,
  FeeConcessionRow,
  FeeConcessionTargetRow,
  FeeTypeRow,
} from '@/types/database';

import { inFeeYear } from './year-scope';

export interface ConcessionClass {
  id: string;
  name: string;
}

/** A category a class is priced for. A structure is one class and one of these. */
export interface ConcessionCategory {
  id: string;
  name: string;
}

/**
 * What one head actually costs, so the editor can show what the discount comes
 * to rather than only what it says.
 *
 * Prices live per class AND per category — a structure is exactly that pair —
 * so the worked example has to be told which category it is pricing. `annual`
 * is the sum of the instalments where a head has a plan, and the item's own
 * single charge where it does not; that is the same precedence the bill uses.
 */
export interface ConcessionPrice {
  feeTypeId: string;
  byInstallment: Record<string, number>;
  annual: number;
}

export interface ConcessionFeeType {
  id: string;
  name: string;
  code: string | null;
  colour: FeeColour;
  /** The instalments of the plan this head is billed on, if it has one. */
  installments: { id: string; name: string }[];
}

/**
 * One target as the editor holds it: a class, a head, and either every
 * instalment or a named few.
 */
export interface ConcessionTarget {
  classId: string;
  feeTypeId: string;
  /** Empty means every instalment of that head — the null row in the table. */
  installmentIds: string[];
}

/**
 * What the concession editor needs.
 *
 * Heads are offered per class, because that is how they are mapped — showing a
 * school every head it has ever defined against a class that charges four of
 * them makes the list a search rather than a choice.
 *
 * The instalments come from the head's own plan, taken through the structure
 * that prices it. A concession that could be pointed at an instalment the head
 * is not billed in would produce a discount against nothing.
 */
export async function loadConcessionEditor(id: string | null) {
  const session = await requirePage('fees');
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? '';

  const { data: concession } = id
    ? await supabase.from('fee_concessions').select('*').eq('id', id).maybeSingle()
    : { data: null };

  const { data: classData } = sessionId
    ? await supabase
        .from('classes')
        .select('id, name')
        .eq('academic_session_id', sessionId)
        .order('sort_order')
        .order('name')
    : { data: null };

  const classes = (classData ?? []) as ConcessionClass[];

  // Which heads apply to which class, for this session.
  const [{ data: typeMap }, { data: feeTypeData }] = await Promise.all([
    sessionId
      ? supabase
          .from('fee_type_classes')
          .select('fee_type_id, class_id')
          .eq('academic_session_id', sessionId)
      : Promise.resolve({ data: null }),
    inFeeYear(
      supabase.from('fee_types').select('*').is('archived_at', null),
      sessionId || null,
    )
      .order('sort_order')
      .order('name'),
  ]);

  const feeTypes = (feeTypeData ?? []) as FeeTypeRow[];
  const feeTypeById = new Map(feeTypes.map((row) => [row.id, row]));

  // A head's instalments come from the plan it is priced on, so the editor can
  // only offer instalments the head is actually billed in.
  const { data: items } = sessionId
    ? await supabase
        .from('fee_structure_items')
        .select('fee_type_id, schedule_id')
        .not('schedule_id', 'is', null)
    : { data: null };

  const scheduleByType = new Map<string, string>();
  for (const row of (items ?? []) as { fee_type_id: string; schedule_id: string | null }[]) {
    if (row.schedule_id) scheduleByType.set(row.fee_type_id, row.schedule_id);
  }

  const scheduleIds = [...new Set(scheduleByType.values())];
  const { data: installmentData } =
    scheduleIds.length > 0
      ? await supabase
          .from('fee_schedule_installments')
          .select('id, schedule_id, name')
          .in('schedule_id', scheduleIds)
          .order('seq')
      : { data: null };

  const installmentsBySchedule = new Map<string, { id: string; name: string }[]>();
  for (const row of (installmentData ?? []) as {
    id: string;
    schedule_id: string;
    name: string;
  }[]) {
    const list = installmentsBySchedule.get(row.schedule_id) ?? [];
    list.push({ id: row.id, name: row.name });
    installmentsBySchedule.set(row.schedule_id, list);
  }

  const feeTypesByClass: Record<string, ConcessionFeeType[]> = {};
  for (const row of (typeMap ?? []) as { fee_type_id: string; class_id: string }[]) {
    const type = feeTypeById.get(row.fee_type_id);
    if (!type) continue;
    const scheduleId = scheduleByType.get(type.id);
    const list = feeTypesByClass[row.class_id] ?? [];
    list.push({
      id: type.id,
      name: type.name,
      code: type.code,
      colour: (type.colour ?? 'sky') as FeeColour,
      installments: scheduleId ? (installmentsBySchedule.get(scheduleId) ?? []) : [],
    });
    feeTypesByClass[row.class_id] = list;
  }

  // Existing targets, folded back into the shape the editor works in.
  const { data: targetData } = id
    ? await supabase
        .from('fee_concession_targets')
        .select('*')
        .eq('concession_id', id)
        .eq('academic_session_id', sessionId)
    : { data: null };

  const byPair = new Map<string, ConcessionTarget>();
  for (const row of (targetData ?? []) as FeeConcessionTargetRow[]) {
    const key = `${row.class_id}:${row.fee_type_id}`;
    const current = byPair.get(key) ?? {
      classId: row.class_id,
      feeTypeId: row.fee_type_id,
      installmentIds: [],
    };
    if (row.installment_id) current.installmentIds.push(row.installment_id);
    byPair.set(key, current);
  }

  /**
   * The price list, for the worked example.
   *
   * Loaded here rather than computed in the editor because a concession's
   * effect is not a property of the concession: "50%" is an instruction, and
   * what it costs the school is that instruction against the structure that
   * prices the class. Without these rows the editor can only restate the
   * percentage back at the person who typed it.
   *
   * Only live, active structures — a retired price list is not what anybody
   * will be charged, and including it would answer the question with a figure
   * from last year.
   */
  const { data: structureRows } = sessionId
    ? await supabase
        .from('fee_structures')
        .select('id, class_id, category_id')
        .eq('academic_session_id', sessionId)
        .eq('is_active', true)
        .is('archived_at', null)
    : { data: null };

  const structures = (structureRows ?? []) as {
    id: string;
    class_id: string | null;
    category_id: string | null;
  }[];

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

  const pricedItems = (
    (itemRows ?? []) as {
      id: string;
      structure_id: string;
      fee_type_id: string;
      amount: number;
      is_active: boolean;
    }[]
  ).filter((row) => row.is_active);

  const { data: itemInstallmentRows } =
    pricedItems.length > 0
      ? await supabase
          .from('fee_structure_item_installments')
          .select('item_id, installment_id, amount')
          .in(
            'item_id',
            pricedItems.map((row) => row.id),
          )
      : { data: null };

  const pricesByItem = new Map<string, Record<string, number>>();
  for (const row of (itemInstallmentRows ?? []) as {
    item_id: string;
    installment_id: string;
    amount: number;
  }[]) {
    const entry = pricesByItem.get(row.item_id) ?? {};
    entry[row.installment_id] = Number(row.amount);
    pricesByItem.set(row.item_id, entry);
  }

  const structureById = new Map(structures.map((row) => [row.id, row]));
  const prices: Record<string, ConcessionPrice[]> = {};

  for (const item of pricedItems) {
    const structure = structureById.get(item.structure_id);
    if (!structure?.class_id || !structure.category_id) continue;

    const byInstallment = pricesByItem.get(item.id) ?? {};
    const instalmentTotal = Object.values(byInstallment).reduce((sum, value) => sum + value, 0);

    const key = `${structure.class_id}:${structure.category_id}`;
    const list = prices[key] ?? [];
    list.push({
      feeTypeId: item.fee_type_id,
      byInstallment,
      // The instalment rows are the price. A head bills only through them, so
      // one with none is worth nothing here, whatever its `amount` says.
      annual: instalmentTotal,
    });
    prices[key] = list;
  }

  /*
   * The school's concession rules (0350), for the worked example.
   *
   * Only the per-line ceiling can bind here: best-N compares concessions against
   * each other and this form holds one, and the year's ceiling is a property of a
   * STUDENT's whole bill, which a class-level preview does not have. But the line
   * ceiling changes the figure the editor prints — a school capped at ₹2,000 a
   * line would otherwise be shown "50% off = ₹4,500" for a discount the bill will
   * never give.
   */
  const { data: settingsRow } = await inFeeYear(
    supabase.from('fee_settings').select('options'),
    sessionId || null,
  ).maybeSingle();

  const { data: categoryRows } = await inFeeYear(
    supabase.from('student_fee_categories').select('id, name').is('archived_at', null),
    sessionId || null,
  ).order('name');

  return {
    concession: (concession ?? null) as FeeConcessionRow | null,
    classes,
    feeTypesByClass,
    targets: [...byPair.values()],
    // Every head the school defines, named — the worked example prices heads
    // through the structure, which can carry a head this class is not mapped
    // to, and a money line with no name on it is not a line anybody can check.
    feeTypeNames: Object.fromEntries(
      feeTypes.map((row) => [
        row.id,
        { name: row.name, code: row.code, colour: (row.colour ?? 'sky') as FeeColour },
      ]),
    ) as Record<string, { name: string; code: string | null; colour: FeeColour }>,
    categories: (categoryRows ?? []) as ConcessionCategory[],
    concessionRules: parseConcessionRules(settingsRow?.options),
    prices,
    sessionId,
    canEdit: await canEditNow(session, 'fees'),
  };
}
