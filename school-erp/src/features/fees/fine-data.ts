import 'server-only';

import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type {
  FeeFineClassRateRow,
  FeeFineDueDateRow,
  FeeFineHeadRow,
  FeeFineRow,
  FeeFineSlabRow,
  FeeFineTargetRow,
} from '@/types/database';

import { parseFineSettings, type FineSettings } from './fine-policy';
import { inFeeYear } from './year-scope';

/**
 * What the fine screens read.
 *
 * Separate from `student-fee-data.ts` on purpose: that file answers "what does
 * this family owe", and these answer "what has this school decided". They share
 * the arithmetic in `money.ts` and the targeting in `fine-policy.ts` — which is
 * the part that must not be written twice — and nothing else.
 */

export interface FineClass {
  id: string;
  name: string;
}

export interface FineInstalment {
  id: string;
  name: string;
  seq: number;
  dueOn: string | null;
}

/**
 * One billing plan and the ground it covers.
 *
 * The classes are the plan's OWN — a fine cannot be pointed at Class IX's
 * instalment 2 if Class IX is not billed on that plan, because there would be
 * no such line to charge. That is the whole reason the map is grouped by plan
 * rather than being a flat class list with every instalment in the school under
 * it.
 */
export interface FineSchedule {
  id: string;
  name: string;
  instalments: FineInstalment[];
  classIds: string[];
}

/** A line another rule already holds, so the editor can say whose it is. */
export interface FineClaim {
  classId: string;
  installmentId: string | null;
  fineId: string;
  fineName: string;
}

export interface FineEditorData {
  fine: FeeFineRow | null;
  slabs: FeeFineSlabRow[];
  /** The heads this rule names. Empty means every head — see migration 0180. */
  headIds: string[];
  /** This rule's own map, keyed by class, holding the instalments it names. */
  targets: { classId: string; installmentIds: string[] }[];
  /**
   * What this rule charges each class, where it differs (0494).
   *
   * Only the classes somebody has said something about. Every other class is
   * charged the rule, which is the state they are all in until they are not —
   * so an empty list here is the ordinary case, not a gap.
   */
  classRates: FeeFineClassRateRow[];
  classes: FineClass[];
  schedules: FineSchedule[];
  feeTypes: { id: string; name: string }[];
  /** Lines held by OTHER rules — greyed in the map, with the holder named. */
  claims: FineClaim[];
  settings: FineSettings;
  sessionId: string;
  canEdit: boolean;
}

export async function loadFineEditor(id: string | null): Promise<FineEditorData> {
  const session = await requirePage('fees');
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? '';

  const [{ data: fine }, { data: settingsRow }, { data: classData }, { data: feeTypeData }] =
    await Promise.all([
      id ? supabase.from('fee_fines').select('*').eq('id', id).maybeSingle() : { data: null },
      inFeeYear(supabase.from('fee_settings').select('options'), sessionId || null).maybeSingle(),
      sessionId
        ? supabase
            .from('classes')
            .select('id, name')
            .eq('academic_session_id', sessionId)
            .order('sort_order')
            .order('name')
        : { data: null },
      inFeeYear(
        supabase.from('fee_types').select('id, name').is('archived_at', null),
        sessionId || null,
      )
        .order('sort_order')
        .order('name'),
    ]);

  /* ---- The plans, their instalments, and the classes they bill ---------- */

  const { data: scheduleData } = sessionId
    ? await supabase
        .from('fee_schedules')
        .select('id, name')
        .eq('academic_session_id', sessionId)
        .eq('is_active', true)
        .is('archived_at', null)
        .order('name')
    : { data: null };

  const scheduleIds = (scheduleData ?? []).map((row) => row.id);

  const [{ data: instalmentData }, { data: mapData }] = await Promise.all([
    scheduleIds.length > 0
      ? supabase
          .from('fee_schedule_installments')
          .select('id, schedule_id, name, seq, due_end_date')
          .in('schedule_id', scheduleIds)
          .order('seq')
      : Promise.resolve({ data: null }),
    scheduleIds.length > 0 && sessionId
      ? supabase
          .from('fee_schedule_classes')
          .select('schedule_id, class_id')
          .in('schedule_id', scheduleIds)
          .eq('academic_session_id', sessionId)
      : Promise.resolve({ data: null }),
  ]);

  const schedules: FineSchedule[] = (scheduleData ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    instalments: (instalmentData ?? [])
      .filter((inst) => inst.schedule_id === row.id)
      .map((inst) => ({
        id: inst.id,
        name: inst.name,
        seq: inst.seq,
        dueOn: inst.due_end_date ?? null,
      })),
    classIds: (mapData ?? []).filter((m) => m.schedule_id === row.id).map((m) => m.class_id),
  }));

  /* ---- Who holds what ---------------------------------------------------- */

  // Every target in the school for this year, not only this rule's: the map has
  // to grey out what another rule holds, and a school that could not see why a
  // line was unavailable would simply try again and meet a save error.
  const { data: targetData } = sessionId
    ? await supabase
        .from('fee_fine_targets')
        .select('*')
        .eq('academic_session_id', sessionId)
    : { data: null };

  const allTargets = (targetData ?? []) as FeeFineTargetRow[];

  const { data: ruleNames } = await inFeeYear(
    supabase.from('fee_fines').select('id, name').is('archived_at', null),
    sessionId || null,
  );
  const nameById = new Map((ruleNames ?? []).map((row) => [row.id, row.name]));

  const mine = allTargets.filter((row) => row.fine_id === id);
  const byClass = new Map<string, string[]>();
  for (const row of mine) {
    const list = byClass.get(row.class_id) ?? [];
    if (row.installment_id) list.push(row.installment_id);
    byClass.set(row.class_id, list);
  }

  const claims: FineClaim[] = allTargets
    .filter((row) => row.fine_id !== id)
    .map((row) => ({
      classId: row.class_id,
      installmentId: row.installment_id,
      fineId: row.fine_id,
      fineName: nameById.get(row.fine_id) ?? 'another rule',
    }));

  const [{ data: slabData }, { data: headData }, { data: rateData }] = await Promise.all([
    id
      ? supabase.from('fee_fine_slabs').select('*').eq('fine_id', id).order('from_day')
      : Promise.resolve({ data: null }),
    id
      ? supabase.from('fee_fine_heads').select('fee_type_id').eq('fine_id', id)
      : Promise.resolve({ data: null }),
    id && sessionId
      ? supabase
          .from('fee_fine_class_rates')
          .select('*')
          .eq('fine_id', id)
          .eq('academic_session_id', sessionId)
      : Promise.resolve({ data: null }),
  ]);

  return {
    fine: (fine ?? null) as FeeFineRow | null,
    slabs: (slabData ?? []) as FeeFineSlabRow[],
    headIds: (headData ?? []).map((row) => row.fee_type_id),
    targets: [...byClass.entries()].map(([classId, installmentIds]) => ({
      classId,
      installmentIds,
    })),
    classRates: (rateData ?? []) as FeeFineClassRateRow[],
    classes: (classData ?? []) as FineClass[],
    schedules,
    feeTypes: (feeTypeData ?? []) as { id: string; name: string }[],
    claims,
    settings: parseFineSettings(settingsRow?.options ?? {}),
    sessionId,
    canEdit: await canEditNow(session, 'fees'),
  };
}

/** One rule as the register lists it, with what it holds already counted. */
export interface FineSummary {
  fine: FeeFineRow;
  /**
   * The heads it names, resolved. EMPTY MEANS EVERY HEAD (0180) — the register
   * has to say which, because "no heads" and "all heads" are opposite facts
   * that would otherwise print the same.
   */
  headNames: string[];
  /** Classes this rule holds, whole or in part. */
  classCount: number;
  /** Instalment lines it holds. Zero on a class-mapped or head-mapped rule. */
  lineCount: number;
  /**
   * The bands of a slab rule, whole rather than counted.
   *
   * Counted was enough while the register was the only reader. The live panel
   * on the same screen now charges a real rule through `lateFeeFor`, and a slab
   * rule with no bands to hand charges nothing — which would read as "this rule
   * costs a family nothing" rather than "the panel was not given the table".
   */
  slabs: FeeFineSlabRow[];
  /**
   * Classes charged something other than the rule, counted, and how many of
   * those are spared outright (0494).
   *
   * On the register rather than only in the editor, for the reason the reach
   * column exists at all: "₹10 a day" on a rule that charges half the school ₹5
   * is a row that reads as one figure and bills two, and the difference is only
   * visible from inside a screen nobody opens until March.
   */
  ratedClassCount: number;
  exemptClassCount: number;
}

export async function loadFineRegister() {
  const session = await requirePage('fees');
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? '';

  const [{ data: fineRows }, { data: feeTypes }, { data: settingsRow }, { data: dueDateRows }] =
    await Promise.all([
      inFeeYear(supabase.from('fee_fines').select('*'), sessionId || null).order('name'),
      inFeeYear(
        supabase.from('fee_types').select('id, name').is('archived_at', null),
        sessionId || null,
      )
        .order('sort_order')
        .order('name'),
      inFeeYear(supabase.from('fee_settings').select('options'), sessionId || null).maybeSingle(),
      // Which date each head's fine counts from (0181). A head with no row
      // counts from its instalment's own due date.
      supabase.from('fee_fine_due_dates').select('*'),
    ]);

  const fines = (fineRows ?? []) as FeeFineRow[];
  const ids = fines.map((row) => row.id);

  const [{ data: targetRows }, { data: slabRows }, { data: headRows }, { data: rateRows }] =
    await Promise.all([
    ids.length > 0 && sessionId
      ? supabase
          .from('fee_fine_targets')
          .select('fine_id, class_id, installment_id')
          .in('fine_id', ids)
          .eq('academic_session_id', sessionId)
      : Promise.resolve({ data: null }),
    ids.length > 0
      ? supabase.from('fee_fine_slabs').select('*').in('fine_id', ids).order('from_day')
      : Promise.resolve({ data: null }),
    ids.length > 0
      ? supabase.from('fee_fine_heads').select('fine_id, fee_type_id').in('fine_id', ids)
      : Promise.resolve({ data: null }),
    ids.length > 0 && sessionId
      ? supabase
          .from('fee_fine_class_rates')
          .select('fine_id, class_id, is_exempt')
          .in('fine_id', ids)
          .eq('academic_session_id', sessionId)
      : Promise.resolve({ data: null }),
  ]);

  const headName = new Map((feeTypes ?? []).map((row) => [row.id, row.name]));

  const summaries: FineSummary[] = fines.map((fine) => {
    const held = (targetRows ?? []).filter((row) => row.fine_id === fine.id);
    const rated = (rateRows ?? []).filter((row) => row.fine_id === fine.id);
    return {
      ratedClassCount: rated.filter((row) => !row.is_exempt).length,
      exemptClassCount: rated.filter((row) => row.is_exempt).length,
      fine,
      headNames: ((headRows ?? []) as Pick<FeeFineHeadRow, 'fine_id' | 'fee_type_id'>[])
        .filter((row) => row.fine_id === fine.id)
        .map((row) => headName.get(row.fee_type_id))
        .filter(Boolean) as string[],
      classCount: new Set(held.map((row) => row.class_id)).size,
      lineCount: held.filter((row) => row.installment_id).length,
      slabs: ((slabRows ?? []) as FeeFineSlabRow[]).filter((row) => row.fine_id === fine.id),
    };
  });

  return {
    summaries,
    settings: parseFineSettings(settingsRow?.options ?? {}),
    /** The heads, and which date each one's fine counts from. */
    heads: (feeTypes ?? []) as { id: string; name: string }[],
    dueDates: (dueDateRows ?? []) as FeeFineDueDateRow[],
    /** How many live rules hold the charging method locked. */
    liveCount: fines.filter((row) => !row.archived_at).length,
    canEdit: await canEditNow(session, 'fees'),
  };
}
