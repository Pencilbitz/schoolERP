import 'server-only';

import type { DesignSummary } from '@/components/shared/setup/readiness';
import { getCustomFieldsForForm, getFormLayout } from '@/features/custom-fields/queries';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { TemplateKind } from '@/types/database';

import type { StaffSetupData } from './setup-data';

/**
 * Everything Settings → Staff and its guided walk are built from, in one read.
 *
 * ── Why the establishment is read as rows and not as counts ────────────────
 * Four of the eight steps are decided by what is MISSING from the staff table —
 * a department, a job title, an employee number, a reporting head — and a
 * `head: true` count answers one of those per round trip. One select of five
 * columns over the active staff answers all four, and a staffroom is hundreds
 * of rows rather than thousands.
 *
 * ── Why the grant is `staff` ───────────────────────────────────────────────
 * `apply_tenant_rls` scopes these tables to the staff resource, so a caller
 * without it reads an empty staffroom — and a readiness list RLS has emptied
 * would report a fully configured school as blank. Asking for the grant up
 * front turns that into an honest refusal.
 */

const DESIGN_KINDS: TemplateKind[] = ['staff_id_card', 'staff_letter'];

export async function loadStaffSetup(): Promise<StaffSetupData> {
  const session = await requirePage('staff');
  const supabase = await createClient();

  const [
    { count: departmentCount },
    { count: designationCount },
    { count: groupCount },
    { data: establishment },
    { data: templates },
    { data: drawnTemplates },
    { data: templateClasses },
    { count: leaveTypeCount },
    { count: leaveGrantCount },
    { data: grantScopes },
    { count: leaveChainCount },
    { data: exitRoute },
    { count: remarkCategoryCount },
  ] = await Promise.all([
    supabase.from('departments').select('id', { count: 'exact', head: true }),
    supabase.from('designations').select('id', { count: 'exact', head: true }),
    supabase.from('staff_groups').select('id', { count: 'exact', head: true }),
    supabase
      .from('staff')
      .select('id, department_id, designation_id, employee_no, reporting_head_id, login_enabled')
      .neq('status', 'inactive'),
    supabase
      .from('document_templates')
      .select('id, kind')
      .in('kind', DESIGN_KINDS)
      .eq('is_active', true),
    // The same designs, minus the ones with nothing on them — a second query
    // rather than shipping every design's whole markup to a settings page. See
    // the note on the student loader.
    supabase
      .from('document_templates')
      .select('id, kind')
      .in('kind', DESIGN_KINDS)
      .eq('is_active', true)
      .neq('html', ''),
    supabase.from('document_template_classes').select('template_id'),
    supabase.from('leave_types').select('id', { count: 'exact', head: true }).eq('is_active', true),
    /*
     * Grants, not policies.
     *
     * This step used to count `leave_policies` and open policy assignments, and
     * warn about anybody on none. Since 0514 there are no policies: leave is
     * granted to the school, a department or one person, and "covered" means a
     * grant reaches you. Counting the old tables left the checklist telling a
     * school to build something the module no longer has.
     */
    supabase
      .from('leave_grants')
      .select('id', { count: 'exact', head: true })
      .eq('is_active', true),
    // Anybody a grant reaches. A school-wide grant covers everyone, so its
    // presence is the whole answer; otherwise it is the departments and people
    // named. Resolved in the loader below.
    supabase.from('leave_grants').select('scope, department_id, staff_id').eq('is_active', true),
    supabase
      .from('leave_approval_levels')
      .select('id', { count: 'exact', head: true })
      .eq('is_active', true),
    supabase
      .from('approval_routes')
      .select('approver_ids')
      .eq('school_id', session.schoolId)
      .eq('action_key', 'staff_exit')
      .maybeSingle(),
    // Named, like the approval route above it — see the note in
    // staff/remarks/services/staffRemarkService.ts on why RLS is the backstop
    // and not the rule.
    supabase
      .from('staff_remark_categories')
      .select('id', { count: 'exact', head: true })
      .eq('school_id', session.schoolId),
  ]);

  const approverIds = exitRoute?.approver_ids ?? [];
  const { data: approverProfiles } = approverIds.length
    ? await supabase.from('profiles').select('full_name, email').in('id', approverIds)
    : { data: [] };

  const [layout, customFields, canEdit] = await Promise.all([
    getFormLayout(['staff']),
    getCustomFieldsForForm(['staff']),
    canEditNow(session, 'staff'),
  ]);

  const rows = establishment ?? [];
  const drawnIds = new Set((drawnTemplates ?? []).map((row) => row.id));
  const mappedIds = new Set((templateClasses ?? []).map((row) => row.template_id));

  const summarise = (kind: TemplateKind): DesignSummary => {
    const of = (templates ?? []).filter((row) => row.kind === kind);
    const drawn = of.filter((row) => drawnIds.has(row.id));
    return {
      total: of.length,
      drawn: drawn.length,
      // Carried for shape only: neither staff kind is chosen by class, and
      // `buildStaffReadiness` never reads it. See the note there.
      mapped: drawn.filter((row) => mappedIds.has(row.id)).length,
    };
  };

  // A policy nobody approves is a policy every request stalls on, and it is
  // invisible on the policies list — which shows the policy, not its chain.

  return {
    departmentCount: departmentCount ?? 0,
    designationCount: designationCount ?? 0,
    groupCount: groupCount ?? 0,

    activeStaff: rows.length,
    missingDepartment: rows.filter((row) => !row.department_id).length,
    missingDesignation: rows.filter((row) => !row.designation_id).length,
    missingEmployeeNo: rows.filter((row) => !row.employee_no).length,
    withReportingHead: rows.filter((row) => row.reporting_head_id).length,
    withLogin: rows.filter((row) => row.login_enabled).length,

    /*
     * "Arranged" means the school has saved something about this form — a
     * heading of its own, a built-in field it moved, hid or made mandatory, or
     * a question it added. An empty layout is a school running the form exactly
     * as shipped, which is a fine answer and a different one.
     */
    layoutCustomised: Boolean(
      layout &&
        (layout.groups.length > 0 || layout.builtins.length > 0 || layout.custom.length > 0),
    ),
    customFieldCount: customFields.length,

    leaveTypeCount: leaveTypeCount ?? 0,
    leaveGrantCount: leaveGrantCount ?? 0,
    /*
     * Covered, the cheap way.
     *
     * A school-wide grant reaches everybody by definition, so its presence is
     * the whole answer. Without one, coverage is the distinct departments and
     * people named — an over-count only if somebody is named twice, which
     * cannot happen: the grant table is unique per target per type per year.
     */
    leaveCoveredAll: (grantScopes ?? []).some((row) => row.scope === 'school'),
    leaveNamedTargets: new Set(
      (grantScopes ?? [])
        .filter((row) => row.scope !== 'school')
        .map((row) => row.department_id ?? row.staff_id),
    ).size,
    leaveChainCount: leaveChainCount ?? 0,

    idCards: summarise('staff_id_card'),
    letters: summarise('staff_letter'),

    exitApprovers: (approverProfiles ?? [])
      .map((row) => row.full_name ?? row.email)
      .filter((name): name is string => Boolean(name)),
    remarkCategoryCount: remarkCategoryCount ?? 0,

    canEdit,
  };
}
