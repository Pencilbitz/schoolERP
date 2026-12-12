'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, guardedAction, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { notifyAlert } from '@/features/communication/alert-dispatch';
import {
  componentSchema,
  cycleMonthSchema,
  encashLeaveSchema,
  grantLoanSchema,
  manualLineSchema,
  payrollSettingsSchema,
  salaryStructureSchema,
  waiveLopSchema,
} from '@/features/payroll/schema';

const PATHS = ['/payroll', '/payroll/structures', '/settings/payroll/components'];

function refresh(cycleId?: string) {
  for (const path of PATHS) revalidatePath(path);
  if (cycleId) revalidatePath(`/payroll/${cycleId}`);
}

/* -------------------------------------------------------------------------- */
/* Components and settings                                                    */
/* -------------------------------------------------------------------------- */

export async function saveComponent(
  id: string | null,
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  return guardedAction('payroll', componentSchema, input, async (values, session) => {
    const supabase = await createClient();

    const row = {
      school_id: session.schoolId,
      code: values.code,
      name: values.name,
      description: values.description || null,
      kind: values.kind,
      calc: values.calc,
      value: values.value,
      prorate: values.prorate,
      in_gross: values.in_gross,
      taxable: values.taxable,
      is_active: values.is_active,
      sort_order: values.sort_order,
    };

    if (id) {
      const { error } = await supabase.from('payroll_components').update(row).eq('id', id);
      if (error) throw error;
      refresh();
      return { id };
    }

    const { data, error } = await supabase
      .from('payroll_components')
      .insert(row)
      .select('id')
      .single();
    if (error) throw error;

    refresh();
    return { id: data.id };
  });
}

/**
 * Deactivate, never delete.
 *
 * `payroll_item_lines` points at the component with `on delete restrict`, so a
 * component that has ever reached a payslip cannot be removed at all — and it
 * must not be, because the payslip has to keep rendering.
 */
export async function setComponentActive(
  id: string,
  isActive: boolean,
): Promise<ActionResult<null>> {
  try {
    await requirePage('payroll', 'edit');
    const supabase = await createClient();
    const { error } = await supabase
      .from('payroll_components')
      .update({ is_active: isActive })
      .eq('id', id);
    if (error) return failed(error, { action: 'setComponentActive' });
    refresh();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'setComponentActive' });
  }
}

export async function savePayrollSettings(input: unknown): Promise<ActionResult<null>> {
  return guardedAction('payroll', payrollSettingsSchema, input, async (values, session) => {
    const supabase = await createClient();
    const { error } = await supabase.from('payroll_settings').upsert(
      { school_id: session.schoolId, ...values },
      { onConflict: 'school_id' },
    );
    if (error) throw error;
    refresh();
    return null;
  });
}

/* -------------------------------------------------------------------------- */
/* Salary structures                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Set somebody's pay from a date.
 *
 * The header goes through `save_salary_structure`, which closes the previous
 * open row and opens the new one in one statement — the "one open structure"
 * index cannot survive two separate writes. The LINES are then written
 * normally, against the id it returns.
 */
export async function saveSalaryStructure(input: unknown): Promise<ActionResult<{ id: string }>> {
  return guardedAction('payroll', salaryStructureSchema, input, async (values, session) => {
    const supabase = await createClient();

    const { data: structure, error } = await supabase.rpc('save_salary_structure', {
      p_staff: values.staff_id,
      p_basic: values.basic,
      p_effective_from: values.effective_from,
      p_note: values.note || null,
    });
    if (error) throw error;
    if (!structure) throw new Error('The salary structure could not be saved.');

    // Replace the whole line set: the editor submits the complete list, so a
    // component the user removed has to disappear rather than linger.
    const { error: clearError } = await supabase
      .from('salary_structure_lines')
      .delete()
      .eq('structure_id', structure.id);
    if (clearError) throw clearError;

    if (values.lines.length > 0) {
      const { error: lineError } = await supabase.from('salary_structure_lines').insert(
        values.lines.map((line) => ({
          school_id: session.schoolId,
          structure_id: structure.id,
          component_id: line.component_id,
          amount: line.amount ?? null,
          percent: line.percent ?? null,
        })),
      );
      if (lineError) throw lineError;
    }

    refresh();
    return { id: structure.id };
  });
}

/* -------------------------------------------------------------------------- */
/* The monthly run                                                            */
/* -------------------------------------------------------------------------- */

export async function createPayrollCycle(input: unknown): Promise<ActionResult<{ id: string }>> {
  return guardedAction('payroll', cycleMonthSchema, input, async (values, session) => {
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('payroll_cycles')
      .insert({
        school_id: session.schoolId,
        month: values.month,
        note: values.note || null,
        created_by: session.userId,
      })
      .select('id')
      .single();

    if (error) {
      // `(school_id, month)` is unique — one payroll per month is the whole
      // point, so say that rather than "value already exists".
      if ((error as { code?: string }).code === '23505') {
        throw new Error('A payroll run already exists for that month. Open it instead.');
      }
      throw error;
    }

    refresh();
    return { id: data.id };
  });
}

/**
 * Run, or re-run, a draft cycle.
 *
 * Safe to repeat: 0164 rebuilds the lines it owns and preserves manual lines
 * and waived days, so "correct an attendance day and run it again" is the
 * intended workflow rather than a risk.
 */
export async function generatePayroll(cycleId: string): Promise<ActionResult<{ rows: number }>> {
  try {
    await requirePage('payroll', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('generate_payroll_cycle', { p_cycle: cycleId });
    if (error) return failed(error, { action: 'generatePayroll' });

    refresh(cycleId);
    return ok({ rows: Number(data ?? 0) });
  } catch (error) {
    return failed(error, { action: 'generatePayroll' });
  }
}

export async function setCycleStatus(
  cycleId: string,
  status: 'draft' | 'locked' | 'paid',
): Promise<ActionResult<null>> {
  try {
    // `view` here, not `approve`: which grant is actually required depends on
    // the transition, and 0164 decides it. Asking for `approve` up front would
    // stop a clerk reopening a draft they are allowed to reopen.
    await requirePage('payroll', 'view');
    const supabase = await createClient();

    const { error } = await supabase.rpc('set_payroll_cycle_status', {
      p_cycle: cycleId,
      p_status: status,
    });
    if (error) return failed(error, { action: 'setCycleStatus' });

    /**
     * Two different pieces of news, one transition apart.
     *
     * `locked` means the run is final and the payslip can be read; `paid`
     * means the bank has been told. A school that sends only the second still
     * has employees checking a portal for a slip that has been there a week,
     * and one that sends only the first has them asking accounts where the
     * money is — so both exist, and both are switched on separately.
     *
     * Everyone in the run is named individually, which is what makes the
     * per-person amount possible and keeps a rule narrowed to one department
     * meaningful.
     */
    if (status === 'locked' || status === 'paid') {
      const { data: cycle } = await supabase
        .from('payroll_cycles')
        .select('month')
        .eq('id', cycleId)
        .maybeSingle();

      const { data: items } = await supabase
        .from('payroll_items')
        .select('staff_id, net, staff(first_name, last_name)')
        .eq('cycle_id', cycleId);

      for (const item of items ?? []) {
        const person = item.staff as unknown as
          | { first_name: string; last_name: string | null }
          | null;

        notifyAlert(
          status === 'locked' ? 'payroll.payslip_ready' : 'payroll.salary_credited',
          {
            staffIds: [item.staff_id],
            entity: { type: 'payroll_cycles', id: cycleId },
            link: '/payroll/runs',
            vars: {
              staff_name: person
                ? [person.first_name, person.last_name].filter(Boolean).join(' ')
                : '',
              month: cycle?.month ?? '',
              amount: Number(item.net) || 0,
            },
          },
        );
      }
    }

    refresh(cycleId);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'setCycleStatus' });
  }
}

export async function waivePayrollLop(input: unknown): Promise<ActionResult<null>> {
  const parsed = waiveLopSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('payroll', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.rpc('waive_payroll_lop', {
      p_item: parsed.data.item_id,
      p_days: parsed.data.days,
    });
    if (error) return failed(error, { action: 'waivePayrollLop' });

    refresh();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'waivePayrollLop' });
  }
}

/**
 * A one-off line on somebody's payslip — an arrear, overtime, a fine.
 *
 * Written directly rather than through a function: 0164's policy admits only
 * `is_manual` rows on a draft cycle, so the database enforces both conditions
 * and there is no invariant left for a function to protect.
 */
export async function addManualLine(input: unknown): Promise<ActionResult<null>> {
  const parsed = manualLineSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('payroll', 'edit');
    const supabase = await createClient();

    const { data: component } = await supabase
      .from('payroll_components')
      .select('code, name, kind, in_gross, sort_order')
      .eq('id', parsed.data.component_id)
      .maybeSingle();
    if (!component) return fail('That payroll component no longer exists.');

    const { error } = await supabase.from('payroll_item_lines').upsert(
      {
        school_id: session.schoolId,
        item_id: parsed.data.item_id,
        component_id: parsed.data.component_id,
        // Snapshotted here for the same reason the run snapshots them: the
        // payslip must not restate itself when somebody renames a component.
        code: component.code,
        label: component.name,
        kind: component.kind,
        amount: parsed.data.amount,
        in_gross: component.in_gross,
        is_manual: true,
        sort_order: component.sort_order,
      },
      { onConflict: 'item_id,component_id' },
    );
    if (error) return failed(error, { action: 'addManualLine' });

    // The totals live on the item and are written by the run, so adding a line
    // is only half the change until it recomputes.
    const { data: item } = await supabase
      .from('payroll_items')
      .select('cycle_id')
      .eq('id', parsed.data.item_id)
      .maybeSingle();
    if (item) {
      const { error: runError } = await supabase.rpc('generate_payroll_cycle', {
        p_cycle: item.cycle_id,
      });
      if (runError) return failed(runError, { action: 'addManualLine' });
      refresh(item.cycle_id);
    }

    return ok(null);
  } catch (error) {
    return failed(error, { action: 'addManualLine' });
  }
}

export async function removeManualLine(lineId: string): Promise<ActionResult<null>> {
  try {
    await requirePage('payroll', 'edit');
    const supabase = await createClient();

    const { data: line } = await supabase
      .from('payroll_item_lines')
      .select('item_id')
      .eq('id', lineId)
      .maybeSingle();

    const { error } = await supabase
      .from('payroll_item_lines')
      .delete()
      .eq('id', lineId)
      .eq('is_manual', true);
    if (error) return failed(error, { action: 'removeManualLine' });

    if (line) {
      const { data: item } = await supabase
        .from('payroll_items')
        .select('cycle_id')
        .eq('id', line.item_id)
        .maybeSingle();
      if (item) {
        await supabase.rpc('generate_payroll_cycle', { p_cycle: item.cycle_id });
        refresh(item.cycle_id);
      }
    }

    return ok(null);
  } catch (error) {
    return failed(error, { action: 'removeManualLine' });
  }
}

/* -------------------------------------------------------------------------- */
/* Loans and advances                                                         */
/*                                                                            */
/* All three are RPCs: 0165 builds the whole instalment schedule in one        */
/* statement so the last one absorbs the remainder, and there is no direct     */
/* write policy on `staff_loan_instalments` for a client to author one with.   */
/* -------------------------------------------------------------------------- */

export async function grantLoan(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = grantLoanSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('payroll', 'approve');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('grant_staff_loan', {
      p_staff: parsed.data.staff_id,
      p_principal: parsed.data.principal,
      p_instalment: parsed.data.instalment,
      p_start_month: parsed.data.start_month,
      p_kind: parsed.data.kind,
      p_reason: parsed.data.reason || null,
    });
    if (error) return failed(error, { action: 'grantLoan' });
    if (!data) return fail('The loan could not be recorded.');

    revalidatePath('/payroll/loans');
    return ok({ id: data.id });
  } catch (error) {
    return failed(error, { action: 'grantLoan' });
  }
}

export async function waiveLoanInstalment(instalmentId: string): Promise<ActionResult<null>> {
  try {
    await requirePage('payroll', 'approve');
    const supabase = await createClient();
    const { error } = await supabase.rpc('waive_loan_instalment', { p_instalment: instalmentId });
    if (error) return failed(error, { action: 'waiveLoanInstalment' });
    revalidatePath('/payroll/loans');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'waiveLoanInstalment' });
  }
}

export async function closeLoan(loanId: string): Promise<ActionResult<null>> {
  try {
    await requirePage('payroll', 'approve');
    const supabase = await createClient();
    const { error } = await supabase.rpc('close_staff_loan', { p_loan: loanId });
    if (error) return failed(error, { action: 'closeLoan' });
    revalidatePath('/payroll/loans');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'closeLoan' });
  }
}

/* -------------------------------------------------------------------------- */
/* Encashment and settlement (0167)                                           */
/* -------------------------------------------------------------------------- */

/**
 * Pay out leave days for money.
 *
 * `encash_leave` is the only writer of `staff_leave_balances.encashed`, and it
 * writes the payment record in the same statement — the two have to move
 * together or the ledger stops agreeing with what was paid.
 */
export async function encashLeave(input: unknown): Promise<ActionResult<{ amount: number }>> {
  const parsed = encashLeaveSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('payroll', 'approve');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('encash_leave', {
      p_staff: parsed.data.staff_id,
      p_type: parsed.data.leave_type_id,
      p_days: parsed.data.days,
      p_year: parsed.data.leave_year ?? null,
      p_note: parsed.data.note || null,
    });
    if (error) return failed(error, { action: 'encashLeave' });

    // Balances are a tab of the leave workspace, not a route of their own.
    revalidatePath('/staff/leave');
    revalidatePath('/payroll/settlements');
    return ok({ amount: Number(data?.amount ?? 0) });
  } catch (error) {
    return failed(error, { action: 'encashLeave' });
  }
}

export async function openSettlement(exitId: string): Promise<ActionResult<{ id: string }>> {
  try {
    await requirePage('payroll', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('open_settlement', { p_exit: exitId });
    if (error) return failed(error, { action: 'openSettlement' });
    if (!data) return fail('The settlement could not be opened.');

    // Compute straight away: an empty settlement tells nobody anything, and it
    // is safe to re-run for as long as it stays a draft.
    const { error: computeError } = await supabase.rpc('compute_settlement', {
      p_settlement: data.id,
    });
    if (computeError) return failed(computeError, { action: 'openSettlement' });

    revalidatePath('/payroll/settlements');
    return ok({ id: data.id });
  } catch (error) {
    return failed(error, { action: 'openSettlement' });
  }
}

export async function recomputeSettlement(settlementId: string): Promise<ActionResult<null>> {
  try {
    await requirePage('payroll', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.rpc('compute_settlement', { p_settlement: settlementId });
    if (error) return failed(error, { action: 'recomputeSettlement' });

    revalidatePath('/payroll/settlements');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'recomputeSettlement' });
  }
}

export async function setSettlementStatus(
  settlementId: string,
  status: 'draft' | 'approved' | 'paid',
): Promise<ActionResult<null>> {
  try {
    // Which grant is needed depends on the transition, and 0167 decides it.
    await requirePage('payroll', 'view');
    const supabase = await createClient();

    const { error } = await supabase.rpc('set_settlement_status', {
      p_settlement: settlementId,
      p_status: status,
    });
    if (error) return failed(error, { action: 'setSettlementStatus' });

    revalidatePath('/payroll/settlements');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'setSettlementStatus' });
  }
}
