import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type {
  FeeDueDateChangeRow,
  FeeScheduleInstallmentRow,
  FeeScheduleRow,
} from '@/types/database';

import type { ClassOption } from './class-map-picker';
import type { InstallmentDefaults } from './fee-schedule-form';

/** Shared by the new and edit routes, so the two cannot drift. */
export async function loadFeeScheduleEditor(id: string | null) {
  const session = await requirePage('fees');
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? '';

  const { data: classData } = sessionId
    ? await supabase
        .from('classes')
        .select('id, name')
        .eq('academic_session_id', sessionId)
        .order('sort_order')
        .order('name')
    : { data: null };

  const { data: schedule } = id
    ? await supabase.from('fee_schedules').select('*').eq('id', id).maybeSingle()
    : { data: null };

  const { data: installmentRows } = id
    ? await supabase
        .from('fee_schedule_installments')
        .select('*')
        .eq('schedule_id', id)
        .order('seq')
    : { data: null };

  const { data: mapped } =
    id && sessionId
      ? await supabase
          .from('fee_schedule_classes')
          .select('class_id')
          .eq('schedule_id', id)
          .eq('academic_session_id', sessionId)
      : { data: null };

  // Dates arrive as ISO strings and the inputs want exactly that, so nothing is
  // reformatted on the way in — a round trip through a display format is where
  // a date silently shifts by a day.
  const installments: InstallmentDefaults[] = ((installmentRows ?? []) as FeeScheduleInstallmentRow[])
    .map((row) => ({
      id: row.id,
      seq: row.seq,
      name: row.name,
      due_start_date: row.due_start_date ?? '',
      due_end_date: row.due_end_date ?? '',
      period_start_date: row.period_start_date ?? '',
      period_end_date: row.period_end_date ?? '',
    }));

  /**
   * Which lines a structure has already priced.
   *
   * `fee_structure_item_installments` points at these rows with `on delete
   * restrict`, so removing one is refused by the database — and the save that
   * carries the removal fails whole, taking every other edit on the screen with
   * it. Read up front, the editor can say which row is nailed down before
   * anybody spends a minute filling in the other eleven.
   */
  const savedIds = installments.map((row) => row.id).filter(Boolean) as string[];
  const { data: pricedRows } =
    savedIds.length > 0
      ? await supabase
          .from('fee_structure_item_installments')
          .select('installment_id')
          .in('installment_id', savedIds)
      : { data: null };

  /**
   * What has already been collected against each line.
   *
   * Read for the same reason `pricedInstallmentIds` is: so the editor can say
   * what a change means BEFORE it is typed. Moving the due date on a line
   * nobody has paid against is a correction; moving it on one that seven
   * families have already settled changes what those families were told after
   * the fact, and 0273 records it as such. The screen should say which one is
   * about to happen.
   *
   * Live receipts only — a cancelled receipt keeps its allocation rows (0053),
   * and counting those would warn about money the school has given back.
   */
  const { data: collectedRows } =
    savedIds.length > 0
      ? await supabase
          .from('fee_receipt_allocations')
          .select('installment_id, amount, receipt_id, fee_receipts!inner(deleted_at)')
          .in('installment_id', savedIds)
          .is('fee_receipts.deleted_at', null)
      : { data: null };

  const collected = new Map<string, { amount: number; receipts: Set<string> }>();
  for (const row of (collectedRows ?? []) as {
    installment_id: string | null;
    amount: number;
    receipt_id: string;
  }[]) {
    if (!row.installment_id) continue;
    const entry = collected.get(row.installment_id) ?? { amount: 0, receipts: new Set<string>() };
    entry.amount += Number(row.amount) || 0;
    entry.receipts.add(row.receipt_id);
    collected.set(row.installment_id, entry);
  }

  /**
   * Every move of a due date on this plan, newest first.
   *
   * Capped, because a plan edited weekly for a year is a register nobody reads
   * — and the cap is generous enough that the case it exists for is rare. The
   * count is not reported separately: a truncated list that claimed a total
   * would invite the reading that the missing rows are retrievable here, and
   * they are not — the audit log is where the complete record lives.
   */
  const { data: historyRows } = id
    ? await supabase
        .from('fee_due_date_changes')
        .select('*')
        .eq('schedule_id', id)
        .order('changed_at', { ascending: false })
        .limit(100)
    : { data: null };

  return {
    schedule: (schedule ?? null) as FeeScheduleRow | null,
    installments,
    classes: (classData ?? []) as ClassOption[],
    sessionId,
    mappedClassIds: (mapped ?? []).map((row) => row.class_id),
    /** The year the plan is laid over — what the pattern buttons generate from. */
    sessionName: year.selected?.name ?? null,
    sessionStart: year.selected?.start_date ?? null,
    sessionEnd: year.selected?.end_date ?? null,
    pricedInstallmentIds: [
      ...new Set(((pricedRows ?? []) as { installment_id: string }[]).map((row) => row.installment_id)),
    ],
    /** Instalment id → what has been received against it, and over how many receipts. */
    collectedByInstallment: Object.fromEntries(
      [...collected].map(([installmentId, entry]) => [
        installmentId,
        { amount: Math.round(entry.amount * 100) / 100, receipts: entry.receipts.size },
      ]),
    ),
    dueDateChanges: (historyRows ?? []) as FeeDueDateChangeRow[],
    canEdit: await canEditNow(session, 'fees'),
  };
}
