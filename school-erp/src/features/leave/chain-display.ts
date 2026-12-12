import type {
  LeaveApproverStrategy,
  LeavePolicyApproverRow,
  LeavePolicyRow,
} from '@/types/database';

/** The words each strategy is described by, wherever a chain is summarised. */
export const STRATEGY_LABELS: Record<LeaveApproverStrategy, string> = {
  reporting_head: 'Reporting head',
  department_head: 'Department head',
  named_department_head: 'Department head',
  role: 'Role',
  staff: 'Named approver',
  hr: 'HR',
};

interface ChainNames {
  roles: { id: string; name: string }[];
  staff: { id: string; name: string }[];
  departments: { id: string; name: string }[];
}

/**
 * One policy's chain, as a list of level labels.
 *
 * Falls back to the three booleans when no level is configured — which is not
 * cosmetic, it is what `build_leave_approval_chain` actually does, and a
 * summary that showed "no approval" for a policy that still routes through a
 * reporting head would be a lie the settings screen told about its own data.
 */
export function describeChain(
  chain: LeavePolicyApproverRow[],
  policy: Pick<
    LeavePolicyRow,
    | 'requires_reporting_head_approval'
    | 'requires_department_head_approval'
    | 'requires_hr_approval'
  >,
  names: ChainNames,
): string[] {
  if (chain.length === 0) {
    return [
      policy.requires_reporting_head_approval && STRATEGY_LABELS.reporting_head,
      policy.requires_department_head_approval && STRATEGY_LABELS.department_head,
      policy.requires_hr_approval && STRATEGY_LABELS.hr,
    ].filter(Boolean) as string[];
  }

  return chain
    .slice()
    .sort((a, b) => a.level - b.level)
    .map((row) => {
      switch (row.strategy) {
        case 'role':
          return names.roles.find((r) => r.id === row.role_id)?.name ?? 'Role';
        case 'staff':
          return names.staff.find((s) => s.id === row.staff_id)?.name ?? 'Named approver';
        case 'named_department_head': {
          const department = names.departments.find((d) => d.id === row.department_id)?.name;
          return department ? `Head of ${department}` : 'Department head';
        }
        default:
          return STRATEGY_LABELS[row.strategy];
      }
    });
}
