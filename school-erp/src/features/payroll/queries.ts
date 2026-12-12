import 'server-only';

import { createClient } from '@/lib/supabase/server';
import { fullName } from '@/lib/format';
import type {
  PayrollComponentRow,
  PayrollComponentSlabRow,
  PayrollCycleRow,
  PayrollItemLineRow,
  PayrollItemRow,
  PayrollSettingsRow,
  SalaryStructureLineRow,
  SalaryStructureRow,
} from '@/types/database';

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;

export async function getComponents(supabase: SupabaseClient): Promise<PayrollComponentRow[]> {
  const { data } = await supabase
    .from('payroll_components')
    .select('*')
    .order('kind')
    .order('sort_order')
    .order('name');
  return (data ?? []) as PayrollComponentRow[];
}

export async function getSlabs(supabase: SupabaseClient): Promise<PayrollComponentSlabRow[]> {
  const { data } = await supabase
    .from('payroll_component_slabs')
    .select('*')
    .order('from_amount');
  return (data ?? []) as PayrollComponentSlabRow[];
}

export async function getPayrollSettings(
  supabase: SupabaseClient,
  schoolId: string,
): Promise<PayrollSettingsRow | null> {
  const { data } = await supabase
    .from('payroll_settings')
    .select('*')
    .eq('school_id', schoolId)
    .maybeSingle();
  return (data ?? null) as PayrollSettingsRow | null;
}

export async function getCycles(supabase: SupabaseClient): Promise<PayrollCycleRow[]> {
  const { data } = await supabase
    .from('payroll_cycles')
    .select('*')
    .order('month', { ascending: false });
  return (data ?? []) as PayrollCycleRow[];
}

export interface PayrollItemWithStaff extends PayrollItemRow {
  staff_name: string;
  employee_no: string | null;
  department: string | null;
}

/**
 * One cycle's items with the person attached.
 *
 * Names resolved with a follow-up query rather than an embed, for the reason
 * the leave module gives: the hand-written `Relationships: []` on `TableDef`
 * makes PostgREST embedding fight the types.
 */
export async function getCycleItems(
  supabase: SupabaseClient,
  cycleId: string,
): Promise<PayrollItemWithStaff[]> {
  const { data } = await supabase
    .from('payroll_items')
    .select('*')
    .eq('cycle_id', cycleId);

  const items = (data ?? []) as PayrollItemRow[];
  if (items.length === 0) return [];

  const { data: staffRows } = await supabase
    .from('staff')
    .select('id, first_name, last_name, employee_no, department')
    .in('id', items.map((row) => row.staff_id));

  const byId = new Map((staffRows ?? []).map((row) => [row.id, row]));

  return items
    .map((item) => {
      const person = byId.get(item.staff_id);
      return {
        ...item,
        staff_name: person ? fullName(person.first_name, person.last_name) : 'Unknown staff',
        employee_no: person?.employee_no ?? null,
        department: person?.department ?? null,
      };
    })
    .sort((a, b) => a.staff_name.localeCompare(b.staff_name));
}

export async function getItemLines(
  supabase: SupabaseClient,
  itemIds: string[],
): Promise<PayrollItemLineRow[]> {
  if (itemIds.length === 0) return [];
  const { data } = await supabase
    .from('payroll_item_lines')
    .select('*')
    .in('item_id', itemIds)
    .order('sort_order');
  return (data ?? []) as PayrollItemLineRow[];
}

export interface StructureWithLines {
  structure: SalaryStructureRow;
  lines: SalaryStructureLineRow[];
}

/** Everybody's CURRENT salary, for the structures list. */
export async function getOpenStructures(supabase: SupabaseClient) {
  const { data } = await supabase
    .from('salary_structures')
    .select('*')
    .is('effective_to', null);

  const structures = (data ?? []) as SalaryStructureRow[];

  const [{ data: lines }, { data: staffRows }] = await Promise.all([
    structures.length
      ? supabase
          .from('salary_structure_lines')
          .select('*')
          .in('structure_id', structures.map((row) => row.id))
      : Promise.resolve({ data: [] }),
    supabase
      .from('staff')
      .select('id, first_name, last_name, employee_no, department, status')
      .eq('status', 'active')
      .order('first_name'),
  ]);

  const structureByStaff = new Map(structures.map((row) => [row.staff_id, row]));
  const lineRows = (lines ?? []) as SalaryStructureLineRow[];

  // Every active employee, whether or not they have a salary — the ones
  // WITHOUT are the actionable rows, and a list of only the configured ones
  // would hide exactly the people the run is about to skip.
  return (staffRows ?? []).map((person) => {
    const structure = structureByStaff.get(person.id) ?? null;
    return {
      staffId: person.id,
      name: fullName(person.first_name, person.last_name),
      employeeNo: person.employee_no,
      department: person.department,
      structure,
      lines: structure ? lineRows.filter((line) => line.structure_id === structure.id) : [],
    };
  });
}

export interface PayrollOverview {
  cycles: PayrollCycleRow[];
  staffCount: number;
  /** Active staff with no open salary structure — the run skips these. */
  withoutSalary: number;
}

export async function getPayrollOverview(supabase: SupabaseClient): Promise<PayrollOverview> {
  const [cycles, staffCount, { data: structures }] = await Promise.all([
    getCycles(supabase),
    supabase.from('staff').select('*', { count: 'exact', head: true }).eq('status', 'active'),
    supabase.from('salary_structures').select('staff_id').is('effective_to', null),
  ]);

  const total = staffCount.count ?? 0;
  const configured = new Set((structures ?? []).map((row) => row.staff_id)).size;

  return { cycles, staffCount: total, withoutSalary: Math.max(0, total - configured) };
}
